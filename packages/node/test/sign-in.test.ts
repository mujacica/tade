import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createConnection, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { NODE_ANSWERS } from '@tade/protocol/node'
import type { Sandbox, SandboxSpec } from '@tade/sandboxes-core'
import { NoneProvider } from '@tade/sandboxes-none'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BOXED_HARNESSES, type BoxedHarness } from '../src/harnesses.ts'
import { NodeAgent, type NodeOptions } from '../src/node.ts'
import { linkIn, plain, tailOf, within } from '../src/sign-in.ts'

// Signing the owner in to a subscription inside a box (design §10.2 step 5),
// on a box that contains nothing (`none`), with a fake of `claude setup-token`
// that behaves as the real one does on a terminal — a link to claude.ai, a
// prompt for the code that page gives, a token printed — and never a real
// account, subscription or token. Its way out is the node's proxy, whose
// tunnels go to a stand-in upstream here, never the network.

const dir = mkdtempSync(join(tmpdir(), 'tade-sign-in-'))
const TOKEN = 'sk-ant-oat01-FAKEfakeFAKE_token-0123456789abcdef'
const CODE = 'good-code#s1'
let upstream: Server

/**
 * The fake: two tunnels asked of the box's proxy (Anthropic's console, which
 * the sign-in may reach, and somewhere it may not), a link that is not the
 * vendor's, then the vendor's, drawn as a terminal app draws them; then the
 * code read and a token printed for the right one, an error for any other.
 */
const FAKE = `
import net from 'node:net'
import readline from 'node:readline'
const proxy = new URL(process.env.HTTPS_PROXY)
const tunnel = (target) => new Promise((done) => {
  const s = net.connect(Number(proxy.port), proxy.hostname, () =>
    s.write('CONNECT ' + target + ' HTTP/1.1\\r\\nHost: ' + target + '\\r\\n\\r\\n'))
  let got = ''
  s.on('data', (d) => { got += d; if (got.includes('\\r\\n')) { s.destroy(); done() } })
  s.on('error', () => done())
  s.on('close', () => done())
})
await tunnel('console.anthropic.com:443')
await tunnel('evil.example.net:443')
const out = (text) => process.stdout.write(text)
out('\\x1b[1mWelcome.\\x1b[0m Help is at https://docs.example.org/sign-in\\r\\n')
out("Browser didn't open? Use the url below to sign in:\\r\\n\\r\\n")
out('\\x1b[2K\\x1b[1G\\x1b[36mhttps://claude.ai/oauth/authorize?code=true&client_id=fake&state=s1\\x1b[39m\\r\\n\\r\\n')
out('Paste code here if prompted > ')
readline.createInterface({ input: process.stdin }).once('line', (code) => {
  if (code.trim() === '${CODE}') {
    out('\\r\\n\\x1b[32m✓\\x1b[39m Long-lived authentication token created successfully!\\r\\n\\r\\n')
    out('Your OAuth token (valid for 1 year):\\r\\n\\r\\n${TOKEN}\\r\\n')
    setTimeout(() => process.exit(0), 50)
  } else {
    out('\\r\\nOAuth error: Request failed with status code 400\\r\\n')
    setTimeout(() => process.exit(1), 50)
  }
})
`
const fake = join(dir, 'claude-setup-token.mjs')
writeFileSync(fake, FAKE)
chmodSync(fake, 0o755)

function harnesses(argv: readonly string[]): Record<string, BoxedHarness> {
  const claude = BOXED_HARNESSES['claude-code'] as BoxedHarness
  const way = { ...(claude.signIn as NonNullable<BoxedHarness['signIn']>), argv }
  return {
    ...BOXED_HARNESSES,
    'claude-code': { ...claude, signIn: way },
    // Another vendor's binary, signing in the same way: what it prints is kept as that vendor's.
    'other-vendor': {
      ...claude,
      subscription: 'othervendor',
      signIn: { ...way, vendor: 'othervendor' },
    },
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
  // Where an allowed tunnel lands: a socket that takes what it is sent and says nothing.
  upstream = createServer((socket) => socket.on('error', () => socket.destroy()))
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
})
afterAll(async () => {
  await new Promise((resolve) => upstream.close(resolve))
  rmSync(dir, { recursive: true, force: true })
})

async function opened(
  name: string,
  opts: {
    argv?: readonly string[]
    keep?: boolean
    more?: Pick<NodeOptions, 'provider' | 'signInBoxMs'>
  } = {},
) {
  const kept = new Map<string, string>()
  const node = await NodeAgent.open({
    home: join(dir, name),
    name: 'sign-in-test',
    provider: 'none',
    secret: () => undefined,
    ...(opts.keep === false ? {} : { keep: (key: string, value: string) => kept.set(key, value) }),
    makeIndex: makeScriptedIndex,
    relayPort: await freePort(),
    harnesses: harnesses(opts.argv ?? [process.execPath, fake]),
    tunnels: {
      lookup: async () => [{ address: '203.0.113.7', family: 4 }],
      reachable: (address) => address === '203.0.113.7',
      connect: (() =>
        createConnection({
          host: '127.0.0.1',
          port: (upstream.address() as AddressInfo).port,
        })) as never,
    },
    ...opts.more,
  })
  return { node, kept, home: join(dir, name) }
}

describe('signing in to a subscription in a box', () => {
  it('hands on the vendor’s link, keeps the token on the node, and leaves no box', async () => {
    const { node, kept, home } = await opened('good')
    try {
      const begun = await node.signIn('claude-code', null)
      // The vendor's link, not the first one it printed, and without the terminal's colour.
      expect(begun.link).toBe('https://claude.ai/oauth/authorize?code=true&client_id=fake&state=s1')
      expect(begun.id).toMatch(/^signin-[0-9a-f]{12}$/)
      // Its way out reaches the vendor and nowhere else.
      await expect
        .poll(async () => JSON.stringify(await node.read(['egress_refused'])))
        .toContain('evil.example.net')
      expect(JSON.stringify(await node.read(['egress_refused']))).not.toContain(
        'console.anthropic.com',
      )

      const done = await node.signInCode(begun.id, CODE)
      // The answer names where it is kept, never the token; the node holds the token.
      expect(done).toEqual({ kept: 'subscription' })
      expect(JSON.stringify(done)).not.toContain('sk-ant')
      expect(kept.get('subscription')).toBe(TOKEN)
      // Gone: the box, its way out, and the sign-in itself.
      expect(await node.provider.list()).toEqual([])
      expect(readdirSync(join(home, 'e'))).toEqual([])
      await expect(node.signInCode(begun.id, CODE)).rejects.toThrow('begin again')
    } finally {
      await node.close()
    }
  })

  it('keeps a sign-in as its person’s subscription to its own vendor, never another’s', async () => {
    const { node, kept } = await opened('vendor')
    try {
      const begun = await node.signIn('other-vendor', 'u_amir')
      expect(await node.signInCode(begun.id, CODE)).toEqual({
        kept: 'subscription.othervendor:u_amir',
      })
      expect([...kept.keys()]).toEqual(['subscription.othervendor:u_amir'])
      // An answer the server believes: the name, never the credential.
      const answer = NODE_ANSWERS['sign-in-code']
      expect(answer.safeParse({ kept: 'subscription.othervendor:u_amir' }).success).toBe(true)
      expect(answer.safeParse({ kept: 'subscription' }).success).toBe(true)
      expect(answer.safeParse({ kept: TOKEN }).success).toBe(false)
    } finally {
      await node.close()
    }
  })

  it('says what the program said when the code was not taken, and keeps nothing', async () => {
    const { node, kept } = await opened('wrong')
    try {
      const begun = await node.signIn('claude-code', 'u_amir')
      const failed = node.signInCode(begun.id, 'stale-code#s1')
      await expect(failed).rejects.toThrow(/ended \(1\) before a token: .*OAuth error/)
      expect(kept.size).toBe(0)
      expect(await node.provider.list()).toEqual([])
    } finally {
      await node.close()
    }
  })

  it('refuses what cannot sign anybody in, before a box is made', async () => {
    const { node } = await opened('refused')
    const keepless = await opened('keepless', { keep: false })
    try {
      await expect(node.signIn('pi', null)).rejects.toThrow('pi has no sign-in of its own')
      await expect(node.signIn('nobody', null)).rejects.toThrow('nobody has no sign-in')
      await expect(keepless.node.signIn('claude-code', null)).rejects.toThrow('cannot keep')
      await expect(node.signInCode('signin-000000000000', CODE)).rejects.toThrow('begin again')
      expect(await node.provider.list()).toEqual([])
    } finally {
      await node.close()
      await keepless.node.close()
    }
  })

  it('takes its box down when the program ends without a link, and says what it printed', async () => {
    const { node, home } = await opened('linkless', {
      argv: [process.execPath, '-e', 'console.log("not signed in: see https://docs.example.org")'],
    })
    try {
      await expect(node.signIn('claude-code', null)).rejects.toThrow(
        /ended \(0\) before a link to sign in at: not signed in/,
      )
      expect(await node.provider.list()).toEqual([])
      expect(existsSync(join(home, 'e')) ? readdirSync(join(home, 'e')) : []).toEqual([])
    } finally {
      await node.close()
    }
  })

  it('a bad code shape is refused before it is typed', async () => {
    const { node } = await opened('shape')
    try {
      const begun = await node.signIn('claude-code', null)
      await expect(node.signInCode(begun.id, 'two words')).rejects.toThrow(
        'shape of a sign-in code',
      )
    } finally {
      // The sign-in still held is ended with its node.
      await node.close()
      expect(await node.provider.list()).toEqual([])
    }
  })
})

/** A provider whose boxes are never made: its `create` never answers. */
class HungProvider extends NoneProvider {
  asked = 0
  override create(_spec: SandboxSpec): Promise<Sandbox> {
    this.asked += 1
    return new Promise(() => {})
  }
}

describe('a sign-in whose box is never made', () => {
  // What becomes of a box made after the deadline is `within`'s (below).
  it('says so at the node’s deadline, and holds nothing for it', async () => {
    const provider: { made: HungProvider | null } = { made: null }
    const { node, home } = await opened('hung', {
      more: {
        provider: (root) => {
          provider.made = new HungProvider({ root })
          return provider.made
        },
        signInBoxMs: 200,
      },
    })
    try {
      await expect(node.signIn('claude-code', null)).rejects.toThrow(
        'making the box to sign in to claude-code in (none) took longer than',
      )
      expect(provider.made?.asked).toBe(1)
      // Its way out is closed and its folder gone: nothing waits on the box.
      expect(existsSync(join(home, 'e')) ? readdirSync(join(home, 'e')) : []).toEqual([])
    } finally {
      await node.close()
    }
  })
})

describe('reading what a sign-in program says', () => {
  it('reads past a terminal’s escapes, hands on only the vendor’s links, and never repeats a token', () => {
    const drawn = '\x1b[2K\x1b[1G\x1b[36mhttps://claude.ai/oauth/authorize?x=1\x1b[39m\r\n'
    expect(plain(drawn)).toBe('https://claude.ai/oauth/authorize?x=1\n')
    expect(linkIn(drawn, ['claude.ai'])).toBe('https://claude.ai/oauth/authorize?x=1')
    expect(linkIn('https://claude.ai.evil.example/x', ['claude.ai'])).toBeNull()
    expect(linkIn('http://claude.ai/x', ['claude.ai'])).toBeNull()
    expect(linkIn('https://auth.claude.com/x', ['claude.com'])).toBe('https://auth.claude.com/x')
    expect(tailOf(`token ${TOKEN} then`)).toBe('token <token> then')
    expect(tailOf('x'.repeat(500), 10)).toBe(`…${'x'.repeat(10)}`)
  })
})

describe('a sign-in’s wait for its box', () => {
  it('says what took longer than its deadline, and lets go of what it made late', async () => {
    let make: (box: string) => void = () => {}
    const making = new Promise<string>((resolve) => {
      make = resolve
    })
    const late: Array<string | Error> = []
    await expect(
      within(making, 20, 'making the box to sign in to claude-code in (gvisor)', (box) => {
        late.push(box)
      }),
    ).rejects.toThrow('making the box to sign in to claude-code in (gvisor) took longer than 0s')
    expect(late).toEqual([])
    make('box-1')
    await making
    await new Promise((resolve) => setImmediate(resolve))
    expect(late).toEqual(['box-1'])
    // And one that fails after the deadline is handed on too, never dropped.
    let fail: (cause: Error) => void = () => {}
    const failing = new Promise<string>((_, reject) => {
      fail = reject
    })
    await expect(within(failing, 20, 'making it', (box) => late.push(box))).rejects.toThrow(
      'took longer',
    )
    fail(new Error('runsc: no such sandbox'))
    await new Promise((resolve) => setImmediate(resolve))
    expect(String(late[1])).toContain('runsc: no such sandbox')
  })

  it('hands on what is made in time, and its refusal, as they are', async () => {
    const late: Array<string | Error> = []
    const keep = (box: string | Error) => {
      late.push(box)
    }
    expect(await within(Promise.resolve('box-2'), 1_000, 'making it', keep)).toBe('box-2')
    await expect(
      within(Promise.reject(new Error('gVisor could not start it')), 1_000, 'making it', keep),
    ).rejects.toThrow('gVisor could not start it')
    expect(late).toEqual([])
  })
})
