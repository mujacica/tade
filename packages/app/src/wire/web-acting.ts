import { join } from 'node:path'
import {
  type Asker,
  type Config,
  finishedTasks,
  orderFirst,
  type Queued,
  steerWaitsSaid,
  type TadeEvent,
  taskDir,
  type WaitedBehind,
} from '@tade/core'
import type { SkillSaid, SkillsHere } from '@tade/harnesses-core'
import {
  type AnswerCall,
  byOf,
  type DoneCall,
  type From,
  type HurryCall,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type ParkCall,
  type PressActing,
  type QueueCall,
  type SteerCall,
  type TaskFacts,
  taskRev,
  type WebActing,
} from '@tade/web'
import { type IntakeDoors, NoTaskFile, ParkMovedOn } from '@tade/workbench'
import type { Steering } from '../away.ts'
import { handOffFiles } from '../images.ts'
import type { AgentActing } from './web-agent.ts'
import type { AnnotateActing } from './web-annotate.ts'
import { keptFiles } from './web-files.ts'
import type { FinishActing } from './web-finish.ts'
import type { LifecycleActing, LifecycleDeps } from './web-lifecycle.ts'
import type { PlainActing } from './web-plain-acts.ts'
import type { QueueActing } from './web-queue.ts'
import type { ReviewActing } from './web-review.ts'
import type { SaveActing } from './web-save.ts'
import { skillFor } from './web-skills.ts'

// The window's end of acting: what a verb actually does.
//
// **Its own file, and the seam is the point.** What the away view is *handed*
// is exactly this — a `WebActing` with a method per verb and nothing else on
// it. A `WebActing` that was the whole `Away` subject would put the pairing
// panel, the device file, the projectors and the streams one property access
// away from a route, which is the shape a route somebody added in a hurry gets
// through. Here the route can reach the verbs and nothing besides.
//
// Everything in this file owes the three things only the window can do, and
// `acting.ts` is where they are written down: re-check the state the act
// named, against the file, at the moment of the write; do it as atomically as
// the thing allows; and carry the provenance into the record.
//
// ## The two checks, and which one each verb leans on
//
// Every verb here makes the **same first check**: the revision the device
// echoed back (`was`) against the revision the projection would put on that
// row now (`onTask`). That one is about *the screen* — a tab from two
// minutes ago, a control drawn before somebody at the keyboard did something
// — and it is exact, because both sides are `taskRev` over the same facts
// the row was built from.
//
// What it is **not** is a lock. The projection moves on a beat, so between the
// check and the write there is up to one beat of world, and a check made over
// values that are at most one beat old cannot be the thing that makes an act
// atomic. That is the door's, and every verb below says which door and what it
// guarantees:
//
// | verb | what makes it safe at the moment of the write |
// |---|---|
// | `park` | `setParked`'s compare-and-set, under `aloneOn`, against the file |
// | `answer` | the supervisor holds the request by id; a decision for one that has gone throws |
// | `steer` | the registry answers whether a lane is alive; a dead one is refused, never typed at |
// | `review` | `web-send.ts`'s door — `steer`'s, or a stopped agent told before opened again — after git is asked again for each hunk (`web-review.ts`) |
// | `annotate` | `web-send.ts`'s door, after the journal is asked again for the document's writing (`web-annotate.ts`) |
// | `queue` | nothing, and nothing is needed: every choice folds to the same answer twice |
// | `done` | the journal, read here: a second `task_done` is refused rather than appended |
// | `stop` | the registry's own lane and the journal's count of starts, read at the act, one at a time per task (`web-lifecycle.ts`) |
// | `close` | the window's config and the journal's lines about where the project lives, read at the act, one at a time per project |
//
// A verb whose answer to that column is "nothing" and whose effect is not
// idempotent does not belong in this file.

/**
 * What a verb needs of the window: a few doors, and no path among them.
 *
 * **Named one by one rather than the workbench itself**, which is the same
 * decision `reading.ts` makes about the projection. What acting is handed is
 * these doors; a parameter typed as the facade would mean every verb here sat
 * one property access away from `startAgent`, the account doors, the setting
 * writers and the lane registry — and the away view's whole claim is that
 * there is nowhere for those to arrive from.
 */
export interface ActingDeps {
  /** The workbench's own doors, and only these. */
  tade: ActingDoors
  /** Whether the setting is on, read **at the act** and never cached. */
  acting: () => boolean
  /**
   * What the projection last said about this task.
   *
   * **The same value the row carried**, which is what makes the `was` check
   * exact rather than approximate: a mismatch means the world moved since the
   * row was drawn and never that two sides spell a revision differently. Null
   * for a task the projection does not have, which is a `404`.
   */
  seen: (task: string) => TaskFacts | null
  /** Whether a gate holds this task's finish now (`Live.holdsFinish`); absent, none does. */
  holdsFinish?: (task: string) => boolean
  /** How this task's agent may be told something, as its harness says. */
  steering: (task: string) => Steering
  /** The skills a message to this task's agent may call by name. Absent, it is only words. */
  skills?: (task: string) => Promise<SkillsHere>
  /**
   * The queue as the window holds it, for the one choice that needs the list.
   *
   * `first` is an order, and an order is a list of task ids — which is
   * exactly what a device never sends. So the list comes from here, out of
   * what the window already folded for its own drawing, and `orderFirst` is
   * the queue's own rule applied to it. Both halves, so the order a phone asks
   * for and the order the window's own control writes are the same function of
   * the same facts.
   */
  queue: () => { items: readonly Queued[]; events: readonly TadeEvent[] }
  /**
   * Write a start with the work left out of the window's queue passes across
   * it (`startAlone`): starting parked work is two lines, and a pass between
   * them started it by its own rule, as nobody's start. Absent, the start is
   * written bare, which only a window with no queue passes may do.
   */
  startAlone?: <T>(task: string, write: () => Promise<T>) => Promise<T>
  /**
   * The config as the **window** has it, read at the act.
   *
   * A function and not a value, and the window's rather than the workbench's:
   * a setting changed while Tade has been open is in the window's config and
   * not in the one the workbench was opened with. The one verb that reads it
   * is `close`, which takes the project out of it.
   */
  config: () => Config
  /** The moment, so nothing here reads a clock of its own. */
  now: () => number
  /**
   * The agents and projects subjects, and what the projection last said about
   * a project: what the four lifecycle verbs need, and only that
   * (`web-lifecycle.ts`).
   */
  lifecycle: LifecycleDeps
  /**
   * An approval's Always allow, from a device (`AnswerCall.keep`): the change
   * to `approvals.auto_allow` that device drew, applied as theirs
   * (`Decisions.alwaysAs`) before the call is allowed. Absent, refused.
   */
  always?: (call: { task: string; approval: string; was: string }, by: string) => Promise<string>
}

/** The workbench doors one verb or another needs. Nothing else of it. */
export interface ActingDoors extends IntakeDoors {
  home: string
  config: Config
  events(filter: { types?: readonly TadeEvent['type'][]; task?: string }): Promise<TadeEvent[]>
  markDone(task: string, how: { by: Asker; summary?: string }): Promise<void>
  /** Hands back the call a plain steer waits behind, where it does (`Workbench.steerAgent`). */
  steerAgent(
    task: string,
    message: string,
    opts?: {
      now?: boolean
      skill?: SkillSaid
      images?: readonly { data: string; mimeType: string }[]
    },
  ): Promise<unknown>
  /** What a task's agent was told and has not read yet, read now (`Workbench.hurryAgent`). */
  hurryAgent(task: string): Promise<void>
  /** The lanes the registry holds, dead ones with their specs included: lane truth at the act. */
  lanes(task?: string): readonly { id: string; alive: boolean }[]
  pendingApprovals(task?: string): readonly { run: string; requestId: string; tool: string }[]
  decideApproval(
    run: string,
    requestId: string,
    decision: { allow: boolean; reason?: string },
  ): Promise<void>
}

/**
 * What a paired device may do, as the window implements it.
 *
 * One method per verb. The absence of every other method is the guarantee:
 * there is no shape here a path, a command, a setting, a credential or a new
 * agent could arrive in (`acting.ts` has the list and the argument).
 */
export function webActing(
  deps: ActingDeps,
): Omit<
  WebActing,
  | keyof LifecycleActing
  | keyof AgentActing
  | keyof QueueActing
  | 'decide'
  | keyof FinishActing
  | keyof SaveActing
  | keyof ReviewActing
  | keyof AnnotateActing
  | keyof PlainActing
  | keyof PressActing
> {
  return {
    // Read out of the live config at every act. **This is the half of the
    // setting that can only ever take authority away**, which is why it is a
    // function and not a flag: a person who turned acting off a second ago
    // meant it, and the route table they turned it off after was built when
    // the window started.
    unlocked: () => deps.acting(),
    park: (call, from) => park(deps, call, from),
    answer: (call, from) => answer(deps, call, from),
    steer: (call, from) => steer(deps, call, from),
    hurry: (call, from) => hurry(deps, call, from),
    queue: (call, from) => queued(deps, call, from),
    done: (call, from) => done(deps, call, from),
  }
}

/**
 * The first check every verb makes, in one place: **the screen told the
 * truth**.
 *
 * `was` against the revision the projection would put on that row now, built
 * from `taskRev` over the same facts the row was built from — so a
 * mismatch is the world having moved and never the two sides spelling a
 * revision differently. A refusal carries what is true *now*, so the page
 * redraws the truth instead of showing a toast about a conflict.
 *
 * A task the projection does not have is a `404` and not a `409`: it is
 * outside this device's reach, or it is gone, and neither is a thing to redraw
 * from.
 */
export function onTask<T>(
  deps: Pick<ActingDeps, 'seen'>,
  call: { task: string; was: string },
  work: (facts: TaskFacts) => Promise<T>,
): Promise<T> {
  const facts = deps.seen(call.task)
  if (facts === null) throw new NotThere(`there is nothing here called ${call.task}`)
  const now = taskRev(facts)
  if (now !== call.was) {
    throw new Moved(`${call.task} has moved on since that screen was drawn`, now)
  }
  return work(facts)
}

/** The revision to answer with: the facts that were checked, with what moved. */
export function after(facts: TaskFacts, moved: Partial<TaskFacts> = {}): string {
  return taskRev({ ...facts, ...moved })
}

/**
 * Park a task, or pick it back up, for whoever asked.
 *
 * The whole of the act is `parkTask`'s compare-and-set (`parked.ts`): the file
 * is read, the park compared against what the caller saw, and a mismatch
 * refused — so a screen from two minutes ago cannot undo what somebody did at
 * the keyboard since, and a captured request replayed after its receipt was
 * gone meets a task that has moved on.
 *
 * **Through the workbench and nowhere else.** The task file is the workbench's
 * to write; a second writer in this process would be two rules about one file,
 * and the journal line that goes with the write would be this function's to
 * remember rather than the door's.
 */
export function park(deps: ActingDeps, call: ParkCall, from: From): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    try {
      const moved = await deps.tade.parkTask(call.task, call.parked, {
        by: byOf(from),
        // The park the screen was of, taken from the facts just checked
        // against `was` rather than decoded back out of it — so the
        // compare-and-set in the file is against the same world the revision
        // check passed on, and the two cannot disagree.
        was: facts.parked,
      })
      return {
        // Whether it actually moved, which is not the same as whether it
        // succeeded: picking up a task that was already picked up is an
        // answer, and saying `did: true` to it would make the page draw a
        // change nobody made.
        did: moved.was !== moved.parked,
        rev: after(facts, { parked: moved.parked }),
        said: moved.parked ? 'set aside' : 'picked back up',
      }
    } catch (err) {
      // **Three answers, and each is the workbench's own.** A park that moved
      // under the caller is a `gone` carrying what is true now, so the page
      // redraws the truth rather than a toast; a task with no file is a
      // `no_such`; anything else is the window having broken, which reaches the
      // phone as a request id and a person as a `warning`. The first two are
      // classes rather than messages — matching on the words of an error is the
      // version of this that turns into a silent `500` the day somebody rewords
      // one.
      if (err instanceof ParkMovedOn) {
        throw new Moved(err.message, after(facts, { parked: err.parked }))
      }
      if (err instanceof NoTaskFile) throw new NotThere(err.message)
      // Work that came from outside this machine is picked up — approved — like
      // any other: a device here is the person (`parked.ts`'s `NotYours`).
      throw err
    }
  })
}

/**
 * Allow or deny what an agent is held on.
 *
 * **The approval is named, and the supervisor is what makes it exact.** The
 * revision says an approval is waiting; the act says *which*, and this
 * compares the id against the one the supervisor is actually holding before
 * deciding anything. So an agent that finished one call and is now held on the
 * next — identical from a revision, and the commonest way a screen goes stale
 * on a working agent — gets a refusal and never an answer to the wrong
 * question.
 *
 * **`reason` and never `said`.** `PermissionDecision.said` is *the exact words
 * that decided it*, kept verbatim in the ledger; a request from a phone has no
 * such words, and inventing one would be Tade putting a sentence in somebody's
 * mouth. What the agent is told instead is Tade's own sentence naming where
 * the denial came from.
 */
export function answer(deps: ActingDeps, call: AnswerCall, from: From): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    const waiting = deps.tade.pendingApprovals(call.task)
    const one = waiting.find((pending) => pending.requestId === call.approval)
    if (!one) {
      // Not a `404`: the task is one this device can see, and an approval it
      // could see was there a moment ago. `gone` with what is true now, so
      // the page redraws whatever is waiting instead of insisting.
      throw new Moved(
        'that approval is not waiting any more',
        after(facts, { approval: waiting.length > 0 }),
      )
    }
    // Always allow: the rule written first, as theirs; refused, and this one is not allowed either.
    let kept = ''
    if (call.keep !== undefined) {
      if (deps.always === undefined)
        throw new NotOffered('this machine keeps no Always allow from here')
      kept = await deps.always(
        { task: call.task, approval: call.approval, was: call.keep },
        byOf(from),
      )
    }
    await deps.tade.decideApproval(one.run, one.requestId, {
      allow: call.allow,
      ...(call.allow ? {} : { reason: `denied from ${byOf(from)}` }),
    })
    const left = deps.tade.pendingApprovals(call.task).length
    return {
      did: true,
      rev: after(facts, { approval: left > 0 }),
      said: call.allow ? `allowed ${one.tool}${kept ? `. ${kept}` : ''}` : `denied ${one.tool}`,
    }
  })
}

/**
 * Say something to an agent that is running.
 *
 * Two things are asked before the words go anywhere, and **neither of them is
 * a sentence to a model**:
 *
 * 1. **Is anything running.** The facts say how many agents are on the task,
 *    and nought is a refusal. This is the line that keeps `steer` from
 *    becoming a way to start work: `steerAgent` falls back to typing at the
 *    lane when the channel has gone, and a lane that is not there would be a
 *    lane somebody could bring up.
 * 2. **Can this harness take one.** `offer()` is the one rule every surface in
 *    Tade asks, and a harness that answers `none` says why in its own words.
 *    The page already has that sentence on the row and draws no control; this
 *    is what happens to a crafted call, and it is `not_offered` — the same
 *    `404` as a path nobody built.
 *
 * **And where the words end up, said out loud.** `steerAgent` delivers over
 * the supervision channel where there is one and types at the lane where there
 * is not — which is what a person would do themselves, and the lane it names
 * is always `<task>/agent`. So the fallback reaches an agent's own input and
 * never a shell: a terminal lane has a different id and there is no verb that
 * takes one. That is the whole of why *no raw terminal* holds here, and it
 * holds by there being no lane id on the wire rather than by a check.
 */
export function steer(deps: ActingDeps, call: SteerCall, _from: From): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    if (facts.agents === 0) throw new NotOffered(`no agent is running on ${call.task}`)
    const how = deps.steering(call.task)
    if (how.how === null) throw new NotOffered(how.why)
    // The skill it calls goes with it, or nothing does (`web-skills.ts`).
    const called = await skillFor(call.said, () => deps.skills?.(call.task))
    if ('refused' in called) return { did: false, rev: after(facts), said: called.refused }
    // What went with it: every file it names has to be here still, before anything is said.
    const handed = await steeredFiles(deps.tade.home, call.task, call.files ?? [])
    const words = handed.note === '' ? call.said : `${call.said}\n\n${handed.note}`
    let waits: (WaitedBehind & { at: number }) | null = null
    try {
      waits = waitsOf(
        await deps.tade.steerAgent(call.task, words, {
          ...(call.now === true ? { now: true } : {}),
          ...(called.skill === undefined ? {} : { skill: called.skill }),
          ...(handed.images.length === 0 ? {} : { images: handed.images }),
        }),
      )
    } catch (err) {
      // The agent went between the look and the write. A refusal with what is
      // true now, never a retry and never a second route to the same lane.
      throw new Moved(err instanceof Error ? err.message : String(err), after(facts))
    }
    // **No line of its own, and that is why `from` is unused here.** `web_did`
    // already records this act — the device, the verb, the task and what came
    // of it — and a second record of one fact is one more thing to keep in
    // step. The keyboard's own steer writes no line either, so a remote one
    // that did would make `historyFrom` count a message from a phone and not
    // the identical one typed here. The words themselves are in the
    // conversation, where the agent read them, and nowhere else.
    //
    // The parameter stays in the signature because `WebActing` declares one
    // for every verb: a provenance that could be left out of a method is one
    // that will be, in the commit that gives this verb a record of its own.
    // Behind a long call it is read when the call ends, and the person is told so and how to
    // have it read now (`steer-waits.ts`), never a plain "told" that reads as heard.
    if (waits)
      return {
        did: true,
        rev: after(facts),
        said: `told its agent. ${steerWaitsSaid(waits, waits.at)}`,
      }
    return {
      did: true,
      rev: after(facts),
      said: how.how === 'now' ? 'told its agent' : `told its agent, ${how.how}`,
    }
  })
}

/**
 * The files a device handed over with words for an agent, by the ids they were kept by
 * (`keptFiles`): copied into the task's own attachments folder (`handOffFiles`), the sentence
 * that says where they are, and the pictures among them to send with the words. An id that is
 * not kept here any more is refused before anything is said, as a message's is.
 */
export async function steeredFiles(
  home: string,
  task: string,
  ids: readonly string[],
): Promise<{ note: string; images: { data: string; mimeType: string }[] }> {
  if (ids.length === 0) return { note: '', images: [] }
  const kept = keptFiles(home)
  const paths: string[] = []
  for (const id of ids) {
    const path = await kept.path(id)
    if (path === null) throw new NotThere('a file that came with it is not here')
    paths.push(path)
  }
  const handed = await handOffFiles(paths, join(taskDir(home, task), 'attachments'))
  return {
    note: handed.note,
    images: handed.images.map(({ data, mimeType }) => ({ data, mimeType })),
  }
}

/** What a steer's answer says it waits behind (`Workbench.steerAgent`), or null for nothing. */
function waitsOf(said: unknown): (WaitedBehind & { at: number }) | null {
  if (!said || typeof said !== 'object') return null
  const one = said as Record<string, unknown>
  return typeof one.tool === 'string' &&
    typeof one.about === 'string' &&
    typeof one.since === 'number' &&
    typeof one.at === 'number'
    ? { tool: one.tool, about: one.about, since: one.since, at: one.at }
    : null
}

/**
 * What a running agent was told and has not read yet, read now: ctrl+enter on
 * its empty box. Asked what `steer` asks — something running, a harness that
 * takes a message — since it is `steer`'s `now` over words already sent.
 * Nothing waiting, nothing happens, and that is still an answer.
 */
export function hurry(deps: ActingDeps, call: HurryCall, _from: From): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    if (facts.agents === 0) throw new NotOffered(`no agent is running on ${call.task}`)
    const how = deps.steering(call.task)
    if (how.how === null) throw new NotOffered(how.why)
    try {
      await deps.tade.hurryAgent(call.task)
    } catch (err) {
      throw new Moved(err instanceof Error ? err.message : String(err), after(facts))
    }
    return {
      did: true,
      rev: after(facts),
      said: 'what its agent was told and had not read yet, it reads now',
    }
  })
}

/**
 * One choice about queued work: written down, and **starting nothing**.
 *
 * The whole act is a `queue_changed` line, which is what every other door
 * writes too — so what starts is `readyToStart`'s decision on the window's own
 * next pass, with the park, the pause and the waits all still in front of it.
 * A device's `start` is a person's, so it goes past `max_parallel`
 * (`Choices.past`). A `start` asked for here about work that is parked picks it
 * up first, as this device, in `changeQueued` itself (`pickUpToStart`) — the
 * rule rather than a second copy of it — work from outside this machine too,
 * which is the person approving it, as with the `park` verb.
 *
 * **`first` is an order computed here**, out of the queue the window already
 * holds, and a device never sends a list: a list of task ids in a body is the
 * one shape that could reorder work in a project this device cannot see.
 */
export function queued(deps: ActingDeps, call: QueueCall, from: From): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    const by = byOf(from) as Asker
    // **It has to be queued work**, and this is the check that keeps the
    // answer the same as the row's. `ableOn` already says `cannot: queue` for
    // anything with no `start` in its file; without this the verb would write
    // a `queue_changed` line about a task the queue has never heard of, which
    // `choicesFor` would read back the day somebody made it queued work.
    if (facts.queue === '') throw new NotOffered(`${call.task} is not queued work`)
    // **An order is among what is ready, and parked work is not ready**: a
    // `first` on it would be written and do nothing, so it is refused in words
    // the page has. A `start` is not — it picks the work up (`pickUpToStart`).
    if (facts.parked && call.change === 'first') {
      throw new NotOffered(
        `${call.task} is parked: start it, which picks it up, rather than order it`,
      )
    }
    if (call.change === 'first') {
      const now = deps.queue()
      if (!now.items.some((one) => one.task === call.task)) {
        throw new NotOffered(`${call.task} is not in the queue the window holds`)
      }
      await deps.tade.changeQueued({
        change: 'order',
        order: orderFirst(now.items, now.events, call.task),
        by,
      })
      return { did: true, rev: after(facts), said: 'goes first among the ready' }
    }
    const change = call.change
    const write = () =>
      deps.tade.changeQueued({
        task: call.task,
        change,
        by,
        ...(call.size ? { size: call.size } : {}),
      })
    if (change === 'start' && deps.startAlone) await deps.startAlone(call.task, write)
    else await write()
    const pickedUp = facts.parked && call.change === 'start'
    return {
      did: true,
      // A pause, and a park lifted by a start, are the choices whose answer is
      // knowable without another fold; for the rest the window answers with
      // what it checked, and the next beat carries what the queue actually
      // decided. Guessing would be a revision nothing confirmed.
      rev: after(
        facts,
        call.change === 'pause' ? { queue: 'paused' } : pickedUp ? { parked: false } : {},
      ),
      said: pickedUp ? `picked up, and ${saidQueued(call.change)}` : saidQueued(call.change),
    }
  })
}

/** Tade's own sentence for each choice. A switch, so a sixth fails to compile. */
function saidQueued(change: QueueCall['change']): string {
  switch (change) {
    case 'pause':
      return 'paused'
    case 'resume':
      return 'back on'
    case 'start':
      return 'starts now, past its project’s limit if it must'
    case 'wait':
      return 'waits again'
    case 'first':
      return 'goes first among the ready'
  }
}

/**
 * Mark a task finished by hand.
 *
 * **The journal is read here, at the act, and that is this verb's whole
 * safety.** A task finishes once per run: two `task_done` lines for one run
 * mean two starts' worth of confusion for everything waiting on it. The latest word
 * is what counts (`finishedTasks`, as `Workbench.markDone` reads it), so a
 * `run_started` after an earlier finish makes this run finishable again. The
 * revision carries `finished`, so a screen drawn before somebody marked it is
 * refused — and this read catches the beat's worth of world a revision cannot.
 *
 * `by` is the device and never `rule`: `rule` is Tade having seen a task's own
 * rule met, and somebody tapping a button is not that.
 */
export function done(deps: ActingDeps, call: DoneCall, from: From): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    const already = await deps.tade.events({
      types: ['task_done', 'run_started', 'gate_settled', 'task_created', 'task_removed'],
      task: call.task,
    })
    if (finishedTasks(already).has(call.task)) {
      if (deps.holdsFinish?.(call.task)) {
        throw new Moved(`${call.task} said it is finished, and is being checked`, after(facts))
      }
      throw new Moved(`${call.task} is already marked finished`, after(facts, { finished: true }))
    }
    await deps.tade.markDone(call.task, {
      by: byOf(from) as Asker,
      ...(call.summary.trim() === '' ? {} : { summary: call.summary }),
    })
    if (deps.holdsFinish?.(call.task)) {
      return { did: true, rev: after(facts), said: 'marked finished, once it is checked' }
    }
    return { did: true, rev: after(facts, { finished: true }), said: 'marked finished' }
  })
}
