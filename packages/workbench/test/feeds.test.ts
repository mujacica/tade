import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  CHAIN_START,
  chainNext,
  feedDir,
  PeerRoom,
  peersBytes,
  stateHash,
  syncStateOf,
  travels,
} from '@tade/core'
import type { Answer } from '@tade/remotes-core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { compactJournal } from '../src/compact.ts'
import { EventLog } from '../src/events.ts'
import {
  answerFeeds,
  Feeds,
  type FeedsAsk,
  type FeedsLast,
  type Forked,
  GIVE_BYTES,
  lastOf,
  readFeeds,
  shareFeeds,
} from '../src/feeds.ts'
import { FleetWaits } from '../src/fleet-waits.ts'
import { ensureMachine, type MachineFile, mintEpoch, readMachine } from '../src/machine-file.ts'

// Every machine's journal on every other machine of the person's: real homes
// on disk, each with its journal written by the real `EventLog`, and the far
// half answered in-process with every request and answer through JSON as the
// wire carries them. The route is `@tade/web`'s test, the cadence the window's,
// and two real `tade serve` over sshd the rehearsal's.

const EXTRAS = { notes: 'n', settings: {}, pinned: [] }
const extras = async () => EXTRAS
const EXTRAS_SUMMARY = { feeds: [], ...EXTRAS }

interface Machine {
  name: string
  home: string
  file: MachineFile
  log: EventLog
  feeds: Feeds
}

let clock = Date.parse('2026-11-22T10:00:00Z')
const now = () => {
  clock += 1_000
  return clock
}

async function machine(name: string): Promise<Machine> {
  const home = tmp(`tade-feeds-${name}-`)
  const opened = await ensureMachine(home, now())
  const log = await EventLog.open({ path: join(home, 'events.jsonl'), indexPath: null })
  const feeds = await Feeds.open(home, { ...opened.file, name })
  return { name, home, file: opened.file, log, feeds }
}

/** The far side, as the wire carries it; `drop` makes the nth request fail as a link that went down. */
function wire(far: Machine, drop?: { after: number }) {
  let asked = 0
  const forks: Forked[] = []
  const call = async (ask: FeedsAsk): Promise<Answer> => {
    asked++
    if (drop !== undefined && asked > drop.after) throw new Error('the link went down')
    const body = await answerFeeds(far.feeds, JSON.parse(JSON.stringify(ask)) as FeedsAsk, {
      extras,
      now: now(),
      forked: async (fork) => {
        forks.push(fork)
      },
    })
    return { status: 200, body: JSON.parse(JSON.stringify(body)) }
  }
  return { call, asked: () => asked, forks }
}

function exchange(
  near: Machine,
  far: Machine,
  how: { drop?: { after: number }; last?: FeedsLast; quick?: boolean } = {},
) {
  const { drop, ...opts } = how
  const link = wire(far, drop)
  return {
    done: shareFeeds(near.feeds, link.call, { name: far.name, extras, now, ...opts }),
    link,
  }
}

const KINDS = [
  'task_created',
  'turn_done',
  'usage',
  'output',
  'said',
  'check_ran',
  'input',
] as const

async function write(one: Machine, n: number, pick: () => number = Math.random): Promise<void> {
  for (let i = 0; i < n; i++) {
    const type = KINDS[Math.floor(pick() * KINDS.length)] ?? 'said'
    await one.log.append({
      type,
      task: `p/t${Math.floor(pick() * 5)}`,
      detail: { text: `${one.name} ${i}` },
    })
  }
}

/** The lines of a machine's own journal that travel, exactly as written. */
function travelling(one: Machine): string[] {
  return readFileSync(join(one.home, 'events.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line !== '' && travels((JSON.parse(line) as { type: string }).type))
}

/** The lines another machine holds of this one's journal. */
function copyOf(holder: Machine, of: Machine): string[] {
  const path = join(feedDir(holder.home, of.file.id), 'events.jsonl')
  return existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
    : []
}

describe('this machine’s own journal, as it is served', () => {
  it('is the lines that travel and nothing else, chained in order', async () => {
    const mac = await machine('mac')
    await write(mac, 30)
    const [own] = await mac.feeds.summaries()
    const lines = travelling(mac)
    let h = CHAIN_START
    for (const line of lines) h = chainNext(h, line)
    expect(own).toMatchObject({ machine: mac.file.id, n: lines.length, h, epoch: mac.file.epoch })
    expect(lines.some((line) => line.includes('"type":"output"'))).toBe(false)
    await mac.log.close()
  })
})

describe('one exchange', () => {
  it('leaves both holding each other’s journal line for line, in step', async () => {
    const mac = await machine('mac')
    const vps = await machine('vps')
    await write(mac, 40)
    await write(vps, 25)
    const { done } = exchange(mac, vps)
    const shared = await done
    expect(copyOf(vps, mac)).toEqual(travelling(mac))
    expect(copyOf(mac, vps)).toEqual(travelling(vps))
    expect(shared.took).toBe(travelling(vps).length)
    expect(shared.gave).toBe(travelling(mac).length)
    const state = syncStateOf(shared.here, shared.thereSummary, { forks: 0, conflicts: 0, at: 0 })
    expect(state.word).toBe('in step')
    // And again: one request to look and one to close, and nothing moves.
    const again = exchange(mac, vps)
    const quiet = await again.done
    expect(quiet).toMatchObject({ took: 0, gave: 0, left: 0 })
    expect(again.link.asked()).toBe(2)
    await mac.log.close()
    await vps.log.close()
  })

  it('quick, from where the last one left the two: one request takes and gives what is new', async () => {
    const mac = await machine('mac')
    const vps = await machine('vps')
    await write(mac, 10)
    await write(vps, 10)
    const last = lastOf(mac.feeds, await exchange(mac, vps).done)
    await mac.log.append({ type: 'task_done', task: 'p/here', detail: {} })
    await vps.log.append({ type: 'task_done', task: 'p/there', detail: {} })
    const quick = exchange(mac, vps, { last, quick: true })
    expect(await quick.done).toMatchObject({ took: 1, gave: 1, left: 0 })
    expect(quick.link.asked()).toBe(1)
    expect(copyOf(vps, mac)).toEqual(travelling(mac))
    expect(copyOf(mac, vps)).toEqual(travelling(vps))
    // A guess that is out of date moves nothing twice, and nothing is a fork.
    await mac.log.append({ type: 'task_done', task: 'p/again', detail: {} })
    const stale = await exchange(mac, vps, { last, quick: true }).done
    expect(stale).toMatchObject({ gave: 1, forks: [], refused: [] })
    expect(copyOf(vps, mac)).toEqual(travelling(mac))
    await mac.log.close()
    await vps.log.close()
  })

  it('says on its closing request what the asker calls the far side, which keeps it through a dial the other way', async () => {
    const mac = await machine('mac')
    const vps = await machine('vps')
    const told: (string | undefined)[] = []
    const call = async (ask: FeedsAsk): Promise<Answer> => {
      const body = await answerFeeds(vps.feeds, JSON.parse(JSON.stringify(ask)) as FeedsAsk, {
        extras,
        now: now(),
        synced: async (_peer, here, there, calls) => {
          told.push(calls)
          return syncStateOf(here, there, { forks: 0, conflicts: 0, at: now() })
        },
      })
      return { status: 200, body: JSON.parse(JSON.stringify(body)) }
    }
    await shareFeeds(mac.feeds, call, { name: 'hub', extras, now })
    expect(told).toEqual(['hub'])
    const peer = { id: mac.file.id, name: 'mac' }
    const state = syncStateOf(EXTRAS_SUMMARY, EXTRAS_SUMMARY, { forks: 0, conflicts: 0, at: 0 })
    const kept = () =>
      JSON.parse(readFileSync(join(feedDir(vps.home, mac.file.id), 'sync.json'), 'utf8'))
    await vps.feeds.keepSync(peer, { id: peer.id, name: 'mac', calls: 'hub', way: 'from', state })
    // vps dials the Mac in turn, which says nothing of what the Mac calls vps.
    await vps.feeds.keepSync(peer, { id: peer.id, name: 'mac', called: 'laptop', way: 'to', state })
    expect(kept()).toMatchObject({ called: 'laptop', calls: 'hub', way: 'to' })
    await mac.log.close()
    await vps.log.close()
  })

  it('relays: a laptop that only ever dials the hub holds the Mac’s journal, checked by its chain', async () => {
    const mac = await machine('mac')
    const hub = await machine('hub')
    const laptop = await machine('laptop')
    await write(mac, 20)
    await write(laptop, 10)
    await hub.log.append({ type: 'said', detail: { text: 'on the hub' } })
    await exchange(mac, hub).done
    await exchange(laptop, hub).done
    await exchange(mac, hub).done
    expect(copyOf(laptop, mac)).toEqual(travelling(mac))
    expect(copyOf(mac, laptop)).toEqual(travelling(laptop))
    const relayed = await readFeeds(laptop.home)
    expect(relayed.map((one) => one.name).sort()).toEqual(['hub', 'mac'])
    expect(
      relayed.find((one) => one.name === 'mac')?.events.every((one) => one.machine === 'mac'),
    ).toBe(true)
    for (const one of [mac, hub, laptop]) await one.log.close()
  })

  it('gives a line too long for one request in pieces, and the far side takes it whole', async () => {
    const mac = await machine('mac')
    const vps = await machine('vps')
    await mac.log.append({ type: 'said', detail: { text: 'x'.repeat(GIVE_BYTES * 3) } })
    await write(mac, 3)
    await exchange(mac, vps).done
    expect(copyOf(vps, mac)).toEqual(travelling(mac))
    await mac.log.close()
    await vps.log.close()
  })

  it('refuses a line that does not go on from the copy, a kind that does not travel, and a number that goes back', async () => {
    const mac = await machine('mac')
    const vps = await machine('vps')
    // Every line a kind that travels: a pick of only `output`/`input` leaves the copy empty.
    await write(mac, 5, () => 4 / 7)
    await exchange(mac, vps).done
    const [own] = await mac.feeds.summaries()
    if (own === undefined) throw new Error('no summary')
    const given = { machine: own.machine, name: 'mac', epoch: own.epoch, after: own.seq, h: own.h }
    const sample = JSON.stringify({ seq: own.seq + 1, ts: 'x', type: 'output', detail: {} })
    const behind = JSON.stringify({ seq: 1, ts: 'x', type: 'said', detail: {} })
    const at = copyOf(vps, mac).length
    await vps.feeds.take({ ...given, lines: [sample] }, { id: own.machine, name: 'mac' }, now())
    await vps.feeds.take({ ...given, lines: [behind] }, { id: own.machine, name: 'mac' }, now())
    const gap = await vps.feeds.take(
      { ...given, after: own.seq + 50, lines: [] },
      { id: own.machine, name: 'mac' },
      now(),
    )
    expect(gap.took.refused).toBe('from the start')
    expect(copyOf(vps, mac)).toHaveLength(at)
    await mac.log.close()
    await vps.log.close()
  })
})

describe('what other machines may fill this disk with', () => {
  it('stops at one ceiling for all of them together, however many machine ids are made up, and says why', async () => {
    const vps = await machine('vps')
    // A ceiling a few lines wide, walked at every take, so the test counts bytes.
    const room = new PeerRoom(vps.home, { most: 4_096, every: 0 })
    vps.feeds = await Feeds.open(vps.home, { ...vps.file, name: 'vps' }, { room })
    const epoch = vps.file.epoch
    const lineOf = (seq: number) =>
      JSON.stringify({ seq, ts: 'x', type: 'said', detail: { text: 'y'.repeat(400) } })
    const refused: string[] = []
    // Whoever controls one machine hands this one a journal per invented id.
    for (let n = 0; n < 40; n++) {
      const id = `${n.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`
      const given = {
        machine: id,
        name: `made-up-${n}`,
        epoch,
        after: 0,
        h: CHAIN_START,
        lines: [lineOf(1), lineOf(2)],
      }
      const took = await vps.feeds.take(given, { id, name: `made-up-${n}` }, now())
      if (took.took.refused !== undefined) refused.push(took.took.refused)
    }
    expect(await peersBytes(vps.home)).toBeLessThanOrEqual(4_096 + 1_024)
    expect(refused.length).toBeGreaterThan(30)
    expect(refused[0]).toBe(room.says())
    expect(room.says()).toContain('safe to delete')
    await vps.log.close()
  })
})

describe('forks', () => {
  it('a restore begins a new life: the copy of the old one is kept beside it and said', async () => {
    const vps = await machine('vps')
    const mac = await machine('mac')
    await write(vps, 10)
    const backup = join(vps.home, 'backup.jsonl')
    copyFileSync(join(vps.home, 'events.jsonl'), backup)
    await write(vps, 10)
    await exchange(mac, vps).done
    const before = copyOf(mac, vps)
    // `tade host restore`: the journal put back as it was, and a new epoch.
    await vps.log.close()
    copyFileSync(backup, join(vps.home, 'events.jsonl'))
    const restored = await mintEpoch(vps.home, now())
    expect(restored.id).toBe(vps.file.id)
    vps.file = restored
    vps.log = await EventLog.open({ path: join(vps.home, 'events.jsonl'), indexPath: null })
    vps.feeds = await Feeds.open(vps.home, { ...restored, name: 'vps' })
    await write(vps, 4)
    const shared = await exchange(mac, vps).done
    expect(shared.forks).toEqual([
      expect.objectContaining({
        machine: vps.file.id,
        why: 'epoch',
        from: 'vps',
        kept: expect.stringContaining('.jsonl'),
      }),
    ])
    const kept = shared.forks[0]?.kept ?? ''
    expect(
      readFileSync(kept, 'utf8')
        .split('\n')
        .filter((line) => line !== ''),
    ).toEqual(before)
    expect(copyOf(mac, vps)).toEqual(travelling(vps))
    await vps.log.close()
    await mac.log.close()
  })

  it('the same numbers with another history: the origin’s word is taken and the old copy kept; a relay’s is refused and said', async () => {
    const vps = await machine('vps')
    const mac = await machine('mac')
    const hub = await machine('hub')
    // Every line a kind that travels, or the hub has no copy to fork from.
    await write(vps, 6, () => 4 / 7)
    await exchange(hub, vps).done
    await exchange(mac, hub).done
    // The journal put back by hand with its epoch kept: the same numbers, other lines.
    await vps.log.close()
    writeFileSync(join(vps.home, 'events.jsonl'), '')
    vps.log = await EventLog.open({ path: join(vps.home, 'events.jsonl'), indexPath: null })
    vps.feeds = await Feeds.open(vps.home, { ...vps.file, name: 'vps' })
    for (let i = 0; i < 8; i++)
      await vps.log.append({ type: 'said', detail: { text: `other ${i}` } })
    const fromOrigin = await exchange(hub, vps).done
    expect(fromOrigin.forks).toEqual([
      expect.objectContaining({ why: 'chain', from: 'vps', kept: expect.any(String) }),
    ])
    expect(copyOf(hub, vps)).toEqual(travelling(vps))
    // The Mac still holds the old history; the hub, a relay, offers the new one.
    const fromRelay = await exchange(mac, hub).done
    expect(fromRelay.forks).toEqual([
      expect.objectContaining({ why: 'chain', from: 'hub', kept: null }),
    ])
    expect(fromRelay.refused.join(' ')).toContain('different history')
    await vps.log.close()
    await mac.log.close()
    await hub.log.close()
  })
})

describe('the origin’s compaction', () => {
  it('never breaks a copy’s cursor: what it drops was never served', async () => {
    const mac = await machine('mac')
    const vps = await machine('vps')
    for (let i = 0; i < 40; i++) {
      await mac.log.append({ type: 'output', lane: 'l', detail: { bytes: 4096 + i } })
      if (i % 4 === 0) await mac.log.append({ type: 'said', detail: { text: `kept ${i}` } })
    }
    await exchange(mac, vps).done
    const held = copyOf(vps, mac)
    await mac.log.close()
    const done = await compactJournal(join(mac.home, 'events.jsonl'), { maxBytes: 1_500 })
    expect(done?.dropped ?? 0).toBeGreaterThan(0)
    mac.log = await EventLog.open({ path: join(mac.home, 'events.jsonl'), indexPath: null })
    mac.feeds = await Feeds.open(mac.home, { ...mac.file, name: 'mac' })
    await mac.log.append({ type: 'said', detail: { text: 'after' } })
    const shared = await exchange(mac, vps).done
    expect(shared.forks).toEqual([])
    expect(shared.gave).toBe(1)
    expect(copyOf(vps, mac)).toEqual([...held, travelling(mac).at(-1)])
    await mac.log.close()
    await vps.log.close()
  })
})

/** One line of a journal as `EventLog` writes it, on a day of December. */
function line(seq: number, day: number, minute: number, type: string, detail: object): string {
  const ts = new Date(Date.UTC(2026, 11, day, 9, minute, 3)).toISOString()
  return JSON.stringify({
    seq,
    ts,
    type,
    urgency: 'routine',
    task: 'p/t',
    lane: null,
    run: 'p/t/agent',
    detail,
  })
}

/** An agent answered every half minute of an hour on each of `days`, and said something each morning. */
function aBusyJournal(days: readonly number[]): string[] {
  const lines: string[] = []
  for (const day of days) {
    lines.push(line(lines.length + 1, day, 0, 'said', { text: `morning ${day}` }))
    for (let i = 0; i < 120; i++) {
      lines.push(
        line(lines.length + 1, day, Math.floor(i / 2), 'usage', {
          model: 'claude-opus-5-5',
          input: 2,
          output: 100 + i,
          tokens: 107 + i,
          usd: (100 + i) / 1000,
          priced: 'exact',
        }),
      )
    }
  }
  return lines
}

/** A machine whose journal already holds `lines`, written before its window opened. */
async function machineHolding(name: string, lines: readonly string[]): Promise<Machine> {
  const home = tmp(`tade-feeds-${name}-`)
  const opened = await ensureMachine(home, now())
  writeFileSync(join(home, 'events.jsonl'), lines.map((one) => `${one}\n`).join(''))
  const log = await EventLog.open({ path: join(home, 'events.jsonl'), indexPath: null })
  const feeds = await Feeds.open(home, { ...opened.file, name })
  return { name, home, file: opened.file, log, feeds }
}

/** Its window closed and opened again with `more` written meanwhile, folding as it opens, as `Workbench.open` does. */
async function reopenFolding(one: Machine, more: readonly string[] = []): Promise<number> {
  await one.log.close()
  const path = join(one.home, 'events.jsonl')
  appendFileSync(path, more.map((each) => `${each}\n`).join(''))
  one.log = await EventLog.open({ path, indexPath: null, journal: { maxBytes: 1_024 } })
  if (one.log.folded > 0) one.file = await mintEpoch(one.home, now())
  one.feeds = await Feeds.open(one.home, { ...one.file, name: one.name })
  return one.log.folded
}

/** How many lines that travel a machine wrote after number `seq`. */
function since(one: Machine, seq: number): number {
  return travelling(one).filter((each) => (JSON.parse(each) as { seq: number }).seq > seq).length
}

/** The epoch a machine holds another's journal at. */
async function heldEpoch(holder: Machine, of: Machine): Promise<string | undefined> {
  return (await holder.feeds.summaries()).find((one) => one.machine === of.file.id)?.epoch.id
}

describe('a fold the origin made', () => {
  it('is followed by a copy that dials it: folded here by the same rule, and nothing fetched again', async () => {
    const vps = await machineHolding('vps', aBusyJournal([1, 2]))
    const mac = await machine('mac')
    await exchange(mac, vps).done
    const was = copyOf(mac, vps).length
    const folded = await reopenFolding(vps)
    expect(folded).toBeGreaterThan(100)
    await vps.log.append({ type: 'said', detail: { text: 'after the fold' } })
    const shared = await exchange(mac, vps).done
    expect(shared.forks).toEqual([])
    expect(shared.refused).toEqual([])
    // What was written since the window opened again, and not the journal from its first line.
    expect(shared.took).toBe(since(vps, was))
    expect(shared.took).toBeLessThan(4)
    expect(copyOf(mac, vps)).toEqual(travelling(vps))
    expect(copyOf(mac, vps)).toHaveLength(was - folded + shared.took)
    expect(await heldEpoch(mac, vps)).toBe(vps.file.epoch.id)
    expect(existsSync(join(feedDir(mac.home, vps.file.id), 'events.jsonl.folding'))).toBe(false)
    expect(stateHash((await exchange(mac, vps).done).here)).toBe(
      stateHash({ feeds: await vps.feeds.summaries(), ...EXTRAS }),
    )
    await vps.log.close()
    await mac.log.close()
  })

  it('is followed by a copy it dials: folded there, offered as where it stands, and gone on from', async () => {
    const vps = await machineHolding('vps', aBusyJournal([1, 2]))
    const hub = await machine('hub')
    await exchange(vps, hub).done
    expect(await reopenFolding(vps)).toBeGreaterThan(100)
    for (let i = 0; i < 3; i++)
      await vps.log.append({ type: 'said', detail: { text: `after ${i}` } })
    // The first exchange finds the copy there of an earlier life, and it folds.
    const first = await exchange(vps, hub).done
    expect(first.forks).toEqual([])
    expect(first.refused.join(' ')).toContain('being folded')
    await hub.feeds.whenFolded(vps.file.id)
    const second = await exchange(vps, hub).done
    expect(second.forks).toEqual([])
    expect(second.refused).toEqual([])
    expect(second.gave).toBe(since(vps, 242))
    expect(copyOf(hub, vps)).toEqual(travelling(vps))
    expect(await heldEpoch(hub, vps)).toBe(vps.file.epoch.id)
    await vps.log.close()
    await hub.log.close()
  })

  it('is fetched again from its first line, and the copy kept, where the copy here does not fold to the same lines', async () => {
    const vps = await machineHolding('vps', aBusyJournal([1]))
    const mac = await machine('mac')
    await exchange(mac, vps).done
    const before = copyOf(mac, vps)
    // A day the Mac never heard, then the next morning: the origin folds the
    // 1st and the 2nd, and a copy whose newest day is the 1st folds nothing.
    const more = aBusyJournal([1, 2, 3]).slice(before.length).slice(0, 122)
    expect(await reopenFolding(vps, more)).toBeGreaterThan(200)
    const shared = await exchange(mac, vps).done
    expect(shared.forks).toEqual([
      expect.objectContaining({ machine: vps.file.id, why: 'epoch', kept: expect.any(String) }),
    ])
    expect(
      readFileSync(shared.forks[0]?.kept ?? '', 'utf8')
        .split('\n')
        .filter((one) => one !== ''),
    ).toEqual(before)
    expect(copyOf(mac, vps)).toEqual(travelling(vps))
    await vps.log.close()
    await mac.log.close()
  })
})

/** A small seeded generator, so a failing partition can be run again. */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

describe('partitions', () => {
  // Random lines on three machines, random exchanges between the laptops and
  // the hub, each liable to drop part-way, and one machine restored from a
  // backup somewhere in the middle. Once every link holds again, every
  // machine holds every other's journal, each line exactly once, and every
  // pair's state hashes agree.
  it.each([1, 2, 3, 4, 5, 6])(
    'end in step whatever was dropped (seed %i)',
    async (seed) => {
      const pick = seeded(seed)
      const all = [await machine('mac'), await machine('hub'), await machine('laptop')]
      const [mac, hub, laptop] = all as [Machine, Machine, Machine]
      const pairs: [Machine, Machine][] = [
        [mac, hub],
        [laptop, hub],
      ]
      const restoring = all[Math.floor(pick() * 3)] as Machine
      const backup = join(restoring.home, 'backup.jsonl')
      const restoreAt = 2 + Math.floor(pick() * 4)
      for (let step = 0; step < 8; step++) {
        for (const one of all) await write(one, Math.floor(pick() * 8), pick)
        if (step === 1) copyFileSync(join(restoring.home, 'events.jsonl'), backup)
        if (step === restoreAt) {
          await restoring.log.close()
          copyFileSync(backup, join(restoring.home, 'events.jsonl'))
          restoring.file = await mintEpoch(restoring.home, now())
          restoring.log = await EventLog.open({
            path: join(restoring.home, 'events.jsonl'),
            indexPath: null,
          })
          restoring.feeds = await Feeds.open(restoring.home, {
            ...restoring.file,
            name: restoring.name,
          })
        }
        const [near, far] = pairs[Math.floor(pick() * pairs.length)] as [Machine, Machine]
        const drop = pick() < 0.4 ? { after: 1 + Math.floor(pick() * 3) } : undefined
        await exchange(near, far, drop === undefined ? {} : { drop }).done.catch(() => null)
      }
      // Every link holds again: exchanged until nothing moves.
      for (let round = 0; round < 6; round++) {
        let moved = 0
        for (const [near, far] of pairs) {
          const shared = await exchange(near, far).done
          moved += shared.took + shared.gave
        }
        if (moved === 0) break
      }
      for (const holder of all) {
        for (const origin of all) {
          if (holder === origin) continue
          expect(copyOf(holder, origin), `${holder.name}'s copy of ${origin.name}`).toEqual(
            travelling(origin),
          )
        }
      }
      const summaries = await Promise.all(
        all.map(async (one) => ({ feeds: await one.feeds.summaries(), ...EXTRAS })),
      )
      const hashes = summaries.map((one) => stateHash(one))
      expect(new Set(hashes).size).toBe(1)
      for (const one of all) await one.log.close()
    },
    60_000,
  )
})

describe('who this machine is', () => {
  it('is minted once, keeps its id, and begins a new epoch when its journal begins from nothing or is restored', async () => {
    const home = tmp('tade-machine-file-')
    const first = await ensureMachine(home, Date.parse('2026-11-22T10:00:00Z'))
    expect(first).toMatchObject({ minted: true, newEpoch: null })
    writeFileSync(join(home, 'events.jsonl'), '{"seq":1}\n')
    const again = await ensureMachine(home, Date.parse('2026-11-22T11:00:00Z'))
    expect(again).toEqual({ file: first.file, minted: false, newEpoch: null })
    writeFileSync(join(home, 'events.jsonl'), '')
    const emptied = await ensureMachine(home, Date.parse('2026-11-22T12:00:00Z'))
    expect(emptied.file.id).toBe(first.file.id)
    expect(emptied.file.epoch.id).not.toBe(first.file.epoch.id)
    expect(emptied.newEpoch).toContain('begins from nothing')
    const restored = await mintEpoch(home, Date.parse('2026-11-22T13:00:00Z'))
    expect(restored.id).toBe(first.file.id)
    expect(await readMachine(home)).toEqual(restored)
    // One that will not read is set aside, never thrown over.
    writeFileSync(join(home, 'machine.json'), 'not json')
    writeFileSync(join(home, 'events.jsonl'), '{"seq":1}\n')
    const unreadable = await ensureMachine(home, Date.parse('2026-11-22T14:00:00Z'))
    expect(unreadable.minted).toBe(true)
    expect(unreadable.newEpoch).toContain('could not be read')
  })
})

describe('what it costs', () => {
  // **Processor time and never the clock**: a machine at a load of fifty takes
  // ten times as long over the same work, and the two tests that measured the
  // clock failed there on code that had not changed. What is left of the
  // machine in it is how fast its processor is, so the ceilings are ten times
  // what a laptop takes (about 35 ms to open one journal of 20,000 lines, 200 ms
  // to open and fold four).
  //
  // **A cost that must go by what is new is held against the cost of the whole,
  // in the same run**, so no ceiling has to guess at either: the hub's looks as
  // a line arrives read that line. Reading each copy again at every look is ten
  // times the whole for ten looks, whatever the journals weigh; a hub did that,
  // and answered nothing while it did.
  const LINES = 20_000
  const LOOKS = 10

  /** What `work` costs, in milliseconds of this process's processor time. */
  async function cpu(work: () => Promise<unknown>): Promise<number> {
    const from = process.cpuUsage()
    await work()
    const used = process.cpuUsage(from)
    return (used.user + used.system) / 1_000
  }

  it(`opens a journal of ${LINES} lines, folds four, and looks at a line that arrived for less than the whole costs once`, async () => {
    const hub = await machine('hub')
    const others = [await machine('a'), await machine('b'), await machine('c'), await machine('d')]
    const text = `${Array.from({ length: LINES }, (_, at) =>
      JSON.stringify({
        seq: at + 1,
        ts: '2026-11-22T10:00:00.000Z',
        type: 'turn_done',
        urgency: 'notable',
        task: 'p/t',
        lane: null,
        run: null,
        detail: { n: at + 1 },
      }),
    ).join('\n')}\n`
    for (const one of others) {
      await one.log.close()
      writeFileSync(join(one.home, 'events.jsonl'), text)
      one.log = await EventLog.open({ path: join(one.home, 'events.jsonl'), indexPath: null })
      const opened = await cpu(async () => {
        one.feeds = await Feeds.open(one.home, { ...one.file, name: one.name })
      })
      expect(opened).toBeLessThan(500)
      // The hub's copy, as an exchange would leave it: the exchanges below
      // find every chain the same, which they would not where it were not.
      const dir = feedDir(hub.home, one.file.id)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'events.jsonl'), text)
      writeFileSync(
        join(dir, 'feed.json'),
        JSON.stringify({
          machine: one.file.id,
          name: one.name,
          epoch: one.file.epoch,
          forks: [],
        }),
      )
    }

    const whole = await cpu(async () => {
      hub.feeds = await Feeds.open(hub.home, { ...hub.file, name: 'hub' })
      const folded = await readFeeds(hub.home, { types: ['task_created'] })
      expect(folded.map((one) => one.events.length)).toEqual([0, 0, 0, 0])
    })
    expect(whole).toBeLessThan(2_000)
    expect((await hub.feeds.summaries()).filter((one) => one.n === LINES)).toHaveLength(4)

    // Nothing moves: two requests, whatever the journals weigh.
    const first = others[0] as Machine
    const waits = new FleetWaits(hub.home)
    await waits.read('hub')
    // The first machine has none of the other three: it takes those once.
    for (let round = 0; round < 40; round++) {
      const shared = await exchange(first, hub).done
      if (shared.left === 0 && shared.took === 0) break
    }
    const quiet = exchange(first, hub)
    expect(await quiet.done).toMatchObject({ took: 0, gave: 0 })
    expect(quiet.link.asked()).toBe(2)

    // A line at a time, and the look that reads the copy it landed in.
    const looks = await cpu(async () => {
      for (let n = 0; n < LOOKS; n++) {
        await write(first, 1, () => 0)
        expect(await exchange(first, hub).done).toMatchObject({ gave: 1 })
        const { machines } = await waits.read('hub')
        expect(machines.flatMap((one) => one.lines)).toHaveLength(n + 1)
      }
    })
    expect(looks).toBeLessThan(whole)
    for (const one of [hub, ...others]) await one.log.close()
  }, 120_000)
})
