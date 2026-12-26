import { until as untilIn } from '@tade/integrations-core/conformance'
import { ScriptedIntegration } from '@tade/integrations-scripted'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { LinkProvider } from '../src/link-providers.ts'
import { Server } from '../src/server.ts'

// Phase 3 of account linking: a turn that needs a tool server's sign-in pauses on a private
// Connect card and is told to go on once the person has signed in, through the same Connect
// mechanism as Slack, GitHub and Linear; and the app's own page (Slack's App Home) lists each
// account linked, or a Connect button. Against the scripted platform; the tool server's own
// OAuth door is mcp-oauth.ts's to test, so here its finish is said as that door says it.

const until = <T>(
  what: string,
  ready: () => T | null | undefined | false | Promise<T | null | undefined | false>,
) => untilIn(what, ready, 30_000)

const open: Array<{ close(): Promise<unknown> }> = []
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close()
})

/** A provider standing in for GitHub, ready or not as the test says. */
function github(linked: { ready: string | null }): LinkProvider {
  return {
    name: 'github',
    kind: 'identity',
    label: 'Connect GitHub',
    ready: async () => linked.ready,
    begin: async (ask) => `https://github.example/authorize?state=${ask.state}`,
    finish: async () => ({ identity: 'github:amir-gh', confirmed: true }),
  }
}

/** A tool server's sign-in standing in for one: it finishes at its own door, as `link-mcp.ts`'s do. */
const notion: LinkProvider = {
  name: 'mcp:notion',
  kind: 'credential',
  label: 'Connect Notion',
  ready: async () => null,
  begin: async () => 'https://notion.example/authorize?state=theirs',
  finish: async () => {
    throw new Error('finishes at its own door')
  },
}

async function serverWith(providers: LinkProvider[]) {
  const s = await Server.open({
    home: tmp('tade-link-mcp-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
    links: { providers },
  })
  open.push(s)
  await s.linkIdentity('u_1', 'scripted:P1')
  const platform = new ScriptedIntegration()
  await s.surfaces.add(platform)
  const local = await s.linked!.enrol('u_1', {
    key: makeDeviceKey().publicKey,
    label: 'a script',
    kind: 'local',
  })
  const token = s.linked!.sessionFor(local.id).token
  const begin = (secret: string) =>
    fetch(`http://127.0.0.1:${s.port}/v1/link/begin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ t: secret }),
    }).then((r) => r.json() as Promise<{ go?: string; why?: string }>)
  return { s, platform, begin }
}

const secretOf = (url: string | undefined) => /#t=(lk_[A-Za-z0-9_-]+)$/.exec(url ?? '')?.[1] ?? ''

describe('a turn that needs a tool server the person has not signed in to', () => {
  it('pauses on a private Connect card where they asked, and is told to go on once they sign in', async () => {
    const { s, platform, begin } = await serverWith([notion])
    const told: string[] = []
    const unheld = s.holdToolSignIns('u_1', async (text) => {
      told.push(text)
    })
    open.push({ close: async () => unheld() })
    // Their turn, on a thread: what a call in it then finds missing is asked for there.
    const at = platform.direct('summarise the roadmap page', 'P1')
    await until('their turn', async () => (await s.journal.read({ types: ['said'] })).length === 1)
    // The broker found the sign-in missing (`onSignIn`): a card for them alone, once.
    expect(await s.needsToolSignIn('u_1', 'notion', 'Notion')).toBe(true)
    expect(await s.needsToolSignIn('u_1', 'notion', 'Notion')).toBe(false)
    const [card] = platform.shownTo(at, 'P1')
    expect(card?.text).toContain('Connect Notion to go on')
    expect(card?.buttons?.[0]).toMatchObject({ label: 'Connect Notion' })
    expect(platform.shownTo(at, 'P2')).toEqual([])
    // Pressed: the tool server's own sign-in, which finishes at its own door.
    const go = await begin(secretOf(card?.buttons?.[0]?.url))
    expect(go.go).toBe('https://notion.example/authorize?state=theirs')
    expect(told).toEqual([])
    await s.connect.credentialKept('u_1', 'mcp:notion')
    expect(told).toEqual([
      'Notion is connected now: the person signed in to it. Go on with what you were doing when it needed the sign-in.',
    ])
    // Carried on once: the door saying it again carries nothing more.
    await s.connect.credentialKept('u_1', 'mcp:notion')
    expect(told).toHaveLength(1)
  })

  it('carries nothing on for a sign-in no button began', async () => {
    const { s } = await serverWith([notion])
    const told: string[] = []
    const unheld = s.holdToolSignIns('u_1', async (text) => {
      told.push(text)
    })
    open.push({ close: async () => unheld() })
    await s.connect.credentialKept('u_1', 'mcp:notion')
    expect(told).toEqual([])
  })
})

describe('the app’s own page of accounts', () => {
  it('lists each account linked with a ✓, and a Connect button for one that is not', async () => {
    const ready = { ready: null as string | null }
    const { s, platform } = await serverWith([github(ready), notion])
    platform.openHome('P1')
    const page = await until('the page drawn', () => platform.pages.get('P1'))
    expect(page.title).toBe('Your accounts')
    expect(page.rows.map((one) => one.text)).toEqual([
      'Linked to *owner* on this Tade Server ✓',
      'GitHub: not connected',
      'Notion: not connected',
    ])
    expect(page.rows[1]?.buttons?.[0]).toMatchObject({ label: 'Connect GitHub' })
    expect(page.rows[1]?.buttons?.[0]?.url).toMatch(/\/link#t=lk_/)
    // Linked since: drawn with a ✓ and no button, the next time it is opened.
    await s.linkIdentity('u_1', 'github:amir-gh')
    platform.openHome('P1')
    await until(
      'drawn again',
      () => platform.pages.get('P1')?.rows[1]?.text === 'GitHub: amir-gh ✓',
    )
    expect(platform.pages.get('P1')?.rows[1]?.buttons).toBeUndefined()
    // A service the server cannot sign anybody in to is not offered as a button that cannot work.
    ready.ready = 'no client kept'
    platform.openHome('P1')
    await until('drawn without it', () =>
      platform.pages.get('P1')?.rows.every((one) => !one.text.startsWith('GitHub')),
    )
  })

  it('shows somebody nobody here is linked to their Link-your-account button, and holds nothing', async () => {
    const scripted: LinkProvider = {
      name: 'scripted',
      kind: 'identity',
      label: 'Sign in with Scripted',
      ready: async () => null,
      begin: async () => 'https://scripted.example/authorize',
      finish: async () => ({ identity: 'scripted:P2', confirmed: true }),
    }
    const { s, platform } = await serverWith([scripted])
    platform.openHome('P2')
    const page = await until('their page', () => platform.pages.get('P2'))
    expect(page.rows[0]?.text).toContain('not linked to anybody on this Tade Server yet')
    expect(page.rows[0]?.buttons?.[0]).toMatchObject({ label: 'Link your account' })
    expect(await s.journal.read({ types: ['said'] })).toEqual([])
    expect(s.surfaces.waiting('u_1')).toEqual([])
  })
})
