import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Item, StreamOf } from '@tade/protocol/frames'
import type { Asker } from '@tade/protocol/serve'
import { EventLog } from '@tade/workbench/events'
import { ensureMachine } from '@tade/workbench/machine-file'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { AwayBackend } from '../../src/wire/away-link.ts'

// The laptop's copy of the orchestrator's replies is bounded with the journal
// that points at it, and goes when that journal is erased. These tests use the
// real files, journal and stream backend: no stand-in for the retention rule.

const KEEP = 256
const open: EventLog[] = []

afterEach(async () => {
  for (const log of open.splice(0)) await log.close().catch(() => {})
})

function repliesFile(home: string): string {
  return join(home, 'users', 'u_1', 'orchestrator', 'messages.jsonl')
}

function replies(home: string): { n: number; text: string }[] {
  const text = readFileSync(repliesFile(home), 'utf8').trim()
  if (text === '') return []
  return text.split('\n').map((line) => JSON.parse(line) as { n: number; text: string })
}

async function journal(
  home: string,
  over: { maxBytes?: number; indexed?: boolean } = {},
): Promise<EventLog> {
  const path = join(home, 'events.jsonl')
  const log = await EventLog.open({
    path,
    indexPath: over.indexed === true ? `${path}.db` : null,
    journal: { maxBytes: over.maxBytes ?? 16 * 1_048_576 },
  })
  open.push(log)
  return log
}

function awayBackend(home: string, log: EventLog): AwayBackend {
  return new AwayBackend({
    home,
    passkeyMs: () => 0,
    epoch: () => 'epoch',
    journal: {
      read: (filter) => log.read(filter),
      subscribe: (fn, filter) => log.subscribe(fn, filter),
    },
    append: (input) => log.append(input),
    server: () => null,
    own: () => null,
    asked: () => {},
  })
}

async function close(log: EventLog): Promise<void> {
  await log.close()
  open.splice(open.indexOf(log), 1)
}

const asker: Asker = { user: 'u_1', device: '0123456789abcdef', kind: 'phone' }
const stream: StreamOf = { kind: 'conversation', conversation: 'orchestrator:u_1' }

/** The conversation backlog the phone's stream would read from the start. */
async function backlog(backend: AwayBackend): Promise<Item[]> {
  return new Promise((resolve, reject) => {
    const items: Item[] = []
    const timer = setTimeout(() => reject(new Error('the stream never caught up')), 5_000)
    const following = backend.follow(
      asker,
      stream,
      0,
      (item) => items.push(item),
      () => {
        clearTimeout(timer)
        if (typeof following !== 'string') following.close()
        resolve(items)
      },
      () => {},
    )
    if (typeof following === 'string') {
      clearTimeout(timer)
      reject(new Error(following))
    }
  })
}

describe('a laptop’s orchestrator reply file', () => {
  it('is emptied when the journal is erased and begins a new epoch', async () => {
    const home = tmp('tade-away-reply-erasure-')
    const before = (await ensureMachine(home, Date.parse('2026-12-26T00:00:00Z'))).file
    const log = await journal(home)
    await awayBackend(home, log).reply('reply words that must be erased', [])
    await close(log)
    expect(readFileSync(repliesFile(home), 'utf8')).toContain('reply words that must be erased')

    // The laptop's erasure empties its journal; opening the home again mints
    // the new epoch in ensureMachine. The reply copy and a compaction temp
    // belong to that erasure, so no reply words are left on disk.
    writeFileSync(`${repliesFile(home)}.compacting`, 'half-written reply words')
    writeFileSync(join(home, 'events.jsonl'), '')
    const erased = await ensureMachine(home, Date.parse('2026-12-27T00:00:00Z'))
    expect(erased.newEpoch).toBe('the journal begins from nothing')
    expect(erased.file.id).toBe(before.id)
    expect(erased.file.epoch.id).not.toBe(before.epoch.id)
    expect(existsSync(repliesFile(home))).toBe(false)
    expect(existsSync(`${repliesFile(home)}.compacting`)).toBe(false)
  })

  it('stays bounded when the journal compacts and serves every reply pointer left', async () => {
    const home = tmp('tade-away-reply-compaction-')
    await ensureMachine(home, Date.parse('2026-12-26T00:00:00Z'))
    let log = await journal(home)
    let backend = awayBackend(home, log)
    for (let n = 0; n < KEEP + 14; n++) await backend.reply(`reply ${n}`, [])
    await close(log)

    // Opening the journal runs its compaction pass, which must compact the
    // reply file and its said_back pointers together.
    log = await journal(home)
    backend = awayBackend(home, log)
    const kept = replies(home)
    const pointers = await log.read({ types: ['said_back'] })
    expect(kept).toHaveLength(KEEP)
    expect(pointers).toHaveLength(KEEP)
    expect(kept.map((one) => one.n)).toEqual(pointers.map((one) => one.detail.n))

    const items = await backlog(backend)
    const carried = items.filter((one) => one.type === 'said_back')
    expect(carried).toHaveLength(pointers.length)
    for (const pointer of pointers) {
      const item = carried.find((one) => one.seq === pointer.seq)
      const n = pointer.detail.n as number
      expect(item?.message?.text).toBe(`reply ${n - 1}`)
    }

    // Numbers are the file's own, not its new length: after old lines go, the
    // next reply and its pointer still agree, and the stream reads its words.
    const next = await backend.reply('reply after compaction', [])
    expect(next?.detail.n).toBe(KEEP + 15)
    const after = await backlog(backend)
    expect(after.find((one) => one.seq === next?.seq)?.message?.text).toBe('reply after compaction')
  })

  it('keeps the real index and stream right when both compaction passes run', async () => {
    const home = tmp('tade-away-reply-two-passes-')
    await ensureMachine(home, Date.parse('2026-12-26T00:00:00Z'))
    let log = await journal(home, { indexed: true })
    const backend = awayBackend(home, log)
    for (let n = 0; n < KEEP + 14; n++) await backend.reply(`reply ${n}`, [])
    for (let n = 0; n < 20; n++) {
      await log.append({
        type: 'output',
        task: null,
        detail: { bytes: 2048, pad: 'x'.repeat(2048) },
      })
    }
    await close(log)

    // The tiny ceiling makes the ordinary pass drop every output sample. The
    // reply pass then bounds the copy, and their combined result must take
    // both kinds of row out of the index the first open built.
    log = await journal(home, { indexed: true, maxBytes: 1024 })
    expect(await log.read({ types: ['output'] })).toEqual([])
    expect(replies(home)).toHaveLength(KEEP)
    const pointers = await log.read({ types: ['said_back'] })
    expect(pointers).toHaveLength(KEEP)
    expect(log.index?.count()).toBe((await log.read()).length)

    const carried = (await backlog(awayBackend(home, log))).filter(
      (one) => one.type === 'said_back',
    )
    expect(carried).toHaveLength(pointers.length)
    for (const pointer of pointers) {
      const item = carried.find((one) => one.seq === pointer.seq)
      expect(item?.message?.text).toBe(`reply ${(pointer.detail.n as number) - 1}`)
    }
  })

  it('drops words whose pointer the journal no longer holds', async () => {
    const home = tmp('tade-away-reply-orphan-')
    await ensureMachine(home, Date.parse('2026-12-26T00:00:00Z'))
    let log = await journal(home)
    const backend = awayBackend(home, log)
    for (let n = 0; n < 3; n++) await backend.reply(`reply ${n}`, [])
    await close(log)

    // The journal side of a coordinated compaction can be renamed just before
    // a crash, leaving the old reply file beside fewer pointers. The next open
    // takes the words no remaining pointer names out, without touching the rest.
    const path = join(home, 'events.jsonl')
    let dropped = false
    const kept = readFileSync(path, 'utf8')
      .trim()
      .split('\n')
      .filter((raw) => {
        const event = JSON.parse(raw) as { type: string; detail: { n?: number } }
        if (dropped || event.type !== 'said_back' || event.detail.n !== 1) return true
        dropped = true
        return false
      })
    writeFileSync(path, `${kept.join('\n')}\n`)

    log = await journal(home)
    expect(replies(home).map((one) => one.n)).toEqual([2, 3])
    const pointers = await log.read({ types: ['said_back'] })
    expect(pointers.map((one) => one.detail.n)).toEqual([2, 3])
    const carried = (await backlog(awayBackend(home, log))).filter(
      (one) => one.type === 'said_back',
    )
    expect(carried.map((one) => one.message?.text)).toEqual(['reply 1', 'reply 2'])
  })
})
