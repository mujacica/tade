import { took } from './call-fold.ts'
import type { GateStanding } from './gate.ts'

// What a gate is doing on a task right now, step by step, and what each of its
// looks came to: the facts a person is shown in the agent being checked.
//
// **The journal stays the truth of a look's start and end** (`gate.ts`), and is
// what holds a task. The steps are not in it: a look takes dozens of pictures
// and reads each, and a line for every one would crowd out what the journal is
// read for. They are in one small file a task, `looks.json`, beside the folders
// its runs keep their evidence in. Written by the gate, read by every surface;
// deleting it loses what was shown and nothing that decides anything.
//
// **A step is only ever one that happened.** A count is files on the disk or
// pictures opened, a total is said only where it is known, and nothing here is
// a share of anything.
//
// **A look lost to a restart says so.** The file names the process that looks
// (`pid`); once that is gone the look is `lost` to every reader, whatever step
// it had got to, until the gate begins again or lets it go.
//
// The words are here once, so the window, Away and the apps say the same.
//
// Pure: text in, looks and words out. The file is `gate-looks.ts`'s.

/** What a look is doing. `building` is a phone app's build; `design` is the design detector. */
export const LOOK_STEPS = [
  'waiting',
  'starting',
  'building',
  'pictures',
  'design',
  'reading',
  'verdict',
] as const
export type LookStep = (typeof LOOK_STEPS)[number]

/** The looks one task keeps, newest last. */
export const LOOKS_MOST = 20
/** The pictures one look names. */
export const LOOK_SHOTS_MOST = 60
/** The points one look carries. */
export const LOOK_POINTS_MOST = 12
/** The characters of what was asked that a look carries. */
export const LOOK_ASKED_MOST = 4_000

/** One thing that was asked, and what the look made of it. */
export interface LookPoint {
  point: string
  /** `done`, `not done`, `looks wrong` or `can't tell`. */
  grade: string
  evidence: string
  /** The picture it is about, by its file name; empty for none. */
  shot: string
}

/** What was decided about a look. */
export const LOOK_SETTLED = ['overruled', 'sent back', 'finished'] as const
export type LookSettled = (typeof LOOK_SETTLED)[number]

/** How a look ended. */
export interface LookEnd {
  at: number
  /** `nothing`: it found nothing wrong. `found`: a red verdict. `unable`: it could not look. */
  how: 'nothing' | 'found' | 'unable'
  /** The tally of its points, or why it could not look. */
  says: string
  points: readonly LookPoint[]
  /** Whose a red is to decide. */
  decides?: 'orchestrator' | 'person'
}

/** One look of a gate at one finish of a task. */
export interface GateLook {
  gate: string
  /** The run, as the gate names it; empty while it waits its turn. */
  run: string
  /** When it was asked for: where in the conversation it stands. */
  at: number
  /** When the step it is on began. */
  since: number
  step: LookStep
  /** How many pictures there are (`pictures`), or have been opened (`reading`); absent for none yet. */
  count?: number
  /** Of how many, only where that is known. */
  of?: number
  /** What it was asked to check against, in the person's words. */
  asked: string
  /** The pictures so far, by file name. */
  shots: readonly string[]
  ended?: LookEnd
  /** What was decided since. `finished` is the person marking the task finished, which a look going on no longer holds. */
  settled?: LookSettled
  /** The process that looked is gone and it never ended. Said by the reader, never written. */
  lost?: true
}

/** A picture's file name: one name, no folder, and a picture. */
export const isShotName = (file: string): boolean =>
  /^[\w][\w .@()-]{0,150}\.(png|jpe?g|webp)$/i.test(file) && !file.includes('..')

const text = (value: unknown, most: number): string =>
  typeof value === 'string' ? value.slice(0, most) : ''
const whole = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null

function endIn(raw: unknown): LookEnd | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const one = raw as Record<string, unknown>
  const at = whole(one.at)
  const how = one.how
  if (at === null || (how !== 'nothing' && how !== 'found' && how !== 'unable')) return undefined
  const points = (Array.isArray(one.points) ? one.points : []).slice(0, LOOK_POINTS_MOST)
  return {
    at,
    how,
    says: text(one.says, 400),
    points: points.flatMap((each: unknown) => {
      if (!each || typeof each !== 'object') return []
      const it = each as Record<string, unknown>
      return [
        {
          point: text(it.point, 400),
          grade: text(it.grade, 20),
          evidence: text(it.evidence, 600),
          shot: isShotName(text(it.shot, 200)) ? text(it.shot, 200) : '',
        },
      ]
    }),
    ...(one.decides === 'orchestrator' || one.decides === 'person' ? { decides: one.decides } : {}),
  }
}

/**
 * The looks a file says, oldest first. What is no look is left out, and a file
 * that does not read says none: these are only ever shown. `alive` is whether a
 * process is still there, which is what tells a look going on from a lost one.
 */
export function looksIn(raw: string, alive: (pid: number) => boolean): GateLook[] {
  let read: unknown
  try {
    read = JSON.parse(raw)
  } catch (err) {
    if (err instanceof SyntaxError) return []
    throw err
  }
  const list = (read as { looks?: unknown } | null)?.looks
  if (!Array.isArray(list)) return []
  return list.slice(-LOOKS_MOST).flatMap((each: unknown) => {
    if (!each || typeof each !== 'object') return []
    const one = each as Record<string, unknown>
    const at = whole(one.at)
    const step = LOOK_STEPS.find((known) => known === one.step)
    if (at === null || step === undefined || typeof one.gate !== 'string') return []
    const ended = endIn(one.ended)
    const settled = LOOK_SETTLED.find((known) => known === one.settled)
    const count = whole(one.count)
    const of = whole(one.of)
    const pid = whole(one.pid)
    return [
      {
        gate: one.gate.slice(0, 60),
        run: text(one.run, 80),
        at,
        since: whole(one.since) ?? at,
        step,
        ...(count ? { count } : {}),
        ...(of ? { of } : {}),
        asked: text(one.asked, LOOK_ASKED_MOST),
        shots: (Array.isArray(one.shots) ? one.shots : [])
          .filter((file): file is string => typeof file === 'string' && isShotName(file))
          .slice(0, LOOK_SHOTS_MOST),
        ...(ended ? { ended } : {}),
        ...(settled ? { settled } : {}),
        ...(!ended && (pid === null || !alive(pid)) ? { lost: true as const } : {}),
      },
    ]
  })
}

/** Whether a look is going on. */
export const looking = (one: GateLook): boolean => one.ended === undefined && one.lost !== true

/** What a step is called, with no count: what a row has room for. */
const STEPS: Readonly<Record<LookStep, string>> = {
  waiting: 'waiting its turn',
  starting: 'starting',
  building: 'building the app',
  pictures: 'taking pictures',
  design: 'checking the design',
  reading: 'reading pictures',
  verdict: 'writing its verdict',
}

/** The step alone. A look with no picture to read is judging without one, and says so. */
function stepWord(one: GateLook): string {
  return one.step === 'reading' && one.shots.length === 0 ? 'judging, no pictures' : STEPS[one.step]
}

/** The step with what is known of how far it is: `taking pictures, 6 so far`, `reading pictures, 3 of 12`. */
export function lookStep(one: GateLook): string {
  const said = stepWord(one)
  if (!one.count) return said
  return one.of ? `${said}, ${one.count} of ${one.of}` : `${said}, ${one.count} so far`
}

const named = (gate: string): string => gate.charAt(0).toUpperCase() + gate.slice(1)

/** Who decides a red, or what was decided, in a few words. */
function decidedSays(one: GateLook): string {
  if (one.settled === 'overruled') return 'overruled'
  if (one.settled === 'sent back') return 'sent back to the agent'
  if (one.settled === 'finished') return 'you marked it finished'
  return one.ended?.decides === 'orchestrator' ? 'Tade decides' : 'you decide'
}

/** The first line of a look: what it is doing, or what it came to. One sentence, no time in it. */
export function lookHead(one: GateLook): string {
  const gate = named(one.gate)
  if (one.ended) {
    const { how, says } = one.ended
    if (how === 'found') return `${gate} found something: ${says} · ${decidedSays(one)}`
    if (how === 'unable') return `${gate} could not look: ${says}`
    return `${gate} found nothing wrong${says ? ` · ${says}` : ''}`
  }
  if (one.lost) return `${gate} was stopped when Tade closed, before its verdict`
  return `${gate} is checking this work`
}

/**
 * How a look is marked. `clear` is only for one that found every point done: one
 * that could not tell is `none`, because nothing found is not an approval.
 */
export function lookMark(one: GateLook): 'going' | 'clear' | 'found' | 'none' {
  if (looking(one)) return 'going'
  if (one.ended?.how === 'found') return 'found'
  const points = one.ended?.how === 'nothing' ? one.ended.points : []
  return points.length > 0 && points.every((point) => point.grade === 'done') ? 'clear' : 'none'
}

/** Under a look going on: its step and how long it has run. Empty once it ended. */
export function lookNow(one: GateLook, now: number): string {
  return looking(one) ? `${lookStep(one)} · ${took(now - one.at)}` : ''
}

/** What a look going on means for the task; empty once it ended, or where the person finished it anyway. */
export const lookHolds = (one: GateLook): string =>
  looking(one) && one.settled !== 'finished' ? 'This task counts as finished once it answers.' : ''

/**
 * What a task's row says while a gate holds it, longest first: a row takes the
 * first that fits whole, so none is ever cut. Null where a gate holds nothing.
 */
export function gateRow(
  stands: GateStanding | undefined,
  look: GateLook | undefined,
): readonly string[] | null {
  // Sent back, its row is its agent's own again (`withGates`).
  if (!stands || stands.kind === 'theirs' || stands.kind === 'reopened') return null
  if (stands.kind === 'red') {
    const who = stands.decides === 'orchestrator' ? 'Tade decides' : 'you decide'
    return [`${stands.gate} · ${who}`, who]
  }
  const mine = look && look.ended === undefined ? look : undefined
  const step = mine?.lost ? 'stopped' : mine ? stepWord(mine) : 'checking'
  return [`${stands.gate} · ${step}`, step]
}
