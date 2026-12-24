import { describe, expect, it } from 'vitest'
import { LaneInput } from '../src/input.ts'

// The box you type in, in a lane Tade draws: pi's editor, laid out for the lane to draw — so
// what is held here is what the lane is handed, not how the editor works.

function typing(rows = 30) {
  const sent: string[] = []
  const copied: string[] = []
  const input = new LaneInput(
    () => rows,
    (text) => sent.push(text),
    (text) => copied.push(text),
  )
  const type = (text: string) => {
    for (const ch of text) input.key(ch)
  }
  return { input, sent, copied, type }
}

/** Keys as a terminal sends them: xterm's for the moves, kitty's for what xterm cannot say. */
const KEY = {
  left: '\x1b[D',
  right: '\x1b[C',
  shiftLeft: '\x1b[1;2D',
  shiftRight: '\x1b[1;2C',
  shiftHome: '\x1b[1;2H',
  shiftWordLeft: '\x1b[1;4D',
  backspace: '\x7f',
  delete: '\x1b[3~',
  ctrlA: '\x01',
  cmdC: '\x1b[99;9u',
  ctrlShiftC: '\x1b[99;6u',
  cmdX: '\x1b[120;9u',
}

describe('the box you type in', () => {
  it('sends on enter and starts a new line on shift+enter, in either way a terminal says it', () => {
    const { input, sent, type } = typing()
    type('one')
    input.key('\x1b[13;2u')
    type('two')
    input.key('\x1b[27;2;13~')
    type('three')
    expect(input.typed(40).rows).toEqual(['one', 'two', 'three'])
    input.key('\r')
    expect(sent).toEqual(['one\ntwo\nthree'])
    expect(input.empty).toBe(true)
  })

  it('wraps a long line, and puts the cursor after what was typed', () => {
    const { input, type } = typing()
    type('the quick brown fox jumps over the lazy dog')
    const typed = input.typed(20)
    expect(typed.rows.length).toBeGreaterThan(1)
    expect(typed.rows.join(' ').replace(/\s+/g, ' ')).toBe(
      'the quick brown fox jumps over the lazy dog',
    )
    expect(typed.cursor.row).toBe(typed.rows.length - 1)
    expect(typed.cursor.col).toBe((typed.rows.at(-1) ?? '').length)
  })

  it('grows to its limit and then scrolls, saying how much is out of view', () => {
    const { input, type } = typing(20)
    for (let i = 0; i < 9; i++) {
      type(`line ${i}`)
      input.key('\x1b[13;2u')
    }
    const typed = input.typed(40)
    // Never fewer than five rows, three in ten of the terminal's past that.
    expect(typed.rows).toHaveLength(6)
    expect(typed.above).toBe(4)
    expect(typed.rows.at(-1)).toBe('')
  })

  it('takes a paste whole, lines and all, and sends what was pasted', () => {
    const { input, sent } = typing()
    input.paste('a\nb')
    input.key('\r')
    expect(sent).toEqual(['a\nb'])
  })

  it('sends nothing for nothing, and throws away what was typed when told', () => {
    const { input, sent, type } = typing()
    input.key('\r')
    type('  ')
    input.key('\r')
    type('gone')
    input.clear()
    expect(input.empty).toBe(true)
    expect(sent).toEqual([])
  })

  it('walks what this agent was sent with ↑ and ↓, oldest to newest, back to what was typed', () => {
    const { input, type } = typing()
    input.remember(['first', 'second'])
    type('third')
    input.key('\r')
    type('half')
    const line = () => input.typed(40).rows.join('\n')
    // Up on a line with words on it goes to its start first, as on the orchestrator's line.
    input.key('\x1b[A')
    input.key('\x1b[A')
    expect(line()).toBe('third')
    input.key('\x1b[A')
    expect(line()).toBe('second')
    input.key('\x1b[A')
    expect(line()).toBe('first')
    // Past the oldest there is nowhere to go.
    input.key('\x1b[A')
    expect(line()).toBe('first')
    input.key('\x1b[B')
    input.key('\x1b[B')
    expect(line()).toBe('third')
    input.key('\x1b[B')
    expect(line()).toBe('half')
  })

  it('steps over a long message ↑ brought back whole, and ↓ past the newest is the empty box again', () => {
    const { input } = typing(40)
    const long = Array.from({ length: 12 }, (_, i) => `line ${i} of a long message`).join('\n')
    input.remember(['older', long])
    const line = () => input.typed(40).rows.join('\n')
    input.key('\x1b[A')
    expect(line()).toContain('line 0 of a long message')
    // ↓ straight away, from its first row: not down through its twelve rows, out of it.
    input.key('\x1b[B')
    expect(input.empty).toBe(true)
    // Back past it to the older one and down again: the long one, then the empty box.
    input.key('\x1b[A')
    input.key('\x1b[A')
    expect(line()).toBe('older')
    input.key('\x1b[B')
    expect(input.typed(40).above + input.typed(40).rows.length).toBeGreaterThan(1)
    input.key('\x1b[B')
    expect(input.empty).toBe(true)
  })

  it('moves through the rows of a message brought back once it is changed', () => {
    const { input, type } = typing(40)
    input.remember(['one\ntwo\nthree'])
    input.key('\x1b[A')
    type('!')
    // Changed, it is somebody's message now: ↓ moves the caret down its rows, and stays in it.
    input.key('\x1b[B')
    expect(input.typed(40).rows).toEqual(['!one', 'two', 'three'])
    expect(input.typed(40).cursor.row).toBe(1)
  })

  it('takes out everything selected in a long message brought back, not a letter of it', () => {
    const { input } = typing(40)
    const long = 'Make a worktree `~/sentry-blood-in-app` (never touch ~/sentry-feat/sessions).\n\n'
    input.remember([long + 'more words '.repeat(40)])
    input.key('\x1b[A')
    input.typed(60)
    input.key(KEY.ctrlA)
    input.key(KEY.backspace)
    expect(input.empty).toBe(true)
    // And a word of it, with delete: only that word.
    input.key('\x1b[A')
    input.typed(60)
    input.key('\x1b[1;2C')
    for (let i = 0; i < 3; i++) input.key(KEY.shiftRight)
    expect(input.selected).toBe('Make')
    input.key(KEY.delete)
    expect(input.typed(200).rows[0]).toBe(
      ' a worktree `~/sentry-blood-in-app` (never touch ~/sentry-feat/sessions).',
    )
  })

  it('clears with escape, what is selected first and then the rest, and says when it was empty', () => {
    const { input, type } = typing()
    expect(input.escape()).toBe(false)
    type('fix the bug')
    for (let i = 0; i < 4; i++) input.key(KEY.shiftLeft)
    expect(input.escape()).toBe(true)
    expect(input.selected).toBeNull()
    expect(input.typed(40).rows).toEqual(['fix the'])
    expect(input.escape()).toBe(true)
    expect(input.empty).toBe(true)
    expect(input.escape()).toBe(false)
  })

  it('keeps each agent its own history: one box never offers what another was sent', () => {
    const one = typing()
    const two = typing()
    one.input.remember(['to the first agent'])
    two.input.key('\x1b[A')
    expect(two.input.empty).toBe(true)
    one.input.key('\x1b[A')
    expect(one.input.typed(40).rows).toEqual(['to the first agent'])
  })

  it('searches back with ctrl+r as the orchestrator does, and enter sends what it found', () => {
    const { input, sent, type } = typing()
    input.remember(['park refunds', 'run the tests', 'park billing'])
    type('draft')
    input.key('\x12')
    expect(input.typed(60).search).toEqual({ query: '', missing: false })
    type('park')
    expect(input.typed(60).rows).toEqual(['park billing'])
    input.key('\x12')
    expect(input.typed(60).rows).toEqual(['park refunds'])
    // Escape gives it up, and what was typed comes back.
    input.key('\x1b')
    expect(input.typed(60).search).toBeUndefined()
    expect(input.typed(60).rows).toEqual(['draft'])
    input.key('\x12')
    type('tests')
    input.key('\r')
    expect(sent).toEqual(['run the tests'])
    expect(input.empty).toBe(true)
    // Nothing like it is said, and what was typed is what stays.
    type('kept')
    input.key('\x12')
    type('zzz')
    expect(input.typed(60).search).toEqual({ query: 'zzz', missing: true })
    input.key('\x1b[C')
    expect(input.typed(60).rows).toEqual(['kept'])
  })

  it('remembers what it sends, by enter and by the key that sends now', () => {
    const { input, type } = typing()
    type('by enter')
    input.key('\r')
    type('right now')
    expect(input.take()).toBe('right now')
    input.key('\x1b[A')
    expect(input.typed(40).rows).toEqual(['right now'])
    input.key('\x1b[A')
    expect(input.typed(40).rows).toEqual(['by enter'])
  })
})

// Selecting, as on the orchestrator's line: the same rules (`@tade/input`'s `LineSelection`),
// over this box's editor — so these are what a person does here, not how the rules work.
describe('selecting in the box you type in', () => {
  const line = (input: LaneInput) => input.typed(40).rows.join('\n')

  it('reaches with shift and an arrow, and with shift and a word or home', () => {
    const { input, type } = typing()
    type('hello world')
    input.key(KEY.shiftLeft)
    input.key(KEY.shiftLeft)
    expect(input.selected).toBe('ld')
    input.key(KEY.shiftWordLeft)
    expect(input.selected).toBe('world')
    input.key(KEY.shiftHome)
    expect(input.selected).toBe('hello world')
    input.key(KEY.shiftRight)
    expect(input.selected).toBe('ello world')
  })

  it('takes everything with ctrl+a, and what is typed then replaces all of it', () => {
    const { input, type } = typing()
    type('one')
    input.key('\x1b[13;2u')
    type('two')
    input.key(KEY.ctrlA)
    expect(input.selected).toBe('one\ntwo')
    type('x')
    expect(line(input)).toBe('x')
    expect(input.selected).toBeNull()
  })

  it('replaces what is selected with a paste', () => {
    const { input, type } = typing()
    type('fix the bug')
    for (let i = 0; i < 3; i++) input.key(KEY.shiftLeft)
    input.paste('crash')
    expect(line(input)).toBe('fix the crash')
  })

  it('takes out what is selected with backspace or delete, and only that', () => {
    const { input, type } = typing()
    type('abcdef')
    input.key(KEY.shiftLeft)
    input.key(KEY.shiftLeft)
    input.key(KEY.backspace)
    expect(line(input)).toBe('abcd')
    input.key(KEY.left)
    input.key(KEY.left)
    input.key(KEY.shiftLeft)
    input.key(KEY.delete)
    expect(line(input)).toBe('acd')
    // With nothing selected, backspace is a character again.
    input.key(KEY.backspace)
    expect(line(input)).toBe('cd')
  })

  it('lets go when the caret moves without shift, at the end it was sent towards', () => {
    const { input, type } = typing()
    type('hello world')
    for (let i = 0; i < 5; i++) input.key(KEY.shiftLeft)
    input.key(KEY.left)
    expect(input.selected).toBeNull()
    // The caret is where the selection began: what is typed goes there.
    type('big ')
    expect(line(input)).toBe('hello big world')
  })

  it('copies with Cmd+C or ctrl+shift+c, and cuts with Cmd+X', () => {
    const { input, copied, type } = typing()
    type('copy me please')
    input.key(KEY.cmdC)
    // Nothing selected, nothing copied, and nothing typed either.
    expect(copied).toEqual([])
    expect(line(input)).toBe('copy me please')
    for (let i = 0; i < 6; i++) input.key(KEY.shiftLeft)
    input.key(KEY.cmdC)
    input.key(KEY.ctrlShiftC)
    expect(copied).toEqual(['please', 'please'])
    expect(line(input)).toBe('copy me please')
    input.key(KEY.cmdX)
    expect(copied.at(-1)).toBe('please')
    expect(line(input)).toBe('copy me')
    type('!')
    expect(line(input)).toBe('copy me !')
  })

  it('hands the drawing the cells it covers on each row, and nothing once let go', () => {
    const { input, type } = typing()
    type('one')
    input.key('\x1b[13;2u')
    type('two')
    expect(input.typed(40).selected).toBeUndefined()
    input.key(KEY.ctrlA)
    // Over the line break at the end of the first row, one cell past its last letter.
    expect(input.typed(40).selected).toEqual([
      { from: 0, to: 4 },
      { from: 0, to: 3 },
    ])
    input.key(KEY.right)
    expect(input.typed(40).selected).toBeUndefined()
  })

  it('forgets what was selected once what was typed is sent or thrown away', () => {
    const { input, type } = typing()
    type('gone')
    input.key(KEY.ctrlA)
    input.clear()
    type('kept')
    expect(input.selected).toBeNull()
    input.key(KEY.ctrlA)
    expect(input.take()).toBe('kept')
    expect(input.selected).toBeNull()
  })
})
