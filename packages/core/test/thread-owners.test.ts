import { describe, expect, it } from 'vitest'
import { type Config, ConfigSchema } from '../src/config.ts'
import type { TadeEvent } from '../src/events.ts'
import { senderOfTask, sendRefused } from '../src/links.ts'
import {
  mayHaveHeard,
  mayHearPlace,
  mayHearTask,
  mayRead,
  notesFor,
  ownerId,
  pointsUnheard,
  readAs,
  TADE,
  writesFreely,
} from '../src/orchestrators.ts'
import { ownerNamed } from '../src/owner-named.ts'
import { placesFrom } from '../src/places.ts'
import { threadModelOf } from '../src/thread-models.ts'
import { ownerCompany, ownerGone, ownerGoneSays, ownersFrom } from '../src/thread-owners.ts'

// Whose a channel is, and what that decides: who hears its threads, whose account they go to.
// Every company, project and account here is made up.

const config = (over: Record<string, unknown> = {}): Config =>
  ConfigSchema.parse({
    orchestrator: { per_company: true, account: 'spare' },
    accounts: {
      'nw-team': { harness: 'durable', company: 'northwind' },
      'nw-pro': { harness: 'durable', company: 'northwind' },
      'bf-team': { harness: 'durable', company: 'bluefin' },
      spare: { harness: 'durable', every_project: true },
    },
    workers: { accounts: { durable: 'bf-team' } },
    groups: {
      northwind: { title: 'Northwind', company: true, orchestrator: { account: 'nw-pro' } },
      bluefin: { title: 'Bluefin', company: true, orchestrator: { account: 'bf-team' } },
    },
    projects: {
      ledger: { root: '/src/ledger', group: 'northwind', links: [{ account: 'nw-team' }] },
      tides: { root: '/src/tides', group: 'bluefin', links: [{ account: 'bf-team' }] },
      notebook: { root: '/src/notebook' },
    },
    ...over,
  })

let seq = 0
const line = (type: string, detail: Record<string, unknown>, over: Partial<TadeEvent> = {}) =>
  ({
    seq: ++seq,
    ts: '2026-12-29T09:00:00.000Z',
    type,
    urgency: 'routine',
    task: null,
    lane: null,
    run: null,
    detail,
    ...over,
  }) as TadeEvent

const made = (id: string, owner?: string) =>
  line('place_made', { place: `channel:${id}`, name: id, by: 'you', ...(owner ? { owner } : {}) })
const owned = (id: string, owner: string) => line('place_owned', { place: `channel:${id}`, owner })
const topic = (thread: string, home: string) =>
  line('thread_started', { thread, home, title: thread, said: 'where do you live', by: 'you' })
const moved = (thread: string, into: string) => line('thread_moved', { thread, into })

describe('whose a channel is', () => {
  it('is Tade’s until somebody says, and #general always', () => {
    const lines = [
      made('ops'),
      made('northwind', 'northwind'),
      owned('ops', 'bluefin'),
      owned('general', 'northwind'),
      owned('never-made', 'northwind'),
    ]
    const owner = Object.fromEntries(placesFrom(lines).channels.map((one) => [one.id, one.owner]))
    expect(owner).toEqual({ general: null, ops: 'bluefin', northwind: 'northwind' })
    const owners = ownersFrom(lines)
    expect(owners.place('channel:ops')).toBe('bluefin')
    expect(owners.place('channel:general')).toBeNull()
    expect(owners.place('channel:never-made')).toBeUndefined()
    expect(owners.topic('topic:never-started')).toBeUndefined()
  })

  it('goes back to Tade when it is said to be Tade’s', () => {
    const lines = [made('ops', 'northwind'), owned('ops', TADE)]
    expect(placesFrom(lines).channels.find((one) => one.id === 'ops')?.owner).toBeNull()
    expect(ownersFrom(lines).place('channel:ops')).toBeNull()
  })

  it('is a topic’s too, as of the line it is asked of', () => {
    const start = [made('ops'), topic('topic:a', 'channel:ops')]
    const given = owned('ops', 'northwind')
    const owners = ownersFrom([...start, given, made('sea', 'bluefin')])
    expect(owners.topic('topic:a')).toBe('northwind')
    expect(owners.topic('topic:a', given.seq - 1)).toBeNull()
    expect(owners.since('topic:a')).toBe(given.seq)
    const over = moved('topic:a', 'channel:sea')
    owners.add(over)
    expect(owners.topic('topic:a')).toBe('bluefin')
    expect(owners.topic('topic:a', over.seq - 1)).toBe('northwind')
    expect(owners.homedIn('channel:sea')).toEqual(['topic:a'])
    expect(owners.homedIn('channel:ops')).toEqual([])
  })

  it('has not changed where a thread moved between two channels of one owner', () => {
    const owners = ownersFrom([
      made('a', 'northwind'),
      made('b', 'northwind'),
      topic('topic:a', 'channel:a'),
      moved('topic:a', 'channel:b'),
    ])
    expect(owners.since('topic:a')).toBeNull()
  })

  it('is its project’s where an older line homed it in a section', () => {
    const owners = ownersFrom([
      topic('topic:a', 'project:ledger'),
      topic('topic:b', 'project:gone'),
    ])
    expect(ownerId(config(), owners.topic('topic:a') ?? null)).toBe('northwind')
    expect(ownerId(config(), owners.topic('topic:b') ?? null)).toBe('project:gone')
  })

  it('is Tade’s with one orchestrator, whatever was said', () => {
    const one = config({ orchestrator: { per_company: false } })
    expect(ownerId(one, 'northwind')).toBe(TADE)
    expect(ownerCompany(one, 'northwind')).toBeUndefined()
    expect(ownerGone(one, 'gone')).toBe(false)
  })

  it('is never Tade’s because its group went: nobody’s, said in words', () => {
    const now = config({
      groups: {
        northwind: { title: 'Northwind' },
        bluefin: { title: 'Bluefin', company: true },
      },
    })
    expect(ownerId(now, 'northwind')).toBe('northwind')
    expect(ownerGone(now, 'northwind')).toBe(true)
    expect(ownerGone(now, 'bluefin')).toBe(false)
    expect(ownerGone(now, null)).toBe(false)
    expect(ownerGoneSays(now, 'northwind')).toContain('not a company here any more')
  })

  it('is read out of a name: the company’s own, or begun with it', () => {
    const owners = [
      { id: null, name: 'Tade' },
      { id: 'northwind', name: 'Northwind' },
      { id: 'nw', name: 'Northwind Labs' },
    ]
    expect(ownerNamed(owners, '#Northwind')).toBe('northwind')
    expect(ownerNamed(owners, 'northwind-refunds')).toBe('northwind')
    expect(ownerNamed(owners, 'northwind labs')).toBe('nw')
    expect(ownerNamed(owners, 'northwinds')).toBeNull()
    expect(ownerNamed(owners, 'releases')).toBeNull()
    expect(ownerNamed(owners, '')).toBeNull()
  })
})

describe('who hears a thread', () => {
  const lines = [
    made('northwind', 'northwind'),
    topic('topic:nw', 'channel:northwind'),
    topic('topic:own', 'channel:general'),
  ]
  const owners = ownersFrom(lines)

  it('is its channel’s owner and nobody else', () => {
    const now = config()
    const hears = (id: string, task: string) => mayHearTask(now, id, task, owners)
    expect(hears('northwind', 'here/nw')).toBe(true)
    expect(hears(TADE, 'here/nw')).toBe(false)
    expect(hears('bluefin', 'here/nw')).toBe(false)
    expect(hears(TADE, 'here/own')).toBe(true)
    expect(hears('northwind', 'here/own')).toBe(false)
    expect(mayHearPlace(now, 'northwind', 'channel:northwind', owners)).toBe(true)
    expect(mayHearPlace(now, TADE, 'channel:northwind', owners)).toBe(false)
    expect(mayHearPlace(now, TADE, 'channel:general', owners)).toBe(true)
  })

  it('is not Tade either where Tade may reach that company’s projects', () => {
    const now = config({
      groups: {
        northwind: { title: 'Northwind', company: true, tade_reaches: true },
        bluefin: { title: 'Bluefin', company: true, tade_reaches: true },
      },
    })
    expect(mayHearTask(now, TADE, 'ledger/fix', owners)).toBe(true)
    expect(mayHearTask(now, TADE, 'here/nw', owners)).toBe(false)
    expect(pointsUnheard(now, TADE, 'told here/nw', owners)).toBe(true)
  })

  it('is nobody where whose it is was not handed in', () => {
    for (const id of [TADE, 'northwind', 'bluefin'])
      expect(mayHearTask(config(), id, 'here/nw')).toBe(false)
    // What runs here for nobody stays Tade's.
    expect(mayHearTask(config(), TADE, 'here')).toBe(true)
    expect(mayHearTask(config(), TADE, 'chats/3')).toBe(true)
  })

  it('reads its lines by whom they were said to, and by its owner as they were written', () => {
    const now = config()
    const ops = made('ops')
    const start = topic('topic:t', 'channel:ops')
    const old = line('said_back', { thread: 'topic:t', n: 1, author: 'tade' })
    const given = owned('ops', 'northwind')
    const after = line('said_back', { thread: 'topic:t', n: 2, author: 'agent', with: 'northwind' })
    const run = line('run_started', { adapter: 'durable' }, { task: 'here/t' })
    const whose = ownersFrom([ops, start, given])
    const reads = (id: string, event: TadeEvent) => mayRead(now, id, event, undefined, whose)
    const who = (event: TadeEvent) =>
      [TADE, 'northwind', 'bluefin'].filter((id) => reads(id, event))
    expect(who(start)).toEqual([TADE])
    expect(who(old)).toEqual([TADE])
    expect(who(after)).toEqual(['northwind'])
    expect(who(run)).toEqual(['northwind'])
    expect(readAs(now, TADE, after, undefined, whose)).toBeNull()
  })

  it('keeps the lines of a channel from everybody but its owner', () => {
    const now = config()
    const payroll = made('payroll', 'northwind')
    const named = line('place_renamed', { place: 'channel:payroll', name: 'pay' })
    const whose = ownersFrom([payroll])
    for (const event of [payroll, named]) {
      expect(mayRead(now, 'northwind', event, undefined, whose)).toBe(true)
      expect(mayRead(now, TADE, event, undefined, whose)).toBe(false)
      expect(mayRead(now, 'bluefin', event, undefined, whose)).toBe(false)
    }
  })

  it('points at another’s thread only where it is another’s', () => {
    const now = config()
    expect(pointsUnheard(now, TADE, 'see topic:nw', owners)).toBe(true)
    expect(pointsUnheard(now, 'northwind', 'see topic:nw and here/nw', owners)).toBe(false)
    expect(pointsUnheard(now, 'northwind', 'see topic:own', owners)).toBe(true)
    expect(pointsUnheard(now, TADE, 'over there/nw', owners)).toBe(false)
    // A word that reads like one is none.
    expect(pointsUnheard(now, 'northwind', 'look here/there', owners)).toBe(false)
  })

  it('tells a company no note about everything', () => {
    const note = { at: 'a', text: 'be brief', scope: null } as never
    expect(notesFor(config(), 'northwind', [note], owners)).toEqual([])
    expect(notesFor(config(), TADE, [note], owners)).toHaveLength(1)
  })
})

describe('which account carries a company’s thread', () => {
  const sender = senderOfTask('here/nw', 'northwind')

  it('is that company’s, and never one marked as allowed to see everything', () => {
    const now = config()
    expect(sendRefused(now, sender, 'nw-team')).toBeNull()
    expect(sendRefused(now, sender, 'nw-pro')).toBeNull()
    for (const account of ['bf-team', 'spare', null])
      expect(sendRefused(now, sender, account)).toContain("This thread is Northwind's")
    expect(sendRefused(now, sender, { provider: 'openrouter' })).toContain('nw-team and nw-pro')
  })

  it('is none once its group is no company, though nothing else has links', () => {
    const plain = ConfigSchema.parse({ accounts: { solo: { harness: 'durable' } } })
    expect(sendRefused(plain, sender, 'solo')).toContain('not a company here any more')
  })

  it('leaves every other sender as it was', () => {
    const now = config()
    expect(senderOfTask('here/own')).toEqual({ projects: [] })
    expect(senderOfTask('here/own', '')).toEqual({ projects: [] })
    expect(senderOfTask('ledger/fix', 'bluefin')).toEqual({
      projects: ['ledger'],
      agentOf: 'ledger',
    })
    expect(sendRefused(now, senderOfTask('here/own'), 'spare')).toBeNull()
    expect(sendRefused(now, senderOfTask('here/own'), 'nw-team')).toContain('carries only')
  })

  it('is told freely by its own orchestrator alone', () => {
    const now = config()
    expect(writesFreely(now, 'northwind', sender, 'nw-team')).toBe(true)
    expect(writesFreely(now, TADE, sender, 'spare')).toBe(false)
    expect(writesFreely(now, 'northwind', sender, 'bf-team')).toBe(false)
    expect(mayHaveHeard(now, sender, 'nw-team')).toEqual({ projects: ['ledger'] })
  })
})

describe('what a thread’s agent runs as', () => {
  const account = (now: Config, owner?: string, told?: { account: string }) =>
    threadModelOf(now, 'channel:ops', told, owner).account

  it('is its owner’s orchestrator’s account where nothing named may carry it', () => {
    expect(account(config())).toBe('bf-team')
    expect(account(config(), 'northwind')).toBe('nw-pro')
    expect(account(config(), 'bluefin')).toBe('bf-team')
    expect(account(config(), TADE)).toBe('spare')
  })

  it('is what the thread or its channel says, only where that is its owner’s', () => {
    expect(account(config(), 'northwind', { account: 'nw-team' })).toBe('nw-team')
    expect(account(config(), 'northwind', { account: 'bf-team' })).toBe('nw-pro')
    const said = config({ channels: { ops: { account: 'nw-team' } } })
    expect(account(said, 'northwind')).toBe('nw-team')
    expect(account(said, 'bluefin')).toBe('bf-team')
  })

  it('is another of the company’s where its orchestrator has none, and refused where it has no account', () => {
    const none = config({
      groups: {
        northwind: { title: 'Northwind', company: true },
        bluefin: { title: 'Bluefin', company: true },
        acme: { title: 'Acme', company: true },
      },
    })
    expect(account(none, 'northwind')).toBe('nw-team')
    const acme = account(none, 'acme')
    expect(sendRefused(none, { projects: [], of: 'acme' }, acme)).toContain(
      'tade companies add acme',
    )
  })
})
