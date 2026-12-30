import { realpath } from 'node:fs/promises'
import {
  FAULT_BY,
  type FaultFacts,
  faultContext,
  faultFailed,
  faultKindOf,
  faultPrompt,
  faultsIn,
  faultTold,
  faultToldNowhere,
  faultWorkOf,
  HARNESS_FAULT_MEANS,
  type HarnessFault,
  mayHearTask,
  nextFaultSlug,
  orchestratorFor,
  TADE,
  type TadeEvent,
} from '@tade/core'
import { withTranscript } from '../model.ts'
import { tadeDid } from '../transcript.ts'
import { notify, type Wiring, why } from './context.ts'
import { type Tellable, tellOrKeep } from './handed.ts'
import { putToOrchestrator } from './proposals.ts'
import { wireAbout } from './talk-wire.ts'

// A harness fault, put to the orchestrator: one parked proposal per kind, however many agents hit
// it and however often (`faults.ts` in core has the rule and the words).
//
// The harness declared it on a `tool_result`, the workbench wrote a `harness_fault` line, and
// telemetry has already reported the kind to Sentry. This hears the line, gathers for
// `GATHER_MS` so a burst of one kind is one look, and then — where no work of that kind stands
// and none was left within a day — makes one parked task in Tade's own repository and tells the
// orchestrator now, which decides it with `tade_proposal_decide` like any watch's proposal.
// Later occurrences are counted on that task and never proposed again.
//
// **Only Tade's own repository gets the work** — the project whose root is the checkout this Tade
// runs from (`opts.checkout`, `own-code.ts`). An installed Tade has none, and a fault in Tade is
// never somebody else's project's work: there it is told once per kind as a sentence, and Sentry
// — where `sentry.new-errors` watches Tade's own project — is where it becomes work.
//
// A fault healed in place is said on screen once per kind and never proposed: nothing is left to
// fix for the agent that hit it, and the report says it happened.

/** How long one kind's occurrences are gathered before it is looked at. */
export const GATHER_MS = 5_000

export class Faults {
  private readonly wire: Wiring
  private readonly orchestrator: (about?: string | null) => Tellable
  /** Kinds heard and not yet looked at, with when they are looked at. */
  private readonly due = new Map<HarnessFault, number>()
  /** Work made by this window, by kind, until the journal it reads has it. */
  private readonly made = new Map<HarnessFault, string>()
  /** What this window said already: a healed kind, a kind told with nowhere to fix it. */
  private readonly said = new Set<string>()
  private busy = false

  constructor(wire: Wiring, orchestrator: (about?: string | null) => Tellable) {
    this.wire = wire
    this.orchestrator = orchestrator
  }

  /** A journal line: a fault the harness could not heal is looked at once its burst is over. */
  heard(event: TadeEvent): void {
    const kind = faultKindOf(event)
    if (!kind) return
    if (event.detail.healed === true) {
      this.healed(kind, event)
      return
    }
    if (!this.due.has(kind)) this.due.set(kind, this.wire.now() + GATHER_MS)
  }

  /** The beat: look at what is due, one look at a time. */
  beat(now: number): void {
    if (this.busy) return
    const kinds = [...this.due].filter(([, at]) => at <= now).map(([kind]) => kind)
    if (kinds.length === 0) return
    for (const kind of kinds) this.due.delete(kind)
    this.busy = true
    void (async () => {
      for (const kind of kinds) {
        await this.propose(kind).catch((err: unknown) =>
          notify(
            this.wire,
            `A harness fault (${kind}) could not be put to the orchestrator: ${why(err)}`,
          ),
        )
      }
    })().finally(() => {
      this.busy = false
    })
  }

  /** Said on screen once per kind: the harness healed it, and the agent carried on. */
  private healed(kind: HarnessFault, event: TadeEvent): void {
    if (this.said.has(`healed:${kind}`)) return
    this.said.add(`healed:${kind}`)
    const who = event.task ? ` of ${event.task}'s agent` : ''
    const said = `A tool call${who} hit ${HARNESS_FAULT_MEANS[kind]} (${kind}), and Tade healed it in place: nothing of yours was changed. It is reported as Tade's own trouble.`
    const on = wireAbout(this.wire, event.task)
    on.put(withTranscript(on.state, tadeDid(on.state.transcript, said, on.now())))
    this.wire.draw()
  }

  /**
   * The project that is Tade's own repository, where Tade runs from it; null otherwise. Asked at
   * each look, never kept: the projects are the config's, and it changes while a window is open.
   */
  private ownProject(): Promise<string | null> {
    return ownProjectOf(this.wire.opts.checkout ?? null, this.wire.opts.config.projects)
  }

  private async propose(kind: HarnessFault): Promise<void> {
    const events = this.wire.live?.queueFacts().events ?? []
    const now = this.wire.now()
    const project = await this.ownProject()
    if (!project) {
      const { config, client } = this.wire.opts
      const all = faultsIn(events, kind)
      const facts = {
        ...all,
        tasks: all.tasks.filter((task) => mayHearTask(config, TADE, task, client.owners)),
      }
      if (facts.count === 0 || this.said.has(`nowhere:${kind}`)) return
      this.said.add(`nowhere:${kind}`)
      tellOrKeep(this.wire, this.orchestrator(), faultToldNowhere(facts), 'a harness fault')
      return
    }
    const work = faultWorkOf(events, project, kind, now)
    const making = this.made.get(kind)
    // Counted on what stands: the work this window made, until the journal it reads has it too.
    if (work.standing || work.left) {
      this.made.delete(kind)
      return
    }
    if (making && !events.some((event) => event.task === making)) return
    // Whoever looks into it is told of the agents their orchestrator hears of, and no others.
    const { config, client } = this.wire.opts
    const id = orchestratorFor(config, project)
    const all = faultsIn(events, kind, work.since)
    const facts = {
      ...all,
      tasks: all.tasks.filter((task) => mayHearTask(config, id, task, client.owners)),
    }
    if (facts.unhealed === 0) return
    await this.make(project, facts, events)
  }

  private async make(project: string, facts: FaultFacts, events: readonly TadeEvent[]) {
    const client = this.wire.opts.client
    const prompt = faultPrompt(facts)
    const title = `Agents hit ${HARNESS_FAULT_MEANS[facts.kind]}`
    const task = await client.createTask({
      project,
      slug: nextFaultSlug(events, project, facts.kind),
      intent: prompt,
      by: FAULT_BY,
      context: faultContext(facts),
      start: { after: [], prompt, touches: [] },
      proposed: { title },
    })
    this.made.set(facts.kind, task.id)
    await client.parkTask(task.id, true, { by: FAULT_BY })
    const where = putToOrchestrator(
      this.wire,
      this.orchestrator(task.id),
      faultTold(facts, task.id),
      [task.id],
    )
    const said = `${faultFailed(facts.kind)} because of the harness, not their own commands (${facts.kind}): ${where}.`
    const on = wireAbout(this.wire, project)
    on.put(withTranscript(on.state, tadeDid(on.state.transcript, said, on.now())))
    this.wire.draw()
  }
}

/** Which configured project is the checkout `checkout`, both read through links; null for none. */
export async function ownProjectOf(
  checkout: string | null,
  projects: Readonly<Record<string, { root: string }>>,
): Promise<string | null> {
  if (!checkout) return null
  // A folder that is not there is not the checkout Tade runs from; anything else is thrown.
  const real = async (path: string): Promise<string | null> => {
    try {
      return await realpath(path)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }
  const own = await real(checkout)
  if (own === null) return null
  for (const [name, project] of Object.entries(projects)) {
    if ((await real(project.root)) === own) return name
  }
  return null
}
