import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { countReads, type Reads } from '../../../../test/fixtures/reads.ts'
import { type ConversationFormat, derivedHex } from '../src/conversation.ts'
import { ConversationRecord, ConversationRecords } from '../src/conversation-file.ts'
import { conversationCopyPath, SharedConversation } from '../src/conversation-share.ts'

// What keeping one conversation on two machines costs, in bytes read: what is
// new, and never the whole. A month's conversation is 600 MB; merging two
// copies of it that differed by a turn read both, held 3 GB and froze the
// window for 15 seconds, and every start of the orchestrator read both again.

const FORMAT: ConversationFormat = {
  read(line) {
    const entry = JSON.parse(line) as Record<string, unknown>
    return {
      kind: 'entry',
      id: String(entry.id),
      parent: (entry.parent as string | null) ?? null,
      at: String(entry.at),
      message: true,
      opens: entry.role === 'user',
      side: false,
      text: line,
    }
  },
  localised: (text) => text,
  copied: (text, to) => JSON.stringify({ ...JSON.parse(text), id: to.id, parent: to.parent }),
  marker: ({ id, parent, text, at }) => JSON.stringify({ role: 'user', id, parent, at, text }),
  pointer: () => null,
  header: () => null,
  idFor: (seed) => derivedHex(seed).slice(0, 12),
}

let minute = 0
const entry = (id: string, parent: string | null, text = 'x'.repeat(2_000)) =>
  JSON.stringify({
    role: id.endsWith('u') ? 'user' : 'assistant',
    id,
    parent,
    at: new Date(Date.parse('2026-12-01T00:00:00Z') + ++minute * 60_000).toISOString(),
    text,
  })

const THERE = '00000000-0000-4000-8000-000000000002'
const HERE = { id: '00000000-0000-4000-8000-000000000001', name: 'mac' }

/** A conversation of about 8 MB, the same here and in the copy of another machine's. */
function both(records?: ConversationRecords) {
  const home = tmp('tade-cost-')
  const record = join(home, 'record.jsonl')
  const copy = conversationCopyPath(home, THERE)
  const lines: string[] = []
  let parent: string | null = null
  for (let n = 0; n < 4_000; n++) {
    const id = `${n}${n % 2 ? 'a' : 'u'}`
    lines.push(entry(id, parent))
    parent = id
  }
  mkdirSync(join(home, 'machines', THERE), { recursive: true })
  writeFileSync(record, `${lines.join('\n')}\n`)
  writeFileSync(copy, `${lines.join('\n')}\n`)
  const open = () =>
    new SharedConversation({
      home,
      me: HERE,
      harness: 'toy',
      format: FORMAT,
      record,
      take: async (taken) => appendFileSync(record, `${taken.join('\n')}\n`),
      ...(records ? { records } : {}),
    })
  return { home, record, copy, leaf: parent as string, open, size: statSync(record).size }
}

let reads: Reads | null = null
afterEach(() => {
  reads?.stop()
  reads = null
})

describe('what one conversation on two machines costs', () => {
  it('merges two copies that went apart by a turn from that turn, and reads neither record whole', async () => {
    const { record, copy, leaf, open, size } = both()
    appendFileSync(record, `${entry('mac-u', leaf)}\n${entry('mac-a', 'mac-u')}\n`)
    appendFileSync(copy, `${entry('vps-u', leaf)}\n${entry('vps-a', 'vps-u')}\n`)
    const shared = open()
    await shared.known([{ id: THERE, name: 'vps' }])
    reads = await countReads()
    const [settled] = await shared.settle(true)
    expect(settled).toMatchObject({ from: 'vps', took: 5, merged: { trunk: 'mac', other: 'vps' } })
    // The two turns, what was appended, and a look at each record's end.
    expect(reads.bytes).toBeLessThan(64 * 1024)
    expect(reads.bytes).toBeLessThan(size / 100)
    // And again: nothing to do, nothing read but each end.
    reads.from()
    expect(await shared.settle(true)).toMatchObject([{ took: 0 }])
    expect(reads.bytes).toBeLessThan(4 * 1024)
  })

  it('takes in an hour of another machine’s turns, reading each entry and nothing before it', async () => {
    const { copy, leaf, open, size } = both()
    const shared = open()
    await shared.known([{ id: THERE, name: 'vps' }])
    await shared.settle(false)
    reads = await countReads()
    let parent = leaf
    for (let n = 0; n < 120; n++) {
      const id = `vps-${n}u`
      appendFileSync(copy, `${entry(id, parent)}\n`)
      parent = id
      expect(await shared.settle(false)).toMatchObject([{ from: 'vps', took: 1 }])
    }
    // Each entry read as it came, read to take it, and read once in this record.
    expect(reads.bytes).toBeLessThan(120 * 16 * 1024)
    expect(reads.bytes).toBeLessThan(size)
  })

  it('reads nothing again when the orchestrator is started again', async () => {
    const records = new ConversationRecords()
    const { open } = both(records)
    const first = open()
    await first.known([{ id: THERE, name: 'vps' }])
    reads = await countReads()
    const again = open()
    await again.known([{ id: THERE, name: 'vps' }])
    expect(await again.settle(false)).toMatchObject([{ took: 0 }])
    expect(again.own).toBe(first.own)
    expect(reads.bytes).toBeLessThan(4 * 1024)
    // Another sign-in's record is another record, and the last is let go of.
    expect(records.own('/elsewhere.jsonl', FORMAT)).not.toBe(first.own)
  })

  it('refuses to merge two copies that hold different entries under one id, as it always did', async () => {
    const { record, copy, leaf, open } = both()
    appendFileSync(record, `${entry('same', leaf, 'said here')}\n${entry('mac-u', 'same')}\n`)
    appendFileSync(copy, `${entry('same', leaf, 'said there')}\n${entry('vps-u', 'same')}\n`)
    const shared = open()
    await shared.known([{ id: THERE, name: 'vps' }])
    expect(await shared.settle(true)).toEqual([
      {
        from: 'vps',
        took: 0,
        refused:
          'mac and vps hold different entries under one id, same, so neither is taken over the other',
      },
    ])
  })

  it('takes in a whole conversation a piece at a time where this machine holds none of it', async () => {
    const { record, copy, home } = both()
    const taken: number[] = []
    const shared = new SharedConversation({
      home,
      me: HERE,
      harness: 'toy',
      format: FORMAT,
      record: `${record}.new`,
      take: async (lines) => {
        taken.push(lines.reduce((sum, line) => sum + line.length + 1, 0))
        appendFileSync(`${record}.new`, `${lines.join('\n')}\n`)
      },
    })
    await shared.known([{ id: THERE, name: 'vps' }])
    expect(await shared.settle(false)).toMatchObject([{ from: 'vps', took: 4_000 }])
    expect(taken.length).toBeGreaterThan(4)
    expect(Math.max(...taken)).toBeLessThan(1.5 * 1024 * 1024)
    expect(taken.reduce((sum, one) => sum + one, 0)).toBe(statSync(copy).size)
  })

  it('counts a record that was rewritten under it from the start', async () => {
    const { record, copy, leaf, open } = both()
    appendFileSync(copy, `${entry('vps-u', leaf)}\n`)
    const shared = open()
    await shared.known([{ id: THERE, name: 'vps' }])
    writeFileSync(record, `${entry('other-u', null)}\n`)
    // Nothing in common any more: a fork, which waits for the lease.
    expect(await shared.settle(false)).toEqual([{ from: 'vps', took: 0 }])
    expect(shared.own.entries).toBe(1)
    expect(shared.own.has('other-u')).toBe(true)
    expect(shared.own.has(leaf)).toBe(false)
  })

  it('answers two looks at once with one reading each, and never holds an entry twice', async () => {
    const { record, leaf } = both()
    const one = new ConversationRecord(record, FORMAT)
    await Promise.all([one.look(), one.look()])
    expect(one.entries).toBe(4_000)
    appendFileSync(record, `${entry('last-u', leaf)}\n`)
    await Promise.all([one.look(), one.look()])
    expect(one.entries).toBe(4_001)
    expect((await one.only(['last-u', 'nobody'])).ids).toEqual(['last-u'])
  })
})
