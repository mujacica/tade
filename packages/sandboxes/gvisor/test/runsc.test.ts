import { describe, expect, it } from 'vitest'
import {
  EGRESS_DIR_INSIDE,
  egressInside,
  ociSpec,
  parseList,
  platformFor,
  runFlags,
  scopedRun,
  scopeOf,
  scopeProperties,
  scopesFor,
  stateOf,
} from '../src/runsc.ts'

describe('the platform', () => {
  it('is KVM only where /dev/kvm can be opened, and systrap everywhere else', () => {
    expect(platformFor('auto', () => true)).toBe('kvm')
    expect(platformFor('auto', () => false)).toBe('systrap')
    // Said is said: a node told systrap stays on it even with KVM there.
    expect(platformFor('systrap', () => true)).toBe('systrap')
    expect(platformFor('kvm', () => false)).toBe('kvm')
  })
})

describe('a box’s scope', () => {
  const machine = (over: Partial<Parameters<typeof scopesFor>[0]> = {}) => ({
    manager: true,
    controllers: 'cpuset cpu io memory pids',
    ...over,
  })

  it('is the user manager’s to give, where it is there and handed cpu, memory and pids', () => {
    expect(scopesFor(machine())).toEqual({ ok: true })
  })

  it('is refused, with the way out, where there is no user manager to ask', () => {
    expect(scopesFor(machine({ manager: false }))).toEqual({
      ok: false,
      why: expect.stringMatching(/no systemd user manager.*tade-node\.service/),
    })
  })

  it('is refused where a controller is not handed to the user manager, or cannot be read', () => {
    expect(scopesFor(machine({ controllers: 'memory pids' }))).toMatchObject({
      ok: false,
      why: /not handed cpu/,
    })
    expect(scopesFor(machine({ controllers: null }))).toMatchObject({
      ok: false,
      why: /cannot be read/,
    })
  })

  // Outside the node's unit, so restarting the node ends none of them.
  it('starts runsc in a scope of its own in the boxes’ slice, its limits its properties', () => {
    expect(
      scopedRun('tade-x-1', { cpus: 2, memoryBytes: 1024, pids: 64 }, ['runsc', 'run']),
    ).toEqual([
      'systemd-run',
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '--slice=tade-boxes',
      '--unit=tade-box-tade-x-1.scope',
      "--description=Tade's box tade-x-1",
      '-p',
      'CPUQuota=200%',
      '-p',
      'MemoryMax=1024',
      '-p',
      'MemorySwapMax=0',
      '-p',
      'TasksMax=64',
      '--',
      'runsc',
      'run',
    ])
    expect(scopeProperties({})).toEqual([])
    expect(scopeOf('a box/with $odd')).toBe('tade-box-a-box-with-odd.scope')
  })
})

describe('the spec a box runs from', () => {
  const spec = ociSpec({
    id: 'box-1',
    image: '/var/lib/tade-server/node/image',
    binds: [{ source: '/usr' }, { source: '/opt/node' }],
    egress: '/run/tade-node/egress/box-1.sock',
    env: { PATH: '/usr/bin', TADE_SANDBOX: 'gvisor' },
  }) as {
    root: { path: string; readonly: boolean }
    mounts: { destination: string; source: string; options?: string[] }[]
    linux: { namespaces: { type: string }[] }
    process: { user: { uid: number }; env: string[] }
  }

  it('has a network namespace of its own, so no interface but loopback', () => {
    expect(spec.linux.namespaces.map((n) => n.type)).toContain('network')
    expect(runFlags({ boxDir: '/b' })).toContain('--network=none')
    expect(runFlags({ boxDir: '/b' }).join(' ')).not.toMatch(/network=host|network=sandbox/)
  })

  it('binds the egress socket alone, as the one way out, and the machine’s programs read-only', () => {
    // The socket's folder, not the socket: runsc's socket mount point is
    // refused under RestrictSUIDSGID, and the folder holds only this box's.
    const egress = spec.mounts.find((m) => m.destination === EGRESS_DIR_INSIDE)
    expect(egress?.source).toBe('/run/tade-node/egress')
    expect(egressInside('/run/tade-node/egress/box-1.sock')).toBe('/run/tade/egress/box-1.sock')
    for (const m of spec.mounts.filter(
      (one) => one.source === '/usr' || one.source === '/opt/node',
    )) {
      expect(m.options).toContain('ro')
    }
    // Nothing else of the machine: no home, no /etc whole, no /var.
    const sources = spec.mounts.map((m) => m.source)
    expect(sources.filter((s) => /^\/(home|etc$|var|root)/.test(s))).toEqual([])
  })

  it('lets a box connect to a socket bound in, and make none', () => {
    expect(runFlags({ boxDir: '/b' })).toContain('--host-uds=open')
  })

  it('keeps the root’s upper layer in the box’s own folder, never beside the shared image', () => {
    expect(runFlags({ boxDir: '/nodes/boxes/box-1' })).toContain(
      '--overlay2=root:dir=/nodes/boxes/box-1',
    )
    expect(spec.root).toEqual({ path: '/var/lib/tade-server/node/image', readonly: false })
  })

  it('runs as root inside, which is the node’s own unprivileged user outside', () => {
    expect(spec.process.user.uid).toBe(0)
    expect(spec.process.env).toContain('TADE_SANDBOX=gvisor')
  })
})

describe('what runsc lists', () => {
  it('reads its JSON, and throws on what is not rather than reading no boxes', () => {
    expect(
      parseList('[{"id":"a","status":"running"},{"id":2},{"id":"b","status":"paused"}]'),
    ).toEqual([
      { id: 'a', status: 'running' },
      { id: 'b', status: 'paused' },
    ])
    expect(parseList('null')).toEqual([])
    expect(() => parseList('not json')).toThrow(/not JSON: not json/)
    expect(() => parseList('{"id":"a"}')).toThrow(/not answer with a list/)
  })

  it('reads a state as one of three', () => {
    expect(stateOf('running')).toBe('running')
    expect(stateOf('paused')).toBe('paused')
    expect(stateOf('created')).toBe('stopped')
    expect(stateOf('stopped')).toBe('stopped')
  })
})
