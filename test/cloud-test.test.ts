import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { setupPath } from '../packages/server/src/desk.ts'
import { Server } from '../packages/server/src/server.ts'
import { cloudVmConformance, spec } from '../scripts/cloud-test/conformance.ts'
import { Hetzner } from '../scripts/cloud-test/hetzner.ts'
import { VM_DEFAULTS, VM_PROVIDERS } from '../scripts/cloud-test/providers.ts'
import { cloudTest, type Reach, SERVER_ORIGIN } from '../scripts/cloud-test/run.ts'
import { ScriptedVm } from '../scripts/cloud-test/scripted.ts'
import { INSTALL_STATUS, USER_DATA_MOST, userData } from '../scripts/cloud-test/user-data.ts'
import { LABEL, LEFT_OVER_MS, type Machine } from '../scripts/cloud-test/vm.ts'
import { CLOUD_RUN, cloudTrouble, ROOT } from '../scripts/release/repo.ts'
import { tmp } from './fixtures/mkrepo.ts'

// The short-lived cloud VM install test (design §10.3, §10.6), with nothing
// reached: a cloud in memory, Hetzner's API answered by a fake, and the
// machine's desk a real Tade Server opened here — so the owner's passkey, the
// sign-in and Setup are the server's own code, and only the cloud is pretend.

/** Hetzner Cloud's API as far as the test uses it, in memory. */
function fakeHetzner(opts: { never?: boolean } = {}) {
  const servers = new Map<
    number,
    { id: number; name: string; status: string; created: string; labels: Record<string, string> }
  >()
  const keys = new Map<number, string>()
  const seen: { method: string; path: string; auth: string | null }[] = []
  let next = 100
  const reply = (status: number, body: unknown) =>
    new Response(body === null ? null : JSON.stringify(body), { status })
  const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'
    const path = url.pathname.replace(/^\/v1/, '')
    seen.push({ method, path, auth: new Headers(init?.headers).get('authorization') })
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (method === 'POST' && path === '/ssh_keys') {
      const id = next++
      keys.set(id, body.name)
      return reply(201, { ssh_key: { id } })
    }
    if (method === 'DELETE' && path.startsWith('/ssh_keys/')) {
      keys.delete(Number(path.split('/')[2]))
      return reply(204, null)
    }
    if (method === 'GET' && path === '/ssh_keys') {
      const name = url.searchParams.get('name')
      return reply(200, {
        ssh_keys: [...keys.entries()].filter(([, n]) => n === name).map(([id]) => ({ id })),
      })
    }
    if (method === 'POST' && path === '/servers') {
      if (body.server_type === 'nope')
        return reply(422, { error: { code: 'invalid_input', message: 'no such server type' } })
      const id = next++
      servers.set(id, {
        id,
        name: body.name,
        status: 'initializing',
        created: new Date(0).toISOString(),
        labels: body.labels,
      })
      return reply(201, { server: { ...servers.get(id), public_net: { ipv4: null } } })
    }
    const one = /^\/servers\/(\d+)$/.exec(path)
    if (one) {
      const server = servers.get(Number(one[1]))
      if (!server) return reply(404, { error: { code: 'not_found', message: 'gone' } })
      if (method === 'DELETE') {
        servers.delete(server.id)
        return reply(200, { action: {} })
      }
      if (!opts.never) server.status = 'running'
      return reply(200, { server: { ...server, public_net: { ipv4: { ip: '198.51.100.7' } } } })
    }
    if (method === 'GET' && path === '/servers') {
      expect(url.searchParams.get('label_selector')).toBe(LABEL)
      return reply(200, {
        servers: [...servers.values()].map((s) => ({
          ...s,
          public_net: { ipv4: { ip: '198.51.100.7' } },
        })),
      })
    }
    return reply(404, { error: { code: 'not_found', message: `${method} ${path}` } })
  }
  return { fetcher, servers, keys, seen }
}

const TOKEN = 'hc_not-a-real-token-0123456789'

function hetzner(api: ReturnType<typeof fakeHetzner>, token: string | undefined = TOKEN) {
  let clock = 0
  return new Hetzner({
    token,
    fetch: api.fetcher as typeof fetch,
    sleep: async (ms) => {
      clock += ms
    },
    now: () => clock,
  })
}

cloudVmConformance('scripted', () => new ScriptedVm())
cloudVmConformance('hetzner', () => hetzner(fakeHetzner()))

describe('the providers', () => {
  it('are a registry by name, each with its defaults', () => {
    expect(Object.keys(VM_PROVIDERS).sort()).toEqual(Object.keys(VM_DEFAULTS).sort())
    expect(VM_PROVIDERS.hetzner?.({}).name).toBe('hetzner')
  })
})

describe('Hetzner', () => {
  it('puts the token in one header and never in what it says', async () => {
    const api = fakeHetzner()
    const vm = hetzner(api)
    const bad = vm.create({ ...spec(), size: 'nope' }, 60_000)
    await expect(bad).rejects.toThrow(/422 invalid_input: no such server type/)
    await bad.catch((err: Error) => expect(err.message).not.toContain(TOKEN))
    expect(api.seen.every((one) => one.auth === `Bearer ${TOKEN}`)).toBe(true)
    // The key made for a machine that was refused is taken back.
    expect(api.keys.size).toBe(0)
  })

  it('says HCLOUD_TOKEN is wanted where there is none, and reaches nothing', async () => {
    const api = fakeHetzner()
    await expect(
      new Hetzner({ token: undefined, fetch: api.fetcher as typeof fetch }).lent(),
    ).rejects.toThrow(/HCLOUD_TOKEN is not set/)
    expect(api.seen).toEqual([])
  })

  it('gives back a machine that never came up, with its key, before it throws', async () => {
    const api = fakeHetzner({ never: true })
    await expect(hetzner(api).create(spec(), 10_000)).rejects.toThrow(
      /still initializing after 10 s/,
    )
    expect(api.servers.size).toBe(0)
    expect(api.keys.size).toBe(0)
  })

  it('finds the key of a machine an earlier run left, by its name', async () => {
    const api = fakeHetzner()
    await hetzner(api).create(spec('left'), 60_000)
    const later = hetzner(api)
    const [left] = await later.lent()
    await later.destroy(left as Machine)
    expect(api.servers.size).toBe(0)
    expect(api.keys.size).toBe(0)
  })
})

describe('the user-data', () => {
  const script = readFileSync(join(ROOT, 'scripts', 'server-install.sh'), 'utf8')

  it('carries this checkout’s install script, within what a cloud takes', () => {
    const data = userData(script, { tarball: true })
    expect(data.startsWith('#cloud-config\n')).toBe(true)
    expect(Buffer.byteLength(data)).toBeLessThan(USER_DATA_MOST)
    const packed = /content: (\S+)/.exec(data)?.[1] ?? ''
    expect(gunzipSync(Buffer.from(packed, 'base64')).toString('utf8')).toBe(script)
    expect(data).toContain('--from /root/tade-sh.tgz')
    expect(data).toContain('.done')
    expect(data).toContain(INSTALL_STATUS)
  })

  it('installs a version from npm at once, and only a version', () => {
    const data = userData(script, { version: '0.6.0' })
    expect(data).toContain('--version 0.6.0')
    expect(data).not.toContain('.done')
    expect(() => userData(script, { version: '1; rm -rf /' })).toThrow(/not a version/)
  })

  it('refuses rather than sends more than a cloud takes', () => {
    const noise = Array.from({ length: 40_000 }, (_, i) => `${i * 7919}`).join(' ')
    expect(() => userData(noise, { tarball: true })).toThrow(/past the 32768/)
  })
})

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

/** A machine as the test sees it over ssh, with a real Tade Server as its desk. */
async function machineWith(opts: { exit?: string; status?: string } = {}) {
  const home = tmp('tade-cloud-test-server-')
  const server = await Server.open({
    home,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0, origin: SERVER_ORIGIN },
  })
  running.push(server)
  const ran: string[] = []
  const uploaded: string[] = []
  let closed = false
  const reach: Reach = {
    run: async (command) => {
      ran.push(command)
      if (command === 'true') return { code: 0, out: '' }
      if (command.startsWith('touch ')) return { code: 0, out: '' }
      if (command.startsWith('cat /var/log/tade-install.status'))
        return { code: 0, out: `${opts.exit ?? '0'}\n` }
      if (command.startsWith('tail ')) return { code: 0, out: 'the install’s last words' }
      if (command === 'cat /var/lib/tade-server/setup-url')
        return { code: 0, out: readFileSync(setupPath(home), 'utf8') }
      if (command.includes('tade server status --json'))
        return {
          code: 0,
          out: opts.status ?? JSON.stringify({ running: 4242, nodes: [{ node: 'local' }] }),
        }
      if (command.includes('runsc --version'))
        return { code: 0, out: 'runsc version release-20261130.0\n' }
      return { code: 127, out: `not scripted: ${command}` }
    },
    upload: async (local, remote) => {
      uploaded.push(`${local} -> ${remote}`)
    },
    forward: async () => ({ url: `http://127.0.0.1:${server.port}`, close: async () => {} }),
    close: async () => {
      closed = true
    },
  }
  return { reach, ran, uploaded, closed: () => closed }
}

function base(vm: ScriptedVm, reach: Reach) {
  const said: string[] = []
  return {
    said,
    opts: {
      vm,
      reach: () => reach,
      sshKey: 'ssh-ed25519 AAAA test',
      script: '#!/bin/sh\necho install\n',
      install: { tarball: true } as const,
      tarball: '/tmp/tade-sh-0.6.0.tgz',
      name: 'tade-cloud-test-abc',
      image: 'any',
      size: 'any',
      region: 'any',
      sleep: async () => {},
      say: (line: string) => said.push(line),
    },
  }
}

describe('the cloud install test', () => {
  it('borrows a machine, installs, becomes the owner, reads Setup, and gives it back', async () => {
    const vm = new ScriptedVm()
    const machine = await machineWith()
    const { opts } = base(vm, machine.reach)
    const outcome = await cloudTest(opts)
    expect(outcome.steps.filter((one) => !one.ok)).toEqual([])
    expect(outcome.ok).toBe(true)
    expect(outcome.returned).toBe(true)
    expect(outcome.steps.map((one) => one.step)).toEqual([
      'give back what an earlier run left',
      'borrow a machine',
      'reach it over ssh',
      'hand it the tarball',
      'install with the one line, as cloud-init',
      'read the setup link',
      'its server and node run, and found each other',
      'gVisor is there for its boxes',
      'become its owner, and read Setup',
      'give the machine back',
    ])
    expect(machine.uploaded).toEqual(['/tmp/tade-sh-0.6.0.tgz -> /root/tade-sh.tgz'])
    expect(vm.asked[0]?.userData).toContain('#cloud-config')
    expect(vm.machines.size).toBe(0)
    expect(machine.closed()).toBe(true)
  })

  it('gives the machine back when the install fails, and says the install’s last words', async () => {
    const vm = new ScriptedVm()
    const machine = await machineWith({ exit: '1' })
    const { opts } = base(vm, machine.reach)
    const outcome = await cloudTest(opts)
    expect(outcome.ok).toBe(false)
    const failed = outcome.steps.find((one) => !one.ok)
    expect(failed?.step).toBe('install with the one line, as cloud-init')
    expect(failed?.said).toContain('the install’s last words')
    expect(outcome.steps.at(-1)).toMatchObject({ step: 'give the machine back', ok: true })
    expect(vm.machines.size).toBe(0)
  })

  it('fails where the server holds no node', async () => {
    const vm = new ScriptedVm()
    const machine = await machineWith({ status: JSON.stringify({ running: 1, nodes: [] }) })
    const outcome = await cloudTest(base(vm, machine.reach).opts)
    expect(outcome.ok).toBe(false)
    expect(outcome.steps.find((one) => !one.ok)?.said).toBe('the server holds no node')
    expect(vm.machines.size).toBe(0)
  })

  it('is not green where the cloud lent nothing', async () => {
    const vm = new ScriptedVm({ refuse: 'out of capacity' })
    const machine = await machineWith()
    const outcome = await cloudTest(base(vm, machine.reach).opts)
    expect(outcome.ok).toBe(false)
    expect(outcome.returned).toBe(true)
    expect(outcome.steps.at(-1)).toMatchObject({
      step: 'borrow a machine',
      ok: false,
      said: 'out of capacity',
    })
  })

  it('says to give the machine back by hand where the cloud would not take it, and is not green', async () => {
    const vm = new ScriptedVm({ keep: 'the cloud said 503' })
    const machine = await machineWith()
    const { opts, said } = base(vm, machine.reach)
    const outcome = await cloudTest(opts)
    expect(outcome.ok).toBe(false)
    expect(outcome.returned).toBe(false)
    expect(outcome.steps.at(-1)).toMatchObject({
      step: 'give the machine back',
      ok: false,
      said: 'the cloud said 503',
    })
    expect(said).toContain('  GIVE IT BACK BY HAND: tade-cloud-test-abc (the cloud said 503)')
    expect([...vm.machines.values()].map((one) => one.name)).toEqual(['tade-cloud-test-abc'])
  })

  it('counts the machine as still lent where the cloud cannot say what is lent', async () => {
    const vm = new ScriptedVm({ unlisted: 'the cloud said 500' })
    const machine = await machineWith()
    const { opts, said } = base(vm, machine.reach)
    const outcome = await cloudTest(opts)
    expect(outcome.steps[0]).toMatchObject({
      step: 'give back what an earlier run left',
      ok: false,
    })
    expect(outcome.steps.at(-1)).toMatchObject({ step: 'give the machine back', ok: true })
    expect(said).toContain('  could not list what is lent: the cloud said 500')
    expect(outcome.returned).toBe(false)
    expect(outcome.ok).toBe(false)
  })

  it('gives back what an earlier run left lent, and only what is old enough', async () => {
    const now = 10 * LEFT_OVER_MS
    const old = {
      id: 'old',
      name: 'tade-cloud-test-old',
      address: '203.0.113.9',
      made: now - LEFT_OVER_MS - 1,
    }
    const young = {
      id: 'young',
      name: 'tade-cloud-test-young',
      address: '203.0.113.8',
      made: now - 1000,
    }
    const vm = new ScriptedVm({ lent: [old, young], now: () => now })
    const machine = await machineWith()
    const outcome = await cloudTest({ ...base(vm, machine.reach).opts, now: () => now })
    expect(outcome.steps[0]?.said).toBe('gave back tade-cloud-test-old')
    expect(vm.destroyed[0]).toBe('old')
    expect([...vm.machines.keys()]).toEqual(['young'])
  })
})

describe('the receipt pnpm release reads', () => {
  const head = 'a'.repeat(40)

  it('is wanted, with the command that makes it', () => {
    const trouble = cloudTrouble(join(tmp('tade-cloud-receipt-'), 'nothing.json'), head)
    expect(trouble).toContain('has not been run')
    expect(trouble).toContain(CLOUD_RUN)
  })

  it('names the commit it was green against, and a failed run is no receipt', () => {
    const receipt = join(tmp('tade-cloud-receipt-'), 'cloud.json')
    writeFileSync(receipt, JSON.stringify({ commit: head, ok: true }))
    expect(cloudTrouble(receipt, head)).toBeNull()
    expect(cloudTrouble(receipt, 'b'.repeat(40))).toContain('last passed against aaaaaaaa')
    writeFileSync(receipt, JSON.stringify({ commit: head, ok: false }))
    expect(cloudTrouble(receipt, head)).toContain('last failed')
  })

  it('is gone past only with a reason', () => {
    const ran = spawnSync(process.execPath, ['scripts/release/release.ts', '9.9.9', '--no-cloud'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    expect(ran.status).toBe(2)
    expect(ran.stderr).toContain('--no-cloud says why')
  })
})
