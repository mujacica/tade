import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer as createHttp } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Forge } from '@tade/forges-core'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import { exitFor, type Finding, said, worstOf } from '../../web/test/browser-plan.ts'
import { setupPath } from '../src/desk.ts'
import { Server } from '../src/server.ts'

// Tade Server's desk (`src/desk/desk.js`), in a real browser, end to end: the
// owner's passkey made at `/setup`, this browser signed in with it — its own
// device key made by WebCrypto and kept in IndexedDB — the desk again after a
// reload with nothing asked, something said and read back over `tade/1`, a
// device's code approved at `/link`, one act pressed at `/prove`, that
// device revoked under Devices, and the Setup tab: its steps read, Jev,
// Sentry and a model key each kept with the passkey pressed once for that
// write, a key the provider refused said and not kept, and a GitHub App made
// through GitHub's two return pages (`/setup/github/made`, then
// `/setup/github/installed`), a return that comes twice refused.
//
// GitHub and the model provider are stand-ins answering as their documented
// shapes do — a local server that sends the browser back as the manifest flow
// does, and a fetch that takes one key — so no real app, account or key.
//
// `test/link.test.ts` holds the server's HTTP ceremonies with a soft
// authenticator and checks the page is served; what only a browser answers —
// `navigator.credentials`, IndexedDB, a non-extractable key signing a session,
// the page's own wiring of all of it — is asked here. The passkey is Chromium's
// virtual authenticator (DevTools' `WebAuthn` domain), so nobody presses anything.
//
// Like every browser check here it is run by hand, never in CI, and says
// `unrun` with the reason, exiting 2, where there is no browser:
//
//   TADE_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs \
//   TADE_BROWSER=/path/to/chrome node packages/server/scripts/browser-desk.ts

const PLAYWRIGHT = process.env.TADE_PLAYWRIGHT ?? 'playwright'
const WAIT = 10_000

// The browser's own shapes, as far as this uses them.
interface Page {
  goto(url: string): Promise<unknown>
  reload(): Promise<unknown>
  click(selector: string): Promise<void>
  selectOption(selector: string, value: string): Promise<unknown>
  fill(selector: string, value: string): Promise<void>
  waitForSelector(selector: string, opts?: object): Promise<unknown>
  textContent(selector: string): Promise<string | null>
  keyboard: { press(key: string): Promise<void> }
  on(event: 'pageerror', hear: (error: Error) => void): void
}
interface Context {
  newPage(): Promise<Page>
  newCDPSession(page: Page): Promise<{ send(method: string, params?: object): Promise<unknown> }>
}
interface Engine {
  newContext(opts: object): Promise<Context>
  close(): Promise<void>
}

const findings: Finding[] = []
const note = (check: string, ok: boolean, what: string) =>
  findings.push({ check, where: 'server desk', verdict: ok ? 'pass' : 'fail', said: what })

/** Each step in turn: a step that fails is said, and the steps after it are unrun, not passed. */
async function step(check: string, does: () => Promise<string>): Promise<boolean> {
  if (findings.some((one) => one.verdict !== 'pass')) {
    findings.push({
      check,
      where: 'server desk',
      verdict: 'unrun',
      said: 'a step before it failed',
    })
    return false
  }
  try {
    note(check, true, await does())
    return true
  } catch (problem) {
    note(check, false, said(problem))
    return false
  }
}

async function engine(): Promise<Engine | null> {
  try {
    const loaded = (await import(PLAYWRIGHT)) as {
      chromium: { launch(opts: object): Promise<Engine> }
    }
    const path = process.env.TADE_BROWSER
    return await loaded.chromium.launch({
      headless: true,
      chromiumSandbox: false,
      ...(path === undefined ? {} : { executablePath: path }),
    })
  } catch (problem) {
    findings.push({ check: 'browser', where: '—', verdict: 'unrun', said: said(problem) })
    return null
  }
}

/**
 * GitHub's App manifest flow as the browser meets it: the form is posted to
 * it, and it sends the browser back to the manifest's `redirect_url` with a
 * code and the word it was given; installing sends it to the `setup_url`. The
 * forge on the server's side exchanges that one code, once, for a fake App.
 */
async function githubStandIn() {
  const port = await freePort()
  const at = `http://127.0.0.1:${port}`
  let installed = ''
  /** Where it last sent the browser back to, code and word included. */
  let sentBack = ''
  const codes = new Set(['code-1'])
  const http = createHttp((req, res) => {
    const url = new URL(req.url ?? '/', at)
    let body = ''
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString()
    })
    req.on('end', () => {
      if (req.method === 'POST' && url.pathname === '/settings/apps/new') {
        const manifest = JSON.parse(new URLSearchParams(body).get('manifest') ?? '{}') as {
          redirect_url?: string
        }
        const back = new URL(manifest.redirect_url ?? '')
        back.searchParams.set('code', 'code-1')
        back.searchParams.set('state', url.searchParams.get('state') ?? '')
        sentBack = String(back)
        res.writeHead(302, { location: String(back) }).end()
        return
      }
      if (url.pathname === '/apps/tade-next/installations/new' && installed !== '') {
        res
          .writeHead(302, { location: `${installed}?installation_id=1&setup_action=install` })
          .end()
        return
      }
      res.writeHead(404).end()
    })
  })
  await new Promise<void>((resolve) => http.listen(port, '127.0.0.1', resolve))
  const forge = {
    capabilities: { apps: true },
    appForm(want: { state: string; made: string; installed: string; name: string }) {
      installed = want.installed
      return {
        url: `${at}/settings/apps/new?state=${want.state}`,
        fields: { manifest: JSON.stringify({ name: want.name, redirect_url: want.made }) },
        asks: [{ what: 'Contents: read', why: 'to read your code' }],
        events: [],
      }
    },
    async appMade(code: string) {
      if (!codes.delete(code))
        throw Object.assign(new Error('the stand-in GitHub does not know that code'), {
          trouble: 'missing',
        })
      return {
        id: '4242',
        slug: 'tade-next',
        name: 'Tade (next)',
        owner: 'someone',
        url: `${at}/apps/tade-next`,
        key: '-----BEGIN RSA PRIVATE KEY-----\nFAKE\n-----END RSA PRIVATE KEY-----\n',
        hookSecret: 'FAKE-hook-secret',
      }
    },
    appInstallUrl: (slug: string, state: string) =>
      `${at}/apps/${slug}/installations/new?state=${state}`,
  }
  return {
    forge: forge as unknown as Forge,
    sentBack: () => sentBack,
    close: () => new Promise<void>((resolve) => http.close(() => resolve())),
  }
}

/** A model provider that takes a key ending in GOOD and refuses every other. */
const providerStandIn = (async (_input: string | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers)
  const key = headers.get('x-api-key') ?? headers.get('authorization')?.replace(/^Bearer /, '')
  return new Response('{}', { status: key?.endsWith('GOOD') ? 200 : 401 })
}) as typeof fetch

/** A port nobody holds, so the server's origin can be said before it listens. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => resolve(port))
    })
  })
}

async function main(): Promise<void> {
  const made = await engine()
  if (!made) return
  const home = await mkdtemp(join(tmpdir(), 'tade-server-desk-'))
  const nodeHome = await mkdtemp(join(tmpdir(), 'tade-server-desk-node-'))
  const github = await githubStandIn()
  const port = await freePort()
  // `localhost`, not `127.0.0.1`: a passkey's relying party is a domain, and a browser refuses an address.
  const origin = `http://localhost:${port}`
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: {
      port,
      host: '127.0.0.1',
      origin,
      setup: { nodeHome, forge: () => github.forge, fetch: providerStandIn },
    },
  })
  const errors: string[] = []
  try {
    const context = await made.newContext({})
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    const devtools = await context.newCDPSession(page)
    await devtools.send('WebAuthn.enable')
    const { authenticatorId } = (await devtools.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })) as { authenticatorId: string }
    /** How many times the passkey has signed: one more for every press. */
    const presses = async () => {
      const held = (await devtools.send('WebAuthn.getCredentials', { authenticatorId })) as {
        credentials: Array<{ signCount: number }>
      }
      return held.credentials.reduce((sum, one) => sum + one.signCount, 0)
    }
    const shows = (text: string) => page.waitForSelector(`text=${text}`, { timeout: WAIT })
    const linked = () =>
      page.waitForSelector('#state.is-open', { timeout: WAIT }).then(() => 'linked')

    await step('setup', async () => {
      await page.goto((await readFile(setupPath(home), 'utf8')).trim())
      await page.click('button.primary')
      await shows('Your passkey is made')
      return 'the owner’s passkey made with the setup link'
    })

    await step('sign in', async () => {
      await page.goto(`${origin}/`)
      await page.click('text=Sign in with my passkey')
      await linked()
      await shows('Your Tade')
      return 'signed in with the passkey; this browser’s key kept and its stream open'
    })

    await step('comes back', async () => {
      await page.reload()
      await linked()
      const asked = await page.textContent('main')
      if (asked?.includes('Sign in with my passkey')) throw new Error('asked to sign in again')
      return 'reloaded and linked again by signing, with nothing asked'
    })

    await step('says', async () => {
      const words = 'hello from the browser harness'
      await page.fill('textarea', words)
      await page.keyboard.press('Enter')
      await page.waitForSelector(`.message:has-text("${words}")`, { timeout: WAIT })
      return 'said and read back in the open conversation'
    })

    const key = makeDeviceKey()
    let device = ''
    await step('links', async () => {
      const given = await askToLink({
        url: origin,
        key: key.publicKey,
        label: 'laptop',
        kind: 'local',
      })
      await page.goto(`${origin}/link#${given.user_code}`)
      await page.waitForSelector('#fingerprint:has-text("laptop (local)")', { timeout: WAIT })
      await page.click('text=Approve with my passkey')
      await shows('laptop is linked')
      const polled = await pollOnce(origin, given.device_code)
      if (!('linked' in polled))
        throw new Error(`the device was not linked: ${JSON.stringify(polled)}`)
      device = polled.linked.device
      return 'a device’s code approved with the passkey, and the device told so'
    })

    await step('proves', async () => {
      const client = new LinkClient({
        url: origin,
        device,
        sign: (text) => signWith(key.privateKey, text),
      })
      client.connect()
      try {
        await client.ready()
        const body = { project: 'pay', was: 'r1', key: 'browser1', rev: 0, review: 12 }
        const words = 'ship it once the flake is gone'
        const challenge = await client.prove('comment', {
          ...body,
          thread: 't1',
          as: 'a-reviewer',
          words,
        })
        await page.goto(challenge.at)
        await page.waitForSelector(`pre:has-text("${words}")`, { timeout: WAIT })
        await page.click('text=Approve with my passkey')
        await page.waitForSelector('h2:has-text("Approved")', { timeout: WAIT })
        return 'the page said what one act was for, then pressed the passkey for it'
      } finally {
        await client.close()
      }
    })

    await step('revokes', async () => {
      await page.goto(`${origin}/`)
      await linked()
      await page.click('button[data-view="devices"]')
      await page.waitForSelector('td:has-text("laptop")', { timeout: WAIT })
      await page.click('tr:has-text("laptop") >> text=Revoke')
      await page.waitForSelector('tr:has-text("laptop") >> td:has-text("revoked")', {
        timeout: WAIT,
      })
      return 'the device revoked under Devices with the passkey'
    })

    // --- the Setup tab ---

    const config = () => readFile(join(home, 'config.yaml'), 'utf8').catch(() => '')
    const stepDone = (title: string) =>
      page.waitForSelector(`.what:has-text("✓ ${title}")`, { timeout: WAIT })
    /** A step's form opened, filled and kept, and the passkey pressed exactly once for it. */
    async function kept(title: string, fill: () => Promise<void>, press: string, says: string) {
      const before = await presses()
      const section = `section:has(.what:has-text("${title}"))`
      await page.click(`${section} >> summary`)
      await fill()
      await page.click(`${section} >> button:has-text("${press}")`)
      await shows(says)
      const after = await presses()
      if (after !== before + 1)
        throw new Error(`the passkey was pressed ${after - before} times for one write`)
    }

    await step('setup steps', async () => {
      await page.goto(`${origin}/`)
      await linked()
      await page.click('button[data-view="setup"]')
      await stepDone('1. Owner')
      await stepDone('2. Mode')
      const drawn = (await page.textContent('main')) ?? ''
      const titles = ['3. Address', '4. GitHub', '5. Models', '6. Sentry', '7. Jev', '8. Webhooks']
      for (const title of titles)
        if (!drawn.includes(`○ ${title}`)) throw new Error(`${title} is not drawn as left to do`)
      return 'the steps read off the home: the owner’s passkey made, the rest left to do'
    })

    await step('jev', async () => {
      const key = 'FAKE-jev-key-0123456789'
      await kept(
        '7. Jev',
        () => page.fill('input[name="jev.key"]', key),
        'Keep, with your passkey',
        'Kept. It applies the next time the server starts.',
      )
      await stepDone('7. Jev')
      if (!(await config()).includes(key)) throw new Error('the key is not in config.yaml')
      return 'the Jev key kept with one press of the passkey, and the step done'
    })

    await step('webhooks', async () => {
      const secret = 'f'.repeat(64)
      await kept(
        '8. Webhooks',
        () => page.fill('input[name="hooks.sentry"]', secret),
        'Keep, with your passkey',
        'Kept. It applies the next time the server starts.',
      )
      const drawn = (await page.textContent('main')) ?? ''
      // No public name here: the step says so rather than giving a URL nothing can reach.
      if (!drawn.includes('https://<name>/hooks/sentry'))
        throw new Error('the Sentry webhook’s instructions are not drawn')
      if (!(await config()).includes(secret)) throw new Error('the secret is not in config.yaml')
      return 'every webhook said, and Sentry’s secret kept with one press of the passkey'
    })

    await step('sentry', async () => {
      const dsn = 'https://FAKE@sentry.example/1'
      await kept(
        '6. Sentry',
        async () => {
          await page.fill('input[name="sentry.dsn"]', dsn)
          await page.fill('input[name="sentry.org"]', 'acme')
        },
        'Keep, with your passkey',
        'Kept. It applies the next time the server starts.',
      )
      await stepDone('6. Sentry')
      const written = await config()
      if (!written.includes(dsn) || !written.includes('acme'))
        throw new Error('the DSN and the org are not in config.yaml')
      return 'the DSN and the org kept with one press of the passkey, and the step done'
    })

    await step('models', async () => {
      const section = 'section:has(.what:has-text("5. Models"))'
      await kept(
        '5. Models',
        async () => {
          await page.selectOption(`${section} >> select`, 'openrouter')
          await page.fill(`${section} >> input[name="value"]`, 'sk-or-v1-FAKEFAKEFAKEFAKEFAKEBAD0')
        },
        'Try it and keep it',
        'openrouter.ai did not take that key (401)',
      )
      const keys = () => readFile(join(nodeHome, 'keys.env'), 'utf8').catch(() => '')
      if ((await keys()) !== '') throw new Error('a key the provider refused was kept')
      // The form is the one still open after a refusal: nothing was drawn again.
      const before = await presses()
      await page.fill(`${section} >> input[name="value"]`, 'sk-or-v1-FAKEFAKEFAKEFAKEFAKEGOOD')
      await page.click(`${section} >> button:has-text("Try it and keep it")`)
      await shows('Tried and kept: the node uses it on its next call.')
      if ((await presses()) !== before + 1) throw new Error('the passkey was not pressed once')
      await stepDone('5. Models')
      if (!(await keys()).includes('FAKEGOOD')) throw new Error('the key is not in keys.env')
      return 'a refused key said and not kept, then a good one tried and kept, each with its own press'
    })

    await step('github made', async () => {
      const before = await presses()
      const section = 'section:has(.what:has-text("4. GitHub"))'
      await page.click(`${section} >> summary`)
      await page.click(`${section} >> button:has-text("Make a private GitHub App")`)
      await page.waitForSelector('h2:has-text("Tade (next) is made")', { timeout: WAIT })
      if ((await presses()) !== before + 1) throw new Error('the passkey was not pressed once')
      const written = await config()
      if (!written.includes('4242') || !written.includes('tade-next'))
        throw new Error('the App is not in config.yaml')
      return 'GitHub sent the browser back to /setup/github/made, and the App was kept'
    })

    await step('github installed', async () => {
      await page.click('a:has-text("Install it on GitHub")')
      await stepDone('4. GitHub')
      if (!(await page.textContent('main'))?.includes('GitHub App tade-next'))
        throw new Error('the step does not name the App')
      return 'installing sent the browser to /setup/github/installed, and the step is done'
    })

    await step('github again', async () => {
      const back = github.sentBack()
      if (back === '') throw new Error('GitHub never sent the browser back')
      await page.goto(back)
      await shows('The GitHub App was not kept')
      await shows('nothing is being made with that')
      return 'the same return a second time is refused, and says why'
    })

    note(
      'no page errors',
      errors.length === 0,
      errors.length === 0 ? 'nothing thrown in the page' : errors.join(' · '),
    )
  } finally {
    await made.close().catch(() => {})
    await server.close().catch(() => {})
    await github.close().catch(() => {})
    await rm(home, { recursive: true, force: true })
    await rm(nodeHome, { recursive: true, force: true })
  }
}

await main().catch((problem) => note('run', false, said(problem)))
const worst = worstOf(findings)
for (const one of findings)
  console.log(`${one.verdict.toUpperCase().padEnd(5)} ${one.check}: ${one.said}`)
console.log(
  worst === 'pass'
    ? 'PASSED: the server desk did everything it is for in a real browser.'
    : worst === 'fail'
      ? 'FAILED: see above.'
      : 'UNRUN: no browser here, so nothing was asked — this is not a pass.',
)
process.exit(exitFor(worst))
