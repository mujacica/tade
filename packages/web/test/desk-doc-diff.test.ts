import { describe, expect, it } from 'vitest'
import { changesOf, linesOf } from '../src/assets/next/doc-diff.js'

// What changed between two writings of one document.

const side = (all: [string, string][], mark: string) =>
  all.filter(([sign]) => sign === ' ' || sign === mark).map(([, one]) => one)

describe('two lists compared', () => {
  it('give both back whatever they hold, with no more changed than has to be', () => {
    let seed = 7
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return seed % n
    }
    const some = () => Array.from({ length: next(12) }, () => 'abc'[next(3)] as string)
    for (let n = 0; n < 500; n += 1) {
      const [was, now] = [some(), some()]
      const all = changesOf(was, now)
      expect(side(all, '-')).toEqual(was)
      expect(side(all, '+')).toEqual(now)
      expect(all.filter(([sign]) => sign === ' ')).toHaveLength(common(was, now))
    }
  })

  it('are all changed where they are too far apart to compare', () => {
    const all = changesOf(['a', 'b', 'c'], ['d', 'b', 'e'], 1)
    expect(all.map(([sign]) => sign).join('')).toBe('---+++')
  })
})

/** The longest run both have in order, counted the slow way. */
function common(a: string[], b: string[]): number {
  const rows = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  const at = (i: number, j: number) => rows[i]?.[j] ?? 0
  for (let i = 1; i <= a.length; i += 1)
    for (let j = 1; j <= b.length; j += 1)
      (rows[i] as number[])[j] =
        a[i - 1] === b[j - 1] ? at(i - 1, j - 1) + 1 : Math.max(at(i - 1, j), at(i, j - 1))
  return at(a.length, b.length)
}

describe('the lines drawn of it', () => {
  it('are none where nothing changed', () => {
    expect(linesOf('a\nb', 'a\nb')).toEqual([])
  })

  it('mark the words that changed in a line, and fold what is the same far from it', () => {
    const same = Array.from({ length: 9 }, (_, n) => `line ${n}`).join('\n')
    const lines = linesOf(`${same}\nIt takes 40 seconds more`, `${same}\nIt takes 20 seconds more`)
    expect(lines[0]?.same).toHaveLength(7)
    expect(lines.slice(3)).toEqual([
      {
        sign: '-',
        parts: [
          ['It takes ', false],
          ['40', true],
          [' seconds more', false],
        ],
      },
      {
        sign: '+',
        parts: [
          ['It takes ', false],
          ['20', true],
          [' seconds more', false],
        ],
      },
    ])
  })

  it('are whole where a line has little of the other left', () => {
    expect(linesOf('The first way', 'Nothing of it stays here')).toEqual([
      { sign: '-', parts: [['The first way', false]] },
      { sign: '+', parts: [['Nothing of it stays here', false]] },
    ])
  })
})
