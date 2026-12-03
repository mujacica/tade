import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Answer, RemoteLink } from '@tade/remotes-core'
import { EventLog } from '@tade/workbench/events'
import { ensureMachine } from '@tade/workbench/machine-file'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { FleetFeeds, QUICK_APART_MS } from '../../src/wire/feeds.ts'

// What an exchange between two machines costs as this machine's own journal
// grows. Each one read every `remote_synced` line ever written, and most write
// another: 2,500 after a fortnight.
//
// **Counted where it can be, and processor time against the cost of the whole
// in the same run where it cannot** (`workbench/test/feeds.test.ts`).

const closing: EventLog[] = []
afterEach(async () => {
  for (const log of closing.splice(0)) await log.close()
})

let clock = Date.parse('2026-12-02T10:00:00Z')

interface Side {
  feeds: FleetFeeds
  log: EventLog
  id: string
  /** How many lines its journal handed back so far. */
  handed: () => number
  /** A window opened again on the same home. */
  again: () => FleetFeeds
}

async function side(name: string, journal = ''): Promise<Side> {
  const home = tmp(`tade-fleet-${name}-`)
  const file = (await ensureMachine(home, clock)).file
  if (journal !== '') writeFileSync(join(home, 'events.jsonl'), journal)
  const log = await EventLog.open({
    path: join(home, 'events.jsonl'),
    indexPath: join(home, 'events.jsonl.db'),
  })
  closing.push(log)
  let handed = 0
  const again = () =>
    new FleetFeeds({
      home,
      configPath: () => join(home, 'config.yaml'),
      machine: () => file,
      name: () => name,
      notes: () => [],
      secrets: () => new Set(),
      lines: async (types, since) => {
        const lines = await log.read({ types, since })
        handed += lines.length
        return lines
      },
      log: async (line) => {
        await log.append(line)
      },
      say: () => {},
      draw: () => {},
      now: () => {
        clock += 1_000
        return clock
      },
    })
  return { feeds: again(), log, id: file.id, handed: () => handed, again }
}

const reach = (far: Side) => () => ({
  link: {
    request: async (_name: string, _path: string, body: unknown): Promise<Answer> => ({
      status: 200,
      body: JSON.parse(
        JSON.stringify(await far.feeds.web()(JSON.parse(JSON.stringify(body)), 'd1', 'mac')),
      ),
    }),
  } as never,
  remote: { name: 'vps' } as never,
  live: true,
})

/** One exchange with `vps`, as it is written down. */
const synced = (peer: string, n: number) => ({
  type: 'remote_synced' as const,
  detail: { with: 'vps', id: peer, way: 'to', word: n % 2 === 0 ? 'ahead' : 'in step' },
})

async function history(one: Side, peer: string, lines: number): Promise<void> {
  for (let n = 0; n < lines; n++) await one.log.append(synced(peer, n))
}

/** A journal of exchanges written down over months, as its file. */
const months = (peer: string, lines: number) =>
  Array.from({ length: lines }, (_, n) =>
    JSON.stringify({
      seq: n + 1,
      ts: '2026-11-22T10:00:00.000Z',
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      ...synced(peer, n),
    }),
  )
    .map((line) => `${line}\n`)
    .join('')

/** What `work` costs, in milliseconds of this process's processor time. */
async function cpu(work: () => Promise<unknown>): Promise<number> {
  const from = process.cpuUsage()
  await work()
  const used = process.cpuUsage(from)
  return (used.user + used.system) / 1_000
}

describe('what an exchange costs', () => {
  const LINES = 20_000
  const EXCHANGES = 8

  it(`goes by what is new: ${EXCHANGES} exchanges cost less than reading ${LINES} old ones once`, async () => {
    const vps = await side('vps')
    const mac = await side('mac', months(vps.id, LINES))
    const whole = await cpu(() => mac.feeds.share('vps', reach(vps)))
    const read = mac.handed()
    expect(read).toBeGreaterThanOrEqual(LINES)
    const more = await cpu(async () => {
      for (let n = 0; n < EXCHANGES; n++) {
        await mac.log.append({ type: 'said', detail: { text: `line ${n}` } })
        await mac.feeds.share('vps', reach(vps))
      }
    })
    expect(more).toBeLessThan(whole)
    // Two lines an exchange at the most: what it wrote, and what was settled meanwhile.
    expect(mac.handed() - read).toBeLessThanOrEqual(EXCHANGES * 2)
  })
})

describe('an exchange brought by what happened', () => {
  it(`is never closed, and begins no oftener than one in ${QUICK_APART_MS} ms while lines keep coming`, async () => {
    const vps = await side('vps')
    const mac = await side('mac')
    const asked: { at: number; close: boolean }[] = []
    const door = reach(vps)()
    const counted = () => ({
      ...door,
      link: {
        request: (name: string, path: string, body: { close?: boolean; have?: unknown }) => {
          // An exchange opens by saying what is held; a round after it is the same exchange.
          if (body.have !== undefined)
            asked.push({ at: performance.now(), close: body.close === true })
          return (door.link as RemoteLink).request(name, path, body as never)
        },
      } as never,
    })
    // The first is whole, and closed: where the two stand.
    await mac.feeds.beat(['vps'], counted)
    expect(asked.at(-1)?.close).toBe(true)
    const first = asked.length
    // What an agent says and spends is nothing a wait reads.
    mac.feeds.heard('usage')
    mac.feeds.heard('output')
    let n = 0
    while (asked.length < first + 3) {
      await mac.log.append({ type: 'task_done', task: `p/t${n++}`, detail: {} })
      mac.feeds.heard('task_done')
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    mac.feeds.stop()
    const quick = asked.slice(first)
    expect(quick.every((one) => !one.close)).toBe(true)
    for (let i = 1; i < quick.length; i++) {
      const apart = (quick[i]?.at ?? 0) - (quick[i - 1]?.at ?? 0)
      expect(apart).toBeGreaterThan(QUICK_APART_MS - 50)
    }
  })

  it('follows a task there standing differently, and nothing else its projection says', async () => {
    const vps = await side('vps')
    const mac = await side('mac')
    let asked = 0
    const door = reach(vps)()
    const counted = () => ({
      ...door,
      link: {
        request: (name: string, path: string, body: unknown) => {
          asked++
          return (door.link as RemoteLink).request(name, path, body as never)
        },
      } as never,
    })
    const held = (mark: string, spend: number) =>
      ({
        projection: {
          tasks: [{ id: 'app/one', mark, state: 'working', parked: false, spend }],
        },
      }) as never
    await mac.feeds.beat(['vps'], counted)
    const first = asked
    mac.feeds.linkMoved('vps', held('working', 1))
    mac.feeds.linkMoved('vps', held('working', 2))
    mac.feeds.linkMoved('vps', held('done', 3))
    while (asked === first) await new Promise((resolve) => setTimeout(resolve, 5))
    mac.feeds.stop()
    expect(asked).toBe(first + 1)
  })
})

describe('where two machines stand, read a line at a time', () => {
  /** Settings both machines changed apart since the last `in step`, over the whole journal. */
  async function counted(one: Side, name: string): Promise<number> {
    let n = 0
    for (const line of await one.log.read({ types: ['settings_conflict', 'remote_synced'] })) {
      if (line.detail.with !== name) continue
      if (line.type === 'remote_synced' && line.detail.word === 'in step') n = 0
      else if (line.type === 'settings_conflict') n++
    }
    return n
  }

  it('counts what both changed apart as a journal read from its start does, and starts again at in step', async () => {
    const mac = await side('mac')
    const vps = await side('vps')
    let feeds = mac.feeds
    const seen: number[] = []
    for (let n = 0; n < 24; n++) {
      if (n % 3 === 1) {
        await mac.log.append({ type: 'settings_conflict', detail: { with: 'vps', path: `a${n}` } })
        await mac.log.append({ type: 'settings_conflict', detail: { with: 'nas', path: `b${n}` } })
      }
      // Another word now and then, as a line that arrives mid-exchange makes it.
      if (n % 5 === 4) {
        await mac.log.append({
          type: 'remote_synced',
          detail: { with: 'vps', id: vps.id, word: n % 2 === 0 ? 'in step' : 'ahead' },
        })
      }
      // A window opened again on the same journal says what the one before it would.
      if (n % 7 === 6) feeds = mac.again()
      const before = await counted(mac, 'vps')
      await feeds.share('vps', reach(vps))
      const conflicts = feeds.syncedWith('vps')?.state.conflicts
      expect(conflicts).toBe(before)
      seen.push(before)
    }
    expect(seen).toContain(0)
    expect(Math.max(...seen)).toBeGreaterThan(1)
  })

  it('writes the word a window opened again finds changed, and nothing where it is the same', async () => {
    const mac = await side('mac')
    const vps = await side('vps')
    await history(mac, vps.id, 4)
    const words = async () =>
      (await mac.log.read({ types: ['remote_synced'] })).map((one) => one.detail.word)
    await mac.feeds.share('vps', reach(vps))
    expect(await words()).toEqual(['ahead', 'in step', 'ahead', 'in step'])
    await history(mac, vps.id, 1)
    await mac.again().share('vps', reach(vps))
    expect(await words()).toEqual(['ahead', 'in step', 'ahead', 'in step', 'ahead', 'in step'])
  })

  it('counts a line once where two exchanges are made at once', async () => {
    const mac = await side('mac')
    const vps = await side('vps')
    await mac.feeds.share('vps', reach(vps))
    await mac.log.append({ type: 'settings_conflict', detail: { with: 'vps', path: 'a' } })
    const nas = await side('nas')
    await Promise.all([mac.feeds.share('vps', reach(vps)), mac.feeds.share('nas', reach(nas))])
    expect(mac.feeds.syncedWith('vps')?.state.conflicts).toBe(1)
  })
})
