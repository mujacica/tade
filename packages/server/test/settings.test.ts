import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig, parseSetting, settingsOf, writeSetting } from '@tade/core'
import type { ModelSuggestions } from '@tade/core/model-suggestions'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { choiceSaid, choicesOf, nowSaid, settingsFound } from '../src/desk/settings-view.js'
import { Server } from '../src/server.ts'
import { type DeskGroup, type DeskSetting, deskGroups, NOT_HELD } from '../src/settings.ts'

// A Tade Server's own settings on its desk: read by a signed-in desk, grouped
// as the window's page groups them, and changed only through the held Tade's
// one write with the owner's passkey pressed for exactly that path and value.
// Against a real server's desk routes and a software authenticator; the held
// Tade's Settings is stood in for by the same core calls its write makes. The
// real one, `heart.settings` behind `holdSettings`, is held to it in
// `packages/cli/test/server-settings.test.ts`.

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

// biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
type Answer = { status: number; json: any }

async function deskOf() {
  const home = tmp('tade-desk-settings-')
  const configPath = join(home, 'config.yaml')
  writeFileSync(configPath, 'boxes:\n  allow:\n    - github.com:443\n')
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
  // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
  const press = (options: any) => {
    passkey.counter++
    return passkey.prove({ ...ceremony(options), counter: passkey.counter })
  }
  const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
  const create = await post('/v1/owner/passkey/options', { setup })
  await post('/v1/owner/passkey', {
    setup,
    ceremony: create.json.ceremony,
    credential: passkey.make(ceremony(create.json.options)),
  })
  const asked = await post('/v1/desk/passkey/options', {})
  const signed = await post('/v1/desk/passkey', {
    ceremony: asked.json.ceremony,
    assertion: press(asked.json.options),
    key: makeDeviceKey().publicKey,
    label: 'a browser',
  })
  expect(signed.status).toBe(201)
  const token = signed.json.token as string
  const read = async (as: string | null = token, models = false): Promise<Answer> => {
    const response = await fetch(`${url}/v1/settings${models ? '?models=1' : ''}`, {
      headers: as ? { authorization: `Bearer ${as}` } : {},
    })
    return { status: response.status, json: await response.json() }
  }
  /** One change, as the signed-in session: no write asks for the passkey again (the two doors). */
  const change = (path: string, value: string, as: string | null = token) =>
    post('/v1/settings', { path, value }, as ?? '')
  // The held Tade's Settings, stood in for by the calls its `write` makes.
  const written: Array<{ path: string; value: string; by: string }> = []
  const first = await loadConfig(configPath)
  if (!first.ok) throw new Error('the test’s config would not load')
  // A server's rows: its own (`boxes.allow`) are drawn only on one.
  let rows = settingsOf(first.config, [], {}, null, true)
  const hold = (suggestions?: ModelSuggestions) =>
    s.holdSettings('u_1', {
      rows: () => rows,
      advisedRows: async () =>
        rows.map((group) => ({
          ...group,
          settings: group.settings.map((one) =>
            one.path === 'workers.sizes.medium.model' ? { ...one, suggestions } : one,
          ),
        })),
      write: async (path, value, by) => {
        const row = rows.flatMap((group) => group.settings).find((one) => one.path === path)!
        const typed = parseSetting(row, value)
        if (value !== '' && typed === undefined) throw new Error(`${path} needs a usable value.`)
        writeSetting(configPath, path, typed)
        const loaded = await loadConfig(configPath)
        if (!loaded.ok) throw new Error(loaded.issues[0]!.message)
        rows = settingsOf(loaded.config, [], {}, null, true)
        written.push({ path, value, by })
        return 'Saved. It applies now.'
      },
    })
  const allow = (answer: Answer) =>
    (answer.json.groups as DeskGroup[])
      .flatMap((group) => group.settings)
      .find((one) => one.path === 'boxes.allow')
  const history = async (path: string, as: string | null = token): Promise<Answer> => {
    const response = await fetch(`${url}/v1/settings?history=${encodeURIComponent(path)}`, {
      headers: as ? { authorization: `Bearer ${as}` } : {},
    })
    return { status: response.status, json: await response.json() }
  }
  return {
    server: s,
    configPath,
    read,
    readModels: () => read(token, true),
    change,
    hold,
    written,
    allow,
    history,
  }
}

describe('a Tade Server’s settings on its desk', () => {
  it('reads the file while its own Tade is not running, and changes nothing', async () => {
    const { read, change, allow } = await deskOf()
    expect((await read(null)).status).toBe(401)
    const now = await read()
    expect(now.status).toBe(200)
    expect(now.json.held).toBe(false)
    expect(now.json.problem).toBe(NOT_HELD)
    // What was set by hand on the server is what the page shows, with its note.
    expect(allow(now)).toMatchObject({ value: 'github.com:443', live: true, secret: false })
    expect(allow(now)!.means).toContain('one already running keeps its own until it is restarted')
    expect(await change('boxes.allow', 'github.com:443 registry.npmjs.org:443')).toMatchObject({
      status: 409,
      json: { why: NOT_HELD },
    })
  })

  it('reads the advisor only for Setup Models and switches through the ordinary settings write', async () => {
    const { read, readModels, hold, change, written } = await deskOf()
    const path = 'workers.sizes.medium.model'
    const value = 'openrouter/google/gemini-4-neon'
    const suggestions = {
      current: 'openrouter/openai/gpt-6.3-astra',
      note: 'OpenRouter API estimate',
      choices: [{ value, figures: '59 index · $0.71/task', reason: 'Higher index, lower cost.' }],
    }
    hold(suggestions)
    const medium = (answer: Answer) =>
      (answer.json.groups as DeskGroup[])
        .flatMap((group) => group.settings)
        .find((one) => one.path === path)
    expect(medium(await read())?.suggestions).toBeUndefined()
    expect(medium(await readModels())?.suggestions).toEqual(suggestions)
    expect((await change(path, value)).status).toBe(200)
    expect(written).toEqual([{ path, value, by: 'desk' }])
  })

  it('writes through the held Tade as the signed-in session, and for nobody else', async () => {
    const { configPath, read, change, hold, written, allow } = await deskOf()
    hold()
    expect((await read()).json).toMatchObject({ held: true, problem: null })
    // No row of the page is no setting the desk writes.
    expect(await change('mcp.servers.x.command', 'sh')).toMatchObject({ status: 404 })
    // Nobody signed in writes nothing.
    expect(await change('boxes.allow', 'github.com:443', null)).toMatchObject({ status: 401 })
    expect(written).toEqual([])

    const done = await change('boxes.allow', 'github.com:443 registry.npmjs.org:443')
    expect(done).toEqual({
      status: 200,
      json: { path: 'boxes.allow', told: 'Saved. It applies now.' },
    })
    expect(written).toEqual([
      { path: 'boxes.allow', value: 'github.com:443 registry.npmjs.org:443', by: 'desk' },
    ])
    const after = await loadConfig(configPath)
    expect(after.ok && after.config.boxes.allow).toEqual([
      'github.com:443',
      'registry.npmjs.org:443',
    ])
    expect(allow(await read())!.value).toBe('github.com:443 registry.npmjs.org:443')
    // What the one write refuses is said in its words.
    const refused = await change('boxes.allow', 'https://github.com')
    expect(refused.status).toBe(422)
  })

  it('marks a row changed from its fallback, and answers its history out of the journal', async () => {
    const { server, read, hold, history, allow } = await deskOf()
    hold()
    // `boxes.allow` is set by hand; nothing else in the file is, so it alone of the two is changed.
    const now = await read()
    expect(allow(now)!.changed).toBe(true)
    const rows = (now.json.groups as DeskGroup[]).flatMap((group) => group.settings)
    expect(rows.find((one) => one.path === 'agents.commit')!.changed).toBe(false)

    await server.append({
      type: 'config_changed',
      detail: { path: 'boxes.allow', was: '', now: 'github.com:443', by: 'desk' },
    })
    await server.append({
      type: 'config_changed',
      detail: { path: 'agents.commit', was: '', now: 'never', by: 'window' },
    })
    await server.append({
      type: 'config_changed',
      detail: {
        path: 'boxes.allow',
        was: 'github.com:443',
        now: 'github.com:443 registry.npmjs.org:443',
        by: 'orchestrator',
        said: 'let the boxes reach npm',
      },
    })
    const said = await history('boxes.allow')
    expect(said.status).toBe(200)
    expect(said.json.path).toBe('boxes.allow')
    expect(
      (said.json.changes as Array<Record<string, unknown>>).map(({ by, now, said }) => ({
        by,
        now,
        said,
      })),
    ).toEqual([
      {
        by: 'orchestrator',
        now: 'github.com:443 registry.npmjs.org:443',
        said: 'let the boxes reach npm',
      },
      { by: 'desk', now: 'github.com:443', said: undefined },
    ])
    // Nobody signed in reads nothing, and no row of the page has no history here.
    expect((await history('boxes.allow', null)).status).toBe(401)
    expect((await history('mcp.servers.x.command')).status).toBe(404)
  })

  it('sends whether a credential is set, never its value', () => {
    const row = {
      path: 'extensions.sentry.token',
      title: 'Sentry token',
      means: 'reads issues',
      value: 'sntrys_secret',
      fallback: 'in use — $SENTRY_TOKEN',
      type: { kind: 'text' as const, placeholder: '' },
      live: true,
    }
    const [group] = deskGroups([{ id: 'sentry', title: 'Sentry', about: '', settings: [row] }])
    expect(group!.settings[0]).toMatchObject({ value: '', fallback: '', secret: true, set: true })
    expect(JSON.stringify(group)).not.toContain('sntrys_secret')
  })

  it('leaves Keys and tokens out: a key is shown on its connection, in Setup', () => {
    const row = {
      path: 'extensions.jev.key',
      title: 'Jev key',
      means: 'second opinions',
      value: 'k',
      fallback: '',
      type: { kind: 'text' as const, placeholder: '' },
      live: true,
    }
    const groups = deskGroups([
      { id: 'credentials', title: 'Keys and tokens', about: '', settings: [row] },
      { id: 'agents', title: 'Agents', about: '', settings: [] },
    ])
    expect(groups.map((one) => one.id)).toEqual(['agents'])
  })
})

describe('the desk’s Settings page, sorted', () => {
  const row = (over: Partial<DeskSetting>): DeskSetting => ({
    path: 'boxes.allow',
    title: 'What a server’s boxes may reach',
    means: 'host:port tunnels',
    value: '',
    fallback: 'none',
    type: { kind: 'text', placeholder: 'github.com:443' },
    live: true,
    keywords: ['egress'],
    scope: null,
    secret: false,
    set: false,
    changed: false,
    ...over,
  })
  const groups: DeskGroup[] = [
    { id: 'agents', title: 'Agents', about: '', keywords: [], settings: [row({})] },
    {
      id: 'look',
      title: 'Look',
      about: '',
      keywords: [],
      settings: [row({ path: 'theme', title: 'Theme', means: 'colours', keywords: [] })],
    },
  ]

  it('finds a row by every word asked, across its title, meaning, path and keywords', () => {
    expect(settingsFound(groups, '')).toBe(groups)
    expect(settingsFound(groups, 'egress').map((one) => one.id)).toEqual(['agents'])
    expect(settingsFound(groups, 'boxes tunnels')[0]!.settings).toHaveLength(1)
    expect(settingsFound(groups, 'boxes colours')).toEqual([])
  })

  it('says what a row is now, and offers unset first among its choices', () => {
    expect(nowSaid(row({}))).toBe('not set — none')
    expect(nowSaid(row({ value: 'github.com:443' }))).toBe('github.com:443')
    expect(nowSaid(row({ secret: true, set: true }))).toBe('set')
    const flag = row({ type: { kind: 'flag' }, fallback: 'false' })
    expect(choicesOf(flag)).toEqual(['', 'true', 'false'])
    expect(choiceSaid(flag, '')).toBe('unset (false)')
    expect(choiceSaid(flag, 'true')).toBe('on')
    expect(choicesOf(row({ type: { kind: 'choice', options: ['a', 'b'] } }))).toEqual([
      '',
      'a',
      'b',
    ])
    expect(choicesOf(row({}))).toBeNull()
  })
})
