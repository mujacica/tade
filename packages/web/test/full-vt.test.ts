import { describe, expect, it } from 'vitest'
import { vtOf } from '../src/assets/full-vt.js'
import { fullOf, rawPathOf, repaintOf } from '../src/assets/next/shell-full.js'

// A full terminal on this machine's own page: its VT, which draws what a shell,
// an agent's screen and a full-screen program print exactly as the window does,
// and its follow — the screen as it is, then every byte.

// biome-ignore lint/suspicious/noControlCharactersInRegex: the colours of a drawn row
const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '')
const texts = (vt: ReturnType<typeof vtOf>) => vt.frame().lines.map(([, text]) => plain(text))

describe('a full terminal’s VT', () => {
  it('prints, wraps, scrolls into what it keeps above, and paints in the codes it was given', () => {
    const vt = vtOf({ cols: 10, rows: 3 })
    vt.print('one\r\n\x1b[1;31mtwo\x1b[0m\r\nthree four five')
    const frame = vt.frame()
    expect(texts(vt)).toEqual(['one', 'two', 'three four', ' five'])
    expect(frame.lines[1]?.[1]).toBe('\x1b[0;1;31mtwo\x1b[0m')
    expect(frame.cursor).toEqual({ line: 3, column: 5, shown: true })
  })

  it('draws a full-screen program over the screen and gives the screen back as it was', () => {
    const vt = vtOf({ cols: 20, rows: 4 })
    vt.print('$ vim notes\r\n')
    vt.print('\x1b[?1049h\x1b[H\x1b[2J~\r\n~\x1b[4;1H-- INSERT --')
    expect(vt.frame().own).toBe(true)
    expect(texts(vt)).toEqual(['~', '~', '', '-- INSERT --'])
    vt.print('\x1b[?1049l')
    expect(vt.frame().own).toBe(false)
    expect(texts(vt)[0]).toBe('$ vim notes')
  })

  it('moves, erases, inserts and deletes as a program asks, a wide glyph two cells', () => {
    const vt = vtOf({ cols: 12, rows: 2 })
    vt.print('abcdef\x1b[3D\x1b[K!\r\n日本x\x1b[1;2H\x1b[2P\x1b[1@-')
    // `abc!`, two deleted at the second column and a blank put in for the `-`.
    expect(texts(vt)).toEqual(['a-!', '日本x'])
  })

  it('keeps to a scroll region, as a pager’s status line asks', () => {
    const vt = vtOf({ cols: 8, rows: 4 })
    vt.print('\x1b[4;1Hstatus\x1b[1;3r\x1b[1;1H1\r\n2\r\n3\r\n4')
    // What scrolled off a region at the screen's top is kept above, as xterm keeps it.
    expect(texts(vt)).toEqual(['1', '2', '3', '4', 'status'])
    expect(vt.frame().cursor.line).toBe(3)
  })

  it('answers where its cursor is, and says the keys its program asked for', () => {
    const said: string[] = []
    const vt = vtOf({ cols: 8, rows: 4, answer: (bytes: string) => said.push(bytes) })
    vt.print('ab\x1b[6n\x1b[?1h\x1b[?2004h')
    expect(said).toEqual(['\x1b[1;3R'])
    expect(vt.modes()).toMatchObject({ cursorKeys: true, paste: true })
  })

  it('takes a size, keeping what was on the screen above it', () => {
    const vt = vtOf({ cols: 6, rows: 3 })
    vt.print('a\r\nb\r\nc')
    vt.resize(10, 2)
    expect(vt.size()).toEqual({ cols: 10, rows: 2 })
    expect(texts(vt)).toEqual(['a', 'b', 'c'])
  })
})

describe('a full terminal followed', () => {
  class Source {
    static all: Source[] = []
    closed = false
    readonly on = new Map<string, (event: { data: string }) => void>()
    readonly path: string
    constructor(path: string) {
      this.path = path
      Source.all.push(this)
    }
    addEventListener(kind: string, does: (event: { data: string }) => void) {
      this.on.set(kind, does)
    }
    close() {
      this.closed = true
    }
    sends(kind: string, data: unknown) {
      this.on.get(kind)?.({ data: JSON.stringify(data) })
    }
  }

  it('starts from the screen, then draws every byte, and asks arrows as its program wants', async () => {
    Source.all = []
    const drawn: string[][] = []
    const one = { id: 'app/fix/agent', since: 5 }
    const follow = fullOf({
      one,
      source: (path: string) => new Source(path),
      vt: async () => ({ vtOf }),
      drawn: (held: { lines(): string[] }) => drawn.push(held.lines().map(plain)),
      over: () => {},
      lost: () => {},
      later: () => 0,
    })
    const source = Source.all[0]
    expect(source?.path).toBe(rawPathOf(one))
    source?.sends('screen', {
      rows: ['$ ls', 'a  b'],
      cols: 20,
      height: 4,
      cursor: { line: 1, column: 4 },
    })
    await new Promise((done) => setTimeout(done, 0))
    source?.sends('bytes', '\r\n$ ')
    expect(drawn.at(-1)?.slice(0, 3)).toEqual(['$ ls', 'a  b', '$'])
    expect(follow.keyed('\x1b[A')).toBe('\x1b[A')
    source?.sends('bytes', '\x1b[?1h')
    expect(follow.keyed('\x1b[A')).toBe('\x1bOA')
    follow.close()
    expect(source?.closed).toBe(true)
  })

  it('tells a VT the screen it starts from: its rows, then the cursor', () => {
    expect(repaintOf({ rows: ['a', 'b', '$ '], height: 2, cursor: { line: 2, column: 2 } })).toBe(
      'a\x1b[0m\r\nb\x1b[0m\r\n$ \x1b[0m\x1b[2;3H',
    )
  })
})
