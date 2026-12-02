import { appendFileSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { countReads, type Reads } from '../../../test/fixtures/reads.ts'
import { linesFrom, READ_CHUNK, tailOf } from '../src/file-lines.ts'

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
