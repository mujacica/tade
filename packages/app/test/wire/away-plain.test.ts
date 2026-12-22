import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Setting, SettingGroup } from '@tade/core'
import type { PlainPage, PlainPress } from '@tade/web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PlainFace } from '../../src/wire/web-plain.ts'
import { plainActing } from '../../src/wire/web-plain-acts.ts'
import { settingsPage } from '../../src/wire/web-plain-settings.ts'
import {
  act,
  COOKIE,
  closeAll,
  DEVICE,
  type Machine,
  type MachineOptions,
  machine,
  paired,
  waitFor,
} from './away-harness.ts'

// The Desk's plain screens, each all the way through a real listener: what is
// read of this machine, and what a press on it wrote — read off the config, the
// notes and the journal, never off the answer.

afterEach(closeAll)

async function ready(over: MachineOptions = {}): Promise<Machine> {
  const one = await machine(over)
  // The file says what the window runs with: a change reads the whole of it back.
  if (over.intake !== true) {
    appendFileSync(
      join(one.home, 'config.yaml'),
      `surfaces:\n  web: { enabled: true, port: ${one.port}, acting: true }\n`,
    )
  }
  await paired(one.home, one.port)
  await one.away.open()
  await one.refresh()
  return one
}

async function read(one: Machine, page: string, query = ''): Promise<PlainPage> {
  const got = await fetch(`http://127.0.0.1:${one.port}/api/plain/${page}${query}`, {
    headers: { cookie: COOKIE },
  })
  expect(got.status, page).toBe(200)
  return (await got.json()) as PlainPage
}

const rowsOf = (page: PlainPage) => page.parts.flatMap((part) => part.rows)
const rowIn = (page: PlainPage, key: string) => {
  const row = rowsOf(page).find((one) => one.key === key)
  if (row === undefined) throw new Error(`no row ${key}`)
  return row
}
const pressesIn = (page: PlainPage): PlainPress[] => [
  ...page.parts.flatMap((part) => part.presses),
  ...rowsOf(page).flatMap((row) => row.presses),
]
const pressIn = (page: PlainPage, words: string): PlainPress => {
  const press = pressesIn(page).find((one) => one.words === words)
  if (press === undefined) throw new Error(`no press ${words}`)
  return press
}

let pressed = 0
/** One press, sent as the page sends it, with what was filled in. */
const send = (
  one: Machine,
  press: Pick<PlainPress, 'verb' | 'about' | 'typed' | 'was'>,
  filled: Record<string, unknown> = {},
) => {
  pressed += 1
  return act(one.port, press.verb, {
    ...press.typed,
    ...filled,
    was: press.was,
    key: `plainkey${String(pressed).padStart(8, '0')}`,
    rev: 0,
    ...(press.about === '' ? { machine: 'here' } : { project: press.about }),
  })
}

const configOf = (one: Machine) => readFileSync(join(one.home, 'config.yaml'), 'utf8')

/** Where a setting is: found by its path, whichever group it is in. */
const settingIn = async (one: Machine, path: string) =>
  rowIn(await read(one, 'settings', `?find=${encodeURIComponent(path)}`), path)

describe('settings from a page', () => {
  it('write the config through the one path, as the device that asked', async () => {
    const one = await ready()
    const [press] = (await settingIn(one, 'agents.instructions')).presses
    if (press === undefined) throw new Error('it cannot be changed')
    const got = await send(one, press, { value: 'be brief' })
    expect(got).toMatchObject({ status: 200, body: { did: true } })
    expect(configOf(one)).toContain('be brief')
    // Written beside the answer and not before it, so it is waited for.
    const line = (await waitFor(one.client, 'config_changed')).at(-1)
    expect(line?.detail).toMatchObject({
      path: 'agents.instructions',
      by: expect.stringMatching(/^device /),
    })
    expect((await settingIn(one, 'agents.instructions')).said).toBe('be brief')
  })

  it('shows detector controls and recorded bumps together, and saves as the paired device', async () => {
    const one = await ready()
    await one.client.log.append({
      type: 'task_bumped',
      task: 'app/retry-slow-request',
      detail: { detector: 'repeated_failure', from_model: 'demo/small', model: 'demo/medium' },
    })
    await one.client.log.append({
      type: 'task_bump_held',
      task: 'app/looping',
      detail: { detector: 'jev_circles', reason: 'not sent to Away' },
    })
    const page = () => read(one, 'settings', '?at=task-bumps')
    const shown = await page()
    // Today's group is a section of one of the five: an older link lands there.
    expect(shown.tabs).toContainEqual(
      expect.objectContaining({ at: 'models-and-money', words: 'Models & money', on: true }),
    )
    expect(rowIn(shown, 'workers.bump.jev_circles')).toMatchObject({
      said: 'On',
      long: expect.stringContaining('a judge alone cannot move an agent'),
      facts: expect.arrayContaining([
        { name: 'Recorded fires · last 7 days', words: '1', tone: '' },
      ]),
    })
    expect(rowIn(shown, 'workers.bump.jev_confirmed').said).toBe('Off')
    expect(shown.parts.find((part) => part.key === 'bump-history')).toMatchObject({
      rows: [
        {
          name: 'app/retry-slow-request',
          said: expect.stringMatching(/ UTC$/),
          long: 'demo/small → demo/medium',
          facts: [{ name: 'Detector', words: 'Repeated failure', tone: '' }],
        },
      ],
    })
    expect(JSON.stringify(shown)).not.toContain('not sent to Away')
    const [toggle] = rowIn(shown, 'workers.bump.enabled').presses
    const [threshold] = rowIn(shown, 'workers.bump.window_minutes').presses
    if (!toggle || !threshold) throw new Error('bump settings are not editable')
    expect(await send(one, toggle)).toMatchObject({ status: 200, body: { did: true } })
    expect(await send(one, threshold, { value: '61' })).toMatchObject({ body: { did: false } })
    expect(await send(one, threshold, { value: '20' })).toMatchObject({
      status: 200,
      body: { did: true },
    })
    const after = await page()
    expect(rowIn(after, 'workers.bump.enabled').said).toBe('Off')
    expect(rowIn(after, 'workers.bump.window_minutes').said).toBe('20 min')
    await vi.waitFor(async () => {
      const changes = await one.client.events({ types: ['config_changed'] })
      expect(changes.map((line) => line.detail)).toContainEqual(
        expect.objectContaining({
          path: 'workers.bump.window_minutes',
          by: expect.stringMatching(/^device /),
        }),
      )
    })
  })

  it('refuse what was changed since the screen was drawn', async () => {
    const one = await ready()
    const [press] = (await settingIn(one, 'agents.instructions')).presses
    if (press === undefined) throw new Error('it cannot be changed')
    await send(one, press, { value: 'first' })
    const again = await send(one, press, { value: 'second' })
    expect(again.status).toBe(409)
    expect(configOf(one)).toContain('first')
    expect(configOf(one)).not.toContain('second')
  })

  it('say a key is set and never what it is, on the page, in the answer or in what it checks', async () => {
    const key = ['sk', 'ant', 'api03', 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA'].join('-')
    const group = (value: string): SettingGroup => ({
      id: 'credentials',
      title: 'Keys and tokens',
      about: '',
      settings: [
        {
          path: 'extensions.sentry.token',
          title: 'Sentry token',
          means: 'What Tade reads Sentry with',
          value,
          fallback: '',
          type: { kind: 'text', placeholder: '' },
          live: true,
        } as Setting,
      ],
    })
    let held = ''
    const acting = plainActing({
      settings: {
        reachable: () => [group(held)],
        write: async (_path: string, value: string) => {
          held = value
          if (value === 'bad') throw new Error(`${value} is no key`)
          return `Saved ${value}.`
        },
      },
      known: () => [],
    } as unknown as Parameters<typeof plainActing>[0])
    const page = () => settingsPage([group(held)], { at: 'tade-itself', find: '', from: 0 })
    const from = { how: 'remote' as const, device: '00112233445566aa' }
    const set = async (value: string) => {
      const was = rowsOf(page())[0]?.presses[0]?.was ?? ''
      return acting.set({ setting: 'extensions.sentry.token', value, was }, from)
    }
    expect(rowsOf(page())[0]?.said).toBe('Not set')
    const said = await set(key)
    expect(said).toMatchObject({ did: true, said: 'It is set.' })
    expect(held).toBe(key)
    expect(rowsOf(page())[0]?.said).toBe('Set')
    expect(JSON.stringify([said, page()])).not.toContain(key)
    // Another key in its place moves nothing a page could compare keys by.
    expect((await set(`${key}2`)).rev).toBe(said.rev)
    expect(await set('bad')).toMatchObject({ did: false, said: 'It was not saved.' })
    expect(await set('')).toMatchObject({ did: true, said: 'It is removed.' })
  })

  it('say a wrong value in the window’s own words, and write nothing', async () => {
    const one = await ready()
    const before = configOf(one)
    const found = rowsOf(await read(one, 'settings', '?find=max_parallel'))[0]
    const press = found?.presses[0]
    if (press === undefined) throw new Error('it cannot be changed')
    const got = await send(one, press, { value: 'many' })
    expect(got.body).toMatchObject({ did: false })
    expect(configOf(one)).toBe(before)
  })

  it('refuse what decides what this page may do, and what hands out a tool or an account', async () => {
    const one = await ready()
    const before = configOf(one)
    for (const setting of [
      'surfaces.web.acting',
      'surfaces.web.public',
      'surfaces.intake.enabled',
      'surfaces.intake.sources.cli.accept',
      'mcp.servers.linear.enabled',
      'extensions.weather.enabled',
      'accounts.work.kind',
      'approvals.mode',
      'extensions.review.push',
      'telemetry.dsn',
      'projects.app.root',
    ]) {
      const got = await send(
        one,
        { verb: 'set', about: '', typed: { setting, value: 'true' }, was: 's1' },
        {},
      )
      expect(got.status, setting).not.toBe(200)
    }
    expect(configOf(one)).toBe(before)
    const none = await send(one, {
      verb: 'set',
      about: '',
      typed: { setting: 'no.such', value: 'x' },
      was: 's1',
    })
    expect(none.status).not.toBe(200)
  })
})

describe('a setting no words of the orchestrator reach', () => {
  // Two doors (decided 16 Dec): a device past the door is the person at the
  // keyboard, whose Settings page writes every one. `never` is the
  // orchestrator's reach, about what a model can be talked into; a press is
  // not a model.
  it('is drawn with its press', async () => {
    const one = await ready()
    const all = await read(one, 'settings', '?find=approv')
    const rows = rowsOf(all).filter((row) => row.key.startsWith('approvals'))
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.presses.length, row.key).toBeGreaterThan(0)
  })

  it('is written through the one path, and its line names the device', async () => {
    const one = await ready()
    const [press] = (await settingIn(one, 'machine.name')).presses
    if (press === undefined) throw new Error('it cannot be changed')
    const got = await send(one, press, { value: 'cellar' })
    expect(got).toMatchObject({ status: 200, body: { did: true } })
    expect(configOf(one)).toContain('cellar')
    const line = (await waitFor(one.client, 'config_changed')).at(-1)
    expect(line?.detail).toMatchObject({ path: 'machine.name', by: `device ${DEVICE}` })
  })
})

describe('notes from a page', () => {
  it('are added, said again, given a headline and taken back, in the person’s words', async () => {
    const one = await ready()
    await send(one, pressIn(await read(one, 'notes'), 'Add a note'), {
      words: 'Never push on Fridays.',
      scope: 'app',
    })
    const note = () => one.client.recallAll()
    expect(note()).toMatchObject([{ text: 'Never push on Fridays.' }])
    expect(note()[0]?.by).toMatch(/^device /)
    const again = await send(one, pressIn(await read(one, 'notes'), 'Add a note'), {
      words: 'Never push on Fridays.',
      scope: 'app',
    })
    expect(again.body).toMatchObject({ did: false })

    const before = pressIn(await read(one, 'notes'), 'Change')
    await send(one, before, { words: 'Never push on a Friday.' })
    expect(note().map((each) => each.text)).toEqual(['Never push on a Friday.'])
    // The one a stale screen names is not there any more.
    expect((await send(one, before, { words: 'x' })).status).not.toBe(200)

    await send(one, pressIn(await read(one, 'notes'), 'Headline'), { words: 'Fridays' })
    expect(note()).toMatchObject([{ text: 'Never push on a Friday.', summary: 'Fridays' }])
    expect((await read(one, 'notes', '?at=app')).parts[0]?.rows).toHaveLength(1)
    expect((await read(one, 'notes', '?find=nothing')).parts[0]?.said).toBe('There are none.')

    await send(one, pressIn(await read(one, 'notes'), 'Forget'), { words: '' })
    expect(note()).toEqual([])
  })

  it('are about a project there is, or everything', async () => {
    const one = await ready()
    const add = pressIn(await read(one, 'notes'), 'Add a note')
    const got = await send(one, add, { words: 'a note', scope: 'nowhere' })
    expect(got.status).not.toBe(200)
    expect(one.client.recallAll()).toEqual([])
  })
})

it('changes only a schedule’s future task size from Away', async () => {
  const one = await ready()
  const schedule = await one.client.setSchedule(
    {
      id: 'check-outbox',
      name: 'Check outbox',
      project: 'app',
      said: 'look each day',
      when: { every: '1d' },
      does: { kind: 'agent', prompt: 'check the outbox', size: 'small' },
      by: 'you',
      missed: 'skip',
      created: '2026-12-19T00:00:00Z',
    },
    'you',
  )
  const scheduled = await read(one, 'schedules')
  const row = rowIn(scheduled, 'check-outbox')
  expect(row.facts).toEqual(
    expect.arrayContaining([
      { name: 'Size', words: 'Small', tone: '' },
      { name: 'Model', words: 'claude-code/claude-opus-5-5', tone: '' },
    ]),
  )
  const change = pressIn(scheduled, 'Change size')
  expect(change.asks.find((ask) => ask.name === 'size')?.value).toBe('small')
  const answer = await send(one, change, { size: 'large' })
  expect(answer.body).toMatchObject({ did: true })
  expect(one.client.schedules()).toEqual([
    { ...schedule, does: { ...schedule.does, size: 'large' } },
  ])
  expect(await one.client.events({ types: ['schedule_fired'] })).toEqual([])
})

describe('a new agent from a page', () => {
  it('preselects Medium and shows every model size in the start form', async () => {
    const one = await ready()
    const start = pressIn(await read(one, 'start'), 'New agent')
    expect(start.asks.find((ask) => ask.name === 'size')).toMatchObject({
      kind: 'pick',
      value: 'medium',
      options: [
        { value: 'small', words: expect.stringMatching(/^Small · .+/) },
        { value: 'medium', words: expect.stringMatching(/^Medium · .+/) },
        { value: 'large', words: expect.stringMatching(/^Large · .+/) },
      ],
    })
  })
  it('is refused where the project moved on, or is not there', async () => {
    const one = await ready()
    const start = pressIn(await read(one, 'start'), 'New agent')
    expect((await send(one, { ...start, was: 'old' }, { words: 'x' })).status).toBe(409)
    expect((await send(one, { ...start, about: 'nowhere' }, { words: 'x' })).status).not.toBe(200)
  })

  it('is one agent however often the same press arrives', async () => {
    const one = await ready()
    const start = pressIn(await read(one, 'start'), 'New agent')
    // As it stands where the first press made the work and its answer was lost.
    await one.client.createTask({
      project: 'app',
      slug: 'fix-it',
      intent: 'fix it',
      by: `device ${DEVICE}`,
      asked: 'sentbefore000001',
    })
    const got = await act(one.port, 'agent', {
      project: 'app',
      was: start.was,
      words: 'fix it',
      key: 'sentbefore000001',
      rev: 0,
    })
    expect(got.body).toMatchObject({ did: false, said: 'app/fix-it was started already.' })
    const made = await one.client.events({ types: ['task_created'] })
    expect(made.filter((line) => line.detail.asked === 'sentbefore000001')).toHaveLength(1)
  })

  it('is offered in one project alone where one is named', async () => {
    const one = await ready()
    expect(rowsOf(await read(one, 'start', '?at=app')).map((row) => row.key)).toEqual(['app'])
    expect((await read(one, 'start', '?at=nowhere')).at).toBe('')
  })
})

describe('projects from a page', () => {
  it('open a folder, once', async () => {
    const one = await ready()
    const dir = join(one.home, 'other')
    mkdirSync(dir)
    const page = await read(one, 'folders', `?at=${encodeURIComponent(one.home)}`)
    const press = { ...pressIn(page, 'Make a new folder'), typed: { create: true } }
    const got = await send(one, press, { path: join(dir, 'made'), name: 'made' })
    expect(got.body).toMatchObject({ did: true })
    expect(existsSync(join(dir, 'made'))).toBe(true)
    expect(configOf(one)).toContain('made')
    // A folder that is not there, with nothing said to make one.
    const none = await read(one, 'folders')
    const bad = { ...pressIn(none, 'Make a new folder'), typed: { create: false } }
    const refused = await send(one, bad, { path: join(dir, 'not-there'), name: '' })
    expect(refused.body).toMatchObject({ did: false })
    expect(existsSync(join(dir, 'not-there'))).toBe(false)
  })

  it('say a folder that is not there has none in it', async () => {
    const one = await ready()
    const page = await read(one, 'folders', `?at=${encodeURIComponent('/no/such/place')}`)
    expect(page.why).toBeNull()
    expect(page.parts.find((part) => part.key === 'here')?.rows.length).toBeLessThan(2)
  })

  it('close one as it is drawn', async () => {
    const one = await ready()
    const close = pressIn(await read(one, 'folders'), 'Close')
    expect(close.about).toBe('app')
    expect((await send(one, { ...close, was: 'old' })).status).toBe(409)
    expect((await send(one, close)).body).toMatchObject({ did: true })
    expect(configOf(one)).not.toContain('app:')
  })
})

describe('what only a window has', () => {
  const face = (signedIn: Record<string, boolean> = {}): { plain: PlainFace; done: string[] } => {
    const done: string[] = []
    const at = Date.parse('2026-12-03T09:00:00.000Z')
    return {
      done,
      plain: {
        updates: {
          shown: () => ({
            look: { at, rows: [] } as never,
            busy: false,
            running: null,
            runs: false,
          }),
          look: async () => {
            done.push('look')
          },
          check: async () => {
            done.push('check')
            return 'Everything is current.'
          },
          run: async (what) => {
            done.push(`run ${what}`)
            return 'Updating.'
          },
        },
        tools: {
          shown: async () => ({
            extensions: [],
            servers: [
              {
                name: 'linear',
                title: 'Linear',
                on: true,
                decided: true,
                problem: null,
                install: null,
                how: 'npx linear',
                tools: [],
                description: 'Issues',
                note: null,
              } as never,
              {
                name: 'figma',
                title: 'Figma',
                on: true,
                decided: true,
                problem: null,
                install: null,
                how: 'https://mcp.figma.com/mcp',
                tools: [],
                description: 'Designs',
                note: null,
                auth: 'oauth',
                signedIn: signedIn.figma === true,
              } as never,
            ],
            written: [],
          }),
          connect: async (name) => {
            done.push(`connect ${name}`)
            return `${name}’s sign-in opened in a browser on this machine: finish it there`
          },
          turnOff: async (kind, name, by) => {
            done.push(`${kind} ${name} off by ${by.split(' ')[0]}`)
            return `${name} is off.`
          },
          whole: async (_kind, name) =>
            name === 'linear'
              ? {
                  title: 'Linear',
                  done: false,
                  off: '',
                  blocks: [{ name: 'Name', words: 'Linear', code: false }],
                }
              : null,
          turnOn: async (kind, name, by) => {
            done.push(`${kind} ${name} on by ${by.split(' ')[0]}`)
            return `${name} is on.`
          },
        },
      },
    }
  }

  it('is said not to be here, where there is no window', async () => {
    const one = await ready()
    expect(await read(one, 'extensions')).toMatchObject({ why: 'off', parts: [] })
    expect(await read(one, 'updates')).toMatchObject({ why: 'off', parts: [] })
    const presses: Pick<PlainPress, 'verb' | 'about' | 'typed' | 'was'>[] = [
      { verb: 'tool', about: '', typed: { kind: 'server', name: 'x', on: false }, was: 'son' },
      { verb: 'update', about: '', typed: { what: 'check' }, was: 'u0' },
    ]
    for (const press of presses) {
      expect((await send(one, press)).status, press.verb).not.toBe(200)
    }
  })

  it('turns a server off, and only one that is on and named', async () => {
    const { plain, done } = face()
    const one = await ready({ plain })
    const off = pressIn(await read(one, 'extensions', '?at=servers'), 'Turn it off')
    expect((await send(one, { ...off, was: 'soff' })).status).toBe(409)
    expect((await send(one, { ...off, typed: { ...off.typed, name: 'other' } })).status).not.toBe(
      200,
    )
    expect((await send(one, { ...off, typed: { ...off.typed, on: true } })).status).toBe(400)
    expect(done).toEqual([])
    expect((await send(one, off)).body).toMatchObject({ did: true, said: 'linear is off.' })
    expect(done).toEqual(['server linear off by device'])
  })

  it('shows all of one before it is turned on, and turns it on from this machine’s own door', async () => {
    const { plain, done } = face()
    const one = await ready({ plain })
    const on = pressIn(await read(one, 'extensions', '?at=on/server/linear'), 'Turn it on')
    expect(on).toMatchObject({ verb: 'enable', off: '' })
    // No press asks for a passkey of its own (d55eab214, the two doors): this
    // machine's own door is the terminal, and a remote one is a passkey login
    // before it reaches any route at all, which test/proven.test.ts holds.
    expect(on).not.toHaveProperty('proof')
    // What was shown is still the whole of it, or nothing is turned on.
    expect((await send(one, { ...on, was: 'moved' })).status).toBe(409)
    expect(done).toEqual([])
    expect((await send(one, on)).body).toMatchObject({ did: true })
    expect(done).toEqual(['server linear on by device'])
  })

  it('offers Connect on a server that signs in through a browser, and begins it at the machine', async () => {
    const signedIn: Record<string, boolean> = {}
    const { plain, done } = face(signedIn)
    const one = await ready({ plain })
    const page = await read(one, 'extensions', '?at=servers')
    const connect = pressIn(page, 'Connect')
    expect(connect).toMatchObject({ verb: 'connect', typed: { name: 'figma' }, was: 'unsigned' })
    // Only the browser-signed one: Linear's row has no Connect.
    const linear = page.parts.flatMap((part) => part.rows).find((row) => row.key === 'linear')
    expect(linear?.presses.map((press) => press.words)).not.toContain('Connect')
    expect((await send(one, { ...connect, was: 'signed' })).status).toBe(409)
    expect((await send(one, { ...connect, typed: { name: 'linear' } })).status).not.toBe(200)
    expect(done).toEqual([])
    expect((await send(one, connect)).body).toMatchObject({
      did: true,
      said: expect.stringContaining('opened in a browser'),
    })
    expect(done).toEqual(['connect figma'])
    // Once a sign-in is kept the row offers nothing to connect.
    signedIn.figma = true
    const after = await read(one, 'extensions', '?at=servers')
    const figma = after.parts.flatMap((part) => part.rows).find((row) => row.key === 'figma')
    expect(figma?.presses.map((press) => press.words)).not.toContain('Connect')
  })

  it('draws only the presses a handed-over door can carry out, and refuses a crafted one in words', async () => {
    const { plain, done } = face()
    // A door with no switch and no whole of one: a Tade that answers the page
    // itself (a server's held Tade) and begins sign-ins, nothing more.
    const tools = plain.tools
    if (tools === undefined) throw new Error('the face has no tools')
    const one = await ready({
      plain: { tools: { shown: tools.shown, connect: tools.connect } },
    })
    const page = await read(one, 'extensions', '?at=servers')
    // Connect is drawn, because its door is; the switch is not, because its
    // door was not handed over — a control nothing could carry out is never
    // drawn.
    const figma = rowIn(page, 'figma')
    expect(figma.presses.map((press) => press.words)).toEqual(['Connect'])
    expect(rowIn(page, 'linear').presses.map((press) => press.words)).toEqual([])
    const connect = pressIn(page, 'Connect')
    expect((await send(one, connect)).body).toMatchObject({ did: true })
    expect(done).toEqual(['connect figma'])
    // A crafted press at a door that was not handed over is refused in words.
    const crafted = await send(one, {
      verb: 'tool',
      about: '',
      typed: { kind: 'server', name: 'figma', on: false },
      was: 'son',
    })
    expect(crafted.status).toBe(404)
    expect(done).toEqual(['connect figma'])
  })

  it('asks what is current, and runs nothing where there is no terminal', async () => {
    const { plain, done } = face()
    const one = await ready({ plain })
    await read(one, 'updates')
    const was = `u${Date.parse('2026-12-03T09:00:00.000Z')}`
    const update = (what: string, w = was) =>
      send(one, { verb: 'update', about: '', typed: { what }, was: w })
    expect((await update('check', 'u0')).status).toBe(409)
    expect((await update('all')).status).not.toBe(200)
    expect((await update('check')).body).toMatchObject({ did: true })
    expect(done).toEqual(['look', 'check'])
  })
})

describe('the rest', () => {
  it('are each read, or say why not, and never throw', async () => {
    const one = await ready()
    for (const page of ['usage', 'templates', 'chats', 'evaluations', 'intake']) {
      const got = await read(one, page)
      expect(got.page, page).toBe(page)
      expect(got.why, page).not.toBe('trouble')
    }
    for (const at of ['cards', 'judge']) await read(one, 'evaluations', `?at=${at}`)
  })

  it('say that a look failed, rather than that there is nothing', async () => {
    const { plain } = { plain: { tools: { shown: () => Promise.reject(new Error('gone')) } } }
    const one = await ready({ plain: plain as unknown as PlainFace })
    expect(await read(one, 'extensions')).toMatchObject({ why: 'trouble', parts: [] })
  })

  it('approve no request from outside: the screen of them has no press at all', async () => {
    const one = await ready({ intake: true })
    expect(pressesIn(await read(one, 'intake'))).toEqual([])
  })

  it('change a draft, and publish nothing', async () => {
    const one = await ready()
    const none = await send(one, {
      verb: 'template',
      about: '',
      typed: { name: 'mine', change: 'add', step: -1, field: '', value: '' },
      was: 't1',
    })
    expect(none.status).not.toBe(200)
    for (const press of pressesIn(await read(one, 'templates'))) {
      expect(press.words).not.toMatch(/publish/i)
    }
  })

  it('refuse a chat that is not there, and a race now there are none', async () => {
    const one = await ready()
    const chat = pressIn(await read(one, 'chats'), 'New chat')
    const gone = { ...chat, typed: { change: 'close', chat: 'open:none' } }
    expect((await send(one, gone)).status).not.toBe(200)
    expect((await send(one, { ...gone, was: 'c0' })).status).toBe(409)
    // Picking a race's entrant was a verb until races were removed: an old page's press is refused.
    const race = { verb: 'pick', about: 'app', typed: { task: one.task }, was: 'r1' }
    expect((await send(one, race)).status).not.toBe(200)
  })
})
