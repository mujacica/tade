import { describe, expect, it } from 'vitest'
import { FILE_LINES_MOST, FILE_READ_MOST, FileSaid, fileFrom, noFile } from '../src/checkout.ts'

// One file from its top, inside a frame: its lines, cut by bytes and by lines
// and said to be cut, never a line cut short in the middle.

describe('a file from its top', () => {
  it('says its lines, every line end one way, and that there is no more', () => {
    const said = fileFrom('a.ts', 'one\r\ntwo\nthree\n', { cut: false, bytes: 15 })
    expect(FileSaid.parse(said)).toEqual({
      path: 'a.ts',
      lines: ['one', 'two', 'three'],
      more: false,
      binary: false,
      bytes: 15,
      why: null,
    })
  })

  it('drops the line a cut ends inside, and says there is more', () => {
    const said = fileFrom('a.ts', 'one\ntwo\nthr', { cut: true, bytes: 100 })
    expect(said.lines).toEqual(['one', 'two'])
    expect(said.more).toBe(true)
  })

  it('carries no more lines and bytes than one read does', () => {
    const many = Array.from({ length: FILE_LINES_MOST + 50 }, (_, n) => `line ${n}`).join('\n')
    expect(fileFrom('a.ts', many, { cut: false, bytes: null })).toMatchObject({ more: true })
    expect(fileFrom('a.ts', many, { cut: false, bytes: null }).lines).toHaveLength(FILE_LINES_MOST)
    const wide = `${'x'.repeat(FILE_READ_MOST)}\nlast\n`
    const cut = fileFrom('a.ts', wide, { cut: false, bytes: null })
    expect(cut.more).toBe(true)
    expect(new TextEncoder().encode(cut.lines.join('\n')).length).toBeLessThanOrEqual(
      FILE_READ_MOST,
    )
  })

  it('says why where there is nothing', () => {
    expect(noFile('a.ts', 'it is not there')).toMatchObject({ lines: [], why: 'it is not there' })
  })
})
