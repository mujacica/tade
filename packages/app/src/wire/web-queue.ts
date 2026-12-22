import { type Asker, inWrittenOrder, type Schedule, type TadeEvent, wholeQueue } from '@tade/core'
import { slugify } from '@tade/voice-core'
import {
  type AddCall,
  byOf,
  type ClockCall,
  clockRev,
  type From,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type PlaceCall,
  projectRev,
  type QueuesCall,
  queueRev,
  type WebActing,
} from '@tade/web'
import { type ActingDeps, after, onTask } from './web-acting.ts'
import { onProject } from './web-lifecycle.ts'

// The window's end of what the Desk's project screen and Queue press: work put
// in a queue and moved in one, a whole queue paused, a schedule paused.
//
// **Each one goes through the door the keyboard goes through** — `createTask`
// with a start condition, `changeQueued`, `changeSchedule` — and adds only what
// a request from away needs on top: the re-check, the provenance and a sentence.
//
// | verb | read at the act, past the screen's own revision |
// |---|---|
// | `place` | the queue the window holds: the piece is still where the screen had it, and what it goes before is still there |
// | `add` | the config still has the project, and the journal has no work this very press made (`asked`) |
// | `queues` | the journal's own count of times the whole queue was paused or resumed |
// | `clock` | the schedule as kept, read and written with nothing awaited between |
//
// **`add`, `place` and `queues` one at a time per project** (`busy`): two of
// the same press arriving together would both pass a read made before either wrote.

/** The four verbs this file carries out, as `WebActing` declares them. */
export type QueueActing = Pick<WebActing, 'place' | 'add' | 'queues' | 'clock'>

/** The workbench doors these need past the ones every verb has. */
export interface QueueDoors {
  createTask(req: {
    project: string
    slug: string
    intent: string
    by: string
    asked: string
    start: { after: []; prompt: string; touches: [] }
    needs?: readonly string[]
  }): Promise<{ id: string }>
  schedules(): readonly (Schedule & { paused: boolean; turned?: { times: number } })[]
  changeSchedule(req: { id: string; change: 'pause' | 'resume'; by: string }): Promise<unknown>
}

/** How many names past the first are tried before a press is told every one is taken. */
const NAMES = 100

export function queueActing(deps: ActingDeps & { work: QueueDoors }): QueueActing {
  const busy = new Set<string>()
  const alone = <T>(project: string, rev: () => string, work: () => Promise<T>): Promise<T> => {
    if (busy.has(project)) {
      return Promise.reject(new Moved(`${project} is being changed by another request`, rev()))
    }
    busy.add(project)
    return work().finally(() => busy.delete(project))
  }
  return {
    place: (call, from) =>
      onTask(deps, call, (facts) =>
        alone(
          projectIn(call.task),
          () => after(facts),
          () => place(deps, call, from, facts),
        ),
      ),
    add: (call, from) =>
      onProject(deps, call, (facts) =>
        alone(
          call.project,
          () => projectRev(facts),
          () => add(deps, call, from, projectRev(facts)),
        ),
      ),
    queues: (call, from) =>
      alone(
        call.project,
        () => call.was,
        () => queues(deps, call, from),
      ),
    clock: (call, from) => clock(deps, call, from),
  }
}

const projectIn = (task: string): string => task.slice(0, Math.max(0, task.indexOf('/')))

type Facts = Parameters<typeof after>[0]

/**
 * Move one piece in its project's queue, by writing the order the keyboard's
 * own `order` writes. The list is the window's, so a device can name two pieces
 * and can never send an order of work in a project it did not name.
 */
async function place(
  deps: ActingDeps,
  call: PlaceCall,
  from: From,
  facts: Facts,
): Promise<Outcome> {
  if (facts.queue === '') throw new NotOffered(`${call.task} is not queued work`)
  // An order is among what is ready, and parked work is not (`queued`'s rule for `first`).
  if (facts.parked) throw new NotOffered(`${call.task} is parked: put it back in the queue first`)
  const held = deps.queue()
  const all = inWrittenOrder(held.items, held.events)
  const project = projectIn(call.task)
  const mine = all.filter((one) => one.project === project).map((one) => one.task)
  if (mine[call.from] !== call.task) {
    throw new Moved(`${call.task} is not where it was in ${project}’s queue`, after(facts))
  }
  if (call.before !== '' && !mine.includes(call.before)) {
    throw new Moved(`${call.before} is not in ${project}’s queue any more`, after(facts))
  }
  const rest = mine.filter((one) => one !== call.task)
  const at = call.before === '' ? rest.length : rest.indexOf(call.before)
  const next = [...rest.slice(0, at), call.task, ...rest.slice(at)]
  if (next.every((one, i) => one === mine[i])) {
    return { did: false, rev: after(facts), said: 'is already there' }
  }
  // Every other project's work keeps the place it had, and this one's is put
  // back into the places it had between them, in its new order.
  let i = 0
  const order = all.map((one) => (one.project === project ? (next[i++] as string) : one.task))
  await deps.tade.changeQueued({ change: 'order', order, by: byOf(from) as Asker })
  return { did: true, rev: after(facts), said: `is number ${at + 1} in ${project}’s queue` }
}

/**
 * Put work in a project's queue. What it is called comes from its words, as an
 * agent started at the keyboard is named: the first such name nothing has used.
 */
async function add(
  deps: ActingDeps & { work: QueueDoors },
  call: AddCall,
  from: From,
  rev: string,
): Promise<Outcome> {
  if (!Object.hasOwn(deps.config().projects, call.project)) {
    throw new Moved(`${call.project} is closed`, rev)
  }
  // **The journal, read here, is this verb's whole safety**: the same press
  // sent again — its receipt gone, the window opened again — finds the work it
  // made, and answers with that instead of making a second.
  const created = await deps.tade.events({ types: ['task_created'] })
  const before = created.find(
    (line) => line.detail.asked === call.asked && line.detail.by === byOf(from),
  )
  if (before?.task) return { did: false, rev, said: `is in the queue already, as ${before.task}` }
  const used = new Set(created.map((line) => line.task))
  const stem = slugify(call.words) || 'work'
  for (let n = 1; n <= NAMES; n++) {
    const slug = n === 1 ? stem : `${stem}-${n}`
    if (used.has(`${call.project}/${slug}`)) continue
    try {
      const made = await deps.work.createTask({
        project: call.project,
        slug,
        intent: call.words,
        by: byOf(from),
        asked: call.asked,
        // What its agent is told is the person's words and nothing beside them.
        start: { after: [], prompt: call.words, touches: [] },
        // And where it may run: a machine with these labels, by the queue's rule.
        ...(call.needs?.length ? { needs: call.needs } : {}),
      })
      return { did: true, rev, said: `is in the queue, as ${made.id}` }
    } catch (err) {
      // A name another machine used, or a branch of that name: the next one.
      if (/already exists|used before|was used/.test(String(err))) continue
      throw err
    }
  }
  throw new NotOffered(`every name like ${stem} is taken in ${call.project}`)
}

/** Pause a project's whole queue, or run it again, if it is as the screen had it. */
async function queues(deps: ActingDeps, call: QueuesCall, from: From): Promise<Outcome> {
  if (!Object.hasOwn(deps.config().projects, call.project)) {
    throw new NotThere(`there is no project here called ${call.project}`)
  }
  const now = standing(await deps.tade.events({ types: ['queue_changed'] }), call.project)
  if (queueRev(now) !== call.was) {
    throw new Moved(
      `${call.project}’s queue was ${now.paused ? 'paused' : 'resumed'} since that screen was drawn`,
      queueRev(now),
    )
  }
  if (now.paused === (call.change === 'pause')) {
    return { did: false, rev: queueRev(now), said: now.paused ? 'is paused already' : 'is running' }
  }
  await deps.tade.changeQueued({
    project: call.project,
    change: call.change,
    by: byOf(from) as Asker,
  })
  return {
    did: true,
    rev: queueRev({ paused: call.change === 'pause', changes: now.changes + 1 }),
    said:
      call.change === 'pause'
        ? 'is paused: nothing new starts by itself, and whoever is working keeps working'
        : 'runs again',
  }
}

function standing(events: readonly TadeEvent[], project: string) {
  const whole = wholeQueue(events, project)
  return { paused: whole.paused !== null, changes: whole.changes }
}

/** Pause one schedule or watch, or turn it back on: the window's own press on its row. */
async function clock(
  deps: ActingDeps & { work: QueueDoors },
  call: ClockCall,
  from: From,
): Promise<Outcome> {
  const one = deps.work.schedules().find((each) => each.id === call.clock)
  // One in another project is no schedule of the one this names.
  if (one === undefined || one.project !== call.project) {
    throw new NotThere(`${call.project} has no schedule called ${call.clock}`)
  }
  const now = { paused: one.paused, times: one.turned?.times ?? 0 }
  if (clockRev(now) !== call.was) {
    throw new Moved(
      `${one.name} was ${one.paused ? 'paused' : 'turned back on'} since that screen was drawn`,
      clockRev(now),
    )
  }
  const paused = call.change === 'pause'
  if (one.paused === paused) {
    return { did: false, rev: clockRev(now), said: paused ? 'is paused already' : 'is on already' }
  }
  await deps.work.changeSchedule({ id: one.id, change: call.change, by: byOf(from) })
  return {
    did: true,
    rev: clockRev({ paused, times: now.times + 1 }),
    said: paused ? 'is paused' : 'is back on',
  }
}
