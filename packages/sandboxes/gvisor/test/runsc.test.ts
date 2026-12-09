import { describe, expect, it } from 'vitest'
import {
  cgroupFiles,
  cgroupFor,
  EGRESS_DIR_INSIDE,
  egressInside,
  ociSpec,
  parseList,
  platformFor,
  runFlags,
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

describe('a box’s cgroup', () => {
  const machine = (over: Partial<Parameters<typeof cgroupFor>[0]> = {}) => ({
    self: '0::/system.slice/tade-node.service\n',
    controllers: () => 'cpuset cpu io memory pids',
    writable: () => true,
    procs: () => [42],
    pid: 42,
    ...over,
  })

  it('is under the node’s own, where that is delegated and holds only the node', () => {
    expect(cgroupFor(machine())).toEqual({
      ok: true,
      base: '/sys/fs/cgroup/system.slice/tade-node.service',
    })
  })

  it('is found again from the node’s own leaf, where an earlier provider moved it', () => {
    expect(cgroupFor(machine({ self: '0::/system.slice/tade-node.service/node\n' }))).toEqual({
      ok: true,
      base: '/sys/fs/cgroup/system.slice/tade-node.service',
    })
  })

  it('is refused, with the way out, where a controller is not handed down', () => {
    const answer = cgroupFor(machine({ controllers: () => 'memory pids' }))
    expect(answer).toEqual({
      ok: false,
      why: expect.stringMatching(/not handed cpu.*Delegate=yes/),
    })
  })

  it('is refused where the node cannot write its cgroup', () => {
    expect(cgroupFor(machine({ writable: () => false }))).toMatchObject({
      ok: false,
      why: /not delegated/,
    })
  })

  it('is refused where the node shares its cgroup, which cannot then be split', () => {
    const answer = cgroupFor(machine({ procs: () => [42, 7, 9] }))
    expect(answer).toMatchObject({ ok: false, why: /shares its cgroup with 2 other processes/ })
  })

  it('is refused on a machine with no cgroup v2', () => {
    expect(cgroupFor(machine({ self: '12:memory:/x\n' }))).toMatchObject({
      ok: false,
      why: /no cgroup v2/,
    })
    expect(cgroupFor(machine({ controllers: () => null }))).toMatchObject({
      ok: false,
      why: /cannot be read/,
    })
  })

  it('writes the box’s limits as cgroup v2 files, with no swap past its memory', () => {
    expect(cgroupFiles({ cpus: 2, memoryBytes: 1024, pids: 64 })).toEqual({
      'cpu.max': '200000 100000',
      'memory.max': '1024',
      'memory.swap.max': '0',
      'pids.max': '64',
    })
    expect(cgroupFiles({})).toEqual({})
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
