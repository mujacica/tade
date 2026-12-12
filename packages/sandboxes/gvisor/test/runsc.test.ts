import { describe, expect, it } from 'vitest'
import {
  commandOf,
  EGRESS_DIR_INSIDE,
  egressInside,
  logsOf,
  managerCgroupOf,
  ociSpec,
  parseList,
  platformFor,
  runFlags,
  scopedRun,
  scopeOf,
  scopeProperties,
  scopesFor,
  stateOf,
  whyFromLogs,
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

  // A Tade Server's manager is moved out of user.slice by its install
  // (`Slice=tade-server.slice`): read where it is, never where it usually is.
  it('reads the user manager’s cgroup off this process, wherever the manager was put', () => {
    expect(
      managerCgroupOf(
        '0::/tade.slice/tade-server.slice/user@995.service/app.slice/tade-node.service\n',
        995,
      ),
    ).toBe('/tade.slice/tade-server.slice/user@995.service')
    expect(
      managerCgroupOf(
        '12:pids:/user.slice\n1:name=systemd:/user.slice/user-1000.slice/user@1000.service/app.slice/tade-node.service\n',
        1000,
      ),
    ).toBe('/user.slice/user-1000.slice/user@1000.service')
    // Outside it — a login, another user's manager, nothing to read — its default place.
    for (const outside of [
      '0::/user.slice/user-1000.slice/session-3.scope\n',
      '0::/user.slice/user-1001.slice/user@1001.service/app.slice/x.service\n',
      '',
    ]) {
      expect(managerCgroupOf(outside, 1000)).toBe('/user.slice/user-1000.slice/user@1000.service')
    }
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

describe('runsc’s own logs', () => {
  it('are kept in the box’s own folder, a file per command, so they go with it', () => {
    expect(runFlags({ boxDir: '/nodes/boxes/box-1' })).toContain(
      '--debug-log=/nodes/boxes/box-1/runsc/',
    )
    expect(logsOf('/nodes/boxes/box-1')).toBe('/nodes/boxes/box-1/runsc')
    // Info level: never every RPC.
    expect(runFlags({ boxDir: '/b' })).not.toContain('--debug')
    expect(commandOf('runsc.log.20261209-170840.838785.gofer.txt')).toBe('gofer')
    expect(commandOf('runsc.log.20261209-170840.838785.boot.txt')).toBe('boot')
    expect(commandOf('config.json')).toBeNull()
  })

  // What runsc 20261130.0 wrote when a box was shown a folder that was not
  // there: its own error names only SetNetworkArgs, the first call to find
  // the sandbox gone.
  const logs = [
    {
      command: 'run',
      text: [
        'I1209 17:08:40.842200  2951525 container.go:2099] Gofer started, PID: 2951535',
        'W1209 17:08:40.845395  2951525 urpc.go:385] urpc: RPC call for method goferToHostRPC.OpenMount failed: open /gone: no such file or directory',
        'W1209 17:08:40.852312  2951525 util.go:107] FATAL ERROR: running container: starting container: setting up network: creating default loopback interface: creating loopback link and routes: urpc method "containerManager.SetNetworkArgs" failed: connection reset by peer: the sandbox exited before the container started (see the sandbox logs)',
      ].join('\n'),
    },
    {
      command: 'boot',
      text: 'W1209 17:08:40.851148       1 util.go:107] FATAL ERROR: Error reading mounts file: error unmarshaling mounts: unexpected end of JSON input\nJSON bytes:\n',
    },
    {
      command: 'gofer',
      text: [
        'I1209 17:08:40.845093       1 gofer_mount.go:455] Mounting src: "/gone", dst: "/proc/fs/root/gone", flags: 0x5001, idMapped: false',
        'W1209 17:08:40.845462       1 util.go:107] FATAL ERROR: Error setting up root FS: setting up mounts: opening /gone: no such file or directory',
        'Error setting up root FS: setting up mounts: opening /gone: no such file or directory',
      ].join('\n'),
    },
  ]

  it('say why a box did not start: the gofer’s and the sentry’s fatal errors first, then a call that failed', () => {
    expect(whyFromLogs(logs)).toEqual([
      'gofer: Error setting up root FS: setting up mounts: opening /gone: no such file or directory',
      'boot: Error reading mounts file: error unmarshaling mounts: unexpected end of JSON input',
      'run: RPC call for method goferToHostRPC.OpenMount failed: open /gone: no such file or directory',
    ])
  })

  it('leave out what runsc already said, and say nothing where nothing failed', () => {
    expect(whyFromLogs(logs).join('\n')).not.toContain('SetNetworkArgs')
    expect(whyFromLogs([{ command: 'gofer', text: logs[2]?.text.split('\n')[0] ?? '' }])).toEqual(
      [],
    )
    expect(whyFromLogs(logs, 1)).toHaveLength(1)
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
