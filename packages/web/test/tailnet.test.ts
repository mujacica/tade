import type { RunResult } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { type Asking, type Guarding, originOf, proven } from '../src/guard.ts'
import { httpsName } from '../src/passkeys.ts'
import { surfaceOf, thisMachine, type WebConfig } from '../src/surface.ts'
import {
  MAC_APP_CLI,
  mappingOf,
  servedTo,
  TAILNET_MS,
  type TailnetDeps,
  tailnetFor,
} from '../src/tailnet.ts'
import { pairingUrl } from '../src/tickets.ts'

// The away view's https off this machine where Tailscale is on it: found, served
// at 443 in front of the loopback listener, and a remote door like any other.

const NAME = 'studio.yak-bebop.ts.net'

const WEB: WebConfig = {
  enabled: true,
  bind: 'loopback',
  port: 7654,
  trusted_hosts: [],
  public: '',
  network: true,
  passkey_hours: 12,
  acting: true,
  orchestrator: true,
  install: true,
  offline: true,
  push: true,
  push_details: true,
}

const RUNNING = {
  BackendState: 'Running',
  Self: { DNSName: `${NAME}.` },
  CertDomains: [NAME],
}

const OURS = { Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: servedTo(7654) } } } } }

type Said = Partial<RunResult>

/** A machine whose `tailscale` answers by its arguments, and what it was asked. */
function machine(answers: Record<string, Said | null>, platform: NodeJS.Platform = 'linux') {
  const asked: { command: string; args: string }[] = []
  const deps: TailnetDeps = {
    platform,
    run: async (command, args, options) => {
      expect(options.timeoutMs).toBe(TAILNET_MS)
      const key = `${command} ${args.join(' ')}`
      asked.push({ command, args: args.join(' ') })
      const said = answers[key] ?? answers[args.join(' ')]
      if (said === undefined || said === null) {
        return { code: 127, stdout: '', stderr: '', timedOut: false, missing: true }
      }
      return { code: 0, stdout: '', stderr: '', timedOut: false, missing: false, ...said }
    },
  }
  return { deps, asked }
}

const json = (value: unknown): Said => ({ stdout: JSON.stringify(value) })

describe('tailnetFor', () => {
  it('serves the away view at the tailnet’s name on 443 where nothing serves it yet', async () => {
    const box = machine({
      version: { stdout: '1.80.0' },
      'status --json': json(RUNNING),
      'serve status --json': json({}),
      [`serve --bg --yes --https=443 ${servedTo(7654)}`]: {},
    })
    expect(await tailnetFor(7654, true, box.deps)).toEqual({ name: NAME })
    expect(box.asked.at(-1)?.args).toBe('serve --bg --yes --https=443 http://127.0.0.1:7654')
  })

  it('uses a mapping that is already this listener’s, and serves nothing again', async () => {
    const box = machine({
      version: {},
      'status --json': json(RUNNING),
      'serve status --json': json(OURS),
    })
    expect(await tailnetFor(7654, true, box.deps)).toEqual({ name: NAME })
    expect(box.asked.map((one) => one.args)).not.toContain(
      'serve --bg --yes --https=443 http://127.0.0.1:7654',
    )
  })

  it('only looks where it is told not to serve', async () => {
    const box = machine({
      version: {},
      'status --json': json(RUNNING),
      'serve status --json': json({}),
    })
    const found = await tailnetFor(7654, false, box.deps)
    expect(found.name).toBeNull()
    expect(box.asked.some((one) => one.args.startsWith('serve --bg'))).toBe(false)
  })

  it('leaves somebody else’s 443 as it is, and says so', async () => {
    const elsewhere = {
      Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } },
    }
    const box = machine({
      version: {},
      'status --json': json(RUNNING),
      'serve status --json': json(elsewhere),
    })
    const found = await tailnetFor(7654, true, box.deps)
    expect(found).toEqual({
      name: null,
      why: expect.stringContaining('already serves something else'),
    })
    expect(box.asked.some((one) => one.args.startsWith('serve --bg'))).toBe(false)
  })

  it('says why not: not installed, not signed in, no certificates, a command that failed', async () => {
    expect((await tailnetFor(7654, true, machine({}).deps)).name).toBeNull()
    const stopped = machine({ version: {}, 'status --json': json({ BackendState: 'NeedsLogin' }) })
    expect(await tailnetFor(7654, true, stopped.deps)).toEqual({
      name: null,
      why: expect.stringContaining('not signed in'),
    })
    const noCerts = machine({ version: {}, 'status --json': json({ ...RUNNING, CertDomains: [] }) })
    expect(await tailnetFor(7654, true, noCerts.deps)).toEqual({
      name: null,
      why: expect.stringContaining('HTTPS certificates are off'),
    })
    const refused = machine({
      version: {},
      'status --json': json(RUNNING),
      'serve status --json': json({}),
      [`serve --bg --yes --https=443 ${servedTo(7654)}`]: {
        code: 1,
        stderr: 'Access denied: serve config denied\nmore',
      },
    })
    expect(await tailnetFor(7654, true, refused.deps)).toEqual({
      name: null,
      why: 'tailscale serve could not: Access denied: serve config denied',
    })
    const garbled = machine({ version: {}, 'status --json': { stdout: 'not json' } })
    expect((await tailnetFor(7654, true, garbled.deps)).name).toBeNull()
  })

  it('finds the Mac app’s own command where `tailscale` is not on the PATH', async () => {
    const mac = machine(
      {
        [`${MAC_APP_CLI} version`]: {},
        [`${MAC_APP_CLI} status --json`]: json(RUNNING),
        [`${MAC_APP_CLI} serve status --json`]: json(OURS),
      },
      'darwin',
    )
    expect(await tailnetFor(7654, true, mac.deps)).toEqual({ name: NAME })
  })
})

describe('mappingOf', () => {
  it('is ours only for one plain proxy to this listener, never funnelled', () => {
    expect(mappingOf(OURS, NAME, 7654)).toBe('ours')
    expect(mappingOf({}, NAME, 7654)).toBe('none')
    expect(mappingOf(OURS, NAME, 7000)).toBe('foreign')
    expect(mappingOf({ ...OURS, AllowFunnel: { [`${NAME}:443`]: true } }, NAME, 7654)).toBe(
      'foreign',
    )
    expect(mappingOf({ TCP: { '443': {} } }, NAME, 7654)).toBe('foreign')
    const two = {
      Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: servedTo(7654) }, '/x': {} } } },
    }
    expect(mappingOf(two, NAME, 7654)).toBe('foreign')
  })
})

describe('the tailnet’s name on the surface', () => {
  it('is trusted, is where a code goes, and puts the .local door away', () => {
    const surface = surfaceOf(WEB, 'mk7pq3xvfw.local', NAME)
    expect(surface.tailnet).toBe(NAME)
    expect(surface.trustedHosts).toContain(NAME)
    expect(surface.network).toBeNull()
    expect(pairingUrl(surface)).toBe(`https://${NAME}/pair`)
  })

  it('is the phone’s code even when a public name is also configured', () => {
    const surface = surfaceOf({ ...WEB, public: 'tade.example.com' }, 'mk7pq3xvfw.local', NAME)
    expect(pairingUrl(surface)).toBe(`https://${NAME}/pair`)
  })

  it('falls back to the .local door where there is no tailnet name', () => {
    const surface = surfaceOf(WEB, 'mk7pq3xvfw.local', null)
    expect(surface.tailnet).toBeNull()
    expect(surface.network).toEqual({ name: 'mk7pq3xvfw.local', port: 7655 })
    expect(pairingUrl(surface)).toBe('https://mk7pq3xvfw.local:7655/pair')
  })

  it('is nothing while the away view is off or bound to every interface', () => {
    expect(surfaceOf({ ...WEB, enabled: false }, null, NAME).tailnet).toBeNull()
    expect(surfaceOf({ ...WEB, bind: 'lan' }, null, NAME).tailnet).toBeNull()
  })

  it('is a remote door: `tailscale serve` connects from here, and still pairs and logs in like a phone', () => {
    // What a request through `tailscale serve` is: the loopback listener, a
    // loopback peer, plain http on the socket, and the tailnet's name.
    const surface = surfaceOf(WEB, null, NAME)
    const asking: Asking = {
      method: 'GET',
      path: '/',
      host: NAME,
      origin: `https://${NAME}`,
      site: 'same-origin',
      contentType: null,
      token: null,
      cookie: null,
      tls: false,
      from: '127.0.0.1',
      listener: 'loopback',
    }
    const guarding: Guarding = {
      surface,
      bound: ['127.0.0.1', '::1'],
      session: null,
      now: 0,
      own: ['127.0.0.1', '::1'],
    }
    const origin = originOf(asking, NAME, guarding)
    expect(origin.scheme).toBe('https')
    expect(thisMachine(origin)).toBe(false)
    expect(proven(origin, null, surface, 1)).toBe(false)
    expect(httpsName(origin, surface)).toBe(true)
  })
})
