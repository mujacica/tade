import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui/dist/utils.js'
import {
  type GateLook,
  lookHead,
  lookHolds,
  looking,
  lookMark,
  lookNow,
  printable,
  readLooksAt,
} from '@tade/core'
import type { Entry, Paint, Screen } from './draw.ts'

// A gate's look at this agent's work, in its lane: one message where the turn
// that finished the work ended. It is redrawn in place while it goes on and is
// one line once it ended, in the same place whatever is said after it.
//
// Read from `looks.json` (`@tade/core`'s `gate-looks.ts`), which the window
// writes: the lane is a process of its own, and the looks are no part of its
// agent's conversation, which is never told them here.

/** A look as the conversation has it. */
export interface LookEntry {
  kind: 'look'
  look: GateLook
  /** The folder its runs are in, as a person says it. */
  folder: string
}

/**
 * Where a look stands among the entries without looks: after the turn it began
 * in, before the turn begun after it, and at the end while neither is so. Null
 * for one from before what is here.
 */
function placeOf(entries: readonly Entry[], thinking: number | null, at: number): number | null {
  let before: number | null = null
  for (const [i, entry] of entries.entries()) {
    if (entry.kind !== 'turn') continue
    // It ended after the look began: the turn it began in, or one begun since.
    if (entry.at >= at) return entry.at - entry.ms <= at ? i + 1 : before
    before = i + 1
  }
  if (thinking !== null && thinking > at) return before
  return entries.length
}

const over = (look: GateLook) => `${look.at} ${look.ended?.at} ${look.settled} ${look.lost}`

/**
 * The looks put where they stand. `again` is true where what is printed for good
 * changed — a look that ended after its line had scrolled away, or came to stand
 * among lines already printed — so the whole is printed anew. A step alone never is.
 */
export function withLooks(
  screen: Screen,
  looks: readonly GateLook[],
  folder: string,
): { screen: Screen; again: boolean } {
  const was = screen.entries
  if (looks.length === 0 && !was.some((entry) => entry.kind === 'look')) {
    return { screen, again: false }
  }
  const plain = was.filter((entry) => entry.kind !== 'look')
  const at = new Map<number, LookEntry[]>()
  for (const look of looks) {
    const place = placeOf(plain, screen.thinking, look.at)
    if (place !== null) at.set(place, [...(at.get(place) ?? []), { kind: 'look', look, folder }])
  }
  const entries = [...(at.get(0) ?? [])] as Entry[]
  for (const [i, entry] of plain.entries()) entries.push(entry, ...(at.get(i + 1) ?? []))
  const same = (one: Entry | undefined, two: Entry | undefined) =>
    one?.kind === 'look' && two?.kind === 'look' ? over(one.look) === over(two.look) : one === two
  let again = false
  for (let i = 0; i < screen.printed && !again; i++) again = !same(was[i], entries[i])
  return { screen: { ...screen, entries }, again }
}

/** Whether a look on screen is going on, and so is drawn again in place. */
export const lookMoves = (entry: Entry): boolean => entry.kind === 'look' && looking(entry.look)

/** One look's lines; `turning` is the mark of work going on. */
export function lookLines(
  { look, folder }: LookEntry,
  width: number,
  paint: Paint,
  now: number,
  expanded: boolean,
  turning: string,
): string[] {
  const inner = Math.max(10, width - 2)
  const under = (text: string, tone: (text: string) => string, indent = '  ') =>
    wrapTextWithAnsi(printable(text), Math.max(10, width - indent.length)).map(
      (line) => `${indent}${tone(line)}`,
    )
  const marked = {
    going: paint.busy(turning),
    clear: paint.done('✓'),
    found: paint.bad('✗'),
    none: paint.hint('◇'),
  }
  const state = lookMark(look)
  const tone = state === 'found' ? paint.bad : state === 'going' ? paint.agent : paint.hint
  const head = printable(lookHead(look))
  const step = lookNow(look, now)
  const beside = step !== '' && visibleWidth(head) + 3 + visibleWidth(step) <= inner
  const out = wrapTextWithAnsi(head, inner).map(
    (line, i) => `${i === 0 ? marked[state] : ' '} ${tone(line)}`,
  )
  if (beside) out[out.length - 1] += ` ${paint.hint('·')} ${paint.busy(step)}`
  else if (step) out.push(`  ${paint.busy(truncateToWidth(step, inner, '…'))}`)
  const holds = lookHolds(look)
  if (holds) out.push(...under(holds, paint.hint))
  if (!expanded) return out
  if (look.asked)
    out.push(
      '',
      '  Asked',
      ...look.asked.split('\n').flatMap((line) => under(line, paint.hint, '    ')),
    )
  if (look.shots.length > 0)
    out.push(
      '',
      '  Pictures',
      ...look.shots.flatMap((file) => under(file, paint.hint, '    ')),
      ...under(`in ${join(folder, look.run, 'shots')}`, paint.hint, '    '),
    )
  for (const [i, one] of (look.ended?.points ?? []).entries()) {
    const good = one.grade === 'done'
    const wrong = one.grade === 'not done' || one.grade === 'looks wrong'
    if (i === 0) out.push('', '  Points')
    out.push(
      ...under(
        `${one.grade}: ${one.point}`,
        good ? paint.done : wrong ? paint.bad : paint.hint,
        '    ',
      ),
      ...under(one.evidence, paint.hint, '      '),
    )
  }
  return out
}

/** How often the file is looked at: one `stat`. */
const LOOK_MS = 1_000
/** How many of those apart one going on is read whole, for a window that went away. */
const ALIVE_EVERY = 5

/**
 * Tell `heard` a task's looks now and each time they change, until the function handed back is
 * called. `failed` is told why they cannot be read, once until they can be again.
 */
export function followLooks(
  path: string,
  heard: (looks: GateLook[]) => void,
  failed: (why: string) => void,
): () => void {
  let stood = ''
  let going = false
  let unread = ''
  let turn = 0
  let busy = false
  let over = false
  const look = async () => {
    if (busy) return
    busy = true
    try {
      turn++
      const now = await stat(path).then(
        (at) => `${at.mtimeMs} ${at.size} ${at.ino}`,
        (err: unknown) => {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ''
          throw err
        },
      )
      if (over || (now === stood && !(going && turn % ALIVE_EVERY === 0))) return
      stood = now
      const looks = now === '' ? [] : await readLooksAt(path)
      if (over) return
      going = looks.some(looking)
      unread = ''
      heard(looks)
    } catch (err) {
      // What was shown stands, and the next turn reads again.
      stood = ''
      const why = err instanceof Error ? err.message : String(err)
      if (!over && why !== unread) failed(why)
      unread = why
    } finally {
      busy = false
    }
  }
  void look()
  const timer = setInterval(() => void look(), LOOK_MS)
  timer.unref?.()
  return () => {
    over = true
    clearInterval(timer)
  }
}
