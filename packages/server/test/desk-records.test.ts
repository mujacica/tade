import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SettingGroup } from '@tade/core'
import type { TadeEvent } from '@tade/core/events'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { AUDIT_KINDS, type Audited, audited } from '../src/audit.ts'
import {
  calledOf,
  daySaid,
  whoSaid as grantsWhoSaid,
  personNote,
  sinceSaid,
} from '../src/desk/grants.js'
import {
  chainSaid,
  erasableOf,
  exportFile,
  keepPressed,
  keepSaid,
  nobodySaid,
  personSaid,
  readsSaid,
  recordsPath,
  sweptSaid,
  whatSaid,
  whenSaid,
  whoSaid,
} from '../src/desk/records.js'
import { type DeskGrants, grantsOf, grantsRead } from '../src/desk-grants.ts'
import { type IntakeAnswered, type IntakeRouteContext, intakeAct } from '../src/desk-intake.ts'
import {
  auditedFor,
  chainRead,
  type DeskRecords,
  eraseWrite,
  exportWrite,
  keepingOf,
  keepWrite,
  type RecordsRouteContext,
  recordsAsked,
  recordsPeople,
  recordsRead,
} from '../src/desk-records.ts'
import type { People } from '../src/home.ts'
import { readableFor, whoReadsWhat } from '../src/knowledge-access.ts'
import { type Act, calledIn, MAY } from '../src/people.ts'
import { Server } from '../src/server.ts'

// Records on the server's desk (the Server spike's §3.4, piece 8): the audit a
// page at a time, newest first and filtered by kind, with who did each by
// name; the chain walked on its own; Keeping as the setting it is, written
// through the owner's one write; export as a file handed back and erasure as
// the server's own rule. And the two things the audit needed of earlier
// pieces: an intake act written down as whoever pressed it, and each grant's
// since-and-by folded out of `grant_changed`.

const people: People = {
  users: [
    { id: 'u_1', role: 'owner', name: 'Amir' },
    { id: 'u_2', role: 'admin', name: 'Ada' },
    { id: 'u_3', role: 'member', name: 'Mia' },
    { id: 'u_4', role: 'member', name: 'Jon', disabled: { by: 'u_1', at: '2026-12-01T00:00:00Z' } },
  ],
}

const line = (seq: number, over: Partial<Audited> = {}): Audited => ({
  seq,
  ts: '2026-12-17T09:51:00.000Z',
  type: 'grant_changed',
  actor: 'u_1',
  for: null,
  task: null,
  what: 'something',
  refused: false,
  ...over,
})

const keepRows = (value: string): SettingGroup[] =>
  [
    {
      id: 'keep',
      title: 'Keep',
      about: '',
      settings: [
        {
          path: 'transcripts.keep_days',
          title: 'Keep a server’s transcripts',
          means: '',
          value,
          fallback: '90 days',
          type: { kind: 'number', unit: 'days' },
          live: true,
          keywords: [],
        },
      ],
    },
  ] as SettingGroup[]

function context(user: string, over: Partial<RecordsRouteContext> = {}): RecordsRouteContext {
  const role = people.users.find((one) => one.id === user)?.role ?? null
  return {
    user,
    may: (act: Act) => role !== null && MAY[role].has(act),
    role,
    people,
    mode: 'team',
    projects: () => ['vrolta'],
    audit: async () => ({ lines: [line(7, { actor: 'u_2', for: 'u_3' }), line(6)], older: 6 }),
    verify: async () => ({ segments: 3, wrong: [] }),
    swept: async () => null,
    groups: async () => keepRows('90'),
    write: async (path, value) => `${path} is ${value}`,
    exportUser: async (_by, one) => ({ user: one, lines: 2, files: 1, bundle: {} }),
    erase: async () => ({ blanked: 4, messages: 1, devices: 2 }),
    ...over,
  }
}

describe('the Records routes, by role', () => {
  it('reads a page for whoever manages the server, and refuses a member in words', async () => {
    expect(await recordsRead(context('u_3'), new URLSearchParams())).toEqual({
      status: 403,
      body: { why: 'a member does not read the server’s records' },
    })
    const read = await recordsRead(context('u_2'), new URLSearchParams('kind=grants'))
    expect(read.status).toBe(200)
    const body = read.body as DeskRecords
    expect(body.kind).toBe('grants')
    expect(body.older).toBe(6)
    expect(body.lines[0]).toMatchObject({ who: 'Ada', whom: 'Mia', yours: true })
    expect(body.lines[1]).toMatchObject({ who: 'Amir', whom: null, yours: false })
    expect(body.keeping).toMatchObject({ days: 90, write: true, problem: null })
  })

  it('checks what a page asks for', () => {
    expect(recordsAsked(new URLSearchParams('kind=secrets'))).toMatch(/filtered by people/)
    expect(recordsAsked(new URLSearchParams('before=0'))).toMatch(/before a line’s number/)
    expect(recordsAsked(new URLSearchParams('user=../x'))).toMatch(/by their id/)
    expect(recordsAsked(new URLSearchParams('kind=all&before=12&limit=9000'))).toEqual({
      kind: null,
      before: 12,
      user: null,
      limit: 500,
    })
  })

  it('says the chain walked, and a walk that could not finish as neither intact nor broken', async () => {
    expect(await chainRead(context('u_1'))).toEqual({
      status: 200,
      body: { intact: true, segments: 3, wrong: [] },
    })
    const failed = await chainRead(
      context('u_1', { verify: () => Promise.reject(new Error('EIO')) }),
    )
    expect(failed).toEqual({ status: 500, body: { why: 'the chain could not be walked: EIO' } })
    expect(await chainRead(context('u_3'))).toMatchObject({ status: 403 })
  })

  it('writes Keeping through the owner’s one write, and says why where it cannot', async () => {
    const written: string[] = []
    const ctx = context('u_1', {
      write: async (path, value) => {
        written.push(`${path}=${value}`)
        return 'It applies now.'
      },
    })
    expect(await keepWrite(ctx, { days: 30 })).toEqual({
      status: 200,
      body: { days: 30, told: 'It applies now.' },
    })
    expect(written).toEqual(['transcripts.keep_days=30'])
    expect(await keepWrite(ctx, { days: 0 })).toMatchObject({ status: 400 })
    expect(await keepWrite(context('u_3'), { days: 30 })).toMatchObject({ status: 403 })
    const notRunning = context('u_1', { write: null })
    expect(await keepWrite(notRunning, { days: 30 })).toMatchObject({ status: 409 })
    expect(await keepingOf(notRunning)).toMatchObject({
      days: 90,
      write: false,
      problem: expect.stringMatching(/not running/),
    })
    const refused = context('u_1', {
      write: () => Promise.reject(new Error('transcripts.keep_days must be a whole number')),
    })
    expect(await keepWrite(refused, { days: 30 })).toEqual({
      status: 422,
      body: { why: 'transcripts.keep_days must be a whole number' },
    })
  })

  it('exports anybody’s for a manager and only your own for a member', async () => {
    expect(await exportWrite(context('u_3'), { user: 'u_3' })).toMatchObject({ status: 200 })
    expect(await exportWrite(context('u_3'), { user: 'u_1' })).toEqual({
      status: 403,
      body: { why: 'a member writes out only their own' },
    })
    expect(await exportWrite(context('u_2'), { user: 'u_3' })).toMatchObject({
      status: 200,
      body: { user: 'u_3', lines: 2 },
    })
    expect(await exportWrite(context('u_9'), { user: 'u_9' })).toMatchObject({ status: 403 })
    expect(await exportWrite(context('u_1'), { user: 'Bea' })).toMatchObject({ status: 400 })
  })

  it('erases as whoever pressed, and hands back the server’s own refusal', async () => {
    const asked: string[][] = []
    const ctx = context('u_2', {
      erase: async (by, one) => {
        asked.push([by, one])
        return { blanked: 4, messages: 1, devices: 2 }
      },
    })
    const done = await eraseWrite(ctx, { user: 'u_4' })
    expect(done.status).toBe(200)
    expect((done.body as { said: string }).said).toBe(
      'Jon is erased: 4 journal lines and 1 messages blanked, 2 devices signed out; the chain is kept',
    )
    expect(asked).toEqual([['u_2', 'u_4']])
    expect(await eraseWrite(context('u_3'), { user: 'u_4' })).toMatchObject({ status: 403 })
    const refused = context('u_2', {
      erase: () => Promise.reject(new Error('only the owner erases an admin')),
    })
    expect(await eraseWrite(refused, { user: 'u_4' })).toEqual({
      status: 409,
      body: { why: 'only the owner erases an admin' },
    })
  })

  it('lists who may be erased in the server’s own words', () => {
    const listed = recordsPeople(people, 'team', 'u_2')
    expect(listed.find((one) => one.id === 'u_4')).toMatchObject({ off: true, erase: null })
    expect(listed.find((one) => one.id === 'u_3')?.erase).toMatch(/take them off first/)
    expect(listed.find((one) => one.id === 'u_1')?.erase).toBe('the owner is never erased')
    expect(listed.find((one) => one.id === 'u_2')?.erase).toMatch(/erases themselves/)
    expect(recordsPeople(people, 'personal', 'u_1')[3]?.erase).toMatch(/a team’s/)
  })

  it('names who did each line and whom it was about', () => {
    const [mine, theirs, system] = auditedFor(
      [
        line(3, { actor: 'u_1', for: 'u_1' }),
        line(2, { actor: 'u_3', for: 'u_4' }),
        line(1, { actor: 'system', for: 'u_9' }),
      ],
      people,
      'u_1',
    )
    expect(mine).toMatchObject({ who: 'Amir', whom: null, yours: true })
    expect(theirs).toMatchObject({ who: 'Mia', whom: 'Jon', yours: false })
    expect(system).toMatchObject({ who: 'system', whom: 'u_9' })
    const [grant] = auditedFor(
      [line(4, { actor: 'u_1', for: 'u_3', what: 'u_3 on vrolta: none → start' })],
      people,
      'u_2',
    )
    expect(grant).toMatchObject({ what: 'Mia on vrolta: none → start', whom: 'Mia' })
    expect(whatSaid(grant!)).toBe('Mia on vrolta: none → start')
  })
})

describe('an intake act, written down as whoever pressed it', () => {
  function intakeContext(user: string, answered: IntakeAnswered[], fail = false) {
    const role = people.users.find((one) => one.id === user)?.role ?? null
    const ctx: IntakeRouteContext = {
      user,
      may: (act) => role !== null && MAY[role].has(act),
      role,
      people,
      mode: 'team',
      owner: 'u_1',
      owned: { id: 'u_1', name: 'Amir' },
      holder: {
        read: async () => ({ rows: [], grants: {}, titles: {} }),
        approve: async () => ({ said: 'ENG-1 is approved', tasks: ['vrolta/eng-1'] }),
        refuse: async () => ({ said: 'ENG-1 is refused', tasks: [] }),
        retry: () => Promise.reject(new Error('only an open window runs the watch')),
      },
      groups: async () => [],
      write: null,
      answered: async (one) => {
        if (fail) throw new Error('the journal is full')
        answered.push(one)
      },
    }
    return ctx
  }

  it('writes the desk user who pressed, never the reason they gave', async () => {
    const answered: IntakeAnswered[] = []
    const ctx = intakeContext('u_2', answered)
    const done = await intakeAct(ctx, { act: 'start', item: 'linear:ENG-1' })
    expect(done).toMatchObject({ status: 200, body: { act: 'start', tasks: ['vrolta/eng-1'] } })
    await intakeAct(ctx, { act: 'refuse', item: 'linear:ENG-1', why: 'not this sprint' })
    expect(answered).toEqual([
      { by: 'u_2', act: 'start', item: 'linear:ENG-1', tasks: ['vrolta/eng-1'] },
      { by: 'u_2', act: 'refuse', item: 'linear:ENG-1', tasks: [] },
    ])
    expect(JSON.stringify(answered)).not.toContain('not this sprint')
  })

  it('writes nothing for an act that was refused, and says a line the journal would not take', async () => {
    const answered: IntakeAnswered[] = []
    expect(
      await intakeAct(intakeContext('u_2', answered), { act: 'retry', item: 'linear:ENG-1' }),
    ).toMatchObject({ status: 409 })
    expect(answered).toEqual([])
    const unrecorded = await intakeAct(intakeContext('u_2', answered, true), {
      act: 'approve',
      item: 'linear:ENG-1',
    })
    expect(unrecorded).toMatchObject({
      status: 200,
      body: { unrecorded: expect.stringMatching(/not in the records: the journal is full/) },
    })
  })

  it('reads in the audit as what was done and to which request', () => {
    const [one] = audited([
      {
        seq: 4,
        ts: '2026-12-17T09:31:00.000Z',
        type: 'intake_answered',
        actor: 'u_2',
        urgency: 'notable',
        task: null,
        lane: null,
        run: null,
        detail: { act: 'start', item: 'linear:ENG-1', tasks: ['vrolta/eng-1'] },
      },
    ])
    expect(one).toMatchObject({
      actor: 'u_2',
      what: 'approved and started linear:ENG-1 (vrolta/eng-1)',
      refused: false,
    })
  })
})

describe('Grants’ since and by, folded out of grant_changed', () => {
  const team: People = {
    users: people.users.slice(0, 3),
    grants: {
      projects: { vrolta: { u_3: 'start' } },
      channels: { 'slack:C1': ['vrolta'] },
    },
  }
  const lines = [
    {
      seq: 1,
      ts: '2026-11-30T10:00:00.000Z',
      actor: 'u_1',
      detail: { what: 'project', project: 'vrolta', user: 'u_3', from: null, to: 'read' },
    },
    {
      seq: 2,
      ts: '2026-12-02T10:00:00.000Z',
      actor: 'u_2',
      detail: { what: 'project', project: 'vrolta', user: 'u_3', from: 'read', to: 'start' },
    },
    {
      seq: 3,
      ts: '2026-12-03T10:00:00.000Z',
      actor: 'u_1',
      detail: { what: 'channel', channel: 'slack:C1', projects: ['vrolta'] },
    },
  ]

  it('says since when and by whom each grant, channel and project is as it is', () => {
    const read = grantsOf(team, 'team', ['vrolta'], { lines, user: 'u_2' })
    const vrolta = read.projects[0]!
    const mia = vrolta.people.find((one) => one.id === 'u_3')!
    expect(mia.since).toEqual({
      at: '2026-12-02T10:00:00.000Z',
      by: 'u_2',
      who: 'Ada',
      yours: true,
    })
    expect(personNote(mia, vrolta)).toBe('since 2 Dec · by you')
    expect(vrolta.changed).toMatchObject({ by: 'u_2' })
    expect(read.channels[0]!.since).toMatchObject({ who: 'Amir', yours: false })
    expect(sinceSaid(read.channels[0]!.since!)).toBe('since 3 Dec · by Amir')
    // The owner, locked by role, is named on nothing and has no since.
    expect(vrolta.people.find((one) => one.id === 'u_1')?.since).toBeNull()
  })

  it('says nothing where the file was changed by hand since the newest line', () => {
    const byHand: People = {
      ...team,
      grants: {
        projects: { vrolta: { u_3: 'read' } },
        channels: { 'slack:C1': ['vrolta', 'tade'] },
      },
    }
    const read = grantsOf(byHand, 'team', ['vrolta'], { lines, user: 'u_1' })
    const mia = read.projects
      .find((one) => one.project === 'vrolta')!
      .people.find((one) => one.id === 'u_3')!
    expect(mia.since).toBeNull()
    expect(personNote(mia, read.projects[0]!)).toBe('named · read')
    expect(read.channels[0]!.since).toBeNull()
  })

  it('folds the lines the desk read for the grants route, and none where it read none', () => {
    const ctx = {
      user: 'u_1',
      may: () => true,
      role: 'owner',
      people: team,
      mode: 'team' as const,
      owner: 'u_1',
      projects: () => ['vrolta'],
      team: null,
    }
    const without = grantsRead(ctx).body as DeskGrants
    expect(without.projects[0]!.people.find((one) => one.id === 'u_3')!.since).toBeNull()
    const folded = grantsRead({ ...ctx, lines }).body as DeskGrants
    expect(folded.projects[0]!.people.find((one) => one.id === 'u_3')!.since?.who).toBe('Ada')
  })
})

describe('Records’ page, in words', () => {
  const noon = Date.parse('2026-12-17T12:00:00.000Z')

  it('says when each line was written in the reader’s own day', () => {
    const local = new Date(noon)
    local.setHours(9, 51, 0, 0)
    expect(whenSaid(local.toISOString(), local.getTime() + 60_000)).toBe('09:51')
    expect(whenSaid(new Date(noon - 24 * 3_600_000).toISOString(), noon)).toBe('yest.')
    expect(whenSaid('2026-12-02T12:00:00.000Z', noon)).toBe('2 Dec')
    expect(whenSaid('2025-12-02T12:00:00.000Z', noon)).toBe('2 Dec 2025')
    expect(whenSaid('soon', noon)).toBe('soon')
    expect(daySaid('2026-12-02T23:30:00.000Z')).toBe('2 Dec')
  })

  it('says who did it: you, a person, the server, an integration or a node', () => {
    expect(whoSaid({ actor: 'u_1', who: 'Amir', yours: true })).toBe('You')
    expect(whoSaid({ actor: 'u_3', who: 'Mia', yours: false })).toBe('Mia')
    expect(whoSaid({ actor: 'system', who: 'system', yours: false })).toBe('server')
    expect(whoSaid({ actor: 'integration:linear', who: 'integration:linear', yours: false })).toBe(
      'intake · linear',
    )
    expect(whoSaid({ actor: 'node:hetz-1', who: 'node:hetz-1', yours: false })).toBe('node hetz-1')
    expect(whatSaid({ what: 'role member → admin', whom: 'Mia' })).toBe('Mia · role member → admin')
  })

  it('asks for a page by kind and where it begins', () => {
    expect(recordsPath('all', null)).toBe('/v1/records')
    expect(recordsPath('refused', 120)).toBe('/v1/records?kind=refused&before=120')
  })

  it('says the chain, Keeping and the last sweep', () => {
    expect(chainSaid(null)).toBeNull()
    expect(chainSaid({ intact: true, segments: 4, wrong: [] })).toEqual({
      word: 'Chain intact · 4 segments',
      tone: 'done',
      line: null,
    })
    expect(
      chainSaid({
        intact: false,
        segments: 4,
        wrong: [{ segment: 2, why: 'it is not on the disk' }],
      }),
    ).toEqual({
      word: 'Chain broken · 1 of 4 segments',
      tone: 'fail',
      line: 'Segment 2: it is not on the disk',
    })
    expect(chainSaid({ why: 'EIO' })).toMatchObject({ word: 'Chain not walked', tone: 'fail' })
    expect(keepSaid({ days: 90, fallback: '90 days' })).toBe(
      'Deleted 90 days after a task finishes · the audit is kept',
    )
    expect(keepPressed({ days: 365 })).toBe(365)
    expect(keepPressed({ days: 14 })).toBeNull()
    expect(sweptSaid({ at: '2026-12-02T12:00:00.000Z', tasks: 3, files: 5, days: 90 }, noon)).toBe(
      'Last let go of 3 finished tasks’ words on 2 Dec, kept 90 days',
    )
  })

  it('offers Erase only for somebody taken off whom the server lets you erase', () => {
    const listed = recordsPeople(people, 'team', 'u_1')
    expect(erasableOf(listed).map((one) => one.id)).toEqual(['u_4'])
    expect(nobodySaid({ mode: 'team', people: listed.filter((one) => !one.off) })).toBe(
      'Nobody taken off',
    )
    expect(nobodySaid({ mode: 'personal', people: [] })).toBe(
      'A personal server has one user, its owner',
    )
  })

  it('hands an export back as one file named for whose and when', () => {
    const file = exportFile({ user: 'u_3', lines: 1, files: 1, bundle: {} }, noon)
    expect(file.name).toMatch(/^tade-export-u_3-2026-12-1[78]\.json$/)
    expect(JSON.parse(file.text)).toMatchObject({ user: 'u_3' })
  })
})

describe('Records at a real server’s desk', () => {
  const running: Server[] = []
  afterEach(async () => {
    for (const one of running.splice(0)) await one.close()
  })

  async function signedIn() {
    const home = tmp('tade-server-desk-records-')
    const server = await Server.open({
      home,
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}`
    // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field
    const post = async (path: string, body: unknown, token?: string): Promise<any> => {
      const got = await fetch(new URL(path, url), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      })
      return { status: got.status, json: await got.json() }
    }
    // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field
    const get = async (path: string, token: string): Promise<any> => {
      const got = await fetch(new URL(path, url), { headers: { authorization: `Bearer ${token}` } })
      return { status: got.status, json: await got.json() }
    }
    const passkey = new SoftAuthenticator(-7)
    // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
    const ceremony = (options: any) => ({
      challenge: options.challenge as string,
      origin: url,
      rpId: (options.rp?.id ?? options.rpId) as string,
    })
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    const create = (await post('/v1/owner/passkey/options', { setup })).json
    await post('/v1/owner/passkey', {
      setup,
      ceremony: create.ceremony,
      credential: passkey.make(ceremony(create.options)),
    })
    const asked = (await post('/v1/desk/passkey/options', {})).json
    passkey.counter++
    const signed = (
      await post('/v1/desk/passkey', {
        ceremony: asked.ceremony,
        assertion: passkey.prove({ ...ceremony(asked.options), counter: passkey.counter }),
        key: makeDeviceKey().publicKey,
        label: 'test browser',
      })
    ).json
    const token = signed.token as string
    expect(token).toBeTruthy()
    return { home, server, url, post, get, token }
  }

  it('reads the audit newest first a page at a time, by kind, and the chain walked', async () => {
    const { server, get, token } = await signedIn()
    await server.team.setMode('u_1', 'team')
    const bea = await server.team.accept(
      (await server.team.invite('u_1', { role: 'member' })).secret,
      { name: 'Bea' },
    )
    await server.team.grant('u_1', 'vrolta', bea.id, 'start')
    await server.append({
      type: 'access_checked',
      actor: 'system',
      for: bea.id,
      detail: { asked: 'grant', started: false, refused: 'Bea has no grant on shop' },
    })

    const first = await get('/v1/records?limit=2', token)
    expect(first.status).toBe(200)
    expect(first.json.lines.map((one: Audited) => one.type)).toEqual([
      'access_checked',
      'grant_changed',
    ])
    expect(first.json.lines[0]).toMatchObject({ refused: true, whom: 'Bea' })
    expect(first.json.lines[1]).toMatchObject({ type: 'grant_changed', whom: 'Bea', yours: true })
    expect(first.json.older).toBe(first.json.lines[1].seq)
    const next = await get(`/v1/records?limit=2&before=${first.json.older}`, token)
    expect(next.json.lines.map((one: Audited) => one.type)).toEqual(['user_joined', 'user_invited'])

    const refusedOnly = await get('/v1/records?kind=refused', token)
    expect(refusedOnly.json.lines.map((one: Audited) => one.what)).toEqual([
      'refused (grant): Bea has no grant on shop',
    ])
    expect(refusedOnly.json.older).toBeNull()
    expect(
      (await get('/v1/records?kind=people', token)).json.lines.map((one: Audited) => one.type),
    ).toEqual(expect.arrayContaining(['user_joined', 'user_invited', 'mode_changed']))

    const chain = await get('/v1/records/chain', token)
    expect(chain).toMatchObject({ status: 200, json: { intact: true, wrong: [] } })
    // Grants says who named Bea there, and since when.
    const grants = await get('/v1/grants', token)
    const vrolta = grants.json.projects.find((one: { project: string }) => one.project === 'vrolta')
    expect(vrolta.people.find((one: { id: string }) => one.id === bea.id).since).toMatchObject({
      by: 'u_1',
      yours: true,
    })
  })

  it('writes an intake act down as whoever pressed it, from the desk and from the socket', async () => {
    const { server, post, get, token } = await signedIn()
    server.holdIntake({
      read: async () => ({ rows: [], grants: {}, titles: {} }),
      approve: async () => ({ said: 'approved', tasks: ['vrolta/eng-1'] }),
      refuse: async () => ({ said: 'refused', tasks: [] }),
      retry: async () => ({ said: 'asked again', tasks: [] }),
    })
    expect(
      await post('/v1/intake/act', { act: 'start', item: 'linear:ENG-1' }, token),
    ).toMatchObject({ status: 200 })
    await server.actOnIntake('refuse', { item: 'linear:ENG-2', why: 'not ours' })
    const answered = await server.journal.read({ types: ['intake_answered'] })
    expect(answered.map((one) => [one.actor, one.detail.act, one.detail.item])).toEqual([
      ['u_1', 'start', 'linear:ENG-1'],
      ['u_1', 'refuse', 'linear:ENG-2'],
    ])
    expect(JSON.stringify(answered)).not.toContain('not ours')
    const intake = await get('/v1/records?kind=intake', token)
    expect(intake.json.lines.map((one: Audited) => one.what)).toEqual([
      'refused linear:ENG-2',
      'approved and started linear:ENG-1 (vrolta/eng-1)',
    ])
  })

  it('hands an export back, keeps nothing of it, and erases somebody taken off', async () => {
    const { home, server, post, get, token } = await signedIn()
    await server.team.setMode('u_1', 'team')
    const bea = await server.team.accept(
      (await server.team.invite('u_1', { role: 'member' })).secret,
      { name: 'Bea' },
    )
    const exported = await post('/v1/records/export', { user: bea.id }, token)
    expect(exported.status).toBe(200)
    expect(JSON.parse(exported.json.bundle['person.json'].text)).toMatchObject({ name: 'Bea' })
    expect(exported.json.bundle['journal.jsonl'].text).toContain('user_joined')
    expect(readdirSync(join(home, 'exports'))).toEqual([])

    expect(await post('/v1/records/erase', { user: bea.id }, token)).toMatchObject({
      status: 409,
      json: { why: expect.stringMatching(/take them off first/) },
    })
    let read = await get('/v1/records', token)
    expect((read.json as DeskRecords).people.find((one) => one.id === bea.id)?.erase).toMatch(
      /take them off first/,
    )
    await server.team.disable('u_1', bea.id)
    read = await get('/v1/records', token)
    expect((read.json as DeskRecords).people.find((one) => one.id === bea.id)?.erase).toBeNull()
    const erased = await post('/v1/records/erase', { user: bea.id }, token)
    expect(erased).toMatchObject({ status: 200, json: { erased: bea.id } })
    const record = (await get('/v1/records?kind=people', token)).json.lines[0]
    expect(record).toMatchObject({ type: 'user_erased', yours: true })
  })

  it('writes Keeping through the owner’s Tade’s one write, and says when it is not running', async () => {
    const { server, post, get, token } = await signedIn()
    expect(await post('/v1/records/keep', { days: 30 }, token)).toMatchObject({ status: 409 })
    expect((await get('/v1/records', token)).json.keeping).toMatchObject({
      days: 90,
      write: false,
      problem: expect.stringMatching(/not running/),
    })
    const written: string[] = []
    server.holdSettings('u_1', {
      rows: () => keepRows(written.length > 0 ? '30' : '90'),
      write: async (path, value, by) => {
        written.push(`${path}=${value} by ${by}`)
        return 'Saved. It applies now.'
      },
    })
    expect(await post('/v1/records/keep', { days: 30 }, token)).toEqual({
      status: 200,
      json: { days: 30, told: 'Saved. It applies now.' },
    })
    expect(written).toEqual(['transcripts.keep_days=30 by desk'])
    expect((await get('/v1/records', token)).json.keeping).toMatchObject({ days: 30, write: true })
  })
})

describe('Records’ Who may read what, as knowledge-access.ts rules it', () => {
  const team: People = {
    users: [
      { id: 'u_1', role: 'owner' },
      { id: 'u_2', role: 'admin', name: 'Ada' },
      { id: 'u_3', role: 'member', name: 'Mia', linked: ['github:mia-k', 'slack:U1'] },
      {
        id: 'u_4',
        role: 'member',
        name: 'Jon',
        disabled: { by: 'u_1', at: '2026-12-01T00:00:00Z' },
      },
      { id: 'u_5', role: 'viewer', name: 'Lea' },
    ],
    grants: { projects: { zahlen: { u_5: 'read' } } },
  }
  const projects = ['vrolta', 'tade', 'zahlen', 'tade']

  it('lists everybody using the server, and what each reads by the rule', () => {
    const rows = whoReadsWhat({ people: team, mode: 'team', owner: 'u_1', projects })
    // Jon is taken off, and reads nothing.
    expect(rows.map((one) => one.id)).toEqual(['u_1', 'u_2', 'u_3', 'u_5'])
    expect(rows[0]).toMatchObject({
      all: expect.stringMatching(/^the owner reads everything/),
      projects: ['tade', 'vrolta', 'zahlen'],
    })
    expect(rows[1]).toMatchObject({ all: null, projects: ['tade', 'vrolta', 'zahlen'], not: [] })
    expect(rows[2]).toEqual({
      id: 'u_3',
      name: 'Mia',
      role: 'member',
      all: null,
      projects: ['tade', 'vrolta'],
      not: ['zahlen'],
      github: ['mia-k'],
      documents: true,
    })
    expect(rows[3]).toMatchObject({ projects: ['tade', 'vrolta', 'zahlen'], github: [] })
    const personal = whoReadsWhat({ people: team, mode: 'personal', owner: 'u_1', projects })
    expect(personal.map((one) => [one.id, one.all])).toEqual([
      ['u_1', 'the server is personal, and its one user reads everything'],
    ])
  })

  it('says the same of every project as the answers’ own Readable', async () => {
    const rows = whoReadsWhat({ people: team, mode: 'team', owner: 'u_1', projects })
    for (const row of rows) {
      const readable = await readableFor({
        people: team,
        mode: 'team',
        owner: 'u_1',
        user: row.id,
        repos: [],
        rights: async () => ({ kind: 'known', can: 'read' }),
      })
      for (const project of ['tade', 'vrolta', 'zahlen'])
        expect([row.id, project, row.projects.includes(project)]).toEqual([
          row.id,
          project,
          readable === null || readable.project(project),
        ])
    }
  })

  it('is read with the page, the server’s projects and the ones a grant names', async () => {
    const read = await recordsRead(
      context('u_2', { people: team, projects: () => ['vrolta', 'tade'] }),
      new URLSearchParams(),
    )
    const body = read.body as DeskRecords
    expect(body.reads.map((one) => one.id)).toEqual(['u_1', 'u_2', 'u_3', 'u_5'])
    expect(body.reads.find((one) => one.id === 'u_3')).toMatchObject({
      projects: ['tade', 'vrolta'],
      not: ['zahlen'],
    })
  })

  it('says each row in words', () => {
    const [owner, admin, mia] = whoReadsWhat({ people: team, mode: 'team', owner: 'u_1', projects })
    expect(readsSaid(owner!)).toMatchObject({
      who: 'owner',
      projects: 'Every project',
      repos: 'Every repository the server holds',
    })
    expect(readsSaid(admin!)).toEqual({
      who: 'Ada',
      projects: 'Every project',
      repos: 'None: no GitHub account linked',
      documents: 'Yes, as everybody using the server',
      why: null,
    })
    expect(readsSaid(mia!)).toEqual({
      who: 'Mia',
      projects: 'tade and vrolta',
      repos: 'What GitHub · mia-k may read on GitHub, but not zahlen’s',
      documents: 'Yes, as everybody using the server',
      why: 'zahlen is restricted, and Mia is not named',
    })
  })
})

describe('an owner people.yaml gives no name', () => {
  const nameless: People = {
    users: [
      { id: 'u_1', role: 'owner' },
      { id: 'u_3', role: 'member', name: 'Mia' },
      { id: 'u_7', role: 'member' },
    ],
  }

  it('is called owner in the audit, and anybody else nameless by their id', () => {
    expect(calledIn(nameless, 'u_1')).toBe('owner')
    expect(calledIn(nameless, 'u_3')).toBe('Mia')
    expect(calledIn(nameless, 'u_7')).toBe('u_7')
    expect(calledIn(nameless, 'u_9')).toBe('u_9')
    const [line1] = auditedFor(
      [line(1, { actor: 'u_1', for: 'u_7', what: 'u_7 on vrolta: none → read' })],
      nameless,
      'u_3',
    )
    expect(line1).toMatchObject({ who: 'owner', whom: 'u_7' })
  })

  it('is called owner on Grants and Records’ pickers', () => {
    expect(calledOf({ id: 'u_1', name: null, role: 'owner' })).toBe('owner')
    expect(calledOf({ id: 'u_7', name: null, role: 'member' })).toBe('u_7')
    expect(grantsWhoSaid({ id: 'u_1', name: null, role: 'owner' })).toBe('owner (u_1)')
    expect(grantsWhoSaid({ id: 'u_3', name: 'Mia', role: 'member' })).toBe('Mia · member (u_3)')
    expect(personSaid({ id: 'u_1', name: null, role: 'owner', off: false })).toBe('owner (u_1)')
    expect(personSaid({ id: 'u_7', name: null, role: 'member', off: true })).toBe(
      'u_7 · member · taken off',
    )
  })
})

describe('Build again, in the audit', () => {
  it('reads who built which environment again, among the nodes’ lines', () => {
    expect(AUDIT_KINDS.nodes).toContain('environment_retried')
    const [one] = audited([
      {
        seq: 9,
        ts: '2026-12-17T10:00:00.000Z',
        type: 'environment_retried',
        urgency: 'routine',
        actor: 'u_2',
        task: 'vrolta/environment',
        lane: null,
        run: null,
        detail: { project: 'vrolta', by: 'u_2' },
      } as unknown as TadeEvent,
    ])
    expect(auditedFor([one!], people, 'u_1')[0]).toMatchObject({
      who: 'Ada',
      what: 'built vrolta’s environment again after it failed',
      task: 'vrolta/environment',
    })
  })
})
