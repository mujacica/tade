import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import {
  channelLine,
  couldPath,
  personNote,
  pressedOf,
  projectLine,
  projectsTyped,
  whoSaid,
} from '../src/desk/grants.js'
import {
  couldAsked,
  couldRead,
  couldStart,
  type GrantsRouteContext,
  grantsOf,
  grantsRead,
  grantsWrite,
  PERSONAL,
} from '../src/desk-grants.ts'
import { setChannel, setGrant, startRefusal } from '../src/grants.ts'
import type { People } from '../src/home.ts'
import { Server } from '../src/server.ts'

// Grants on the server's desk (the Server spike's §3.2, piece 4): who may read
// or start in each project, which channels may start work where, Could … start
// here? as `startRefusal` read now with the grant that fixes it, and grant,
// open and channel as desk routes — each the signed-in person's act through the
// team, by whoever may manage the server, whatever the page offered.

const people: People = {
  users: [
    { id: 'u_1', role: 'owner', name: 'Amir' },
    { id: 'u_2', role: 'admin', name: 'Ada' },
    { id: 'u_3', role: 'member', name: 'Mia' },
    { id: 'u_4', role: 'viewer', name: 'Sara' },
    { id: 'u_5', role: 'member', name: 'Jon' },
    {
      id: 'u_6',
      role: 'member',
      name: 'Gone',
      disabled: { by: 'u_1', at: '2026-12-01T00:00:00.000Z' },
    },
  ],
  grants: {
    projects: { vrolta: { u_3: 'start', u_4: 'read' } },
    channels: { 'slack:C01': ['vrolta', 'tade'], 'slack:C02': [] },
  },
}

describe('who may work where, as the Grants page is sent it', () => {
  const read = grantsOf(people, 'team', ['unsampled', 'tade'])

  it('lists the owner’s projects and any a grant names, each restricted or everybody’s', () => {
    expect(read.personal).toBeNull()
    expect(read.projects.map((one) => [one.project, one.restricted, one.channels])).toEqual([
      ['tade', false, ['slack:C01']],
      ['unsampled', false, []],
      ['vrolta', true, ['slack:C01']],
    ])
    expect(read.channels).toEqual([
      // No `grant_changed` in this test's history, so neither says since when.
      { channel: 'slack:C01', projects: ['vrolta', 'tade'], since: null },
      { channel: 'slack:C02', projects: [], since: null },
    ])
    // Somebody taken off is in nobody's picker and on no project.
    expect(read.people.map((one) => one.id)).toEqual(['u_1', 'u_2', 'u_3', 'u_4', 'u_5'])
  })

  it('says each person’s grant, how far they reach, and what a press may set them to', () => {
    const vrolta = read.projects.find((one) => one.project === 'vrolta')!
    const by = Object.fromEntries(vrolta.people.map((one) => [one.id, one]))
    expect(by.u_1).toMatchObject({ granted: null, reaches: 'start', levels: [] })
    expect(by.u_1!.locked).toContain('owner')
    expect(by.u_2).toMatchObject({ reaches: 'start', levels: [] })
    expect(by.u_3).toMatchObject({ granted: 'start', reaches: 'start', locked: null })
    expect(by.u_3!.levels).toEqual(['none', 'read', 'start'])
    // A viewer is never offered start: a grant narrows a role, never widens it.
    expect(by.u_4).toMatchObject({ granted: 'read', reaches: 'read', levels: ['none', 'read'] })
    expect(by.u_5).toMatchObject({ granted: null, reaches: null })
    const tade = read.projects.find((one) => one.project === 'tade')!
    expect(tade.people.find((one) => one.id === 'u_5')).toMatchObject({ reaches: 'start' })
  })

  it('on a personal server says grants are kept and read nowhere, and lists nobody to grant', () => {
    const personal = grantsOf(people, 'personal', ['tade'])
    expect(personal.personal).toBe(PERSONAL)
    expect(personal.people).toEqual([])
    expect(personal.projects.every((one) => one.people.length === 0)).toBe(true)
  })
})

describe('Could … start here?, as `startRefusal` read now', () => {
  /** The fixes applied as the team writes them, and the rule asked again. */
  const applied = (answer: ReturnType<typeof couldStart>) => {
    let now = people
    for (const fix of answer.fixes) {
      const body = fix.body as {
        project: string
        user: string
        channel: string
        projects: string[]
      }
      now =
        fix.route === 'grant'
          ? setGrant(now, 'team', 'u_1', body.project, body.user, 'start').people
          : setChannel(now, 'team', 'u_1', body.channel, body.projects)
    }
    return startRefusal(now, 'team', answer.user, answer.project, answer.channel)
  }

  it('answers yes in the server’s words, and says what a change is asked beyond grants', () => {
    const yes = couldStart(people, 'team', 'u_1', {
      user: 'u_3',
      project: 'vrolta',
      channel: 'slack:C01',
    })
    expect(yes).toMatchObject({
      refused: null,
      said: 'Yes: Mia may start work in vrolta begun in slack:C01',
      fixes: [],
      unfixable: null,
    })
    expect(yes.then).toContain('asked of GitHub')
    expect(
      couldStart(people, 'team', 'u_1', { user: 'u_1', project: 'vrolta', channel: null }).then,
    ).toBeNull()
  })

  it('refuses with the sentence a request would get, and offers the grant that fixes it', () => {
    const no = couldStart(people, 'team', 'u_1', { user: 'u_5', project: 'vrolta', channel: null })
    expect(no).toMatchObject({
      refused: 'u_5 has no grant on vrolta: an admin grants one',
      said: 'u_5 has no grant on vrolta: an admin grants one',
      by: 'people.yaml · grants.projects.vrolta',
      fixes: [
        {
          press: 'Grant Jon start on vrolta',
          route: 'grant',
          body: { project: 'vrolta', user: 'u_5', level: 'start' },
        },
      ],
      unfixable: null,
    })
    expect(applied(no)).toBeNull()
  })

  it('chains a grant and a channel where both refuse, and the two together let it start', () => {
    const both = couldStart(people, 'team', 'u_1', {
      user: 'u_5',
      project: 'vrolta',
      channel: 'slack:C02',
    })
    expect(both.fixes.map((one) => one.press)).toEqual([
      'Grant Jon start on vrolta',
      'Let slack:C02 start work in vrolta',
    ])
    expect(applied(both)).toBeNull()
    const channel = couldStart(people, 'team', 'u_1', {
      user: 'u_3',
      project: 'unsampled',
      channel: 'slack:C01',
    })
    expect(channel).toMatchObject({
      refused: 'slack:C01 starts work in vrolta, tade, not in unsampled',
      by: 'people.yaml · grants.channels.slack:C01',
      fixes: [
        {
          route: 'channel',
          body: { channel: 'slack:C01', projects: ['vrolta', 'tade', 'unsampled'] },
        },
      ],
    })
    expect(applied(channel)).toBeNull()
  })

  it('offers no press where no grant can fix it: a role, or somebody taken off', () => {
    const viewer = couldStart(people, 'team', 'u_1', {
      user: 'u_4',
      project: 'vrolta',
      channel: null,
    })
    expect(viewer).toMatchObject({
      refused: 'a viewer only reads, so nothing starts for u_4',
      fixes: [],
    })
    expect(viewer.unfixable).toContain('narrows a role and never widens it')
    const gone = couldStart(people, 'team', 'u_1', { user: 'u_6', project: 'tade', channel: null })
    expect(gone).toMatchObject({ by: 'people.yaml · users', fixes: [] })
    expect(gone.refused).toContain('does not use this server now')
    expect(gone.unfixable).toContain('People')
  })

  it('reads what it is asked strictly, as the socket’s own schema does', () => {
    const q = (over: Record<string, string>) =>
      couldAsked(new URLSearchParams({ user: 'u_5', project: 'vrolta', ...over }))
    expect(q({})).toEqual({ user: 'u_5', project: 'vrolta', channel: null })
    expect(q({ channel: ' slack:C02 ' })).toEqual({
      user: 'u_5',
      project: 'vrolta',
      channel: 'slack:C02',
    })
    expect(q({ channel: '#general' })).toContain('is not <integration>:<its place>')
    expect(q({ user: 'jon' })).toContain('say whom')
    expect(q({ project: '../etc' })).toContain('which project')
  })
})

describe('the grant routes, by role', () => {
  const team = (asked: unknown[], fail: string | null = null): GrantsRouteContext['team'] => ({
    grant: async (by, project, user, level) => {
      if (fail) throw new Error(fail)
      asked.push({ grant: [by, project, user, level] })
      return { from: null }
    },
    openProject: async (by, project) => {
      asked.push({ open: [by, project] })
      return { was: true }
    },
    channel: async (by, channel, projects) => {
      asked.push({ channel: [by, channel, projects] })
    },
  })
  const ctx = (over: Partial<GrantsRouteContext> = {}): GrantsRouteContext => ({
    user: 'u_2',
    may: () => true,
    role: 'admin',
    people,
    mode: 'team',
    owner: 'u_1',
    projects: () => ['tade'],
    team: team([]),
    ...over,
  })

  it('refuses a member everything, whatever the page offered, and asks the team nothing', async () => {
    const asked: unknown[] = []
    const member = ctx({ user: 'u_3', role: 'member', may: () => false, team: team(asked) })
    expect(grantsRead(member)).toEqual({
      status: 403,
      body: { why: 'a member does not see who may work where' },
    })
    expect(couldRead(member, new URLSearchParams({ user: 'u_5', project: 'vrolta' })).status).toBe(
      403,
    )
    const write = await grantsWrite(member, 'grant', {
      project: 'vrolta',
      user: 'u_5',
      level: 'start',
    })
    expect(write.status).toBe(403)
    expect(asked).toEqual([])
  })

  it('makes each change as whoever pressed, never the owner by default', async () => {
    const asked: unknown[] = []
    const admin = ctx({ team: team(asked) })
    expect(
      await grantsWrite(admin, 'grant', { project: 'vrolta', user: 'u_5', level: 'start' }),
    ).toEqual({
      status: 200,
      body: { from: null, to: 'start', said: 'Jon may start work in vrolta' },
    })
    expect(
      (await grantsWrite(admin, 'grant', { project: 'vrolta', user: 'u_3', level: 'none' })).body,
    ).toMatchObject({
      to: null,
      said: 'Mia is named on vrolta no more',
    })
    expect((await grantsWrite(admin, 'open', { project: 'vrolta' })).body).toMatchObject({
      said: 'vrolta is everybody’s by their role again',
    })
    expect(
      (await grantsWrite(admin, 'channel', { channel: 'slack:C02', projects: null })).body,
    ).toMatchObject({
      said: 'slack:C02 starts work in any project its speaker may',
    })
    expect(asked).toEqual([
      { grant: ['u_2', 'vrolta', 'u_5', 'start'] },
      { grant: ['u_2', 'vrolta', 'u_3', null] },
      { open: ['u_2', 'vrolta'] },
      { channel: ['u_2', 'slack:C02', null] },
    ])
  })

  it('reads a body as the socket would, and hands the team’s refusal back as a refusal', async () => {
    const admin = ctx()
    expect(
      (await grantsWrite(admin, 'grant', { project: 'vrolta', user: 'u_5', level: 'admin' }))
        .status,
    ).toBe(400)
    expect(
      (
        await grantsWrite(admin, 'grant', {
          project: 'vrolta',
          user: 'u_5',
          level: 'start',
          // Whose act it is, is the session's: a body saying so is refused.
          by: 'u_1',
        })
      ).status,
    ).toBe(400)
    expect(
      (await grantsWrite(admin, 'channel', { channel: '#general', projects: [] })).status,
    ).toBe(400)
    expect((await grantsWrite(admin, 'erase', { user: 'u_5' })).status).toBe(404)
    const refused = await grantsWrite(
      ctx({ team: team([], 'u_2 is an admin, and reaches every project already') }),
      'grant',
      {
        project: 'vrolta',
        user: 'u_2',
        level: 'read',
      },
    )
    expect(refused).toEqual({
      status: 409,
      body: { why: 'u_2 is an admin, and reaches every project already' },
    })
  })

  it('answers Could … start here? for whoever manages the server', () => {
    const answered = couldRead(
      ctx(),
      new URLSearchParams({ user: 'u_5', project: 'vrolta', channel: 'slack:C02' }),
    )
    expect(answered.status).toBe(200)
    expect((answered.body as { fixes: unknown[] }).fixes).toHaveLength(2)
    expect(couldRead(ctx(), new URLSearchParams({ user: 'u_5' })).status).toBe(400)
  })
})

describe('Grants’ page, in words', () => {
  const read = grantsOf(people, 'team', ['tade'])
  const vrolta = read.projects.find((one) => one.project === 'vrolta')!
  const tade = read.projects.find((one) => one.project === 'tade')!
  const person = (project: typeof vrolta, id: string) =>
    project.people.find((one) => one.id === id)!

  it('says a project and a channel in a line', () => {
    expect(projectLine(vrolta)).toBe('Restricted · 2 people · 1 channel')
    expect(projectLine(tade)).toBe('Open: everybody, by their role')
    expect(channelLine(read.channels[0]!)).toBe('Starts work in vrolta, tade')
    expect(channelLine(read.channels[1]!)).toBe('Starts work in no project')
  })

  it('presses a person’s grant, none where a restricted project names them nowhere, and nothing where they reach by role', () => {
    expect(pressedOf(person(vrolta, 'u_3'), vrolta)).toBe('start')
    expect(pressedOf(person(vrolta, 'u_5'), vrolta)).toBe('none')
    expect(pressedOf(person(tade, 'u_5'), tade)).toBeNull()
    expect(pressedOf(person(vrolta, 'u_1'), vrolta)).toBeNull()
    expect(personNote(person(vrolta, 'u_4'), vrolta)).toBe('a viewer only reads')
    expect(personNote(person(vrolta, 'u_5'), vrolta)).toBe('not named')
    expect(personNote(person(tade, 'u_5'), tade)).toBe('by role · start')
    expect(personNote(person(vrolta, 'u_3'), vrolta)).toBe('named · start')
  })

  it('reads a channel’s projects as typed, and asks the server with what was picked', () => {
    expect(projectsTyped(' vrolta, tade  tade,')).toEqual(['vrolta', 'tade'])
    expect(projectsTyped('')).toEqual([])
    expect(whoSaid({ id: 'u_5', name: 'Jon', role: 'member' })).toBe('Jon · member (u_5)')
    expect(couldPath('u_5', 'vrolta', ' ')).toBe('/v1/grants/could?user=u_5&project=vrolta')
    expect(couldPath('u_5', 'vrolta', 'slack:C02')).toBe(
      '/v1/grants/could?user=u_5&project=vrolta&channel=slack%3AC02',
    )
  })
})

// --- through a real team server's desk

// biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
type Answer = { status: number; json: any }

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

/** The owner of a team's server, with their passkey, at its desk on loopback. */
async function teamDesk() {
  const home = tmp('tade-desk-grants-')
  const s = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  open.push(s)
  await s.team.setMode(s.owner, 'team')
  const url = `http://127.0.0.1:${s.port}`
  const passkey = new SoftAuthenticator(-7)
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    token?: string,
  ): Promise<Answer> => {
    const response = await fetch(new URL(path, url), {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
  const create = await call('POST', '/v1/owner/passkey/options', { setup })
  const made = await call('POST', '/v1/owner/passkey', {
    setup,
    ceremony: create.json.ceremony,
    credential: passkey.make(ceremony(create.json.options)),
    key: makeDeviceKey().publicKey,
    label: 'a browser',
  })
  expect(made.status).toBe(201)
  const token = made.json.token as string
  return {
    s,
    get: (path: string, as: string | null = token) => call('GET', path, undefined, as ?? undefined),
    post: (path: string, body: unknown) => call('POST', path, body, token),
  }
}

describe('Grants at a real team server’s desk', () => {
  it('reads who may work where, and a press changes people.yaml as the owner, written in the journal', async () => {
    const { s, get, post } = await teamDesk()
    s.holdProjects(() => ({ vrolta: {}, tade: {} }))
    const jon = await s.team.accept(
      (await s.team.invite('u_1', { role: 'member', name: 'Jon' })).secret,
    )
    const mia = await s.team.accept(
      (await s.team.invite('u_1', { role: 'member', name: 'Mia' })).secret,
    )
    expect((await get('/v1/grants', null)).status).toBe(401)
    expect((await get('/v1/grants/could?user=u_1&project=vrolta', null)).status).toBe(401)

    const before = await get('/v1/grants')
    expect(before.status).toBe(200)
    expect(before.json).toMatchObject({ mode: 'team', personal: null })
    expect(
      before.json.projects.map((one: { project: string; restricted: boolean }) => [
        one.project,
        one.restricted,
      ]),
    ).toEqual([
      ['tade', false],
      ['vrolta', false],
    ])

    // Mia is named on vrolta, which restricts it; Jon is then refused there.
    const grant = await post('/v1/grants/grant', {
      project: 'vrolta',
      user: mia.id,
      level: 'start',
    })
    expect(grant).toMatchObject({
      status: 200,
      json: { from: null, to: 'start', said: 'Mia may start work in vrolta' },
    })
    const could = await get(`/v1/grants/could?user=${jon.id}&project=vrolta`)
    expect(could.json).toMatchObject({
      refused: `${jon.id} has no grant on vrolta: an admin grants one`,
      fixes: [{ route: 'grant', body: { project: 'vrolta', user: jon.id, level: 'start' } }],
    })
    // The fix, pressed as the page presses it, and the rule asked again says yes.
    const fix = could.json.fixes[0]
    expect((await post(`/v1/grants/${fix.route}`, fix.body)).status).toBe(200)
    expect((await get(`/v1/grants/could?user=${jon.id}&project=vrolta`)).json).toMatchObject({
      refused: null,
    })
    expect(s.users.grants?.projects?.vrolta).toEqual({ [mia.id]: 'start', [jon.id]: 'start' })

    expect(
      (await post('/v1/grants/channel', { channel: 'slack:C02', projects: ['tade'] })).status,
    ).toBe(200)
    expect((await post('/v1/grants/open', { project: 'vrolta' })).json).toMatchObject({ was: true })
    expect(s.users.grants).toEqual({ projects: {}, channels: { 'slack:C02': ['tade'] } })
    // The owner reaches every project by role, so the team refuses a grant in its own words.
    expect(
      await post('/v1/grants/grant', { project: 'tade', user: 'u_1', level: 'read' }),
    ).toMatchObject({
      status: 409,
      json: { why: 'u_1 is the owner, and reaches every project already' },
    })

    const lines = await s.journal.range({
      where: { types: ['grant_changed'] },
      order: 'asc',
      limit: 10,
    })
    expect(lines.map((one) => [one.actor, (one.detail as { what: string }).what])).toEqual([
      ['u_1', 'project'],
      ['u_1', 'project'],
      ['u_1', 'channel'],
      ['u_1', 'opened'],
    ])
  })
})
