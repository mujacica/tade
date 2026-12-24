import { describe, expect, it } from 'vitest'
import { LaneInput } from '../src/input.ts'

// The box you type in, in a lane Tade draws: pi's editor, laid out for the lane to draw — so
// what is held here is what the lane is handed, not how the editor works.

function typing(rows = 30) {
  const sent: string[] = []
  const input = new LaneInput(
    () => rows,
    (text) => sent.push(text),
  )
  const type = (text: string) => {
    for (const ch of text) input.key(ch)
  }
  return { input, sent, type }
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
