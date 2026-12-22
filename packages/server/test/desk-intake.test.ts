import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig, parseSetting, settingsOf, writeSetting } from '@tade/core'
import type { IntakeGrantRead } from '@tade/core/intake'
import type { InboxRow } from '@tade/core/intake-inbox'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { forYouOf } from '../src/desk/for-you.js'
import {
  actsOf,
  checkMark,
  groupOf,
  intakeOf,
  requestFrom,
  requestLine,
  requestName,
  sourceChips,
  startsAs,
  waitingRequests,
} from '../src/desk/intake.js'
import {
  type DeskIntake,
  type DeskIntakeRow,
  deskIntakeRow,
  type IntakeHolder,
  type IntakeRouteContext,
  intakeAct,
  intakeActAsked,
  intakeChecks,
  intakeFix,
  intakeRead,
  intakeSourceWrite,
  isIntakeSetting,
  NOT_HOLDING,
} from '../src/desk-intake.ts'
import type { People } from '../src/home.ts'
import { Server } from '../src/server.ts'

// Intake on the server's desk (the Server spike's §3.3): every request by
// where it stands, what the server checks before its work starts, a refusal
// with the one press that fixes it, each source's grant, and the four acts as
// desk routes — through the same held Tade the socket's `intake-*` reach, by
// whoever may manage the server, whatever the page offered.

const row = (over: Partial<InboxRow> = {}): InboxRow => ({
  item: 'linear:ENG-412',
  source: 'linear',
  externalId: 'ENG-412',
  requester: 'mia',
  project: 'vrolta',
  grant: 'surfaces.intake.sources.linear',
  template: null,
  revision: 'r1',
  taken: 'r1',
  hash: 'h',
  ref: 'linear:ENG-412@r1',
  url: 'https://linear.app/acme/issue/ENG-412',
  watch: 'linear-intake',
  schedule: 's1',
  mode: 'propose',
  tasks: ['vrolta/eng-412'],
  work: [
    {
      task: 'vrolta/eng-412',
      parked: true,
      started: false,
      finished: false,
      held: null,
      state: null,
    },
  ],
  state: 'proposed',
  refusal: null,
  because: 'vrolta/eng-412 is waiting for a person to approve it',
  attempts: 0,
  tries: 3,
  replies: 1,
  said: ['picked_up'],
  unsent: [],
  at: 1_000,
  ...over,
})

const grant = (over: Partial<IntakeGrantRead> = {}): IntakeGrantRead => ({
  path: 'surfaces.intake.sources.linear',
  on: true,
  accept: true,
  reply: false,
  names: false,
  projects: ['vrolta'],
  from: ['mia'],
  mode: 'propose',
  template: '',
  document: '',
  ...over,
})

const people: People = {
  users: [
    { id: 'u_1', role: 'owner', name: 'Amir' },
    { id: 'u_2', role: 'member', name: 'Mia' },
  ],
}
const who = { people, mode: 'team' as const, owner: 'u_1' }

describe('what the server checks before a request’s work starts', () => {
  it('passes the source’s grant and the owner’s, and does not ask the forge for the owner', () => {
    const checks = intakeChecks(row(), grant(), who)
    expect(checks.map((one) => [one.ok, one.by])).toEqual([
      [true, 'surfaces.intake.enabled'],
      [true, 'surfaces.intake.sources.linear.accept'],
      [true, 'surfaces.intake.sources.linear.projects'],
      [true, 'people.yaml'],
      [null, 'start-gate.ts'],
    ])
    expect(checks[2]!.said).toBe('Linear may make work in vrolta')
  })

  it('refuses in the words the act would refuse with, the grant read as it is now', () => {
    const checks = intakeChecks(row(), grant({ on: false, accept: false, projects: [] }), who)
    expect(checks.slice(0, 3).map((one) => [one.ok, one.said])).toEqual([
      [false, 'surfaces.intake.enabled is off: nothing would start'],
      [false, 'surfaces.intake.sources.linear.accept is off: nothing would start'],
      [
        false,
        'surfaces.intake.sources.linear.projects no longer lists vrolta: nothing would start',
      ],
    ])
  })

  it('says the owner’s grant where the project is restricted to others, in the grant rule’s own words', () => {
    const restricted: People = {
      ...people,
      grants: { projects: { vrolta: { u_2: 'start' } } },
    } as People
    const [, , , owner] = intakeChecks(row(), grant(), { ...who, people: restricted })
    // The owner reaches every project, restricted or not, and is called by their name.
    expect(owner).toMatchObject({ ok: true, said: 'Amir may start work in vrolta' })
    // A nameless owner — one `tade server` made alone — is `owner`, as Records and Grants say.
    const nameless: People = { users: [{ id: 'u_1', role: 'owner' }] }
    const [, , , theirs] = intakeChecks(row(), grant(), { ...who, people: nameless })
    expect(theirs).toMatchObject({ ok: true, said: 'owner may start work in vrolta' })
    const gone = intakeChecks(row(), grant(), { ...who, people: { users: [] } })
    expect(gone[3]).toMatchObject({
      ok: false,
      said: 'u_1 does not use this server now, so nothing starts for them',
    })
  })

  it('cannot say a grant no Tade holds, and draws that as not asked rather than passed', () => {
    const [first] = intakeChecks(row(), null, who)
    expect(first).toMatchObject({ ok: null })
    expect(first!.said).toContain('could not be read')
  })
})

describe('the one press that fixes a request that stopped', () => {
  const refused = (refusal: InboxRow['refusal'], over: Partial<InboxRow> = {}) =>
    row({ state: 'refused', refusal, because: 'x', work: [], tasks: [], ...over })

  it('is a grant for the next request, and says this one stays refused', () => {
    expect(intakeFix(refused('not_allowed', { requester: 'jon' }), grant())).toEqual({
      press: 'Let @jon’s requests count',
      setting: { path: 'surfaces.intake.sources.linear.from', value: 'mia jon' },
      act: null,
      after:
        "ENG-412 stays refused: a new revision of it is a new request, and @jon's next request is taken in",
    })
    expect(intakeFix(refused('no_project', { project: 'tade' }), grant())?.setting).toEqual({
      path: 'surfaces.intake.sources.linear.projects',
      value: 'vrolta tade',
    })
    expect(intakeFix(refused('no_grant'), grant({ accept: false }))?.setting).toEqual({
      path: 'surfaces.intake.sources.linear.accept',
      value: 'true',
    })
  })

  it('offers nothing a grant cannot fix, or a grant that already allows it', () => {
    expect(intakeFix(refused('is_bot'), grant())).toBeNull()
    expect(intakeFix(refused('by_hand'), grant())).toBeNull()
    expect(intakeFix(refused('not_allowed'), grant({ from: ['mia'] }))).toBeNull()
    expect(intakeFix(refused('no_grant'), null)).toBeNull()
    expect(intakeFix(row(), grant())).toBeNull()
  })

  it('is the retry for a request Tade gave up on, and never one core would refuse', () => {
    const failed = row({ state: 'failure', attempts: 3, work: [], tasks: [] })
    expect(intakeFix(failed, grant())).toMatchObject({ press: 'Try it again', act: 'retry' })
    expect(intakeFix(row({ state: 'failure', attempts: 0, work: [] }), grant())).toBeNull()
  })
})

describe('a request as the desk is sent it', () => {
  it('carries core’s acts and no checks once it is refused', () => {
    const sent = deskIntakeRow(row(), { linear: grant() }, who)
    expect(sent.title).toBe('Linear')
    expect(sent.acts.find((one) => one.act === 'start')).toEqual({ act: 'start', off: null })
    expect(sent.acts.find((one) => one.act === 'retry')?.off).toContain('nothing about ENG-412')
    expect(sent.checks).toHaveLength(5)
    // No word of the request itself is in it: there is nowhere to put one.
    expect(Object.keys(sent)).not.toContain('body')
    const no = deskIntakeRow(
      row({ state: 'refused', refusal: 'is_bot', work: [] }),
      { linear: grant() },
      who,
    )
    expect(no.checks).toEqual([])
    expect(no.acts.find((one) => one.act === 'approve')?.off).toContain('was refused')
  })

  it('reads a press’s body strictly, and keeps the reason for a refusal alone', () => {
    expect(intakeActAsked({ act: 'start', item: 'linear:ENG-412', why: 'no' })).toEqual({
      act: 'start',
      item: 'linear:ENG-412',
      why: null,
    })
    expect(intakeActAsked({ act: 'refuse', item: 'x', why: '  not ours  ' })).toEqual({
      act: 'refuse',
      item: 'x',
      why: 'not ours',
    })
    expect(intakeActAsked({ act: 'merge', item: 'x' })).toContain('approve, start, refuse or retry')
    expect(intakeActAsked({ act: 'approve' })).toContain('names the request')
    expect(intakeActAsked(null)).toContain('approve, start, refuse or retry')
  })

  it('lets the Sources tab write intake’s settings and nothing else', () => {
    expect(isIntakeSetting('surfaces.intake.sources.github.from')).toBe(true)
    expect(isIntakeSetting('surfaces.intake.enabled')).toBe(true)
    expect(isIntakeSetting('boxes.allow')).toBe(false)
    expect(isIntakeSetting('surfaces.web.passkey_hours')).toBe(false)
    expect(isIntakeSetting(7)).toBe(false)
  })
})

describe('Intake’s page, sorted', () => {
  const sent = (over: Partial<InboxRow>) => deskIntakeRow(row(over), { linear: grant() }, who)
  const rows: DeskIntakeRow[] = [
    sent({ item: 'linear:A', externalId: 'A', at: 5 }),
    sent({ item: 'linear:B', externalId: 'B', state: 'refused', refusal: 'no_grant', at: 4 }),
    sent({
      item: 'github:C',
      source: 'github',
      externalId: 'C',
      state: 'started',
      at: 3,
      work: [
        { task: 'tade/c', parked: false, started: true, finished: true, held: null, state: null },
      ],
    }),
    sent({
      item: 'github:D',
      source: 'github',
      externalId: 'D',
      state: 'started',
      at: 6,
      work: [
        { task: 'tade/d', parked: false, started: true, finished: false, held: null, state: null },
      ],
    }),
    sent({ item: 'linear:E', externalId: 'E', state: 'failure', attempts: 3, at: 2 }),
  ]

  it('groups every request by who it waits on, newest first, and counts what a source filter leaves out', () => {
    expect(rows.map(groupOf)).toEqual(['waiting', 'refused', 'finished', 'working', 'waiting'])
    const all = intakeOf(rows)
    expect(all.sections.map((one) => [one.key, one.rows.map((r) => r.externalId)])).toEqual([
      ['waiting', ['A', 'E']],
      ['refused', ['B']],
      ['working', ['D']],
      ['finished', ['C']],
    ])
    expect(all).toMatchObject({ waiting: 2, outside: 0 })
    expect(intakeOf(rows, 'github')).toMatchObject({ waiting: 0, outside: 3 })
    expect(sourceChips(rows)).toEqual([
      { source: 'linear', title: 'Linear', n: 3 },
      { source: 'github', title: 'GitHub', n: 2 },
    ])
    expect(waitingRequests(rows).map((one) => one.externalId)).toEqual(['A', 'E'])
    expect(waitingRequests(null)).toEqual([])
  })

  it('says a request in the server’s words, and its presses in the spike’s order', () => {
    expect(requestLine(rows[0]!)).toBe('@mia · vrolta · waiting for you')
    expect(requestLine(rows[1]!)).toBe(`@mia · vrolta · ${rows[1]!.because}`)
    // Called by its title where a watch found one, with the id beside the source; by its id where none did.
    const titled = { ...rows[0]!, name: 'Checkout drops the coupon' }
    expect([requestName(titled), requestFrom(titled)]).toEqual([
      'Checkout drops the coupon',
      'Linear A',
    ])
    expect([requestName(rows[0]!), requestFrom(rows[0]!)]).toEqual(['A', 'Linear'])
    expect(startsAs(rows[0]!)).toBe('one task: eng-412')
    expect(startsAs(sent({ template: { name: 'feature', version: 3 }, work: [] }))).toBe(
      'template feature@3',
    )
    expect(actsOf(rows[0]!).map((one) => [one.act, one.off === null])).toEqual([
      ['start', true],
      ['approve', true],
      ['retry', false],
      ['refuse', true],
    ])
    expect(checkMark({ ok: null, said: '', by: '' })).toEqual(['–', 'idle'])
    expect(checkMark({ ok: false, said: '', by: '' })).toEqual(['✗', 'fail'])
  })

  it('puts a waiting request in the Inbox in place of the parked task it made', () => {
    const task = {
      task: 'vrolta/eng-412',
      project: 'vrolta',
      title: null,
      mark: 'parked' as const,
      reason: 'parked',
      wantsYou: false,
      question: false,
      stalled: false,
      parked: true,
      checks: 'unknown' as const,
      approval: null,
      asked: null,
      movedAt: null,
      rev: 'r',
    }
    const glance = {
      projects: [],
      projectsMore: 0,
      tasks: [task, { ...task, task: 'vrolta/other' }],
      tasksMore: 0,
      queue: [],
      queueMore: 0,
      schedules: [],
    }
    // biome-ignore lint/suspicious/noExplicitAny: a glance with only what the Inbox reads
    const folded = forYouOf(glance as any, [], [], waitingRequests(rows))
    expect(folded.sections.map((one) => [one.key, one.rows.map((r) => r.key)])).toEqual([
      ['requests', ['request:linear:A', 'request:linear:E']],
      ['held', ['task:vrolta/other']],
    ])
    expect(folded.count).toBe(3)
    // A request is in a project, so the filter counts it like any row.
    expect(forYouOf(glance as never, [], ['web'], waitingRequests(rows)).outside).toBe(3)
  })
})

describe('the intake routes, by role', () => {
  const holder = (asked: unknown[], over: Partial<IntakeHolder> = {}): IntakeHolder => ({
    read: async () => ({ rows: [row()], grants: { linear: grant() }, titles: {} }),
    approve: async (one) => {
      asked.push({ approve: one })
      return { said: 'ENG-412 is approved', tasks: ['vrolta/eng-412'] }
    },
    refuse: async (one) => {
      asked.push({ refuse: one })
      return { said: 'ENG-412 is refused', tasks: [] }
    },
    retry: async (one) => {
      asked.push({ retry: one })
      return { said: 'taken in again', tasks: [] }
    },
    ...over,
  })
  const ctx = (over: Partial<IntakeRouteContext> = {}): IntakeRouteContext => ({
    user: 'u_1',
    may: () => true,
    role: 'owner',
    people,
    mode: 'team',
    owner: 'u_1',
    owned: { id: 'u_1', name: 'Amir' },
    holder: holder([]),
    groups: async () => [],
    write: null,
    ...over,
  })

  it('refuses a member everything, whatever the page offered', async () => {
    const asked: unknown[] = []
    const member = ctx({
      user: 'u_2',
      role: 'member',
      may: () => false,
      holder: holder(asked),
      write: async () => 'written',
    })
    expect(await intakeRead(member)).toEqual({
      status: 403,
      body: { why: 'a member does not see what came in from outside' },
    })
    expect((await intakeAct(member, { act: 'start', item: 'linear:ENG-412' })).status).toBe(403)
    expect(
      (await intakeSourceWrite(member, { path: 'surfaces.intake.enabled', value: 'true' })).status,
    ).toBe(403)
    expect(asked).toEqual([])
  })

  it('sends each request with the title its watch found, and the owner as the server calls them', async () => {
    const titled = ctx({
      people: { users: [{ id: 'u_1', role: 'owner' }] },
      owned: { id: 'u_1', name: null },
      holder: holder([], {
        read: async () => ({
          rows: [row(), row({ item: 'linear:ENG-413', externalId: 'ENG-413' })],
          grants: { linear: grant() },
          titles: { 'linear:ENG-412': 'Checkout drops the coupon' },
        }),
      }),
    })
    const body = (await intakeRead(titled)).body as DeskIntake
    // A request no watch wrote a title down for has none, never one made up from its id.
    expect(body.rows.map((one) => [one.externalId, one.name])).toEqual([
      ['ENG-412', 'Checkout drops the coupon'],
      ['ENG-413', ''],
    ])
    expect(body.owner).toEqual({ id: 'u_1', name: 'owner' })
    expect(body.rows[0]!.checks[3]!.said).toBe('owner may start work in vrolta')
  })

  it('says why there are no rows where no Tade holds intake, and refuses an act there', async () => {
    const none = ctx({ holder: null })
    const read = await intakeRead(none)
    expect(read).toMatchObject({
      status: 200,
      body: { held: false, problem: NOT_HOLDING, rows: [] },
    })
    expect(await intakeAct(none, { act: 'approve', item: 'linear:ENG-412' })).toEqual({
      status: 409,
      body: { why: NOT_HOLDING },
    })
  })

  it('reads a holder that throws as a problem in words, never as an empty intake', async () => {
    const read = await intakeRead(
      ctx({
        holder: holder([], {
          read: async () => {
            throw new Error('the journal would not open')
          },
        }),
      }),
    )
    expect(read.body).toMatchObject({
      held: true,
      problem: 'what came in could not be read: the journal would not open',
    })
  })

  it('maps each press to the held Tade’s act, and hands back its refusal as a refusal', async () => {
    const asked: unknown[] = []
    const owner = ctx({ holder: holder(asked) })
    expect(await intakeAct(owner, { act: 'start', item: 'linear:ENG-412' })).toEqual({
      status: 200,
      body: {
        act: 'start',
        item: 'linear:ENG-412',
        said: 'ENG-412 is approved',
        tasks: ['vrolta/eng-412'],
      },
    })
    await intakeAct(owner, { act: 'approve', item: 'linear:ENG-412' })
    await intakeAct(owner, { act: 'refuse', item: 'linear:ENG-412', why: 'not ours' })
    await intakeAct(owner, { act: 'retry', item: 'linear:ENG-412' })
    expect(asked).toEqual([
      { approve: { item: 'linear:ENG-412', start: true } },
      { approve: { item: 'linear:ENG-412', start: false } },
      { refuse: { item: 'linear:ENG-412', why: 'not ours' } },
      { retry: { item: 'linear:ENG-412' } },
    ])
    const no = await intakeAct(
      ctx({
        holder: holder([], {
          approve: async () => {
            throw new Error('ENG-412 is already picked up')
          },
        }),
      }),
      { act: 'approve', item: 'linear:ENG-412' },
    )
    expect(no).toEqual({ status: 409, body: { why: 'ENG-412 is already picked up' } })
    expect((await intakeAct(owner, { act: 'merge', item: 'x' })).status).toBe(400)
  })
})

// --- through a real server's desk

// biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
type Answer = { status: number; json: any }

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

/** The owner, with their passkey, at the desk of a server listening on loopback. */
async function deskOf() {
  const home = tmp('tade-desk-intake-')
  const configPath = join(home, 'config.yaml')
  writeFileSync(configPath, 'surfaces:\n  intake:\n    enabled: true\n')
  const s = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  open.push(s)
  const url = `http://127.0.0.1:${s.port}`
  const passkey = new SoftAuthenticator(-7)
  const post = async (path: string, body: unknown, token?: string): Promise<Answer> => {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }
  // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
  const ceremony = (options: any) => ({
    challenge: options.challenge as string,
    origin: url,
    rpId: (options.rp?.id ?? options.rpId) as string,
  })
  const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
  const create = await post('/v1/owner/passkey/options', { setup })
  await post('/v1/owner/passkey', {
    setup,
    ceremony: create.json.ceremony,
    credential: passkey.make(ceremony(create.json.options)),
  })
  const asked = await post('/v1/desk/passkey/options', {})
  passkey.counter++
  const signed = await post('/v1/desk/passkey', {
    ceremony: asked.json.ceremony,
    assertion: passkey.prove({ ...ceremony(asked.json.options), counter: passkey.counter }),
    key: makeDeviceKey().publicKey,
    label: 'a browser',
  })
  expect(signed.status).toBe(201)
  const token = signed.json.token as string
  const read = async (as: string | null = token): Promise<Answer> => {
    const response = await fetch(`${url}/v1/intake`, {
      headers: as ? { authorization: `Bearer ${as}` } : {},
    })
    return { status: response.status, json: await response.json() }
  }
  return {
    s,
    configPath,
    read,
    post: (path: string, body: unknown) => post(path, body, token),
    anon: post,
  }
}

describe('Intake at a real server’s desk', () => {
  it('reads the held Tade’s rows with the server’s checks, and a press reaches the same doors as the socket', async () => {
    const { s, read, post, anon } = await deskOf()
    expect((await read(null)).status).toBe(401)
    expect((await anon('/v1/intake/act', { act: 'start', item: 'linear:ENG-412' })).status).toBe(
      401,
    )
    expect((await read()).json).toMatchObject({ held: false, problem: NOT_HOLDING })

    const asked: unknown[] = []
    s.holdIntake({
      read: async () => ({ rows: [row()], grants: { linear: grant() }, titles: {} }),
      approve: async (one) => {
        asked.push(one)
        return {
          said: 'ENG-412 is approved: vrolta/eng-412 is queued; vrolta/eng-412 starts now',
          tasks: [],
        }
      },
      refuse: async () => ({ said: 'refused', tasks: [] }),
      retry: async () => ({ said: 'again', tasks: [] }),
    })
    const now = await read()
    expect(now.status).toBe(200)
    expect(now.json).toMatchObject({
      held: true,
      problem: null,
      owner: { id: 'u_1' },
      rows: [{ item: 'linear:ENG-412', state: 'proposed', title: 'Linear' }],
    })
    // Personal: the owner alone, who reaches every project.
    expect(now.json.rows[0].checks.map((one: { ok: boolean | null }) => one.ok)).toEqual([
      true,
      true,
      true,
      true,
      null,
    ])
    expect(now.json.sources.map((one: { source: string }) => one.source)).toEqual([
      'github',
      'linear',
    ])

    const done = await post('/v1/intake/act', { act: 'start', item: 'linear:ENG-412' })
    expect(done).toMatchObject({
      status: 200,
      json: { act: 'start', said: expect.stringContaining('starts now') },
    })
    expect(asked).toEqual([{ item: 'linear:ENG-412', start: true }])
  })

  it('changes a source’s grant through the owner’s Tade’s one write, and nothing outside intake', async () => {
    const { s, configPath, read, post } = await deskOf()
    const change = (path: string, value: string) => post('/v1/intake/sources', { path, value })
    expect(await change('surfaces.intake.sources.linear.from', 'mia')).toMatchObject({
      status: 409,
      json: { why: expect.stringContaining('not running') },
    })
    const first = await loadConfig(configPath)
    if (!first.ok) throw new Error('the test’s config would not load')
    let rows = settingsOf(first.config, [], {}, null, true)
    const written: Array<{ path: string; value: string; by: string }> = []
    s.holdSettings('u_1', {
      rows: () => rows,
      write: async (path, value, by) => {
        const one = rows.flatMap((group) => group.settings).find((at) => at.path === path)!
        writeSetting(configPath, path, parseSetting(one, value))
        const loaded = await loadConfig(configPath)
        if (!loaded.ok) throw new Error(loaded.issues[0]!.message)
        rows = settingsOf(loaded.config, [], {}, null, true)
        written.push({ path, value, by })
        return 'Saved. It applies now.'
      },
    })
    expect((await change('boxes.allow', 'example.com:443')).status).toBe(400)
    expect((await change('surfaces.intake.sources.jira.from', 'x')).status).toBe(404)
    expect(await change('surfaces.intake.sources.linear.from', 'mia jon')).toEqual({
      status: 200,
      json: { path: 'surfaces.intake.sources.linear.from', told: 'Saved. It applies now.' },
    })
    expect(written).toEqual([
      { path: 'surfaces.intake.sources.linear.from', value: 'mia jon', by: 'desk' },
    ])
    // The Sources tab reads it back, the surface's own switch on every source's tab.
    const linear = (await read()).json.sources.find(
      (one: { source: string }) => one.source === 'linear',
    )
    const paths = linear.settings.map((one: { path: string }) => one.path)
    expect(paths).toContain('surfaces.intake.enabled')
    expect(linear.settings.find((one: { path: string }) => one.path.endsWith('.from')).value).toBe(
      'mia jon',
    )
    expect(paths.some((one: string) => one.includes('.github.'))).toBe(false)
  })
})
