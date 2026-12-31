import { describe, expect, it } from 'vitest'
import { csvReader, csvRows } from '../src/assets/next/csv.js'
import { byDay, dayHead, linesOf } from '../src/assets/next/doc-tile.js'
import { drawnAs, extOf } from '../src/assets/next/docs.js'
import { besideIn } from '../src/assets/next/docs-list.js'
import { VENDORED } from '../src/assets.ts'

// What a document's preview is worked out from: which reader it has, a table's rows, a tile's first
// lines, and the days of the gallery.

const NOW = new Date(2026, 11, 31, 10).getTime()
const day = (n: number, hour = 9) => new Date(2026, 11, 31 - n, hour).toISOString()

describe('which reader a document has', () => {
  it('is by its name, and as typed where it is none of them', () => {
    const names = ['a.md', 'a.HTML', 'a.svg', 'a.png', 'a.pdf', 'a.csv', 'a.log', 'LICENSE']
    expect(names.map(drawnAs)).toEqual([
      ...['markdown', 'page', 'page', 'picture', 'pdf', 'table', 'plain', 'plain'],
    ])
    expect(['a/b.Tar.GZ', 'LICENSE', '.env'].map(extOf)).toEqual(['gz', '', ''])
  })
})

describe('a table', () => {
  it('keeps the mark, a quote and a line’s end inside a quoted cell', () => {
    expect(csvRows('a,b\r\n"x, y","say ""hi""\nagain"\n\n1,')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nagain'],
      ['1', ''],
    ])
    expect(csvRows('a;b,c;d\n1;2;3')).toEqual([
      ['a', 'b,c', 'd'],
      ['1', '2', '3'],
    ])
    expect(csvRows('')).toEqual([])
  })

  it('is the same however its pieces are cut', () => {
    const text = 'a,b\n"x ""y"" z",2\nlast,"open'
    const reader = csvReader()
    const rows = [...text].flatMap((one) => reader.feed(one))
    expect([...rows, ...reader.end()]).toEqual(csvRows(text))
  })
})

describe('the gallery', () => {
  it('is by day, in the order it came', () => {
    const docs = [day(0), day(0, 8), day(1), day(9)].map((at) => ({ at }))
    expect(byDay(docs, NOW).map((one) => [one.key, one.documents.length])).toEqual([
      ['Today', 2],
      ['Yesterday', 1],
      ['Tuesday 22 December', 1],
    ])
    expect(dayHead(new Date(2025, 0, 1).getTime(), NOW)).toBe('Wednesday 1 January 2025')
  })

  it('says a document’s first lines without markdown’s marks', () => {
    expect(linesOf('# The *plan*\n\n---\n- [x] Read [this](x.md)\n| a | b |')).toEqual([
      { head: true, words: 'The  plan' },
      { head: false, words: 'Read this' },
      { head: false, words: 'a   b' },
    ])
  })

  it('knows what is newer and older than the open one, and neither where it is not listed', () => {
    const docs = ['a', 'b', 'c'].map((name) => ({ task: 'app/x', name: `${name}.md` }))
    expect(besideIn(docs, 'doc:app/x:b.md')).toEqual({
      newer: 'doc:app/x:a.md',
      older: 'doc:app/x:c.md',
    })
    expect(besideIn(docs, 'doc:app/x:a.md').newer).toBeNull()
    expect(besideIn(docs, 'doc:app/x:gone.md')).toEqual({ newer: null, older: null })
  })
})

describe('the PDF reader', () => {
  it('is served from a folder of its own, never one of the assets', () => {
    expect(Object.keys(VENDORED)).toEqual(['vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs'])
  })
})
