import { basename } from 'node:path'
import {
  changeLooks,
  type GateLook,
  LOOK_ASKED_MOST,
  LOOK_POINTS_MOST,
  LOOK_SHOTS_MOST,
  type LookEnd,
  type LookSettled,
} from '@tade/core'
import type { Finished } from './record.ts'
import { type Point, tally } from './verdict.ts'

// What a look says while it goes (`@tade/core`'s `gate-look.ts`): each step
// as it begins, from something that happened and never from a guess at how
// long things take. Pictures so far are files in the run's folder, pictures
// read are the ones the checker opened, and the verdict is being written once
// its answer has begun.
//
// Showing it never decides anything and never stops a look: a step that could
// not be written is kept as `trouble`, for the run to say once it is over.

const GATE = 'done-gate'

/** One look being said. */
export interface Steps {
  say(next: Partial<Pick<GateLook, 'step' | 'count' | 'of' | 'asked' | 'shots'>>): void
  /** The end of it, after every step before. */
  end(how: LookEnd): Promise<void>
  /** Why a step could not be written, or null. */
  trouble(): string | null
}

/** A look that has to wait its turn. */
export function waits(home: string, task: string, now: number): Promise<void> {
  const look: GateLook = {
    gate: GATE,
    run: '',
    at: now,
    since: now,
    step: 'waiting',
    asked: '',
    shots: [],
  }
  return changeLooks(home, task, (looks) => [...unwaited(looks), look])
}

/** The looks without one that only ever waited: the run that takes its turn stands in its place. */
const unwaited = (looks: readonly GateLook[]): GateLook[] =>
  looks.filter((one) => one.run !== '' || one.ended !== undefined)

/** A look beginning now. */
export function begins(home: string, task: string, run: string, now: () => number): Steps {
  const at = now()
  let look: GateLook = { gate: GATE, run, at, since: at, step: 'starting', asked: '', shots: [] }
  let trouble: string | null = null
  const write = () => {
    const mine = look
    return changeLooks(home, task, (looks) => {
      const settled = looks.find((one) => one.run === run)?.settled
      const kept = unwaited(looks).filter((one) => one.run !== run)
      return [...kept, { ...mine, ...(settled ? { settled } : {}) }]
    }).catch((err: unknown) => {
      trouble = `its steps could not be shown: ${err instanceof Error ? err.message : String(err)}`
    })
  }
  void write()
  return {
    say(next) {
      if (look.ended) return
      // A count is of the step it was said with: a new step begins without one.
      const { count, of, ...kept } = look
      const same = next.step === undefined || next.step === look.step
      look = {
        ...kept,
        ...(same && count !== undefined ? { count } : {}),
        ...(same && of !== undefined ? { of } : {}),
        ...next,
        ...(same ? {} : { since: now() }),
        asked: (next.asked ?? look.asked).slice(0, LOOK_ASKED_MOST),
        shots: (next.shots ?? look.shots).slice(0, LOOK_SHOTS_MOST),
      }
      void write()
    },
    end(ended) {
      look = { ...look, ended }
      return write()
    },
    trouble: () => trouble,
  }
}

/** What a finished run comes to, as its look says it. */
export function endOf(run: Finished, points: readonly Point[] | null): LookEnd {
  return {
    at: run.at,
    how: points === null ? 'unable' : run.state === 'failed' ? 'found' : 'nothing',
    says: points === null ? run.summary : tally(points),
    points: (points ?? []).slice(0, LOOK_POINTS_MOST).map((one) => ({
      point: one.point || one.id,
      grade: one.grade,
      evidence: one.evidence,
      shot: one.shot ?? '',
    })),
    ...(run.state === 'failed' ? { decides: run.decides ?? 'person' } : {}),
  }
}

/** End a look that will not go on, with why: one still waiting, or one whose window closed. */
export function letsGo(home: string, task: string, why: string, now: number): Promise<void> {
  return changeLooks(home, task, (looks) => {
    const last = looks.at(-1)
    if (last === undefined || last.ended) return null
    return [
      ...looks.slice(0, -1),
      { ...last, ended: { at: now, how: 'unable', says: why, points: [] } },
    ]
  })
}

/** What was decided about a look, said on it: by its run, or the newest where none is named. */
export function decided(
  home: string,
  task: string,
  run: string | null,
  how: LookSettled,
): Promise<void> {
  return changeLooks(home, task, (looks) => {
    const one = run === null ? looks.at(-1) : looks.find((each) => each.run === run)
    if (one === undefined || one.settled) return null
    return looks.map((each) => (each === one ? { ...each, settled: how } : each))
  })
}

/**
 * What the checker is doing, out of `claude -p --output-format stream-json` as
 * it is printed: each screenshot it opens with its Read tool, and its answer
 * beginning, which is the JSON it was asked for and so starts with a brace or a
 * fence. Anything else it says or prints is passed over.
 */
export function checkerHeard(
  shots: readonly string[],
  on: { read(count: number): void; verdict(): void },
): (piece: string) => void {
  const opened = new Set<string>()
  let held = ''
  let begun = false
  let words = ''
  const line = (one: string) => {
    // A picture it was handed back is a line of megabytes: never parsed.
    if (!one.startsWith('{"type":"assistant"') && !one.startsWith('{"type":"stream_event"')) return
    let said: Said
    try {
      said = JSON.parse(one) as Said
    } catch (err) {
      // Cut by something printed on the other stream: one step not said.
      if (err instanceof SyntaxError) return
      throw err
    }
    for (const block of said.message?.content ?? []) {
      if (block.type !== 'tool_use' || block.name !== 'Read') continue
      const file = basename(String(block.input?.file_path ?? ''))
      if (!shots.includes(file) || opened.has(file)) continue
      opened.add(file)
      on.read(opened.size)
    }
    const event = said.event
    if (event?.type === 'content_block_start') words = ''
    if (begun || event?.delta?.type !== 'text_delta') return
    words += String(event.delta.text ?? '')
    if (/^\s*(\{|```)/.test(words)) {
      begun = true
      on.verdict()
    }
  }
  return (piece) => {
    const parts = (held + piece).split('\n')
    held = parts.pop() ?? ''
    for (const one of parts) line(one)
  }
}

interface Said {
  message?: { content?: { type?: string; name?: string; input?: { file_path?: unknown } }[] }
  event?: { type?: string; delta?: { type?: string; text?: unknown } }
}
