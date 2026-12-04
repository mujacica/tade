import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { countReads, type Reads } from '../../../../test/fixtures/reads.ts'
import type { ConversationFormat } from '../src/conversation.ts'
import { ConversationRecord, type KeepRead } from '../src/conversation-file.ts'
import { conversationKeptDir, keptPath } from '../src/conversation-kept.ts'
import { conversationCopyPath, SharedConversation } from '../src/conversation-share.ts'

// What was read of a conversation's record is kept past a restart, so a start
// reads what came after and not 700 MB again — and is never trusted where the
// record is not the one it was read from: shorter, put in place anew,
// rewritten, read by another machine, or made canonical another way now.

const FORMAT: ConversationFormat = {
  read(line) {
    const entry = JSON.parse(line) as Record<string, unknown>
    if (entry.kind === 'note') return { kind: 'kept' }
    return {
      kind: 'entry',
      id: String(entry.id),
      parent: (entry.parent as string | null) ?? null,
      at: String(entry.at),
      message: true,
      opens: true,
      side: false,
      text: line,
      ...(entry.file ? { beside: [{ name: String(entry.file), path: null }] } : {}),
    }
  },
  localised: (text) => text,
  copied: (text) => text,
  marker: ({ text }) => text,
  pointer: () => null,
  header: () => null,
  idFor: (seed) => seed,
}

const HERE = '00000000-0000-4000-8000-000000000001'
const THERE = '00000000-0000-4000-8000-000000000002'

let minute = 0
const entry = (id: string, text = 'x'.repeat(2_000), more: Record<string, unknown> = {}) =>
  JSON.stringify({
    id,
    parent: null,
    at: new Date(Date.parse('2026-12-01T00:00:00Z') + ++minute * 60_000).toISOString(),
    text,
    ...more,
  })

/** A record of about 4 MB, with a note of the harness's own and a file named beside it. */
function record(): { home: string; path: string; keep: KeepRead } {
  const home = tmp('tade-kept-')
  const path = join(home, 'record.jsonl')
  const lines: string[] = []
  for (let n = 0; n < 2_000; n++) {
    lines.push(entry(`e${n}`, 'x'.repeat(2_000), n === 7 ? { file: 'big.txt' } : {}))
    if (n === 3) lines.push(JSON.stringify({ kind: 'note' }))
  }
  writeFileSync(path, `${lines.join('\n')}\n`)
  return { home, path, keep: { dir: conversationKeptDir(home), machine: HERE } }
}

/** What a record holds, as everything that asks it reads it. */
function held(one: ConversationRecord) {
  return {
    entries: one.entries,
    first: one.entryAt(0),
    last: one.entryAt(one.entries - 1),
    chain: one.chainAt(one.entries),
    middle: one.chainAt(1_000),
    beside: [...one.beside],
    placeOfLast: one.placeOf(JSON.parse(readLast(one)).at),
  }
}

function readLast(one: ConversationRecord): string {
  // Its last whole line: one cut short is not read.
  const text = readFileSync(one.path, 'utf8')
  return text.slice(0, text.lastIndexOf('\n')).split('\n').at(-1) as string
}

let reads: Reads | null = null
afterEach(() => {
  reads?.stop()
  reads = null
})

describe('what was read of a record, kept past a restart', () => {
  it('reads only what was appended since, and holds what a whole read holds', async () => {
    const { path, keep } = record()
    const before = new ConversationRecord(path, FORMAT, keep)
    expect(await before.opening()).toMatchObject({
      why: 'nothing was kept of reading it before',
      doubted: false,
    })
    await before.look()
    appendFileSync(path, `${entry('later-1')}\n${entry('later-2')}\n`)

    reads = await countReads()
    const again = new ConversationRecord(path, FORMAT, keep)
    expect(await again.opening()).toBeNull()
    await again.look()
    // The end checked, 32 entries read again, and what came after: never the 4 MB.
    expect(reads.bytes).toBeLessThan(1024 * 1024 + 200 * 1024)
    reads.stop()
    reads = null

    const whole = new ConversationRecord(path, FORMAT)
    await whole.look()
    expect(held(again)).toEqual(held(whole))
    expect(again.has('later-2')).toBe(true)
    expect(await again.canonical(1_999)).toEqual(await whole.canonical(1_999))
  })

  it('is kept again once much more was read, so the next start does not read that again', async () => {
    const { path, keep } = record()
    await new ConversationRecord(path, FORMAT, keep).look()
    const grown: string[] = []
    for (let n = 0; n < 9_000; n++) grown.push(entry(`grown-${n}`))
    appendFileSync(path, `${grown.join('\n')}\n`)
    await new ConversationRecord(path, FORMAT, keep).look()
    reads = await countReads()
    const third = new ConversationRecord(path, FORMAT, keep)
    await third.look()
    expect(third.entries).toBe(11_000)
    expect(reads.bytes).toBeLessThan(1024 * 1024 + 200 * 1024)
  })

  const doubts: [string, (path: string, keep: KeepRead) => KeepRead, string][] = [
    [
      'is read whole where it is shorter than when it was last read',
      (path, keep) => {
        truncateSync(path, 3_000_000)
        return keep
      },
      'it is shorter than when it was last read',
    ],
    [
      'is read whole where it was put in place anew, whatever it holds',
      (path, keep) => {
        writeFileSync(`${path}.new`, readFileSync(path))
        renameSync(`${path}.new`, path)
        return keep
      },
      'it is not the file that was read before: it was put in place anew',
    ],
    [
      'is read whole where its end is not what it was',
      (path, keep) => {
        const text = readFileSync(path, 'utf8')
        writeFileSync(path, `${text.slice(0, -50)}${'y'.repeat(48)}"}\n`)
        return keep
      },
      'it was rewritten since it was last read',
    ],
    [
      'is read whole where the entries it kept are no longer there',
      (path, keep) => {
        const lines = readFileSync(path, 'utf8').trim().split('\n')
        // The same length, the same last MB: every entry before it changed in place.
        const changed = lines.map((line, n) =>
          n < lines.length - 600 ? line.replace(/"id":"e/, '"id":"f') : line,
        )
        writeFileSync(path, `${changed.join('\n')}\n`)
        return keep
      },
      'what was kept of reading it does not agree with it any more',
    ],
    [
      'is read whole where another machine kept what it read',
      (_path, keep) => ({ ...keep, machine: THERE }),
      'what was kept of reading it was written by another machine',
    ],
    [
      'is read whole where what was kept cannot be read',
      (path, keep) => {
        const kept = keptPath(keep.dir, path)
        const bytes = readFileSync(kept)
        bytes.writeUInt8(bytes.readUInt8(bytes.length - 100) ^ 1, bytes.length - 100)
        writeFileSync(kept, bytes)
        return keep
      },
      'what was kept of reading it before could not be read: it is not whole',
    ],
  ]

  it.each(doubts)('%s, and says why', async (_name, change, why) => {
    const { path, keep } = record()
    await new ConversationRecord(path, FORMAT, keep).look()
    const now = change(path, keep)
    const again = new ConversationRecord(path, FORMAT, now)
    expect(await again.opening()).toMatchObject({ why, doubted: true })
    await again.look()
    const whole = new ConversationRecord(path, FORMAT)
    await whole.look()
    expect(held(again)).toEqual(held(whole))
  })

  it('is read whole where the record is made canonical another way now', async () => {
    const { path, keep } = record()
    await new ConversationRecord(path, FORMAT, keep).look()
    const other: ConversationFormat = {
      ...FORMAT,
      read: (line) => {
        const read = FORMAT.read(line)
        return read.kind === 'entry' ? { ...read, text: `${read.text} ` } : read
      },
    }
    const again = new ConversationRecord(path, other, keep)
    expect(await again.opening()).toMatchObject({
      why: 'what was kept of reading it does not agree with it any more',
    })
  })

  it('lets go of what was kept the moment a running look finds the record rewritten', async () => {
    const { path, keep } = record()
    const one = new ConversationRecord(path, FORMAT, keep)
    await one.look()
    expect(existsSync(keptPath(keep.dir, path))).toBe(true)
    writeFileSync(path, `${entry('other')}\n`)
    await one.look()
    expect(one.entries).toBe(1)
    // Kept again from what is there now: never the record it was.
    const again = new ConversationRecord(path, FORMAT, keep)
    expect(await again.opening()).toBeNull()
    await again.look()
    expect(again.entries).toBe(1)
    expect(again.has('e0')).toBe(false)
  })

  it('says where it cannot be kept, once, and carries on', async () => {
    const { home, path } = record()
    writeFileSync(join(home, 'not-a-folder'), '')
    const said: string[] = []
    const keep = {
      dir: join(home, 'not-a-folder'),
      machine: HERE,
      warn: (t: string) => said.push(t),
    }
    const one = new ConversationRecord(path, FORMAT, keep)
    await one.look()
    // Past what has it kept again at once: tried again, and not said again.
    appendFileSync(path, `${entry('big', 'z'.repeat(17 * 1024 * 1024))}\n`)
    await one.look()
    expect(one.entries).toBe(2_001)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/could not be kept, so the next start reads it whole/)
  })
})

describe('a start that reads the conversation whole', () => {
  function shared(home: string, path: string, said: string[]) {
    return new SharedConversation({
      home,
      me: { id: HERE, name: 'mac' },
      harness: 'toy',
      format: FORMAT,
      record: path,
      take: async (lines) => appendFileSync(path, `${lines.join('\n')}\n`),
      say: (text) => said.push(text),
    })
  }

  it('says so where what was kept did not hold, and nothing where it did', async () => {
    const { home, path } = record()
    const copy = conversationCopyPath(home, THERE)
    mkdirSync(join(copy, '..'), { recursive: true })
    writeFileSync(copy, readFileSync(path))
    const said: string[] = []
    // A small record with nothing kept yet is read in a moment: not said.
    await shared(home, path, said).known([{ id: THERE, name: 'vps' }])
    expect(said).toEqual([])
    await shared(home, path, said).known([{ id: THERE, name: 'vps' }])
    expect(said).toEqual([])
    truncateSync(copy, 1_000_000)
    await shared(home, path, said).known([{ id: THERE, name: 'vps' }])
    expect(said).toEqual([
      'Reading the conversation whole after this start, so a turn waits for it — the copy of vps’s (1 MB): it is shorter than when it was last read.',
    ])
  })
})
