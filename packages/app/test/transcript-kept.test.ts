import { describe, expect, it } from 'vitest'
import type { Target } from '../src/hits.ts'
import { PLAIN } from '../src/skin.ts'
import { emptyTranscript, fromThinker, thinking, youSaid } from '../src/transcript.ts'
import { laidOut, transcriptLines } from '../src/transcript-view.ts'

// A mark that turns draws the conversation again ten times a second. What was said is laid out
// once: counted, because the cost of doing it again was a letter typed late and a mark that stuck.

const said = (many: number) => {
  let t = emptyTranscript()
  for (let i = 0; i < many; i++) {
    t = thinking(youSaid(t, `question ${i}`, i * 1_000), i * 1_000)
    t = fromThinker(t, { type: 'message', text: `Look at src/a${i}.ts:12` }, i * 1_000 + 1)
    t = fromThinker(t, { type: 'idle' }, i * 1_000 + 2)
  }
  return t
}
const nowhere = { hover: null, pressed: null }
const times = { clock: (at: number) => `t${Math.floor(at / 60_000)}`, every: false }
const draw = (
  t: ReturnType<typeof said>,
  now: number,
  pointer: typeof nowhere | object = nowhere,
) =>
  transcriptLines(
    t,
    60,
    PLAIN,
    { ...nowhere, ...pointer },
    now,
    undefined,
    true,
    { here: true },
    times,
  )
const counting = <T>(what: () => T): { made: number; of: T } => {
  const before = laidOut.entries
  const of = what()
  return { made: laidOut.entries - before, of }
}

describe('the conversation, drawn again', () => {
  it('lays out nothing said before as its mark turns', () => {
    const t = thinking(youSaid(said(20), 'and now?', 30_000), 30_000)
    const first = counting(() => draw(t, 30_000))
    expect(first.made).toBe(t.entries.length)
    for (let i = 1; i <= 10; i++) expect(counting(() => draw(t, 30_000 + i * 100)).made).toBe(0)
    // And the mark did turn.
    expect(draw(t, 30_100).at(-1)?.text).not.toBe(first.of.at(-1)?.text)
  })

  it('lays out only what was added, or is still being written', () => {
    let t = said(20)
    draw(t, 30_000)
    t = thinking(youSaid(t, 'more', 31_000), 31_000)
    expect(counting(() => draw(t, 31_000)).made).toBe(1)
    t = fromThinker(t, { type: 'delta', text: 'So' }, 31_100)
    expect(counting(() => draw(t, 31_100)).made).toBe(1)
    t = fromThinker(t, { type: 'delta', text: ' far' }, 31_200)
    const grown = counting(() => draw(t, 31_200))
    expect(grown.made).toBe(1)
    expect(grown.of.some((row) => row.text.includes('So far'))).toBe(true)
  })

  it('draws what is under the pointer lit, and as it was once the pointer has gone', () => {
    const t = said(3)
    const was = draw(t, 5_000)
    const row = was.findIndex((one) => one.hits.length > 0)
    const hover = was[row]?.hits[0]?.target as Target
    const lit = counting(() => draw(t, 5_000, { hover }))
    expect(lit.made).toBe(1)
    expect(counting(() => draw(t, 5_000)).of).toEqual(was)
  })

  it('is laid out again at another width', () => {
    const t = said(3)
    draw(t, 5_000)
    const narrow = counting(() => transcriptLines(t, 30, PLAIN, nowhere, 5_000))
    expect(narrow.made).toBe(t.entries.length)
  })
})
