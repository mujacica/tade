import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, declarationProblems, installWith, type LaneId } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  listeningPorts,
  newPortsHeld,
  PORTS_MS,
  PORTS_PROGRAMS,
  parseListening,
  parseProcNet,
  portsByLane,
  portsFor,
  processesOf,
  SOCKETS_MS,
} from '../src/ports.ts'
import { PS_PROGRAM, type Ran } from '../src/processes.ts'
import { collectStatus } from '../src/status.ts'

describe('reading ps and lsof', () => {
  it('reads every address shape lsof gives, and skips what is not one', () => {
    const out = [
      'p100',
      'f5',
      'n*:3000',
      'f6',
      'n127.0.0.1:5173',
      'p200',
      'n[::1]:8080',
      'n[::1]:8080',
      'nnonsense',
      'px',
      'n*:9',
    ]
    expect(parseListening(out.join('\n'))).toEqual(
      new Map([
        [100, [3000, 5173]],
        [200, [8080]],
      ]),
    )
  })

  it('reads the sockets in LISTEN out of /proc/net/tcp, by inode, and nothing else', () => {
    const table = [
      '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
      '   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1001        0 4242 1 0000000000000000 100 0 0 10 0',
      '   1: 0100007F:A1B2 0100007F:0BB8 01 00000000:00000000 00:00000000 00000000  1001        0 4343 1 0000000000000000 20 4 30 10 -1',
      '   2: 00000000:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 0 1 0000000000000000 100 0 0 10 0',
      'not a socket',
    ]
    expect(parseProcNet(table.join('\n'))).toEqual(new Map([['4242', 3000]]))
  })
})

describe('whose a port is', () => {
  // 10 is a lane; 11 is in its group; 12 is its child in a group of its own,
  // and 13 that child's; 20 is somebody else's, and 21 was 10's until it
  // detached all the way to init.
  const rows = [
    { pid: 10, ppid: 1, pgid: 10 },
    { pid: 11, ppid: 10, pgid: 10 },
    { pid: 12, ppid: 10, pgid: 12 },
    { pid: 13, ppid: 12, pgid: 12 },
    { pid: 20, ppid: 1, pgid: 20 },
    { pid: 21, ppid: 1, pgid: 21 },
  ]

  it('is the lane’s group and everything descended from it', () => {
    expect([...processesOf(10, rows)].sort()).toEqual([10, 11, 12, 13])
  })

  it('puts each port on the lane it belongs to, sorted, and claims nobody’s for anybody', () => {
    const listening = new Map([
      [13, [5173]],
      [11, [3000]],
      [20, [8080]],
      [21, [4000]],
    ])
    expect(portsByLane([10, 20], rows, listening)).toEqual(
      new Map([
        [10, [3000, 5173]],
        [20, [8080]],
      ]),
    )
  })
})

describe('listeningPorts', () => {
  const ran = (over: Partial<Ran>): Ran => ({
    stdout: '',
    stderr: '',
    exitCode: 0,
    timedOut: false,
    ...over,
  })

  it('reads lsof finding nothing as nothing listening, not as a failure', async () => {
    const looked = await listeningPorts([10], {
      run: async (command) =>
        command === 'ps' ? ran({ stdout: '10 1 10 0 0.0 sh\n' }) : ran({ exitCode: 1 }),
    })
    expect(looked).toEqual({ ports: new Map([[10, []]]), warnings: [] })
  })

  it('never answers an empty list for a look that could not be made', async () => {
    const looked = await listeningPorts([10], {
      run: async (command) =>
        command === 'ps'
          ? ran({ stdout: '10 1 10 0 0.0 sh\n' })
          : ran({ exitCode: undefined, code: 'ENOENT' }),
    })
    expect(looked.ports).toBeNull()
    expect(looked.warnings).toEqual([
      'listening ports could not be looked at: there is no lsof on this machine',
    ])
  })

  it('declares the lsof and ps it runs, so a box without one is told how to get it', async () => {
    const commands: string[] = []
    await listeningPorts([10], {
      run: async (command) => {
        commands.push(command)
        return command === 'ps' ? ran({ stdout: '10 1 10 0 0.0 sh\n' }) : ran({ exitCode: 1 })
      },
    })
    // Everything the look ran is declared, and nothing it did not.
    expect(new Set(commands)).toEqual(new Set(PORTS_PROGRAMS.map((program) => program.command)))
    // The ps agent detection declares, with this look's own reason beside it.
    const ps = PORTS_PROGRAMS.find((program) => program.command === 'ps')
    expect(ps).toMatchObject({ optional: true, install: PS_PROGRAM.install })
    expect(ps?.why).not.toBe(PS_PROGRAM.why)
    const [lsof] = PORTS_PROGRAMS
    expect(lsof).toMatchObject({ command: 'lsof', optional: true })
    expect(declarationProblems(PORTS_PROGRAMS)).toEqual([])
    expect(installWith(lsof?.install, { platform: 'linux', managers: ['apt-get'] })).toEqual({
      command: 'sudo apt-get update && sudo apt-get install -y lsof',
    })
    expect(
      installWith(lsof?.install, { platform: 'linux', managers: ['dnf'], root: true }),
    ).toEqual({ command: 'dnf install -y lsof' })
    // Never a Linux line said to a Mac, which has its own.
    expect(installWith(lsof?.install, { platform: 'darwin', managers: ['brew'] })).toEqual({
      cannot: 'macOS ships with it',
    })
  })

  it('looks at nothing when there are no lanes', async () => {
    const looked = await listeningPorts([], {
      run: async () => {
        throw new Error('should not be asked')
      },
    })
    expect(looked).toEqual({ ports: new Map(), warnings: [] })
  })

  it('looks again only once the last look is old, or a lane it was not asked about is there', async () => {
    let looks = 0
    const run = async (command: string) => {
      if (command === 'lsof') looks++
      return command === 'ps'
        ? ran({ stdout: '10 1 10 0 0.0 sh\n20 1 20 0 0.0 sh\n' })
        : ran({ stdout: `p10\nn*:${3000 + looks}\n` })
    }
    const held = newPortsHeld()
    const at = async (now: number, lanes = [10], lane = 10) =>
      (await portsFor(lanes, now, held, { run })).ports?.get(lane)
    expect(await at(0)).toEqual([3001])
    expect(await at(PORTS_MS - 1)).toEqual([3001])
    expect(looks).toBe(1)
    expect(await at(PORTS_MS)).toEqual([3002])
    expect(await at(PORTS_MS + 1, [10, 20])).toEqual([3003])
    // A lane gone is not a reason to look: what is left was in the last look.
    expect(await at(PORTS_MS + 2, [20], 20)).toEqual([])
    expect(looks).toBe(3)
    // Nobody holding a look looks every time.
    await portsFor([10], 0, undefined, { run })
    await portsFor([10], 0, undefined, { run })
    expect(looks).toBe(5)
  })

  it('holds a look that could not be made as well, rather than failing twice a beat', async () => {
    let looks = 0
    const run = async (command: string) => {
      if (command === 'lsof') looks++
      return command === 'ps'
        ? ran({ stdout: '10 1 10 0 0.0 sh\n' })
        : ran({ exitCode: undefined, code: 'ENOENT' })
    }
    const held = newPortsHeld()
    await portsFor([10], 0, held, { run })
    const again = await portsFor([10], 1, held, { run })
    expect(looks).toBe(1)
    expect(again.ports).toBeNull()
    expect(again.warnings).toHaveLength(1)
  })
})

describe('listening ports, out of a /proc', () => {
  const NOW = Date.parse('2026-12-04T12:00:00Z')
  const HEADER =
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode'
  const listen = (port: number, inode: number) =>
    `   0: 0100007F:${port.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1001        0 ${inode} 1`

  /** A /proc with the tables, and processes holding sockets by descriptor. */
  function fake() {
    const root = tmp('tade-proc-')
    mkdirSync(join(root, 'net'))
    const tables = (...lines: string[]) =>
      writeFileSync(join(root, 'net', 'tcp'), [HEADER, ...lines].join('\n'))
    const holds = (pid: number, inode: number) => {
      mkdirSync(join(root, String(pid), 'fd'), { recursive: true })
      symlinkSync(`socket:[${inode}]`, join(root, String(pid), 'fd', String(inode)))
    }
    return { root, tables, holds }
  }
  const sampledOf = (rows: Array<[number, number]>) => ({
    table: {
      at: NOW,
      rows: rows.map(([pid, ppid]) => ({ pid, ppid, pgid: pid, rss: 0, cpu: 0, command: '' })),
      followed: new Set(rows.map(([pid]) => pid)),
    },
  })

  it('puts a socket on the lane whose process holds it, and none on a lane that holds none', async () => {
    const proc = fake()
    proc.tables(listen(3000, 501), listen(22, 502))
    proc.holds(11, 501)
    const looked = await listeningPorts([10, 20], {
      proc: proc.root,
      sampled: sampledOf([
        [10, 1],
        [11, 10],
        [20, 1],
      ]),
    })
    expect(looked).toEqual({
      ports: new Map([
        [10, [3000]],
        [20, []],
      ]),
      warnings: [],
    })
  })

  it('reads the tables again only once a lane has a new process, or a minute on', async () => {
    const proc = fake()
    proc.tables(listen(3000, 501))
    proc.holds(11, 501)
    const held = newPortsHeld()
    const at = async (now: number, rows: Array<[number, number]>) =>
      (await portsFor([10], now, held, { proc: proc.root, sampled: sampledOf(rows) })).ports?.get(
        10,
      )
    const lane: Array<[number, number]> = [
      [10, 1],
      [11, 10],
    ]
    expect(await at(NOW, lane)).toEqual([3000])
    // A new server, on a process the lane already had: not seen until a minute on.
    proc.tables(listen(3000, 501), listen(4000, 503))
    proc.holds(11, 503)
    expect(await at(NOW + PORTS_MS, lane)).toEqual([3000])
    expect(await at(NOW + SOCKETS_MS, lane)).toEqual([3000, 4000])
    // One on a new process is seen at the next look.
    proc.tables(listen(3000, 501), listen(4000, 503), listen(5000, 504))
    proc.holds(12, 504)
    expect(await at(NOW + SOCKETS_MS + PORTS_MS, [...lane, [12, 10]])).toEqual([3000, 4000, 5000])
  })

  it('says tables that will not read rather than answering that nothing listens', async () => {
    const looked = await listeningPorts([10], {
      proc: tmp('tade-proc-'),
      sampled: sampledOf([[10, 1]]),
    })
    expect(looked.ports).toBeNull()
    expect(looked.warnings[0]).toMatch(
      /^listening ports could not be looked at: .*net\/tcp could not be read$/,
    )
  })
})

// Against the machine: a lane that is a shell, whose child listens.
const hasLsof = spawnSync('lsof', ['-v']).error === undefined

// On Linux the look reads /proc, and needs no lsof.
describe.skipIf(!hasLsof && process.platform !== 'linux')('listeningPorts, on this machine', () => {
  let lane: ChildProcess | null = null
  afterEach(() => {
    if (lane?.pid) process.kill(-lane.pid, 'SIGKILL')
    lane = null
  })

  /** A lane that is a shell, whose child listens on a port it picks; and that port. */
  async function listening(): Promise<{ pid: number; port: number }> {
    const server = `require('node:net').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port) })`
    lane = spawn('/bin/sh', ['-c', `"${process.execPath}" -e "${server}"; :`], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const port = await new Promise<number>((done) =>
      lane!.stdout!.once('data', (b: Buffer) => done(Number(b.toString().trim()))),
    )
    return { pid: lane.pid!, port }
  }

  it('finds the port a lane’s child is listening on', async () => {
    const { pid, port } = await listening()
    const looked = await listeningPorts([pid])
    expect(looked.warnings).toEqual([])
    expect(looked.ports?.get(pid)).toEqual([port])
  })

  it('puts it on the task’s lane in a look that asked, and nowhere in one that did not', async () => {
    const { pid, port } = await listening()
    const r = mkrepo()
    r.addTask('web', { project: 'app' })
    const record = {
      id: 'app/web/agent' as LaneId,
      kind: 'agent' as const,
      alive: true,
      pid,
      lastOutputAt: null,
      attach: '',
    }
    const look = (ports: boolean) =>
      collectStatus({
        config: ConfigSchema.parse({ projects: { app: { root: r.root } } }),
        now: Date.now(),
        home: tmp('tade-home-'),
        tadeHome: r.home,
        pr: false,
        ports,
        processes: async () => ({
          processes: [],
          servers: { looked: true, alive: 0 },
          warnings: [],
        }),
        liveness: {
          lanes: async () => [],
          records: async (task) => (task === 'app/web' ? [record] : []),
        },
      })
    const asked = await look(true)
    expect(asked.projects[0]?.tasks[0]?.lanes[0]?.ports).toEqual([port])
    const not = await look(false)
    expect(not.projects[0]?.tasks[0]?.lanes[0]?.ports).toBeUndefined()
    // The record the look was handed is not written on.
    expect(record).not.toHaveProperty('ports')
  })
})
