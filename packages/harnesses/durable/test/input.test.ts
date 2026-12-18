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
})
