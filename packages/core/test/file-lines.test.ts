import { appendFileSync, renameSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { countReads, type Reads } from '../../../test/fixtures/reads.ts'
import { linesFrom, READ_CHUNK, tailOf } from '../src/file-lines.ts'
import { KeptFile, KeptLines, RACY_MS } from '../src/kept-read.ts'
import { readTaskFileAt } from '../src/task-file-read.ts'

// Lines read from where a file was left, a bounded read at a time.

let reads: Reads | null = null
afterEach(() => {
  reads?.stop()
  reads = null
})

async function readFrom(path: string, from = 0) {
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    const lines: { text: string; offset: number; length: number }[] = []
    const end = await linesFrom(handle, from, size, (text, offset, length) =>
      lines.push({ text, offset, length }),
    )
    return { lines, end, size, tail: await tailOf(handle, end) }
  } finally {
    await handle.close()
  }
}

describe('the lines a file grew', () => {
  it('reads each with its place in bytes, blank ones too, and leaves a line still being written', async () => {
    const path = join(tmp('tade-lines-'), 'a.jsonl')
    writeFileSync(path, 'žena\n\nsecond\nhalf')
    const read = await readFrom(path)
    expect(read.lines).toEqual([
      { text: 'žena', offset: 0, length: 5 },
      { text: '', offset: 6, length: 0 },
      { text: 'second', offset: 7, length: 6 },
    ])
    expect(read.end).toBe(14)
    appendFileSync(path, ' done\n')
    expect((await readFrom(path, read.end)).lines).toEqual([
      { text: 'half done', offset: 14, length: 9 },
    ])
  })

  it('puts a line together that spans several reads, and a character cut in half by one', async () => {
    const path = join(tmp('tade-lines-'), 'a.jsonl')
    // Two bytes each, starting on an odd one, so a read ends inside a character.
    const long = `x${'ž'.repeat(READ_CHUNK)}`
    const lines = ['first', long, 'after', `${'y'.repeat(READ_CHUNK * 2)}`, 'last']
    writeFileSync(path, `${lines.join('\n')}\n`)
    const read = await readFrom(path)
    expect(read.lines.map((one) => one.text)).toEqual(lines)
    expect(read.end).toBe(read.size)
    const bytes = Buffer.from(`${lines.join('\n')}\n`)
    for (const one of read.lines) {
      expect(bytes.toString('utf8', one.offset, one.offset + one.length)).toBe(one.text)
    }
  })

  it('asks for no more than one bounded read at a time, so whoever reads draws between', async () => {
    const path = join(tmp('tade-lines-'), 'a.jsonl')
    writeFileSync(path, `${'z'.repeat(1000)}\n`.repeat(4000))
    reads = await countReads()
    expect((await readFrom(path)).lines).toHaveLength(4000)
    expect(reads.longest).toBeLessThanOrEqual(READ_CHUNK)
  })

  it('tells a file rewritten under a reader by the bytes before its place', async () => {
    const path = join(tmp('tade-lines-'), 'a.jsonl')
    writeFileSync(path, 'one\ntwo\n')
    const was = await readFrom(path)
    writeFileSync(path, 'one\nTWO\n')
    expect((await readFrom(path)).tail).not.toBe(was.tail)
  })
})

// A file looked at again and again is read again only when it is not what was
// read: the same file grown is read on, anything else is read whole and says so
// (`kept-read.ts`). Here rather than in a file of its own: the commit hook runs
// every file in this folder, and holds their number down (`test/one-suite.test.ts`).

/** Dated a minute back, so what was read is past the racy rule however fast the test runs. */
function settled(path: string): void {
  const then = new Date(Date.now() - 60_000)
  utimesSync(path, then, then)
}

const lines = (...texts: string[]) => texts.map((text) => `${text}\n`).join('')
const parse = (line: string) => {
  try {
    return JSON.parse(line) as { n: number }
  } catch {
    return null
  }
}

describe('KeptLines', () => {
  it('reads an unchanged file not at all', async () => {
    const path = join(tmp(), 'runs.jsonl')
    writeFileSync(path, lines('{"n":1}', '{"n":2}'))
    settled(path)
    const kept = new KeptLines(parse)
    expect(await kept.read(path)).toEqual({ items: [{ n: 1 }, { n: 2 }], whole: 'first' })
    reads = await countReads()
    expect(await kept.read(path)).toEqual({ items: [{ n: 1 }, { n: 2 }], whole: null })
    expect(reads.bytes).toBe(0)
  })

  it('reads only what was appended, and keeps a bad line as one it could not parse', async () => {
    const path = join(tmp(), 'runs.jsonl')
    const first = lines('{"n":1}', '{"n":2}').repeat(500)
    writeFileSync(path, first)
    settled(path)
    const kept = new KeptLines(parse)
    await kept.read(path)
    const added = lines('torn', '{"n":3}')
    appendFileSync(path, added)
    reads = await countReads()
    const read = await kept.read(path)
    expect(read?.whole).toBeNull()
    expect(read?.items.slice(-3)).toEqual([{ n: 2 }, null, { n: 3 }])
    expect(read?.items).toHaveLength(1002)
    // What was added, and the bytes on either side of it that say the file is the one read.
    expect(reads.bytes).toBeLessThanOrEqual(added.length + 2 * 256)
  })

  it('reads a file renamed over it whole, and says it was replaced', async () => {
    const dir = tmp()
    const path = join(dir, 'runs.jsonl')
    writeFileSync(path, lines('{"n":1}'))
    settled(path)
    const kept = new KeptLines(parse)
    await kept.read(path)
    writeFileSync(join(dir, 'new'), lines('{"n":1}', '{"n":2}'))
    renameSync(join(dir, 'new'), path)
    expect(await kept.read(path)).toEqual({ items: [{ n: 1 }, { n: 2 }], whole: 'replaced' })
  })

  it('reads a trimmed file whole, and one rewritten in place to the same size', async () => {
    const path = join(tmp(), 'runs.jsonl')
    writeFileSync(path, lines('{"n":1}', '{"n":2}'))
    settled(path)
    const kept = new KeptLines(parse)
    await kept.read(path)
    truncateSync(path, 8)
    expect(await kept.read(path)).toEqual({ items: [{ n: 1 }], whole: 'shortened' })
    settled(path)
    await kept.read(path)
    writeFileSync(path, lines('{"n":7}'))
    expect(await kept.read(path)).toEqual({ items: [{ n: 7 }], whole: 'rewritten' })
  })

  it('reads again a file read too soon after it changed, since its marks cannot say', async () => {
    const path = join(tmp(), 'runs.jsonl')
    writeFileSync(path, lines('{"n":1}'))
    const kept = new KeptLines(parse)
    await kept.read(path)
    // The same size, written within the same clock tick as the read before.
    writeFileSync(path, lines('{"n":9}'))
    expect((await kept.read(path))?.items).toEqual([{ n: 9 }])
    // And once the change is far enough behind the read, nothing more.
    const later = new KeptLines(parse, () => Date.now() + RACY_MS)
    await later.read(path)
    expect((await later.read(path))?.whole).toBeNull()
  })

  it('answers a last line with no newline yet, and keeps it only once it ends', async () => {
    const path = join(tmp(), 'runs.jsonl')
    writeFileSync(path, `${lines('{"n":1}')}{"n":2`)
    settled(path)
    const kept = new KeptLines(parse)
    expect((await kept.read(path))?.items).toEqual([{ n: 1 }, null])
    appendFileSync(path, '3}\n')
    expect(await kept.read(path)).toEqual({ items: [{ n: 1 }, { n: 23 }], whole: null })
  })

  it('answers null where there is no file, and for one taken away after it was read', async () => {
    const dir = tmp()
    const kept = new KeptLines(parse)
    expect(await kept.read(join(dir, 'none.jsonl'))).toBeNull()
    const path = join(dir, 'runs.jsonl')
    writeFileSync(path, lines('{"n":1}'))
    settled(path)
    await kept.read(path)
    renameSync(path, join(dir, 'gone'))
    expect(await kept.read(path)).toBeNull()
  })
})

describe('KeptFile', () => {
  it('parses a file once while it stays the same, and hands each caller its own copy', async () => {
    const path = join(tmp(), 'task.yaml')
    writeFileSync(path, 'a: 1\n')
    settled(path)
    let parsed = 0
    const kept = new KeptFile(
      (text) => {
        parsed++
        return { text }
      },
      (value) => ({ ...value }),
    )
    const one = await kept.read(path)
    const two = await kept.read(path)
    expect([one?.whole, two?.whole, parsed]).toEqual(['first', null, 1])
    expect(two?.value).toEqual(one?.value)
    expect(two?.value).not.toBe(one?.value)
    writeFileSync(path, 'a: 2\n')
    expect((await kept.read(path))?.value).toEqual({ text: 'a: 2\n' })
    expect(parsed).toBe(2)
  })
})

describe('readTaskFileAt', () => {
  it('says a broken task file is invalid and a missing one absent, as it always did', async () => {
    const dir = tmp()
    expect(await readTaskFileAt(join(dir, 'none.yaml'))).toEqual({ kind: 'absent' })
    writeFileSync(join(dir, 'task.yaml'), 'id: [\n')
    expect((await readTaskFileAt(join(dir, 'task.yaml'))).kind).toBe('invalid')
  })
})
