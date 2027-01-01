import { appendFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { outPart } from '../src/job-out.ts'

// What a job printed, a part at a time: cut at line ends, each part with what
// stands round it, and nothing said twice or left out as the parts are put together.

const file = (words: string, old = true) => {
  const path = join(tmp('tade-out-'), 'out')
  writeFileSync(path, words)
  // Written to long ago, so an unfinished line stands.
  if (old) utimesSync(path, 1, 1)
  return path
}

describe('a part of what a job printed', () => {
  it('is null where it is no longer kept, and empty where nothing was printed', async () => {
    expect(await outPart(join(tmp('tade-out-'), 'out'), {}, 100, true)).toBeNull()
    expect(await outPart(file(''), {}, 100, true)).toMatchObject({ text: '', size: 0, more: false })
  })

  it('starts as its newest whole lines, with what came before a step away', async () => {
    const words = Array.from({ length: 500 }, (_, n) => `line ${n} é\n`).join('')
    const path = file(words)
    let part = await outPart(path, {}, 700, true)
    expect(part?.text.endsWith('line 499 é\n')).toBe(true)
    let whole = part?.text ?? ''
    let steps = 0
    while (part && part.from > 0) {
      expect(part.text.startsWith('line ')).toBe(true)
      part = await outPart(path, { before: part.from }, 700, true)
      whole = (part?.text ?? '') + whole
      if (++steps > 50) throw new Error('never came to its start')
    }
    expect(steps).toBeGreaterThan(2)
    expect(whole).toBe(words)
  })

  it('goes on from where the last one ended, the unfinished line said apart until it ends', async () => {
    const path = file('one\ntw')
    const first = await outPart(path, {}, 100, false)
    expect(first).toMatchObject({ text: 'one\n', open: 'tw', next: 4 })
    appendFileSync(path, 'o\nthree\n')
    const then = await outPart(path, { from: first?.next ?? 0 }, 100, false)
    expect(then).toMatchObject({ text: 'two\nthree\n', open: '', more: false })
    // One that ended has no unfinished line: its last words are its last line.
    expect((await outPart(file('one\ntw'), {}, 100, true))?.text).toBe('one\ntw')
  })

  it('holds an unfinished line back while it is being written, as it may be half a key', async () => {
    expect(await outPart(file('one\nsk-abc', false), {}, 100, false)).toMatchObject({
      text: 'one\n',
      open: '',
      next: 4,
    })
  })

  it('cuts a line longer than a part at a character, and goes on through it', async () => {
    const words = 'é'.repeat(1_000)
    const path = file(words)
    let from = 0
    let whole = ''
    for (let n = 0; n < 50; n += 1) {
      const part = await outPart(path, { from }, 301, true)
      whole += part?.text ?? ''
      from = part?.next ?? 0
      if (!part?.more) break
    }
    expect(whole).toBe(words)
  })
})
