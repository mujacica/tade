import {
  forOrchestrator,
  orchestratorAbout,
  orchestratorFor,
  orchestratorName,
  orchestratorsOf,
  perCompany,
  TADE,
} from '@tade/core'
import type { TalkListed } from '@tade/web'
import { conversationShown } from '../flash.ts'
import type { Frame } from '../frame.ts'
import { type AgentPane, markGlyph, markOf, shownName, showOrchestrator } from '../model.ts'
import { type MenuItem, menuPanel } from '../panels/menu/state.ts'
import { begunAgain, lastTold, type OrchestratorShown, talkingWith, talkOf } from '../talks.ts'
import { type AskedLine, onATurn } from '../transcript.ts'
import type { Actions, Menus, Subject, Wiring } from './context.ts'
import { Earlier } from './earlier.ts'
import type { Tellable } from './handed.ts'
import { Orchestrator, type OrchestratorDeps } from './orchestrator.ts'
import { saidTo, talkWire } from './talk-wire.ts'
import { type TalkWith, talkingThrough } from './web-asking.ts'

// Every orchestrator this window holds (`core/src/orchestrators.ts`): Tade's, and a company's
// where the person has one per company.
//
// **Each is an `Orchestrator` of its own over the same window**, reading and writing its own
// conversation alone (`talkWire`), so nothing of one can land in another's by a subject that
// knew only of one. What is told to one is routed here by the project it is about (`about`),
// and what somebody says goes to the one in front (`front`).

/** The rows over the agents in an orchestrator's menu: no task is called either. */
const TODOS_ITEM = 'todos'
const DOCUMENTS_ITEM = 'documents'

export class Orchestrators implements Subject {
  private readonly wire: Wiring
  private readonly depsFor: (id: string) => OrchestratorDeps
  private readonly tellableFor: (one: Orchestrator) => Tellable
  private readonly made = new Map<string, { one: Orchestrator; told: Tellable; earlier: Earlier }>()
  /** Whose record was read back already: a company's is read the first time it is looked at. */
  private readonly read = new Set<string>([TADE])
  /** Which there were as the config last moved. */
  private there: string
  /** When what each said last was in front of somebody. */
  private readonly seen = new Map<string, number>()
  /** Whose the thread open is, by id: whom a line typed in it goes to. */
  threadWhose: () => string | undefined = () => undefined
  /** What was said in the threads one may hear of (`Threads.asked`), for its record read back. */
  threadsAsked: (id: string) => Promise<readonly AskedLine[]> = async () => []
  /** An agent's own menu, opened where the person was: what choosing one from `team` does. */
  agentMenu: (task: string) => void = () => {}
  /** An orchestrator's to-do list, over the projects that are its. */
  todos: (orchestrator: string) => void = () => {}
  /** What the agents of its projects wrote. */
  documents: (orchestrator: string) => void = () => {}

  constructor(
    wire: Wiring,
    depsFor: (id: string) => OrchestratorDeps,
    tellableFor: (one: Orchestrator) => Tellable,
  ) {
    this.wire = wire
    this.depsFor = depsFor
    this.tellableFor = tellableFor
    this.there = orchestratorsOf(wire.opts.config).join()
  }

  private seat(id: string): { one: Orchestrator; told: Tellable; earlier: Earlier } {
    const found = this.made.get(id)
    if (found) return found
    const wire = talkWire(this.wire, id)
    const one = new Orchestrator(wire, { ...this.depsFor(id), id })
    const made = {
      one,
      told: this.tellableFor(one),
      earlier: new Earlier(wire, id, () => this.threadsAsked(id)),
    }
    this.made.set(id, made)
    return made
  }

  of(id: string = TADE): Orchestrator {
    return this.seat(id).one
  }

  /** What reads an orchestrator's conversation back out of its record. */
  earlierOf(id: string = TADE): Earlier {
    return this.seat(id).earlier
  }

  /** The one whose conversation is in front, for whoever is being served. */
  front(): Orchestrator {
    return this.of(this.wire.state.talking)
  }

  /** Whom the words being handled now were said to: the one in front, where nothing says. */
  spokenTo(): Orchestrator {
    return this.of(saidTo.getStore() ?? this.wire.state.talking)
  }

  /** Every one there is now, Tade's first. */
  all(): Orchestrator[] {
    return orchestratorsOf(this.wire.opts.config).map((id) => this.of(id))
  }

  /** Whose a project or a task is: its company's, or Tade's; a thread's agent its channel's owner's. */
  idFor(about: string | null): string {
    return orchestratorAbout(this.wire.opts.config, about, this.wire.opts.client.owners)
  }

  /** The one a project or a task is about, as everything tells it. Null, or nothing said, is Tade's. */
  readonly about = (about: string | null = null): Tellable => this.seat(this.idFor(about)).told

  /** One of them as everything tells it. */
  tellable(id: string): Tellable {
    return this.seat(id).told
  }

  /** What a line said to one says of whom it was said to. */
  whose(id: string): { with?: string } {
    return forOrchestrator(this.wire.opts.config, id)
  }

  /** Put an orchestrator's conversation in front, changing nothing else. False where there is none such. */
  show(id: string): boolean {
    if (!orchestratorsOf(this.wire.opts.config).includes(id)) return false
    this.wire.put(talkingWith(this.wire.state, id))
    this.lookedAt(id)
    return true
  }

  /** A conversation is looked at: what was said in it before is read back, once. */
  lookedAt(id: string): void {
    if (this.read.has(id)) return
    this.read.add(id)
    void this.earlierOf(id).load()
  }

  /** Its conversation is another one from here (`Orchestrating`): begun empty, and read back from its own record. */
  apart(id: string): void {
    this.of(id).apart()
    this.wire.put(begunAgain(this.wire.state, id))
    this.read.add(id)
    void this.earlierOf(id).load()
    this.wire.draw()
  }

  /**
   * The config moved: one there is no more of is let go, and is not left in front. Where
   * which there are changed, whoever's the open project is comes in front.
   */
  configured(): void {
    const there = orchestratorsOf(this.wire.opts.config)
    const moved = there.join() !== this.there
    this.there = there.join()
    for (const [id, { one }] of this.made) if (!there.includes(id)) one.stopped()
    const { state } = this.wire
    if (moved) this.show(this.idFor(state.project))
    else if (!there.includes(state.talking)) this.show(TADE)
  }

  /** The same, as a page lists them (`@tade/web`'s `talks.ts`); undefined where there is only one. */
  listed(): TalkListed[] | undefined {
    const shown = this.shown()
    if (shown.length === 0) return undefined
    const { state, opts } = this.wire
    return shown.map(({ id, name, busy, fresh }) => ({
      id: id === TADE ? null : id,
      name,
      busy,
      fresh,
      last: lastTold(talkOf(state, id)),
      projects: Object.keys(opts.config.projects).filter((one) => this.idFor(one) === id),
    }))
  }

  /** One orchestrator's conversation, for a page that chose it; null where there is none such. */
  talkWith(id: string): TalkWith | null {
    if (!orchestratorsOf(this.wire.opts.config).includes(id)) return null
    this.lookedAt(id)
    return {
      talk: talkingThrough(() => this.of(id)),
      transcript: () => talkOf(this.wire.state, id).transcript,
      earlier: () => this.earlierOf(id).more(),
      theirs: () => this.earlierOf(id).said(),
      asked: () => this.earlierOf(id).asked(),
    }
  }

  /** The orchestrators to choose between, Tade first; none where there is only one. */
  shown(): OrchestratorShown[] {
    const { config } = this.wire.opts
    if (!perCompany(config)) return []
    const { state } = this.wire
    const front = lastTold(state)
    if (front !== null && conversationShown(state)) this.seen.set(state.talking, front)
    return orchestratorsOf(config).map((id) => ({
      id,
      name: orchestratorName(config, id),
      on: id === state.talking,
      busy: onATurn(talkOf(state, id).transcript),
      // What was said before this window opened is not news in it.
      fresh: (lastTold(talkOf(state, id)) ?? 0) > (this.seen.get(id) ?? this.wire.openedAt),
    }))
  }

  facts(): Partial<Frame> {
    const shown = this.shown()
    const thread = this.threadWhose()
    return {
      ...this.front().facts(),
      ...(shown.length > 0 ? { orchestrators: shown } : {}),
      ...(shown.length > 0 && thread !== undefined
        ? { threadAsks: orchestratorName(this.wire.opts.config, thread) }
        : {}),
    }
  }

  /** Who works for each: its agents' menu, opened from its tab at the foot (`team`). */
  menus(): Menus {
    return {
      team: {
        title: ({ orchestrator }) =>
          `${orchestratorName(this.wire.opts.config, orchestrator)}’s agents`,
        items: ({ orchestrator }) => [
          { id: TODOS_ITEM, label: 'To-do list', note: 'what was asked of it' },
          { id: DOCUMENTS_ITEM, label: 'Documents', note: 'what its agents wrote' },
          ...teamItems(this.teamOf(orchestrator), this.wire.now()),
        ],
        // Its own menu, where it is: Open, Start or Stop, Remove and the rest, as its row's.
        choose: ({ orchestrator }, item) =>
          item === TODOS_ITEM
            ? this.todos(orchestrator)
            : item === DOCUMENTS_ITEM
              ? this.documents(orchestrator)
              : this.agentMenu(item),
      },
    }
  }

  /** The agents whose work is this orchestrator's: the projects it hears of, by their panes. */
  private teamOf(id: string): readonly AgentPane[] {
    const { config } = this.wire.opts
    return this.wire.state.panes.filter(
      (pane) => !pane.queued && orchestratorFor(config, pane.project) === id,
    )
  }

  actions(): Actions {
    return {
      ...this.front().actions(),
      // Its agents, by name: the `≡` beside its tab is the menu target itself (`team`).
      'team-of:': (id, from) => {
        const orchestrator = id || this.wire.state.talking
        const at = from ? { row: from.row, col: from.col, control: true as const } : null
        const subject = { kind: 'team' as const, orchestrator }
        const title = `${orchestratorName(this.wire.opts.config, orchestrator)}’s agents`
        this.wire.put({ ...this.wire.state, panel: menuPanel(subject, title, at) })
        this.wire.draw()
      },
      'transcript-earlier': () => void this.earlierOf(this.wire.state.talking).more(),
      'talk-with:': (id) => {
        if (this.show(id)) this.wire.put(showOrchestrator(this.wire.state))
        this.wire.draw()
      },
    }
  }
}

/**
 * One orchestrator's agents as a menu, as away's overview boxes them (`team.js`): what is active
 * first, then what rests, then what is over; each with its mark and where it stands, and choosing
 * one is that agent's own menu. None says so rather than being an empty menu.
 */
/** Where an agent stands, in the word its mark means. */
const MARK_WORDS: Readonly<Record<ReturnType<typeof markOf>, string>> = {
  'needs-you': 'needs you',
  failed: 'failed',
  working: 'working',
  idle: 'idle',
  stopped: 'stopped',
  parked: 'parked',
  done: 'done',
}

export function teamItems(panes: readonly AgentPane[], now: number): MenuItem[] {
  const tier = { 'needs-you': 0, failed: 0, working: 0, idle: 1, stopped: 1, parked: 1, done: 2 }
  const ranked = panes
    .map((pane) => ({ pane, mark: markOf(pane) }))
    .sort((a, b) => tier[a.mark] - tier[b.mark])
  if (ranked.length === 0) return [{ id: '', label: 'No agents work for it', off: '—' }]
  return ranked.map(({ pane, mark }, at) => ({
    id: pane.task,
    label: `${markGlyph(mark, now)} ${shownName(pane)}`,
    note: MARK_WORDS[mark],
    ...(at > 0 && tier[mark] !== tier[ranked[at - 1]?.mark ?? mark] ? { divider: true } : {}),
  }))
}
