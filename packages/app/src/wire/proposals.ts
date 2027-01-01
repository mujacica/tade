import { readFile } from 'node:fs/promises'
import {
  describeProposals,
  describeWhen,
  joined,
  leftoversIn,
  madeByWords,
  PROPOSAL_DECISIONS,
  type Proposal,
  type ProposedFrom,
  proposalsIn,
  queueStateOf,
  relatedWork,
  type Schedule,
  type TaskSize,
  type WorkNow,
} from '@tade/core'
import type { ExtensionHost, Finding } from '@tade/extensions-core'
import { addToContext, readTaskFile, taskContextPath, theirLine } from '@tade/workbench'
import { oneAtATime } from '@tade/workbench/one-at-a-time'
import { setTaskStartSize } from '@tade/workbench/tasks'
import { withTranscript } from '../model.ts'
import type { Subject } from '../notices.ts'
import { nowSays } from '../queue.ts'
import { problem, tadeDid } from '../transcript.ts'
import { clockOf, type Wiring, why } from './context.ts'
import type { Tellable } from './handed.ts'
import { wireAbout } from './talk-wire.ts'

// Work a schedule or a watch would have started, put to the orchestrator
// first — and what it decided. The rule and the words are core's
// (`proposals.ts`); this is where the window makes the work, tells the
// orchestrator, and carries the decision out.
//
// Out of `schedules.ts`, which was at its budget, and its own subject: what a
// look's findings become, which is the one place a watch's work is started.
//
// **Nothing a schedule leaves to the orchestrator starts without its word, or
// a person's.** A proposal is parked, and what lifts the park is a decision
// through `decideProposal` — or a person in the queue, which is the person
// deciding. Only a schedule that says `decides: itself` has its work queued
// here by rule, the way every watch's was before — and not even then where
// the watch says its work is always decided (`WatchAgent.parked`).
// When the orchestrator cannot be told, the work stays parked and that is
// said on screen and kept as news, never dropped and never started instead.

type Looked = Awaited<ReturnType<ExtensionHost['look']>>

/** What one look's findings came to. */
export interface FoundCame {
  /** Queued, by the watch's own rule (`decides: itself`) or a request's grant that leaves it unparked. */
  started: string[]
  /** Not started, deliberately: a rule that said no, a retry waiting, a request parked for a person. */
  decided: string[]
  /** What could not be started on, with why. */
  failed: string[]
  /** Made parked, for the orchestrator to decide. */
  proposed: Proposal[]
  /** What became of those, as the look's own line ends with it; empty where there were none. */
  offered: string
}

/**
 * Make the work for each finding one look acts on: queued, or — where the
 * schedule leaves it to the orchestrator — parked as a proposal, and every
 * proposal of the look told in one message (`offerProposals`).
 *
 * Work from outside this machine is never a proposal: it goes through the
 * owner's grant (`takeIntake`), which already decides whether it starts and
 * is the person's own rule about that source. Work a watch says is always
 * decided (`WatchAgent.parked`, a check `jev.mistakes` proposes) is a proposal
 * even where the schedule decides itself, so no rule ever starts it.
 */
export async function actOnFound(
  wire: Wiring,
  one: Schedule,
  looked: Pick<Looked, 'agent'>,
  acting: readonly Finding[],
  how: {
    /** Who decides what is proposed. */
    orchestrator: Tellable
    /** That the schedule decides itself (`decides: itself`): queued by rule, unless the watch says not. */
    itself: boolean
    /** Found and waiting for the next look. */
    left: number
  },
): Promise<FoundCame> {
  const client = wire.opts.client
  const came: FoundCame = { started: [], decided: [], failed: [], proposed: [], offered: '' }
  for (const finding of acting) {
    try {
      let agent = await looked.agent(finding).catch(async (err: unknown) => {
        // Written down as found, with why: tried again at every look, it would say so at every look.
        await client.watchFound(one.id, finding, { problem: why(err) }).catch(() => {})
        throw err
      })
      // Asking took longer than closing waits for a look: nothing is begun now.
      if (client.isClosing) break
      // A finding about a task already here goes back to that task's agent
      // (`WatchAgent.resumes`): a comment or a red check on the review it
      // opened. Where it cannot be, it is ordinary work below — never lost.
      if (agent.resumes && !finding.intake) {
        const resumed = await resumeOn(wire, agent.resumes, agent, finding)
        if ('said' in resumed) {
          await client.watchFound(one.id, finding, { resumed: agent.resumes })
          came.decided.push(resumed.said)
          continue
        }
        // Why it was not handed back goes with the work made instead.
        agent = {
          ...agent,
          context:
            `${agent.context ?? ''}\n\nNot handed back to ${agent.resumes}: ${resumed.not}.`.trim(),
        }
      }
      const proposed = !finding.intake && (!how.itself || agent.parked === true)
      const links = agent.links ?? finding.links ?? []
      const size = one.does.kind === 'watch' ? one.does.size : undefined
      const { task, said, outcome } = await client.watchFound(one.id, finding, {
        agent: { ...agent, links, ...(size ? { size } : {}) },
        ...(proposed ? { proposed: true } : {}),
      })
      // A request from outside comes back with a task whatever its grant
      // decided: made parked for a person (`mode: propose`), or held or left as
      // it was by a later revision. Only one just made and left unparked is
      // queued; anything else is told in the grant's own sentence, never as
      // "queued" with a queue pass for work no rule may start.
      const intakeQueued =
        task !== null &&
        (outcome === 'accepted' || outcome === 'adopted') &&
        (await readTaskFile(wire.opts.home, task))?.parked !== true
      if (task && finding.intake && !intakeQueued) {
        if (said) came.decided.push(said)
      } else if (task && proposed) {
        came.proposed.push({
          task,
          schedule: one.id,
          key: finding.key,
          title: finding.title,
          links: links.map((link) => link.url),
        })
      } else if (task) came.started.push(task)
      else if (said) came.decided.push(said)
      // Nothing is said back from here. A status is due when it becomes
      // true, not when a look happened, so the one place that posts is the
      // inbox's own fold (`wire/intake-reply.ts`) — which refolds on the
      // `intake_accepted` line this just wrote. One path, and `outcome` is
      // only what this look came to.
    } catch (err) {
      came.failed.push(`${finding.title} (${why(err)})`)
    }
  }
  if (came.proposed.length > 0 && !client.isClosing) {
    const watch = one.does.kind === 'watch' ? one.does.watch : null
    came.offered = offerProposals(wire, how.orchestrator, {
      from: { name: one.name, project: one.project, who: madeByWords(one.by), watch },
      proposals: came.proposed,
      left: how.left,
    })
  }
  return came
}

/**
 * Tell `task`'s agent what a watch found about it, opening it again where it
 * stopped: the finding's context added to the task's context file (as a
 * proposal handed to a task is, `decideAlone`'s steer), and the agent told
 * where to read it. What was said, or null where the task is not one to
 * resume — finished, gone, nowhere to work, or its agent would not open or
 * would not be told — which the caller makes ordinary work instead.
 */
async function resumeOn(
  wire: Wiring,
  task: string,
  agent: { title: string; prompt: string; context?: string },
  finding: Finding,
): Promise<{ said: string } | { not: string }> {
  const client = wire.opts.client
  if (!(await readTaskFile(wire.opts.home, task))) return { not: `${task} is not here` }
  if (wire.live?.queueFacts().finished.has(task)) return { not: `${task} is finished` }
  const worktree = wire.live?.worktreeOf(task)
  if (!worktree) return { not: `where ${task} works is not known` }
  try {
    if (!client.runs().some((run) => run.task === task)) {
      // Where it left off, never started again: its conversation is the work so far.
      await client.reopenAgent({ task: task as never, cwd: worktree, pastLimit: false })
    }
    const added = agent.context?.trim()
      ? await addToContext(
          { home: wire.opts.home, log: client.log },
          {
            task,
            add: `${finding.title}\n\n${agent.context.trim()}`,
            by: 'watch',
            at: wire.now(),
          },
        )
      : null
    await client.steerAgent(
      task,
      added
        ? `${agent.prompt}\n\nWhat was found is in your context file, under "${added.heading}".`
        : agent.prompt,
    )
  } catch (err) {
    // Not lost: said in the work made instead, which is where it is read.
    return { not: `${task}'s agent could not be told: ${why(err)}` }
  }
  return { said: `${task}'s agent is told: ${finding.title}` }
}

/**
 * A run of a schedule that starts an agent, made parked: told to the
 * orchestrator as a proposal, with what is still working from runs before it.
 */
export function offerRun(
  wire: Wiring,
  orchestrator: Tellable,
  one: Schedule,
  task: string,
): string {
  return offerProposals(wire, orchestrator, {
    from: {
      name: one.name,
      project: one.project,
      who: madeByWords(one.by),
      watch: null,
      when: describeWhen(one.when),
    },
    proposals: [{ task, schedule: one.id, key: null, title: one.name, links: [] }],
    left: 0,
  })
}

/**
 * The tasks as related work is looked for in: the last look's, each with when
 * its agent's open run began and the links of the finding it was made from —
 * and the proposals being made now, which no look has seen yet and which are
 * each other's first relation when one look finds two red commits.
 */
export function workNow(wire: Wiring, making: readonly Proposal[]): WorkNow[] {
  const live = wire.live
  const since = new Map<string, number>()
  for (const run of live?.runs.openRuns ?? []) {
    if (run.task) since.set(run.task, Math.min(since.get(run.task) ?? run.at, run.at))
  }
  // What each task was made from, read off every schedule's own fold: a
  // finding's title and links, and whether it is a proposal still.
  const made = new Map<string, { title: string; links: readonly string[]; proposed: boolean }>()
  for (const schedule of wire.opts.client.schedules()) {
    for (const found of live?.watchedOf(schedule.id).findings ?? []) {
      if (!found.task) continue
      made.set(found.task, {
        title: found.title,
        links: found.links ?? [],
        proposed: found.proposed === true,
      })
    }
    for (const run of live?.runsOf(schedule.id).runs ?? []) {
      if (run.task)
        made.set(run.task, { title: schedule.name, links: [], proposed: run.proposed === true })
    }
  }
  // And what each was made from when an agent left it: where, and its title.
  const left = new Map<string, { title: string; where: string }>()
  for (const event of live?.queueFacts().events ?? []) {
    for (const item of leftoversIn(event)) left.set(item.task, item)
  }
  const now: WorkNow[] = (live?.tasks ?? []).map((task) => {
    const from = made.get(task.task)
    const leftover = left.get(task.task)
    return {
      task: task.task,
      state: task.state,
      title:
        from?.title ?? leftover?.title ?? task.title ?? firstLine(task.intent ?? '') ?? task.task,
      by: task.by ?? null,
      since: since.get(task.task) ?? null,
      finished: Boolean(task.finished),
      links: from?.links ?? [],
      proposed: task.state === 'parked' && (from?.proposed === true || leftover !== undefined),
      ...(task.touches && task.touches.length > 0 ? { touches: task.touches } : {}),
      ...(leftover ? { where: leftover.where } : {}),
    }
  })
  const seen = new Set(now.map((one) => one.task))
  for (const proposal of making) {
    if (seen.has(proposal.task)) continue
    now.push({
      task: proposal.task,
      state: 'parked',
      title: proposal.title,
      by: proposal.from
        ? `agent:${proposal.from}`
        : proposal.schedule === null
          ? 'orchestrator'
          : `schedule:${proposal.schedule}`,
      since: null,
      finished: false,
      links: proposal.links,
      proposed: true,
      ...(proposal.where ? { where: proposal.where } : {}),
    })
  }
  return now
}

/**
 * Tell the orchestrator about work made parked for it to decide, now — or,
 * where it cannot be told, keep it as news and say so on screen. Either way
 * the work stays parked: nothing here starts it, and nothing drops it.
 *
 * Answers with the clause the look's own line ends with, so what is drawn
 * and what the orchestrator hears agree about where the work is.
 */
export function offerProposals(
  wire: Wiring,
  orchestrator: Tellable,
  req: { from: ProposedFrom; proposals: readonly Proposal[]; left: number },
): string {
  const work = workNow(wire, req.proposals)
  const text = describeProposals({
    from: req.from,
    told: req.proposals.map((proposal) => ({
      proposal,
      related: relatedWork(proposal, work),
    })),
    left: req.left,
    now: wire.now(),
  })
  return putToOrchestrator(
    wire,
    orchestrator,
    text,
    req.proposals.map((one) => one.task),
  )
}

/**
 * Tell the orchestrator about parked work it decides, now — or, where it
 * cannot be told, keep it as news and say so on screen as trouble. Either way
 * the work stays parked. Answers with a clause saying where the work is, so
 * what is drawn and what the orchestrator hears agree.
 */
export function putToOrchestrator(
  wire: Wiring,
  orchestrator: Tellable,
  text: string,
  tasks: readonly string[],
  /** What it is about, where that is not these tasks waiting to be started. */
  about: readonly Subject[] = tasks.map((task) => ({ kind: 'parked', task })),
): string {
  const names = joined(tasks)
  const waits = tasks.length === 1 ? 'waits' : 'wait'
  const kept = (because: string) => {
    orchestrator.note(text, { about })
    const it = tasks.length === 1 ? { goes: 'it goes', it: 'it' } : { goes: 'they go', it: 'one' }
    const said = `${names} ${waits} parked: ${because}, so ${it.goes} to the orchestrator with the next thing you say. Nothing has started — pick ${it.it} up in the queue to start ${it.it} yourself.`
    const on = wireAbout(wire, tasks[0] ?? null)
    on.put(withTranscript(on.state, problem(on.state.transcript, said, on.now())))
    wire.draw()
  }
  if (!orchestrator.started) {
    kept('no orchestrator is running to decide')
    return `${names} ${waits} parked for the orchestrator, which is not running yet`
  }
  void orchestrator
    .tell(text, { about })
    .catch((err) => kept(`the orchestrator could not be told (${why(err)})`))
  return `${names} ${waits} for the orchestrator to decide`
}

/** What the orchestrator's decision tool asks for. */
export interface ProposalRequest {
  task: string
  decision: string
  because: string
  size?: TaskSize
  /** The task it waits on (`after`), or whose agent is told (`steer`). */
  on?: string
  /** For `steer`: what its agent is told. */
  message?: string
  /** The keyboard, the orchestrator, or one of the person's own devices (`device <id>`). */
  by?: 'you' | 'orchestrator' | `device ${string}`
  /** The person's own line the orchestrator carries out, checked against what they said. */
  said?: string
}

/** What deciding needs of the queue, so the queue's own doors do the work. */
export interface ProposalQueue {
  change(req: {
    task: string
    change: string
    after?: readonly { task: string; why: string }[]
    by?: 'you' | 'orchestrator'
    why?: string
  }): Promise<string>
  advance(): Promise<string[]>
}

/**
 * Carry out what was decided about one proposal, then write it down.
 *
 * Each decision goes through the door that already does it — a park lifted,
 * a wait written, a removal, a steer — so nothing here is a second way of
 * doing any of them, and a refusal from one of those doors is this one's
 * refusal. The order is what keeps it safe: a wait is written while the work
 * is still parked, so it is never ready without it; a steer is checked to
 * have an agent to reach before anything is changed; and the decision is
 * written down after it happened, never before.
 *
 * **One decision of one task at a time** (`oneAtATime`): a decision takes a
 * while to carry out and is written down at its end, so a second one that
 * arrived meanwhile — another machine's orchestrator, 439 ms later, on 2
 * December — read it as undecided too, and both were carried out. The second
 * waits for the first, and then reads what became of it.
 */
export async function decideProposal(
  wire: Wiring,
  queue: ProposalQueue,
  req: ProposalRequest,
): Promise<string> {
  return oneAtATime(wire.opts.client, `decide ${req.task}`, () => decideAlone(wire, queue, req))
}

async function decideAlone(
  wire: Wiring,
  queue: ProposalQueue,
  req: ProposalRequest,
): Promise<string> {
  const client = wire.opts.client
  const decision = PROPOSAL_DECISIONS.find((one) => one === req.decision)
  if (!decision) {
    throw new Error(
      `${req.decision || 'nothing'} is not a decision: ${PROPOSAL_DECISIONS.join(', ')}`,
    )
  }
  if (req.size && decision !== 'start' && decision !== 'after') {
    throw new Error('size is for a proposal that will start an agent: start or after')
  }
  const because = req.because.trim()
  if (!because) {
    throw new Error('say why in a sentence: it is the only record of what was decided and why')
  }
  const by = req.by ?? 'orchestrator'
  // Their line, where the orchestrator carries out what they said: checked before anything moves.
  const theirs =
    by === 'orchestrator' && req.said?.trim()
      ? await theirLine({ log: client.log }, req.said, 'decision')
      : null
  // A device is the person: the queue's doors take it as theirs, and the
  // decision's own line and sentence name the device.
  const queueBy = by === 'orchestrator' ? 'orchestrator' : 'you'
  // The queue's doors read the last look, which may be a moment behind the
  // work this was made as.
  await wire.live?.refresh()
  const standing = proposalsIn(await linesAbout(client, req.task)).find(
    (one) => one.proposal.task === req.task,
  )
  if (!standing) {
    throw new Error(
      `${req.task} is not work put to you to decide — a schedule's, a watch's, a check you proposed, or something an agent left: tade_queue_change changes queued work`,
    )
  }
  if (standing.settled) throw new Error(`${req.task} is already settled: ${standing.settled}`)
  const file = await readTaskFile(wire.opts.home, req.task)
  if (!file?.parked)
    throw new Error(`${req.task} is not parked any more, so there is nothing to decide`)
  const on = req.on?.trim() ?? ''
  if ((decision === 'after' || decision === 'steer') && !on) {
    throw new Error(
      `${decision} needs on: the task it ${decision === 'after' ? 'waits on' : 'hands this to'}`,
    )
  }
  let answer: string
  if (decision === 'start' || decision === 'after') {
    if (decision === 'after') {
      await queue.change({
        task: req.task,
        change: 'after',
        after: [{ task: on, why: because }],
        by: queueBy,
      })
    }
    if (req.size) await setTaskStartSize(wire.opts.home, req.task, req.size)
    await client.parkTask(req.task, false, { by })
    // A pass already under way read the world while it was parked: it
    // finishes first, and a fresh one reads it picked up.
    await queue.advance().catch(() => [])
    await wire.live?.refresh()
    await queue.advance()
    answer = client.runs().some((run) => run.task === req.task)
      ? `${req.task} has started`
      : nowOf(wire, req.task)
  } else if (decision === 'steer') {
    const message = req.message?.trim() ?? ''
    if (!message) throw new Error(`steer needs message: what ${on}'s agent is told`)
    if (!client.runs().some((run) => run.task === on)) {
      throw new Error(
        `no agent is running on ${on}, so there is nobody to tell: start, after or leave`,
      )
    }
    const context = await readFile(taskContextPath(wire.opts.home, req.task), 'utf8').catch(
      () => '',
    )
    const added = context.trim()
      ? await addToContext(
          { home: wire.opts.home, log: client.log },
          {
            task: on,
            add: `${standing.proposal.title}\n\n${context.trim()}`,
            by:
              standing.proposal.schedule === null
                ? 'orchestrator'
                : `schedule:${standing.proposal.schedule}`,
            at: wire.now(),
          },
        )
      : null
    await client.steerAgent(
      on,
      added
        ? `${message}\n\nWhat was found is in your context file, under "${added.heading}".`
        : message,
    )
    await queue.change({
      task: req.task,
      change: 'remove',
      by: queueBy,
      why: `proposal decided steer, on ${on}`,
    })
    answer = `${on}'s agent is told, and ${req.task} is dropped`
  } else {
    await queue.change({
      task: req.task,
      change: 'remove',
      by: queueBy,
      why: 'proposal decided leave',
    })
    answer = `${req.task} is dropped: nothing started`
  }
  await client.log.append({
    type: 'proposal_decided',
    task: req.task,
    detail: {
      ...(standing.proposal.schedule ? { schedule: standing.proposal.schedule } : {}),
      ...(standing.proposal.key ? { key: standing.proposal.key } : {}),
      decision,
      because,
      ...(req.size && (decision === 'start' || decision === 'after') ? { size: req.size } : {}),
      ...(on ? { on } : {}),
      by,
      ...(theirs ? { said: theirs } : {}),
    },
  })
  const said = `${req.task}: ${by === 'orchestrator' ? 'the orchestrator' : by} decided ${decision} — ${because}`
  const talk = wireAbout(wire, req.task)
  talk.put(withTranscript(talk.state, tadeDid(talk.state.transcript, said, talk.now())))
  wire.draw()
  return `${answer}. What you decided, and why, is written down.`
}

/**
 * Every line that says what became of one piece of proposed work: its own, and
 * the report it was made from where an agent left it — which is written on
 * the reporting task, so the task's own lines alone never find it.
 */
async function linesAbout(
  client: Wiring['opts']['client'],
  task: string,
): Promise<Awaited<ReturnType<Wiring['opts']['client']['events']>>> {
  const [own, reports] = await Promise.all([
    client.events({ task }),
    client.events({ types: ['leftovers_reported'] }),
  ])
  const made = reports.filter((event) => leftoversIn(event).some((one) => one.task === task))
  return [...made, ...own].sort((one, other) => one.seq - other.seq)
}

/** Where queued work stands after a decision, as the queue says it. */
function nowOf(wire: Wiring, task: string): string {
  const live = wire.live
  const item = live?.queued.find((one) => one.task === task)
  return nowSays(task, item && live ? queueStateOf(item, live.queueFacts()) : null, clockOf)
}

function firstLine(text: string): string | null {
  const line = text.split('\n')[0]?.trim() ?? ''
  return line ? line.slice(0, 100) : null
}
