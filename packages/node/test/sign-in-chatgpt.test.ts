import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createConnection, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { NODE_ANSWERS } from '@tade/protocol/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BOXED_HARNESSES, type BoxedHarness, CHATGPT_SIGN_IN } from '../src/harnesses.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'

// Signing the owner in to their ChatGPT subscription inside a box (design
// §10.2 step 5), the `chatgpt` account Tade's own agent runs on
// (`CHATGPT_SIGN_IN`): `codex login --device-auth`, which prints a link and
// a one-time code for the person to enter on that page, waits while they do,
// and writes its sign-in — `auth.json`, refreshable — into its home. It
// prints no token and is given no code back, so the node keeps the file it
// wrote rather than anything it said, and the box is gone after. The program
// here is a fake that behaves as the real one does on a terminal, with "the
// person entered the code" a file the test writes beside it; never a real
// account, subscription or token. Its way out is the node's proxy, whose
// tunnels go to a stand-in upstream here, never the network.

const dir = mkdtempSync(join(tmpdir(), 'tade-sign-in-chatgpt-'))
let upstream: Server

/** What Codex writes when a ChatGPT sign-in has finished: refreshable, never to reach a box. */
const AUTH = {
  OPENAI_API_KEY: null,
  tokens: {
    id_token: 'eyJfake.id.token',
    access_token: 'eyJfake.access.token',
    refresh_token: 'rt_FAKE_refresh_token_0123456789',
    account_id: 'acct-fake',
  },
  last_refresh: '2026-12-10T07:00:00.000Z',
}

/**
 * The fake: two tunnels asked of the box's proxy (OpenAI's sign-in host, and
 * somewhere it may not go); a link and a one-time code drawn as Codex draws
 * them; then a poll until the person has entered the code (`approved` beside
 * it) or it expired (`expired`). Its sign-in goes to a file only where its
 * home's config says to keep one there, as Codex's keyring setting decides.
 */
const FAKE = `
import fs from 'node:fs'
import net from 'node:net'
const beside = (what) => process.argv[1] + '.' + what
const proxy = new URL(process.env.HTTPS_PROXY)
const tunnel = (target) => new Promise((done) => {
  const s = net.connect(Number(proxy.port), proxy.hostname, () =>
    s.write('CONNECT ' + target + ' HTTP/1.1\\r\\nHost: ' + target + '\\r\\n\\r\\n'))
  let got = ''
  s.on('data', (d) => { got += d; if (got.includes('\\r\\n')) { s.destroy(); done() } })
  s.on('error', () => done())
  s.on('close', () => done())
})
await tunnel('auth.openai.com:443')
await tunnel('evil.example.net:443')
const out = (text) => process.stdout.write(text)
out('\\r\\nWelcome to Codex [v0.0.0-fake]\\r\\n\\x1b[90mOpenAI\\'s command-line coding agent\\x1b[0m\\r\\n\\r\\n')
out('Follow these steps to sign in with ChatGPT using device code authorization:\\r\\n\\r\\n')
out('1. Open this link in your browser and sign in to your account\\r\\n   \\x1b[94mhttps://auth.openai.com/codex/device\\x1b[0m\\r\\n\\r\\n')
out('2. Enter this one-time code \\x1b[90m(expires in 15 minutes)\\x1b[0m\\r\\n   \\x1b[94mFAKE-0K7Q2\\x1b[0m\\r\\n\\r\\n')
out('\\x1b[90mDevice codes are a common phishing target. Never share this code.\\x1b[0m\\r\\n\\r\\n')
const home = process.env.CODEX_HOME
const timer = setInterval(() => {
  if (fs.existsSync(beside('expired'))) {
    out('Error logging in with device code: device code expired\\r\\n')
    clearInterval(timer)
    setTimeout(() => process.exit(1), 50)
  } else if (fs.existsSync(beside('approved'))) {
    clearInterval(timer)
    const config = fs.readFileSync(home + '/config.toml', 'utf8')
    if (!/^cli_auth_credentials_store = "file"$/m.test(config)) {
      out('Error: failed to store credentials in the keyring: no keyring here\\r\\n')
      return setTimeout(() => process.exit(1), 50)
    }
    fs.writeFileSync(home + '/auth.json', ${JSON.stringify(JSON.stringify(AUTH, null, 2))})
    out('\\x1b[32mSuccessfully logged in\\x1b[0m\\r\\n')
    setTimeout(() => process.exit(0), 50)
  }
}, 20)
`
const fake = join(dir, 'codex-login.mjs')
writeFileSync(fake, FAKE)
chmodSync(fake, 0o755)

/** Tade's own agent, its ChatGPT sign-in running the fake in the real one's place. */
function harnesses(argv: readonly string[]): Record<string, BoxedHarness> {
  const durable = BOXED_HARNESSES.durable as BoxedHarness
  return {
    ...BOXED_HARNESSES,
    durable: { ...durable, signIns: { ...durable.signIns, chatgpt: { ...CHATGPT_SIGN_IN, argv } } },
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

beforeAll(async () => {
  upstream = createServer((socket) => socket.on('error', () => socket.destroy()))
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
})
afterAll(async () => {
  await new Promise((resolve) => upstream.close(resolve))
  rmSync(dir, { recursive: true, force: true })
})

/**
 * Until the node's journal says its proxy refused `host`, told by the line
 * being written rather than polled: the fake asks for its tunnels as it starts,
 * a node process that took over a second to get there on a machine running
 * suites beside it, which is all a poll's default ceiling waits.
 */
async function refusedOn(node: NodeAgent, host: string): Promise<void> {
  const said = (line: { type: string; detail: unknown }) =>
    line.type === 'egress_refused' && JSON.stringify(line.detail).includes(host)
  let stop = () => {}
  const seen = new Promise<void>((resolve) => {
    stop = node.onWritten((line) => {
      if (said(line)) resolve()
    })
  })
  try {
    if ((await node.read(['egress_refused'])).some(said)) return
    await seen
  } finally {
    stop()
  }
}

async function opened(name: string) {
  const kept = new Map<string, string>()
  const home = join(dir, name)
  const node = await NodeAgent.open({
    home,
    name: 'sign-in-chatgpt',
    provider: 'none',
    secret: () => undefined,
    keep: (key: string, value: string) => kept.set(key, value),
    makeIndex: makeScriptedIndex,
    relayPort: await freePort(),
    harnesses: harnesses([process.execPath, fake]),
    tunnels: {
      lookup: async () => [{ address: '203.0.113.7', family: 4 }],
      reachable: (address) => address === '203.0.113.7',
      connect: (() =>
        createConnection({
          host: '127.0.0.1',
          port: (upstream.address() as AddressInfo).port,
        })) as never,
    },
  })
  return { node, kept, home }
}

/** What the node has left on disk for its sign-ins and their boxes' ways out. */
function leftIn(home: string): string[] {
  return ['e', 'sign-in'].flatMap((folder) =>
    existsSync(join(home, folder)) ? readdirSync(join(home, folder)) : [],
  )
}

describe('signing in to a ChatGPT subscription in a box', () => {
  for (const marker of ['approved', 'expired']) rmSync(`${fake}.${marker}`, { force: true })

  it('hands on the link and the code, keeps the sign-in it wrote on the node, and leaves nothing', async () => {
    const { node, kept, home } = await opened('good')
    try {
      const begun = await node.signIn('chatgpt', null)
      // OpenAI's page, and the code the person enters there, without the terminal's colour.
      expect(begun.link).toBe('https://auth.openai.com/codex/device')
      expect(begun.code).toBe('FAKE-0K7Q2')
      // Its way out reaches OpenAI's sign-in and nowhere else.
      await refusedOn(node, 'evil.example.net')
      expect(JSON.stringify(await node.read(['egress_refused']))).not.toContain('auth.openai.com')
      // A device sign-in is given nothing back: the person enters its code on the page.
      await expect(node.signInCode(begun.id, 'FAKE-0K7Q2')).rejects.toThrow('takes no code')

      // The person enters the code; the program finishes by itself.
      writeFileSync(`${fake}.approved`, '')
      const done = await node.signInCode(begun.id)
      // Kept per vendor, as one line; the answer names where, never what.
      expect(done).toEqual({ kept: 'subscription.openai' })
      expect(JSON.stringify(done)).not.toContain('refresh')
      expect(kept.get('subscription.openai')).toBe(JSON.stringify(AUTH))
      expect([...kept.keys()]).toEqual(['subscription.openai'])
      // Gone: the box, its way out, its home with the sign-in in it, and the sign-in itself.
      expect(await node.provider.list()).toEqual([])
      expect(leftIn(home)).toEqual([])
      await expect(node.signInCode(begun.id)).rejects.toThrow('begin again')
    } finally {
      rmSync(`${fake}.approved`, { force: true })
      await node.close()
    }
  })

  // Asked as the server asks it, over the link's own verbs, which are what a desk's press reaches.
  it('keeps a person’s under their own name, asked over the link', async () => {
    const { node, kept } = await opened('person')
    const ask = nodeHandler(node).ask
    try {
      const begun = (await ask('sign-in', { account: 'chatgpt', person: 'u_amir' })) as {
        id: string
        code?: string
      }
      expect(begun.code).toBe('FAKE-0K7Q2')
      // What the desk polls while the person is at the vendor's page: still waiting on them.
      const waiting = await ask('sign-in-state', { id: begun.id })
      expect(NODE_ANSWERS['sign-in-state'].parse(waiting)).toMatchObject({
        stage: 'waiting',
        within: null,
      })
      writeFileSync(`${fake}.approved`, '')
      const done = await ask('sign-in-code', { id: begun.id })
      expect(NODE_ANSWERS['sign-in-code'].parse(done)).toEqual({
        kept: 'subscription.openai:u_amir',
      })
      expect(kept.get('subscription.openai:u_amir')).toBe(JSON.stringify(AUTH))
    } finally {
      rmSync(`${fake}.approved`, { force: true })
      await node.close()
    }
  })

  it('says what the program said when the code expired, and keeps nothing', async () => {
    const { node, kept, home } = await opened('expired')
    try {
      const begun = await node.signIn('chatgpt', null)
      writeFileSync(`${fake}.expired`, '')
      await expect(node.signInCode(begun.id)).rejects.toThrow(
        /ended \(1\) before it was signed in\. Its screen:\n.*device code expired/s,
      )
      expect(kept.size).toBe(0)
      expect(await node.provider.list()).toEqual([])
      expect(leftIn(home)).toEqual([])
    } finally {
      rmSync(`${fake}.expired`, { force: true })
      await node.close()
    }
  })

  it('lets go of its box and its home when the node closes before the person came back', async () => {
    const { node, kept, home } = await opened('closed')
    await node.signIn('chatgpt', null)
    await node.close()
    expect(kept.size).toBe(0)
    expect(leftIn(home)).toEqual([])
  })
})
