import { stripTerminalSequences } from '@earendil-works/pi-tui'
import type { Askable } from '@tade/core/pure'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../../src/frame.ts'
import { type AppState, initialState, openBox, openLine } from '../../src/model.ts'
import { PLAIN } from '../../src/skin.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { inputBox } from '../../src/view/line.ts'
import { overBox, threadBox } from '../../src/view/thread-box.ts'
import { widthOf } from '../../src/width.ts'
import { INBOX } from '../screens/scenarios/machines.ts'
import { ASKABLE, THREAD_LINES, threadsFacts } from '../screens/scenarios/threads.ts'

// Each channel and each open thread has a box of its own at its foot, saying what writing in it
// does; the window's bottom line is the orchestrator's alone. One of them has the cursor, and it
// is plain which.

const CHANNEL = 'channel:releases'
const THREAD = 'topic:r060'
const facts = threadsFacts(THREAD_LINES, ['checkout', 'search', 'tade'], INBOX)
const frame = (extra: Partial<Frame> = {}): Frame => ({
  width: 120,
  height: 34,
  screen: '',
  threads: facts,
  ...extra,
})
const inThread = (thread: string | null): AppState => ({
  ...initialState(),
  side: 'threads',
  threads: { place: CHANNEL, thread },
})
const box = (key: string, state: AppState, extra: Partial<Frame> = {}, width = 100, height = 20) =>
  threadBox(key, state, frame(extra), width, height, PLAIN, NO_POINTER)
const text = (drawn: { rows: string[] }) => drawn.rows.map((row) => stripTerminalSequences(row))
const bottom = (state: AppState) =>
  text(inputBox(state, frame(), 120, 2, PLAIN, NO_POINTER, 0) as { rows: string[] })

describe('a channel’s and a thread’s own box', () => {
  it('says what it does and how to get into it, with no cursor in it', () => {
    const channel = text(box(CHANNEL, inThread(null)))
    expect(channel[0]).toContain('New thread')
    expect(channel[1]).toContain('Ask Tade (@tade) · @name asks an agent instead · / commands')
    expect(channel.at(-1)).toContain('click or n to write')
    const thread = text(box(THREAD, inThread(THREAD)))
    expect(thread[0]).toContain('Reply in this thread')
    expect(thread.at(-1)).toContain('click or enter to reply')
  })

  it('takes a press anywhere on it', () => {
    const drawn = box(CHANNEL, inThread(null))
    for (const [row] of drawn.rows.entries())
      expect(drawn.hits.some((hit) => hit.row === row && hit.target.kind === 'box')).toBe(true)
  })

  it('says who the words go to as they are typed, and what would not go', () => {
    const typed = (dictation: string, askable: readonly Askable[] | undefined = ASKABLE) =>
      text(
        box(
          THREAD,
          { ...openBox(inThread(THREAD), THREAD), dictation },
          askable ? { askable } : {},
        ),
      ).join('\n')
    expect(typed('is it in?')).toContain('To Tade')
    expect(typed('@TADE is it in?')).toContain('To Tade')
    expect(typed('/find')).toContain('A command or a skill')
    expect(typed('@ci-cache is it in?')).toContain('To ci-cache')
    expect(typed('@ci-cache and @tade?')).toContain('To ci-cache, Tade')
    expect(typed('@orch is it in?')).toContain('To Tade')
    expect(typed('is it in, @kenan?')).toContain('@kenan is nobody here')
    expect(typed('mail me@tade.sh')).toContain('To Tade')
  })

  it('says the orchestrator and an agent both where the first was pasted, and a pasted name it leaves out', () => {
    const typed = (dictation: string, quoted: number[]) =>
      text(
        box(
          THREAD,
          { ...openBox(inThread(THREAD), THREAD), dictation },
          { askable: ASKABLE, input: { lines: ['', dictation, ''], quoted } },
        ),
      ).join('\n')
    expect(typed('@tade is it @ci-cache', [0])).toContain('To Tade, ci-cache')
    const over = typed('@tade is it @ci-cache', [0, 12])
    expect(over).toContain('To Tade')
    expect(over).not.toContain('To Tade, ci-cache')
    expect(over).toContain('@ci-cache was pasted, so it is not asked')
    expect(typed('is it @tade', [6])).not.toContain('was pasted')
  })

  it('never says who is asked of a name while who is here is still being read', () => {
    const state = { ...openBox(inThread(THREAD), THREAD), dictation: '@ci-cache is it in?' }
    const [top] = text(box(THREAD, state))
    expect(top).toContain('Reading who is here')
    expect(top).not.toContain('To ')
  })

  it('shows what was left half written and its pictures, the cursor elsewhere', () => {
    const state: AppState = {
      ...inThread(THREAD),
      boxes: { [THREAD]: { text: 'half a reply', attached: ['/tmp/login.png'] } },
    }
    const rows = text(box(THREAD, state)).join('\n')
    expect(rows).toContain('half a reply')
    expect(rows).toContain('login.png')
  })

  it('is drawn whole at every width and height a pane has', () => {
    const long = { ...openBox(inThread(null), CHANNEL), dictation: 'word '.repeat(80) }
    for (const state of [inThread(null), long])
      for (const width of [20, 28, 52, 120])
        for (const height of [1, 2, 3, 5, 8, 9, 20]) {
          const drawn = box(CHANNEL, state, {}, width, height)
          expect(drawn.rows.length).toBeGreaterThan(0)
          expect(drawn.rows.length).toBeLessThanOrEqual(height)
          for (const row of drawn.rows) expect(widthOf(row), `${width}x${height}`).toBe(width)
        }
  })

  it('is at the foot of its pane, with the / menu opening over the pane and under its head', () => {
    const above = (width: number, height: number) => ({
      rows: Array.from({ length: height }, (_, i) => `row ${i}`.padEnd(width)),
      hits: [],
    })
    const at = (state: AppState) =>
      text(overBox(CHANNEL, state, frame(), 60, 16, PLAIN, NO_POINTER, above))
    const plain = at(inThread(null))
    expect(plain).toHaveLength(16)
    expect(plain.at(-1)).toContain('click or n to write')
    expect(plain.join('\n')).toContain('row 5')
    const listing = at({ ...openBox(inThread(null), CHANNEL), dictation: '/' })
    expect(listing).toHaveLength(16)
    expect(listing[0]).toContain('row 0')
    expect(listing.join('\n')).not.toContain('row 5')
  })
})

describe('the line below, beside them', () => {
  it('is the orchestrator’s, whatever channel or thread is in front', () => {
    for (const state of [inThread(null), inThread(THREAD), openBox(inThread(THREAD), THREAD)]) {
      const [rule, line] = bottom({ ...state, ...(state.typingIn ? { dictation: 'a reply' } : {}) })
      expect(rule).toContain('↳ Tade')
      expect(rule).toContain('click or T to write')
      expect(line).toContain('Ask Tade anything')
      expect(line).not.toContain('a reply')
    }
  })

  it('says it has the cursor when it has, and keeps showing what was left on it when not', () => {
    const open = openLine(inThread(null))
    expect(bottom(open)[0]).toContain('enter sends')
    const left = openBox({ ...open, dictation: 'for Tade' }, CHANNEL)
    expect(bottom(left)[1]).toContain('for Tade')
  })

  it('reads as it always did with the Threads place not in front', () => {
    const [rule, line] = bottom({ ...inThread(THREAD), side: 'agents' })
    expect(rule).not.toContain('↳')
    expect(line).toContain('Ask Tade anything')
  })
})
