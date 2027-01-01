import type { Finished } from './done.ts'
import type { TadeEvent } from './events.ts'
import type { Workspace } from './model.ts'

// A gate on a finished task: a second look somebody turned on (the done-gate),
// held as part of the task it judges rather than as work of its own.
//
// Running it as a task of its own was the other way, and it is not smaller:
// a second task does nothing to keep the first from counting as finished, so
// what waits on the first starts under a red verdict, which is the thing this
// is for. So the gate writes its standing on the task itself: `gate_checking`
// when it starts a look, `gate_judged` with what it came to, `gate_settled`
// when whoever decides it overrules it or sends it back. While it checks, and
// while its verdict is red and nobody has settled it, the task does **not**
// count as finished: it reads as being checked or as waiting on its verdict, nothing
// waiting on it starts, a `tade_wait` on it is not woken, and no cleanup of
// finished work takes it. `task_done` stays written — the agent did say so —
// and the hold is a fold beside `finishedFrom`, never a line taken back.
//
// A project whose gate is on holds a task from its `task_done` until the gate
// has said something about it (`gated`): the look starts seconds later, and in
// those seconds the queue would otherwise start what waits on it.
//
// **Whose a red is to decide is on the verdict** (`decides`), as the setting
// stood when it was judged: the orchestrator's reads as work to look at and
// makes nothing wait on the person; the person's reads as waiting on them. The
// orchestrator may pass one on (`gate_passed`), never take one back.
//
// **The person's word is the end of it** (`theirs`): a task they mark finished, by
// the tick, the menu or telling its agent, counts as finished from that line,
// whatever a look still going comes to afterwards. The red stays written; it only
// holds nothing. On 1 Jan 2027 Amir told two agents to mark their tasks done, both
// stayed held for his own machine's second opinion, and nothing said so.
//
// It can only ever hold: nothing a gate writes finishes, approves or unholds
// anything, a verdict that is not red holds nothing, and every hold that waits
// on a look ends at its `until`, so a gate that never looks holds nothing for long.
//
// Pure: lines in, standings out, `now` handed in.

/** The lines the fold reads: the gate's own, what clears one, and what begins one in a gated project. */
export const GATE_READS = [
  'gate_checking',
  'gate_judged',
  'gate_passed',
  'gate_settled',
  'task_done',
  'run_started',
  'task_created',
  'task_removed',
] as const

/** How long a finished task in a gated project waits for its gate's first word before it counts as finished anyway. */
export const GATE_PENDING_MS = 10 * 60_000

/** Where one task stands with a gate, while it holds it. */
export interface GateStanding {
  /** The gate, by its extension's name: `done-gate`. */
  gate: string
  /** The run it is about, as the gate names it; empty while it has not looked yet. */
  run: string
  /**
   * `reopened`: sent back, or its agent started again on it after a look —
   * not finished until it says so again, whatever its older `task_done` says.
   * `theirs`: the person marked it finished, so it holds nothing and no later
   * verdict does either, until it is sent back or started again.
   */
  kind: 'checking' | 'red' | 'reopened' | 'theirs'
  /** When it began standing so. */
  at: number
  /** For `checking`: when a look that never ended stops holding; null for a verdict. */
  until: number | null
  /** For `checking`, why it looks; for `red`, what it found, as a tally. */
  says: string
  /** For `red`: each point that wants somebody, a short line each. */
  points: readonly string[]
  /** For `red`: where its shots and whole verdict are, outside the task's folder. */
  shots: string | null
  /** For `red`: who settles it. A line that does not say is the person's, as every one was before it could. */
  decides?: 'orchestrator' | 'person'
}

/** Which gate looks at each project's finished tasks, by project; absent is none. */
export type Gated = (project: string) => string | null

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const timeOf = (event: TadeEvent): number => {
  const at = Date.parse(event.ts)
  return Number.isFinite(at) ? at : 0
}

/** Whose word a line carries: the person's own, at their window or a device they paired. */
export const isTheirs = (by: unknown): boolean =>
  by === 'you' || (typeof by === 'string' && by.startsWith('device '))

/**
 * Whether a line is the person finishing the task: a `task_done` of theirs, or their agent's
 * carrying words of theirs Tade checked they said (`person`, `done-once.ts`). Never an agent's
 * own word, a rule's or the orchestrator's.
 */
export function finishedByThem(event: TadeEvent): boolean {
  if (event.type !== 'task_done') return false
  return isTheirs(event.detail.by) || text(event.detail.person) !== ''
}

/** Take one line in. A line it does not read changes nothing, so anything may be handed to it. */
export function gateStep(
  gates: Map<string, GateStanding>,
  event: TadeEvent,
  gated: Gated = () => null,
): void {
  const task = event.task
  if (!task) return
  const stood = gates.get(task)
  if (finishedByThem(event)) {
    gates.set(task, {
      gate: stood?.gate ?? 'a gate',
      run: stood?.run ?? '',
      kind: 'theirs',
      at: timeOf(event),
      until: null,
      says: '',
      points: [],
      shots: null,
    })
    return
  }
  if (stood?.kind === 'theirs') {
    // Started on new work, what it says next is checked like any other. Opened again only to be
    // told or answered something (`reopenAgent`), it stays as finished as they said it is.
    const again = event.type === 'run_started' && event.detail.told === true
    const back = event.type === 'gate_settled' && event.detail.how === 'sent back'
    if (again || event.type === 'task_created' || event.type === 'task_removed') gates.delete(task)
    if (!back) return
  }
  switch (event.type) {
    case 'task_done': {
      // Finished again: whatever sent it back is answered.
      if (gates.get(task)?.kind === 'reopened') gates.delete(task)
      const gate = gated(task.split('/')[0] ?? '')
      if (!gate) return
      const at = timeOf(event)
      gates.set(task, {
        gate,
        run: '',
        kind: 'checking',
        at,
        until: at + GATE_PENDING_MS,
        says: 'waiting for it to look',
        points: [],
        shots: null,
      })
      return
    }
    case 'gate_checking': {
      const until = Number(event.detail.until)
      gates.set(task, {
        gate: text(event.detail.gate) || 'a gate',
        run: text(event.detail.run),
        kind: 'checking',
        at: timeOf(event),
        until: Number.isFinite(until) ? until : null,
        says: text(event.detail.why),
        points: [],
        shots: null,
      })
      return
    }
    case 'gate_judged': {
      // Only red holds: nothing found, a look that could not see or work that
      // was not looked at is no reason to keep work from counting as finished.
      if (event.detail.state !== 'failed') {
        gates.delete(task)
        return
      }
      gates.set(task, {
        gate: text(event.detail.gate) || 'a gate',
        run: text(event.detail.run),
        kind: 'red',
        at: timeOf(event),
        until: null,
        says: text(event.detail.summary),
        points: Array.isArray(event.detail.points) ? event.detail.points.map(text) : [],
        shots: text(event.detail.shots) || null,
        decides: event.detail.decides === 'orchestrator' ? 'orchestrator' : 'person',
      })
      return
    }
    // The orchestrator's, passed on: the same red, now the person's to settle.
    case 'gate_passed': {
      const was = gates.get(task)
      if (was?.kind === 'red') gates.set(task, { ...was, decides: 'person' })
      return
    }
    // Overruled, it counts as finished again. Sent back, or its agent started
    // again after a look, it is work again until it finishes again.
    case 'gate_settled':
    case 'run_started': {
      const was = gates.get(task)
      if (!was) return
      // Brought back by Tade itself after a crash or a restart: nobody sent it
      // back to work, and read as that it would be held for ever.
      if (event.type === 'run_started' && event.detail.back === true) return
      // Nor did anybody where it was told nothing and no gate has looked: a
      // relaunch, as every restart was written before it said `back`.
      if (event.type === 'run_started' && was.run === '' && event.detail.told !== true) return
      // Its time ran out before this: it had finished, and no gate held it any more.
      if (event.type === 'run_started' && !gateHolds(was, timeOf(event))) {
        gates.delete(task)
        return
      }
      if (event.type === 'gate_settled' && event.detail.how !== 'sent back') {
        gates.delete(task)
        return
      }
      gates.set(task, { ...was, kind: 'reopened', at: timeOf(event), until: null, points: [] })
      return
    }
    case 'task_created':
    case 'task_removed':
      gates.delete(task)
      return
    default:
      return
  }
}

/** Every task a gate stands on, out of the journal's lines. */
export function gatesFrom(
  events: readonly TadeEvent[],
  gated: Gated = () => null,
): Map<string, GateStanding> {
  const gates = new Map<string, GateStanding>()
  for (const event of events) gateStep(gates, event, gated)
  return gates
}

/** Whether a standing holds the task from counting as finished now. */
export function gateHolds(one: GateStanding | undefined, now: number): boolean {
  if (!one || one.kind === 'theirs') return false
  if (one.kind === 'red' || one.kind === 'reopened') return true
  return one.until === null || now < one.until
}

/**
 * The finished tasks, less those a gate holds now: what the queue, the marks,
 * `tade status` and every cleanup read as finished. The raw map is still what
 * decides whether a done rule has been met, so a held task is never finished
 * a second time.
 */
export function heldFinished<T>(
  finished: ReadonlyMap<string, T>,
  gates: ReadonlyMap<string, GateStanding>,
  now: number,
): ReadonlyMap<string, T> {
  // The same map where nothing holds, which is nearly always: it is read every frame.
  const held = [...gates].filter(([task, one]) => finished.has(task) && gateHolds(one, now))
  if (held.length === 0) return finished
  const out = new Map(finished)
  for (const [task] of held) out.delete(task)
  return out
}

const READS: ReadonlySet<string> = new Set(GATE_READS)
/** The lines that end or begin a task's work, which a hold that had already ended says nothing about. */
const MOVES_ON: ReadonlySet<string> = new Set([
  'task_done',
  'run_started',
  'task_created',
  'task_removed',
])

/**
 * The same lines with every `task_done` where its gate let go of it, which is
 * when the work finished for anybody reading it: one still held is left out
 * (`held` names it), one sent back never was, and one let go is at the line
 * that let it go, with that line's number and time. What a thread, the to-do
 * list, the briefing and the cleanups fold, so none says finished of work
 * that is being checked. A reader that was not handed the gate's own lines
 * (`GATE_READS`) gets its lines back as they are.
 *
 * `gated` is the gates as they are **now**, and the lines may be older than the
 * gate: a finish no gate ever spoke of stays where it is once its time ran out
 * or its task went. Dropped there, every finish from before the done-gate came
 * on by default was missing at the next start, and the documents decided about
 * since stood in the Inbox again (1 Jan 2027).
 *
 * A finish let go later keeps when its agent said it (`detail.said_at`), which
 * is what a decision about its document is compared with.
 */
export function afterGates(
  events: readonly TadeEvent[],
  now: number,
  gated: Gated = () => null,
): { events: TadeEvent[]; held: Set<string> } {
  const gates = new Map<string, GateStanding>()
  const out: (TadeEvent | null)[] = []
  /** Where each task's finish is among the lines, and each one held, with where it was. */
  const said = new Map<string, number>()
  const held = new Map<string, { done: TadeEvent; at: number }>()
  for (const event of events) {
    const at = out.push(event) - 1
    const { task } = event
    if (!task || !READS.has(event.type)) continue
    const waits = held.get(task)
    if (waits && MOVES_ON.has(event.type)) {
      const stood = gates.get(task)
      const went = event.type === 'task_removed' || event.type === 'task_created'
      if (!gateHolds(stood, timeOf(event)) || (went && stood?.run === '')) {
        out[waits.at] = waits.done
        held.delete(task)
        said.set(task, waits.at)
      }
    }
    gateStep(gates, event, gated)
    const stands = gates.get(task)
    if (event.type === 'task_done') {
      held.delete(task)
      said.set(task, at)
    }
    if (stands && stands.kind !== 'reopened' && stands.kind !== 'theirs') {
      const was = said.get(task)
      const done = was === undefined ? null : out[was]
      if (was === undefined || !done) continue
      held.set(task, { done, at: was })
      out[was] = null
      said.delete(task)
    } else if (
      stands?.kind === 'reopened' ||
      event.type === 'task_created' ||
      event.type === 'task_removed'
    ) {
      held.delete(task)
      said.delete(task)
    } else if (event.type === 'run_started' && event.detail.back !== true) said.delete(task)
    else {
      const kept = held.get(task)
      if (!kept) continue
      held.delete(task)
      said.set(task, out.push(letGoAt(kept.done, event)) - 1)
    }
  }
  const still = new Set<string>()
  for (const [task, { done, at }] of held) {
    if (gateHolds(gates.get(task), now)) still.add(task)
    // Its look never ended: it finished when it said so.
    else out[at] = done
  }
  return { events: out.filter((one) => one !== null), held: still }
}

/** A held finish as it reads once `by` let it go: at that line, with when its agent said it kept. */
export function letGoAt(done: TadeEvent, by: Pick<TadeEvent, 'seq' | 'ts'>): TadeEvent {
  return { ...done, seq: by.seq, ts: by.ts, detail: { ...done.detail, said_at: done.ts } }
}

/** What a task reads as while a gate holds it, in a few words for its row. */
export function gateSays(one: GateStanding): string {
  if (one.kind === 'reopened') return `sent back on the ${one.gate}’s points`
  if (one.kind === 'checking') return `checking · ${one.gate}${one.says ? `: ${one.says}` : ''}`
  if (one.kind === 'theirs') return 'finished'
  const next = one.decides === 'orchestrator' ? 'Tade decides' : 'overrule it or send it back'
  return `held · ${one.gate}: ${one.says || 'it found something'} · ${next}`
}

/** Whether a row's reason is a gate's own (`gateSays`), which no surface may hide under `idle`. */
export const gateSaid = (reason: string): boolean => /^(held|checking) · /.test(reason)

/** Who can clear a hold, and how, in a sentence for the agent that asked. */
export function clearsSays(one: GateStanding): string {
  const person =
    'the person, by marking it finished or telling you to (then call tade_done again), which wins over the gate at once'
  if (one.kind === 'checking') return `It ends with its verdict, or is cleared by ${person}.`
  if (one.kind === 'reopened')
    return `Mend what it was sent back for and call tade_done again; or ${person}.`
  return one.decides === 'orchestrator'
    ? `The orchestrator decides it (it is told), or ${person}. You cannot clear it yourself.`
    : `It is cleared by ${person}. Neither you nor the orchestrator can clear it alone.`
}

/**
 * The tasks as status saw them, with what a gate holds said on each: being
 * checked reads `working` (something is at work on it), a red verdict of the
 * person's reads `blocked` (it waits on them) and one of the orchestrator's
 * `review` (work to look at, which waits on nobody's Inbox), each with the
 * gate's words as its reason.
 * Like a lane nobody can hear (`unheard`), it is what the look could not see
 * and the journal can; a merge, which nothing takes back, and a park are left
 * as they are.
 */
export function withGates(
  ws: Workspace,
  gates: ReadonlyMap<string, GateStanding>,
  now: number,
): Workspace {
  if (gates.size === 0) return ws
  return {
    ...ws,
    projects: ws.projects.map((project) => ({
      ...project,
      tasks: project.tasks.map((task) => {
        const one = gates.get(task.id)
        if (!one || one.kind === 'reopened' || !gateHolds(one, now)) return task
        if (task.state === 'merged' || task.state === 'parked' || task.state === 'working') {
          return task
        }
        return {
          ...task,
          state:
            one.kind === 'checking'
              ? ('working' as const)
              : one.decides === 'orchestrator'
                ? ('review' as const)
                : ('blocked' as const),
          reason: gateSays(one),
        }
      }),
    })),
  }
}

/** What a gate's verdict reads as in its task's thread: the tally, a short line per point, and where the shots are. */
export function judgedSays(event: TadeEvent): string {
  const gate = text(event.detail.gate) || 'a gate'
  const summary = text(event.detail.summary) || 'its verdict'
  const points = Array.isArray(event.detail.points) ? event.detail.points.map(text) : []
  const shots = text(event.detail.shots)
  return [
    `The ${gate} found ${summary}.`,
    ...points.map((one) => `- ${one}`),
    ...(shots ? [`Shots: ${shots}`] : []),
  ].join('\n')
}

/** How a red verdict was settled, and who decided it, in a sentence. */
export function settledSays(event: TadeEvent): string {
  const gate = text(event.detail.gate) || 'a gate'
  // A line from before it was written down says nobody, never a guess.
  const who =
    event.detail.decided === 'person'
      ? 'The person '
      : event.detail.decided === 'orchestrator'
        ? 'The orchestrator '
        : ''
  const did =
    event.detail.how === 'sent back'
      ? `${who || 'It was '}sent ${who ? 'it ' : ''}back on the ${gate}’s points`
      : who
        ? `${who}overruled the ${gate}’s verdict`
        : `The ${gate}’s verdict was overruled`
  const said = text(event.detail.said)
  const looked = text(event.detail.looked)
  return `${did}${said ? `: ${said}` : ''}${looked ? ` (looked at ${looked})` : ''}`
}

/** The newest verdict line a gate wrote on a task, out of its lines, or null. */
export function lastJudged(events: readonly TadeEvent[], task: string): TadeEvent | null {
  return events.findLast((one) => one.type === 'gate_judged' && one.task === task) ?? null
}

/** Finished as `Finished` says it: the type `heldFinished` is mostly handed. */
export type { Finished }
