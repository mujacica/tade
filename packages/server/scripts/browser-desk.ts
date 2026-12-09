import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
// device's code approved at `/link`, one act pressed at `/prove`, and that
// device revoked under Devices.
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
  const port = await freePort()
  // `localhost`, not `127.0.0.1`: a passkey's relying party is a domain, and a browser refuses an address.
  const origin = `http://localhost:${port}`
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port, host: '127.0.0.1', origin },
  })
  const errors: string[] = []
  try {
    const context = await made.newContext({})
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    const devtools = await context.newCDPSession(page)
    await devtools.send('WebAuthn.enable')
    await devtools.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    })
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

    note(
      'no page errors',
      errors.length === 0,
      errors.length === 0 ? 'nothing thrown in the page' : errors.join(' · '),
    )
  } finally {
    await made.close().catch(() => {})
    await server.close().catch(() => {})
    await rm(home, { recursive: true, force: true })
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
