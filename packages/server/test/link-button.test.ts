import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { until as untilIn } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import type { LinkProvider } from '../src/link-providers.ts'
import { Server } from '../src/server.ts'

// The first time somebody nobody here is linked to speaks to Tade (account-linking design §4.1,
// §4.2): their message held, a private Link-your-account card shown to them alone, the link page
// proving both ends — the desk's passkey and the platform's own sign-in, which must name the
// account the button was for — and what they asked answered as theirs. Against the scripted
// platform and a provider standing in for Sign in with Slack: the test is about Tade.

const until = <T>(
  what: string,
  ready: () => T | null | undefined | false | Promise<T | null | undefined | false>,
) => untilIn(what, ready, 30_000)

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

// biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field as the test reads it
type Answer = { status: number; json: any }

/** A provider standing in for the platform's sign-in: who signs in is the test's to say. */
function standIn() {
  const said = { as: 'scripted:P1', refuse: null as string | null, ready: null as string | null }
  const provider: LinkProvider = {
    name: 'scripted',
    kind: 'identity',
    label: 'Sign in with Scripted',
    ready: async () => said.ready,
    begin: async (ask) =>
      `https://scripted.example/authorize?${new URLSearchParams({ state: ask.state, back: ask.back })}`,
    finish: async () => ({ identity: said.as, confirmed: true }),
  }
  return { provider, said }
}

async function serverWith(opts: { linkFallbackMs?: number } = {}) {
  const home = tmp('tade-link-button-')
  const { provider, said } = standIn()
  const s = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
    links: { providers: [provider] },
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
  if (opts.linkFallbackMs !== undefined)
    (s.surfaces as unknown as { opts: { linkFallbackMs: number } }).opts.linkFallbackMs =
      opts.linkFallbackMs
  const platform = new ScriptedIntegration()
  await s.surfaces.add(platform)
  /** The provider's return, as its redirect would bring the browser to it. */
  const back = async (state: string, query: Record<string, string> = { code: 'c0de' }) => {
    const response = await fetch(
      `${url}/link/scripted/back?${new URLSearchParams({ state, ...query })}`,
      { redirect: 'manual' },
    )
    return response.headers.get('location') ?? ''
  }
  return { s, platform, token, post, url, said, back }
}

/** The secret a card's button carries, out of its link page's address. */
const secretOf = (url: string) => /#t=(lk_[A-Za-z0-9_-]+)$/.exec(url)?.[1] ?? ''

describe('the first time somebody nobody here is linked to speaks', () => {
  it('shows them alone a Link-your-account card, and once both ends are proved answers what they asked as theirs', async () => {
    const { s, platform, token, post, back } = await serverWith()
    const at = platform.direct('hello', 'P1')
    const [card] = await until('the card, to them alone', () => {
      const shown = platform.shownTo(at, 'P1')
      return shown.length > 0 ? shown : null
    })
    expect(card?.text).toContain('Link your Scripted account to Tade')
    const button = card?.buttons?.[0]
    expect(button).toMatchObject({ label: 'Link your account' })
    expect(button?.url).toMatch(/\/link#t=lk_/)
    // Nobody else sees the card; everybody sees one quiet line, naming no address.
    expect(platform.shownTo(at, 'P2')).toEqual([])
    await until('the quiet line', () => platform.shown(at).length === 1)
    expect(platform.shown(at)[0]?.text).toContain('Waiting for The to link their account')
    expect(platform.markOn(at, at.thread)).toBe('needs_you')
    // Held: nothing reached anybody's orchestrator, and nothing was linked.
    expect(await s.journal.read({ types: ['said'] })).toEqual([])
    expect(s.users.users[0]?.linked ?? []).toEqual([])

    const secret = secretOf(button?.url ?? '')
    // The page reads whom it is about, before anybody signs in, and spends nothing.
    const about = await fetch(`http://127.0.0.1:${s.port}/v1/link?t=${secret}`).then((r) =>
      r.json(),
    )
    expect(about).toMatchObject({
      provider: 'scripted',
      name: 'The person',
      workspace: 'Scripted',
      confirms: true,
      mode: 'personal',
    })
    // Pressing needs the Tade end: a desk session.
    expect((await post('/v1/link/begin', { t: secret })).status).toBe(401)
    const begun = await post('/v1/link/begin', { t: secret }, token)
    expect(begun.status).toBe(200)
    const state = new URL(begun.json.go).searchParams.get('state') ?? ''
    expect(new URL(begun.json.go).searchParams.get('back')).toMatch(/\/link\/scripted\/back$/)
    // The platform's end: its sign-in names the account the button was for.
    expect(await back(state)).toBe('/link#done=Sign%20in%20with%20Scripted')
    expect(s.users.users[0]?.linked).toEqual(['scripted:P1'])
    const [line] = await s.journal.read({ types: ['identity_linked'] })
    expect(line).toMatchObject({
      actor: 'u_1',
      for: 'u_1',
      detail: { integration: 'scripted', external: 'P1' },
    })
    // What they asked, answered as theirs: their own words, their own turn.
    const [said] = await until('their own turn', async () => {
      const all = await s.journal.read({ types: ['said'] })
      return all.length > 0 ? all : null
    })
    expect(said).toMatchObject({ actor: 'u_1', detail: { text: 'hello' } })
    await until('the quiet line says so', () => platform.shown(at)[0]?.edits === 1)
    expect(platform.shown(at)[0]?.text).toContain('your account is linked')
    // Spent: the same button and the same return find nothing.
    expect((await post('/v1/link/begin', { t: secret }, token)).status).toBe(409)
    expect(await back(state)).toMatch(/^\/link#failed=/)
    // Linked now, what they say runs at once, with no card.
    platform.reply(at, 'and the queue?', 'P1', true)
    await until(
      'their second turn',
      async () => (await s.journal.read({ types: ['said'] })).length === 2,
    )
    expect(platform.shownTo(at, 'P1')).toHaveLength(1)
  })

  it('refuses a forwarded button: a sign-in that names somebody else links nothing', async () => {
    const { s, platform, token, post, back, said } = await serverWith()
    const at = platform.direct('deploy everything', 'P1')
    const [card] = await until('the card', () => {
      const shown = platform.shownTo(at, 'P1')
      return shown.length > 0 ? shown : null
    })
    const secret = secretOf(card?.buttons?.[0]?.url ?? '')
    const begun = await post('/v1/link/begin', { t: secret }, token)
    // The owner's own sign-in names the owner, not the stranger whose button this was.
    said.as = 'scripted:P2'
    const to = await back(new URL(begun.json.go).searchParams.get('state') ?? '')
    expect(decodeURIComponent(to)).toContain('signed in as somebody else')
    expect(s.users.users[0]?.linked ?? []).toEqual([])
    expect(await s.journal.read({ types: ['said'] })).toEqual([])
  })

  it('links on the passkey alone, said as unconfirmed, only where the platform will not confirm it', async () => {
    const { s, platform, token, post, back, said } = await serverWith()
    const at = platform.direct('hello', 'P1')
    const [card] = await until('the card', () => {
      const shown = platform.shownTo(at, 'P1')
      return shown.length > 0 ? shown : null
    })
    const secret = secretOf(card?.buttons?.[0]?.url ?? '')
    // Confirmable, so the passkey alone may not link it.
    expect((await post('/v1/link/confirm', { t: secret }, token)).json.why).toContain(
      'sign in with',
    )
    // The platform refuses the sign-in (Slack's app without Sign in with Slack's scopes).
    const begun = await post('/v1/link/begin', { t: secret }, token)
    const again = await back(new URL(begun.json.go).searchParams.get('state') ?? '', {
      error: 'invalid_scope',
    })
    expect(again).toContain(`/link#t=${secret}&why=`)
    expect(decodeURIComponent(again)).toContain('did not confirm it (invalid_scope)')
    const about = (await fetch(`http://127.0.0.1:${s.port}/v1/link?t=${secret}`).then((r) =>
      r.json(),
    )) as { confirms: boolean }
    expect(about.confirms).toBe(false)
    const linked = await post('/v1/link/confirm', { t: secret }, token)
    expect(linked.status).toBe(201)
    expect(linked.json.linked).toMatchObject({ identity: 'scripted:P1', confirmed: false })
    const [line] = await s.journal.read({ types: ['identity_linked'] })
    // A stand-in's name is not `slack`, so its `how` is its own name: Slack's is `button-unconfirmed`.
    expect(line?.detail).toMatchObject({ integration: 'scripted', external: 'P1' })
    await until(
      'their own turn',
      async () => (await s.journal.read({ types: ['said'] })).length === 1,
    )
    void said
  })

  it('asks the owner as before once nobody presses it in time, and a press after still answers it', async () => {
    const { s, platform, token, post, back } = await serverWith({ linkFallbackMs: 50 })
    const at = platform.direct('hello', 'P1')
    const [card] = await until('the card', () => {
      const shown = platform.shownTo(at, 'P1')
      return shown.length > 0 ? shown : null
    })
    // The owner's question, after the wait: in the Inbox and on the desk.
    const [waiting] = await until('the owner asked', () => {
      const now = s.surfaces.waiting('u_1')
      return now.length > 0 ? now : null
    })
    expect(waiting).toMatchObject({ kind: 'identity', author: 'P1' })
    // The card still works, and pressing it settles the owner's question too.
    const secret = secretOf(card?.buttons?.[0]?.url ?? '')
    const begun = await post('/v1/link/begin', { t: secret }, token)
    await back(new URL(begun.json.go).searchParams.get('state') ?? '')
    expect(s.users.users[0]?.linked).toEqual(['scripted:P1'])
    await until(
      'their own turn',
      async () => (await s.journal.read({ types: ['said'] })).length === 1,
    )
    expect(s.surfaces.waiting('u_1')).toEqual([])
    expect(await s.journal.read({ types: ['said'] })).toHaveLength(1)
  })

  it('offers no card where the server has no provider for that platform: the owner is asked as before', async () => {
    const s = await Server.open({
      home: tmp('tade-link-none-'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    open.push(s)
    const platform = new ScriptedIntegration()
    await s.surfaces.add(platform)
    const at = platform.direct('hello', 'P1')
    await until('the owner asked', () => s.surfaces.waiting('u_1').length === 1)
    expect(platform.shownTo(at, 'P1')).toEqual([])
  })
})
