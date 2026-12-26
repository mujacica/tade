import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createConnection, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { subscriptionSecret } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { NODE_ANSWERS, SIGN_IN_ACCOUNTS } from '@tade/protocol/node'
import type { Sandbox, SandboxSpec } from '@tade/sandboxes-core'
import { NoneProvider } from '@tade/sandboxes-none'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  BOXED_HARNESSES,
  type BoxedHarness,
  CHATGPT_SIGN_IN,
  CLAUDE_SIGN_IN,
  signInsOf,
} from '../src/harnesses.ts'
import { NodeAgent, type NodeOptions } from '../src/node.ts'
import { linkIn, plain, SIGN_IN_DOWN_MS, screenOf, tailOf, within } from '../src/sign-in.ts'
import { setupToken, vendorHarness, withVendor } from './fakes/vendor.ts'

// Signing the owner in to a subscription inside a box (design §10.2 step 5),
// to the accounts Tade's own agent runs on — Claude and ChatGPT, by those
// names — on a box that contains nothing (`none`), with a fake of `claude setup-token`
// that behaves as the real one does on a terminal — a link to claude.ai, a
// prompt for the code that page gives, a token printed — and never a real
// account, subscription or token. Its way out is the node's proxy, whose
// tunnels go to a stand-in upstream here, never the network.

const dir = mkdtempSync(join(tmpdir(), 'tade-sign-in-'))
const TOKEN = 'sk-ant-oat01-FAKEfakeFAKE_token-0123456789abcdef'
/** As long as the real page's code, whose length is what made a paste of it swallow its Enter. */
const CODE = `good-code-${'x'.repeat(80)}#state-s1`
let upstream: Server

/**
 * The fake, a full-screen terminal app as the real one is (2.1.337, measured
 * in a gVisor box on ipax): its terminal in raw mode, bracketed paste asked
 * for, words placed by cursor moves rather than spaces. It asks the box's
 * proxy for two tunnels (Anthropic's console, which the sign-in may reach,
 * and somewhere it may not), draws a link that is not the vendor's, then the
 * vendor's, then its prompt.
 *
 * What it reads, it reads as the real one does: one character is a key, and
 * anything longer in one read is a paste — an Enter in it is part of the
 * paste and submits nothing. Only an Enter of its own submits. Then, by its
 * first argument: `answer` prints a token for the right code after a moment
 * (and refuses any other), `refuse` says the code was not accepted and waits
 * for Enter, as the real one does, `hang` spins forever (a box that cannot
 * reach Anthropic), and `deaf` never reads at all. A second argument `plain`
 * asks for no bracketed paste.
 */
const FAKE = `
import net from 'node:net'
const [mode = 'answer', paste = 'bracketed'] = process.argv.slice(2)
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
process.stdin.setRawMode(true)
if (paste === 'bracketed') out('\\x1b[?2004h')
out('\\x1b[?25l\\x1b[2J\\x1b[H')
out('\\x1b[1m█▓░ ░░▓█\\x1b[0m\\r\\n')
out('\\x1b[2GThis\\x1b[7Gwill\\x1b[12Gguide\\x1b[18Gyou\\x1b[22Gthrough\\x1b[30Gtoken\\x1b[36Gsetup.\\r\\n')
out(' Help is at https://docs.example.org/sign-in\\r\\n')
out(" Browser didn't open? Use the url below to sign in:\\r\\n")
out('\\x1b[2K\\x1b[1G\\x1b[36mhttps://claude.ai/oauth/authorize?code=true&client_id=fake&state=s1\\x1b[39m\\r\\n')
out(' Paste code here if prompted > ')
let field = ''
let submitted = false
const submit = () => {
  submitted = true
  const code = field
  out('\\r\\n\\x1b[2K · Finishing sign-in…')
  const refuse = () => out("\\r\\n ✘ OAuth error: That code wasn't accepted. Sign in again to get a new code.\\r\\n Press Enter to retry")
  if (mode === 'hang') {
    const frames = ['·', '✢', '✳', '✶']
    let at = 0
    setInterval(() => out('\\r\\x1b[2K ' + frames[at++ % 4] + ' Finishing sign-in…'), 100)
  } else if (mode === 'answer' && code === '${CODE}') {
    setTimeout(() => {
      out('\\r\\n\\x1b[32m✓\\x1b[39m Long-lived authentication token created successfully!\\r\\n')
      out('Your OAuth token (valid for 1 year):\\r\\n${TOKEN}\\r\\n')
      setTimeout(() => process.exit(0), 50)
    }, 600)
  } else refuse()
}
const pasted = (text) => { field += text; out('*'.repeat(text.length)) }
process.stdin.on('data', (chunk) => {
  if (mode === 'deaf' || submitted) return
  let text = chunk.toString()
  while (text.length > 0) {
    const open = text.indexOf('\\x1b[200~')
    if (open === 0) {
      const close = text.indexOf('\\x1b[201~')
      pasted(text.slice(6, close < 0 ? text.length : close))
      text = close < 0 ? '' : text.slice(close + 6)
    } else if (text.length > 1) {
      pasted(open < 0 ? text : text.slice(0, open))
      text = open < 0 ? '' : text.slice(open)
    } else {
      if (text === '\\r') submit()
      else pasted(text)
      text = ''
    }
  }
})
`
const fake = join(dir, 'claude-setup-token.mjs')
writeFileSync(fake, FAKE)
chmodSync(fake, 0o755)

/** Tade's own, its Claude sign-in running the fake; and another vendor's account, signing in the same way. */
function harnesses(argv: readonly string[]): Record<string, BoxedHarness> {
  const way = setupToken(argv)
  const durable = BOXED_HARNESSES.durable as BoxedHarness
  return {
    ...withVendor(
      vendorHarness({
        subscriptions: ['othervendor'],
        signIns: { other: { ...way, vendor: 'othervendor' } },
      }),
    ),
    durable: { ...durable, signIns: { ...durable.signIns, claude: way } },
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

async function opened(
  name: string,
  opts: {
    argv?: readonly string[]
    keep?: boolean
    more?: Partial<
      Pick<NodeOptions, 'provider' | 'signInBoxMs' | 'signInTakenMs' | 'signInTokenMs'>
    >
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
      const begun = await node.signIn('claude', null)
      // The vendor's link, not the first one it printed, and without the terminal's colour.
      expect(begun.link).toBe('https://claude.ai/oauth/authorize?code=true&client_id=fake&state=s1')
      expect(begun.id).toMatch(/^signin-[0-9a-f]{12}$/)
      // Its way out reaches the vendor and nowhere else.
      await refusedOn(node, 'evil.example.net')
      expect(JSON.stringify(await node.read(['egress_refused']))).not.toContain(
        'console.anthropic.com',
      )

      // Waiting for its person, until the code comes back.
      expect(node.signInState(begun.id)).toMatchObject({ stage: 'waiting', within: null })
      const finishing = node.signInCode(begun.id, CODE)
      // Each stage as it is seen: the program took the code, and has the token's wait to answer in.
      // Polled, because a stage is the node's to move and nothing says it moved;
      // the fake shows it took the code once it has read it, which a loaded
      // machine made longer than a poll's default second. Bounded well inside
      // the token's minute, so `checking` is still what it says.
      await expect
        .poll(() => node.signInState(begun.id), { interval: 20, timeout: 30_000 })
        .toMatchObject({ stage: 'checking', within: 60_000 })
      const done = await finishing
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
      const begun = await node.signIn('other', 'u_amir')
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

  it('pastes the code and presses Enter on its own, where the program asks for no bracketed paste', async () => {
    const { node, kept } = await opened('plain', {
      argv: [process.execPath, fake, 'answer', 'plain'],
    })
    try {
      const begun = await node.signIn('claude', null)
      expect(await node.signInCode(begun.id, CODE)).toEqual({ kept: 'subscription' })
      expect(kept.get('subscription')).toBe(TOKEN)
    } finally {
      await node.close()
    }
  })

  it('says at once that the vendor refused the code, in its words and its screen read with spaces', async () => {
    const { node, kept } = await opened('refused-code', {
      argv: [process.execPath, fake, 'refuse'],
    })
    try {
      const begun = await node.signIn('claude', 'u_amir')
      const started = Date.now()
      const failed = await node.signInCode(begun.id, CODE).catch((cause: Error) => cause)
      // Not the token's minute: the program waits on a refusal, and the node does not.
      expect(Date.now() - started).toBeLessThan(10_000)
      expect(String(failed)).toMatch(/says the code was refused: That code wasn't accepted/)
      // Its screen as a person reads it: words placed by cursor moves keep their spaces, art left out.
      expect(String(failed)).toContain('Its screen:\nThis will guide you through token setup.')
      expect(String(failed)).not.toContain('█')
      expect(String(failed)).not.toContain(CODE)
      expect(kept.size).toBe(0)
      expect(await node.provider.list()).toEqual([])
    } finally {
      await node.close()
    }
  })

  it('says it took the code and then stalled, at the token’s own deadline, and keeps nothing', async () => {
    const { node, kept } = await opened('stalled', {
      argv: [process.execPath, fake, 'hang'],
      more: { signInTokenMs: 1_500 },
    })
    try {
      const begun = await node.signIn('claude', null)
      await expect(node.signInCode(begun.id, CODE)).rejects.toThrow(
        /did not give a token within 2 seconds\. Its screen:\n.*Finishing sign-in…/s,
      )
      expect(kept.size).toBe(0)
      expect(await node.provider.list()).toEqual([])
    } finally {
      await node.close()
    }
  })

  it('says in seconds that the program did not take the code, rather than at the token’s deadline', async () => {
    const { node, kept } = await opened('deaf', {
      argv: [process.execPath, fake, 'deaf'],
      more: { signInTakenMs: 1_000 },
    })
    try {
      const begun = await node.signIn('claude', null)
      await expect(node.signInCode(begun.id, CODE)).rejects.toThrow(
        /did not take the code: nothing on its screen changed within 1 seconds of Enter\. Its screen:\n.*Paste code here if prompted >/s,
      )
      expect(kept.size).toBe(0)
      expect(() => node.signInState(begun.id)).toThrow('begin again')
    } finally {
      await node.close()
    }
  })

  it('refuses what cannot sign anybody in, before a box is made', async () => {
    const { node } = await opened('refused')
    const keepless = await opened('keepless', { keep: false })
    try {
      // Only an account an agent here runs on; a harness's name — the desk's older word — is none.
      await expect(node.signIn('claude-code', null)).rejects.toThrow(
        'there is no claude-code sign-in here: no agent on this node runs on it, and one can be signed in to claude or chatgpt or other',
      )
      await expect(node.signIn('nobody', null)).rejects.toThrow('there is no nobody sign-in')
      await expect(keepless.node.signIn('claude', null)).rejects.toThrow('cannot keep')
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
      await expect(node.signIn('claude', null)).rejects.toThrow(
        /ended \(0\) before a link to sign in at\. Its screen:\nnot signed in/,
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
      const begun = await node.signIn('claude', null)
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

/** A box whose first teardown refuses only after the node has stopped waiting for it. */
class LateRefusingProvider extends NoneProvider {
  refused = false
  private readonly destroying: () => void

  constructor(root: string, destroying: () => void) {
    super({ root })
    this.destroying = destroying
  }

  override async create(spec: SandboxSpec): Promise<Sandbox> {
    const box = await super.create(spec)
    const destroy = box.destroy.bind(box)
    let first = true
    box.destroy = () => {
      if (!first) return destroy()
      first = false
      this.destroying()
      return new Promise((_, reject) => {
        setTimeout(() => {
          this.refused = true
          reject(new Error('the runtime refused to finish stopping'))
        }, SIGN_IN_DOWN_MS + 1_000)
      })
    }
    return box
  }
}

describe('a sign-in whose box will not go down', () => {
  it('answers the original failure at the deadline, and says the late teardown refusal too', async () => {
    let destroying = () => {}
    const started = new Promise<void>((resolve) => {
      destroying = resolve
    })
    const providers: LateRefusingProvider[] = []
    const { node } = await opened('late-down', {
      argv: [process.execPath, '-e', 'console.log("not signed in")'],
      more: {
        provider: (root) => {
          const provider = new LateRefusingProvider(root, destroying)
          providers.push(provider)
          return provider
        },
      },
    })
    const say = vi.spyOn(node, 'say')
    try {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      let failed: Error | { id: string; link: string; code?: string }
      try {
        const signing = node.signIn('claude', null).catch((cause: Error) => cause)
        await started
        await vi.advanceTimersByTimeAsync(SIGN_IN_DOWN_MS + 1_000)
        expect(providers[0]?.refused).toBe(true)
        await vi.advanceTimersByTimeAsync(0)
        expect(say).toHaveBeenCalledWith(
          expect.stringContaining(
            'its box could not be taken down: the runtime refused to finish stopping',
          ),
        )
        failed = await signing
      } finally {
        say.mockRestore()
        vi.useRealTimers()
      }
      expect(failed).toBeInstanceOf(Error)
      expect((failed as Error).message).toContain('ended (0) before a link to sign in at')
      expect((failed as Error).message).toContain(
        '(and its box could not be taken down: taking its box down took longer than 10s)',
      )
    } finally {
      await node.close()
    }
  })
})

describe('the accounts a boxed agent is signed in to', () => {
  it('are exactly what the desk offers, by the account’s name, each kept as its vendor’s', () => {
    expect(Object.keys(signInsOf())).toEqual(['claude', 'chatgpt'])
    expect(signInsOf()).toEqual({ claude: CLAUDE_SIGN_IN, chatgpt: CHATGPT_SIGN_IN })
    // The desk's list is the wire's (`SIGN_IN_ACCOUNTS`): one account each, kept where the node keeps it.
    expect(Object.keys(SIGN_IN_ACCOUNTS)).toEqual(Object.keys(signInsOf()))
    for (const [account, way] of Object.entries(signInsOf())) {
      const said = SIGN_IN_ACCOUNTS[account as keyof typeof SIGN_IN_ACCOUNTS]
      expect(way.vendor).toBe(said.vendor)
      expect(subscriptionSecret(null, way.vendor)).toBe(said.kept)
    }
    // Tade's own agent runs on both, from beside its box.
    expect(BOXED_HARNESSES.durable?.subscriptions).toEqual(['anthropic', 'openai'])
  })
})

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
      await expect(node.signIn('claude', null)).rejects.toThrow(
        'making the box to sign in to claude in (none) took longer than',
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

  it('reads a full-screen program’s screen as a person would: spaces kept, a line redrawn read once', () => {
    const drawn = [
      '\x1b[?2004h\x1b[2J\x1b[H',
      '\x1b[38;5;174m░▓█ ███\x1b[39m\r\n',
      '╭────────╮\r\n',
      "\x1b[2GBrowser\x1b[10Gdidn't\x1b[17Gopen?\r\n",
      '\x1b]8;;https://claude.ai/x\x07https://claude.ai/x\x1b]8;;\x07\r\n',
      ' · Finishing sign-in…',
      '\r\x1b[2K ✢ Finishing sign-in…',
      '\r\n\x1b[1A\x1b[1Bdone',
    ].join('')
    expect(screenOf(drawn)).toEqual([
      "Browser didn't open?",
      'https://claude.ai/x',
      '✢ Finishing sign-in…',
      'done',
    ])
    // A clear starts the screen again: what was drawn before it is not on it.
    expect(screenOf('old words\r\n\x1b[2J\x1b[Hnew words')).toEqual(['new words'])
    // Wide gaps between columns read as two spaces, not a line of them.
    expect(screenOf('a\x1b[40Gb')).toEqual(['a  b'])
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
      within(making, 20, 'making the box to sign in to durable in (gvisor)', (box) => {
        late.push(box)
      }),
    ).rejects.toThrow('making the box to sign in to durable in (gvisor) took longer than 0s')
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
