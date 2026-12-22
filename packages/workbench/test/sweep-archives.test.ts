import { existsSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  archivesToPrune,
  ConfigSchema,
  conversationsKeptOf,
  type EventInput,
  type TadeEvent,
} from '@tade/core'
import type { ArchivedConversation, WorkerAdapter } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { type SweepDeps, sweepDisk } from '../src/sweep.ts'

// Archived conversations of removed tasks are let go of by the disk sweep,
// oldest first: past `conversations.keep`'s days, or while all of them are over
// its gigabytes. Each one deleted is a `conversation_pruned` line.

const DAY = 86_400_000
const MB = 1024 ** 2

/** A harness whose archive is the files in `dir`, as the durable one lists its own. */
function archiving(dir: string): WorkerAdapter {
  return {
    id: 'archiving',
    capabilities: { scratch: false },
    records: () => [dir],
    archived: async (): Promise<ArchivedConversation[]> =>
      readdirSync(dir).map((name) => {
        const there = statSync(join(dir, name))
        return { key: name, path: join(dir, name), bytes: there.size, at: there.mtimeMs }
      }),
  } as unknown as WorkerAdapter
}

/** `conversations.keep` as the two numbers it says. */
const keeping = ({ keep_days, keep_gb }: { keep_days: number; keep_gb: number }) => ({
  keep: `${keep_days} days, ${keep_gb} GB`,
})

function world(conversations: { keep_days: number; keep_gb: number }) {
  const home = tmp('tade-archives-home-')
  const dir = join(tmp('tade-archives-runs-'), 'archive')
  mkdirSync(dir, { recursive: true })
  const events: TadeEvent[] = []
  let config = ConfigSchema.parse({ conversations: keeping(conversations) })
  const deps: SweepDeps = {
    home,
    config: () => config,
    log: {
      read: async () => [],
      append: async (input: EventInput) => {
        const line = { seq: events.length, ts: new Date().toISOString(), ...input } as TadeEvent
        events.push(line)
        return line
      },
    },
    lanes: () => [],
    adapters: () => [archiving(dir)],
  }
  /** An archive of `mb` megabytes, archived `days` ago. */
  const archived = (name: string, days: number, mb = 1) => {
    const path = join(dir, `${name}.sqlite.gz`)
    writeFileSync(path, Buffer.alloc(mb * MB))
    const then = new Date(Date.now() - days * DAY)
    utimesSync(path, then, then)
    return path
  }
  return {
    events,
    archived,
    set: (next: { keep_days: number; keep_gb: number }) => {
      config = ConfigSchema.parse({ conversations: keeping(next) })
    },
    sweep: () => sweepDisk(deps, { apply: true, signal: new AbortController().signal }),
    pruned: () => events.filter((one) => one.type === 'conversation_pruned'),
  }
}

describe('archived conversations of removed tasks', () => {
  it('are kept 14 days and 10 GB unless somebody says otherwise, and archived by default', () => {
    expect(conversationsKeptOf(ConfigSchema.parse({}))).toEqual({
      how: 'archive',
      days: 14,
      gb: 10,
    })
  })

  it('go once archived longer ago than keep_days, each with a line saying so', async () => {
    const w = world({ keep_days: 14, keep_gb: 0 })
    const old = w.archived('old', 20)
    const young = w.archived('young', 3)
    const done = await w.sweep()
    expect(done.trouble).toEqual([])
    expect(existsSync(old)).toBe(false)
    expect(existsSync(young)).toBe(true)
    expect(w.pruned()).toHaveLength(1)
    expect(w.pruned()[0]?.detail).toMatchObject({
      harness: 'archiving',
      path: old,
      bytes: MB,
      because: 'it was archived 20 days ago',
    })
    expect(done.tallies.transcripts.paths).toEqual([old])
  })

  it('go oldest first while the archive is over keep_gb, until it fits', async () => {
    const w = world({ keep_days: 0, keep_gb: 2.5 / 1024 })
    const first = w.archived('first', 5)
    const second = w.archived('second', 4)
    const third = w.archived('third', 3)
    const fourth = w.archived('fourth', 2)
    await w.sweep()
    expect([first, second].map(existsSync)).toEqual([false, false])
    expect([third, fourth].map(existsSync)).toEqual([true, true])
    expect(w.pruned().map((one) => one.detail.path)).toEqual([first, second])
    expect(String(w.pruned()[0]?.detail.because)).toMatch(/past .* and it was the oldest/)
  })

  it('follow the setting as it is at each pass, and nought turns a limit off', async () => {
    const w = world({ keep_days: 0, keep_gb: 0 })
    const old = w.archived('old', 30)
    await w.sweep()
    expect(existsSync(old)).toBe(true)
    expect(w.pruned()).toEqual([])
    w.set({ keep_days: 60, keep_gb: 0 })
    await w.sweep()
    expect(existsSync(old)).toBe(true)
    w.set({ keep_days: 7, keep_gb: 0 })
    await w.sweep()
    expect(existsSync(old)).toBe(false)
    expect(w.pruned()).toHaveLength(1)
  })
})

describe('the rule, pure', () => {
  const at = (days: number) => Date.now() - days * DAY
  it('takes by age, then by size from the oldest of what is left', () => {
    const now = Date.now()
    const list = [
      { path: 'c', bytes: 5, at: at(1) },
      { path: 'a', bytes: 5, at: at(30) },
      { path: 'b', bytes: 5, at: at(10) },
    ]
    expect(archivesToPrune(list, now, 14, 6).map((one) => one.path)).toEqual(['a', 'b'])
    expect(archivesToPrune(list, now, 14, 0).map((one) => one.path)).toEqual(['a'])
    expect(archivesToPrune(list, now, 0, 0)).toEqual([])
  })
})
