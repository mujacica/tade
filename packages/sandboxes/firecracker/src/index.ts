import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, existsSync, readFileSync } from 'node:fs'
import {
  access,
  chmod,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn as openPty } from '@lydell/node-pty'
import type { RequiredProgram } from '@tade/core/programs'
import {
  type Availability,
  type BoxProgram,
  baseEnv,
  checkSnapshotId,
  checkSpec,
  collect,
  type ExecOptions,
  type Executed,
  isMissing,
  type ProgramOptions,
  type Sandbox,
  type SandboxCapabilities,
  type SandboxInfo,
  type SandboxLimits,
  type SandboxProvider,
  type SandboxSpec,
  type SandboxTerminal,
  type SnapshotInfo,
  type TerminalOptions,
  Unsupported,
  writeKept,
} from '@tade/sandboxes-core'
import { call, stateOf } from './api.ts'

export { call, stateOf } from './api.ts'

// Firecracker: every box a microVM of its own, on a machine with KVM (design
// §1.4; the phase-0 gVisor spike's decision 3 moved it here, into phase 4).
// The node runs the unmodified `firecracker` binary itself, one process per
// box, rootless — no jailer, no daemon, no Docker — which needs only that the
// node's user may open `/dev/kvm` (group `kvm`; the install script's root step).
//
// **What a box is.** A copy of the image's root filesystem (reflinked where
// the disk can: XFS on ipax), a pinned guest kernel, and no network device at
// all. The guest's init (`guest/init.sh`) listens on vsock for the node, one
// guest agent per connection (`guest/agent.mjs`), and turns the box's egress
// socket into a Unix socket inside whose connections leave by vsock to the
// node's egress proxy: Firecracker hands a guest's connection to host port N
// to the socket `<its vsock socket>_N`, which the node links to the egress
// socket. That is the box's one way out.
//
// **How a process reaches it** is the client (`guest/client.mjs`), started on
// this machine with what it is to run in its environment: `exec`, `terminal`
// and `program` all hand over a line that starts it, so whoever holds the
// process holds the program, and ending it ends what it ran in the box.
//
// **What it cannot do: share a folder.** Firecracker has neither virtio-fs nor
// 9p, so a folder of the node's cannot be shown live at the same path, and a
// Unix socket the node makes after the box — its agent's harness channel —
// cannot be reached from inside at all (`WHY.share`). A node runs no agent on
// it until a bridge exists (a FUSE-over-vsock guest agent), which is worth
// building only if the bench makes Firecracker the default on KVM nodes.
//
// **Snapshots are of memory** (`snapshot/create`, `snapshot/load`): a box made
// from one carries on what was running. Every path Firecracker is given is
// relative to the box's own folder, where it runs, so a snapshot loaded in
// another box's folder finds that box's copy of the disk and its own sockets.

export interface GuestLayout {
  /** Where work goes inside: writable, the box's own. */
  workdir: string
  /** The home of the user work runs as. */
  home: string
  /** Where the egress socket is inside. */
  egress: string
}

export interface FirecrackerOptions {
  /** The node's folder for boxes and snapshots. */
  root: string
  /** The `firecracker` to run; `FIRECRACKER` unless said. */
  firecracker?: string
  /** The guest kernel. */
  kernel?: string
  /** The image every box's disk is copied from. */
  rootfs?: string
  /** The KVM device it needs to open. */
  kvm?: string
  /** A box's limits where its spec names none. */
  limits?: SandboxLimits
  /** Where things are inside the guest; the image's own unless a test says. */
  layout?: Partial<GuestLayout>
  /** How long a box may take to boot and answer; `START_MS` unless said. */
  startMs?: number
}

/** Where the install script puts what a box is made of. */
export const INSTALLED = '/usr/local/lib/tade-firecracker'
export const FIRECRACKER = `${INSTALLED}/firecracker`

/** The guest's own folders, as the image and its init make them. */
export const LAYOUT: GuestLayout = {
  workdir: '/work',
  home: '/root',
  egress: '/run/tade/egress/egress.sock',
}

/** The vsock port the guest agent listens on, and the host port the egress leaves by. */
export const AGENT_PORT = 52
export const EGRESS_PORT = 1025

/** The guest's context id: one VM per process, so every box may have the same. */
const GUEST_CID = 3

/** Two vCPUs, 6 GiB and 4,096 processes, as gVisor's boxes: four inside the server's 24 GiB slice. */
export const DEFAULT_LIMITS: Required<SandboxLimits> = {
  cpus: 2,
  memoryBytes: 6 * 1024 ** 3,
  pids: 4_096,
}

/** How long a box has to boot and its guest agent to answer. */
export const START_MS = 60_000

/** How long a Firecracker that was asked to end may take before it is killed. */
const END_MS = 3_000

/** How long a client may take beyond what it ran, to reach the box and say so. */
const REACH_MS = 30_000

/** How long a guest asked to write out its disk (`sync`) is given before a restart goes on without it. */
const SYNC_MS = 30_000

/** The client a process on this machine runs to reach a box (`BoxProgram`). */
export const CLIENT = fileURLToPath(new URL('./guest/client.mjs', import.meta.url))

/** The guest's own files, which the image build copies into `/opt/tade`. */
export const GUEST_FILES = ['agent.mjs', 'frames.mjs', 'init.sh'].map((name) =>
  fileURLToPath(new URL(`./guest/${name}`, import.meta.url)),
)

const WHY = {
  share:
    'Firecracker has no virtio-fs or 9p, so a folder of the node’s cannot be shown live at the same path, and a socket made on the node after the box (an agent’s harness channel) cannot be reached from inside; the bridge, a FUSE-over-vsock guest agent, comes only if the bench makes Firecracker the default on KVM nodes',
  nested: 'nothing in the guest image runs containers yet',
} as const

interface Saved {
  info: SandboxInfo
  /** Its spec's environment, written down; never its secrets. */
  env: Record<string, string>
  limits: Required<SandboxLimits>
  /** The Firecracker process holding it, while one does. */
  pid: number | null
  /** Whether it has a way out: its egress socket on this machine, linked beside its vsock socket. */
  egress: string | null
}

export class FirecrackerProvider implements SandboxProvider {
  readonly name = 'firecracker'
  readonly capabilities: SandboxCapabilities = {
    boundary: 'vm',
    snapshot: 'memory',
    pause: true,
    restart: true,
    share: 'none',
    nested: 'none',
    egress: 'node-proxy',
    limits: true,
    billing: 'own-hardware',
    why: WHY,
  }
  readonly programs: readonly RequiredProgram[] = [
    {
      command: 'firecracker',
      title: 'Firecracker',
      why: 'running agents in microVMs on a machine with KVM',
      versionArgs: ['--version'],
      install: {
        instead: {
          linux:
            'the Tade Server install script puts a pinned Firecracker release, its guest kernel and image in place, and the node’s user in group kvm',
        },
      },
    },
  ]
  readonly root: string
  readonly binary: string
  readonly kernel: string
  readonly rootfs: string
  readonly kvm: string
  readonly layout: GuestLayout
  readonly startMs: number
  private readonly limits: Required<SandboxLimits>

  constructor(options: FirecrackerOptions) {
    this.root = options.root
    this.binary = options.firecracker ?? FIRECRACKER
    this.kernel = options.kernel ?? `${INSTALLED}/vmlinux`
    this.rootfs = options.rootfs ?? `${INSTALLED}/rootfs.ext4`
    this.kvm = options.kvm ?? '/dev/kvm'
    this.layout = { ...LAYOUT, ...options.layout }
    this.startMs = options.startMs ?? START_MS
    this.limits = { ...DEFAULT_LIMITS, ...options.limits }
  }

  async probe(): Promise<Availability> {
    try {
      await access(this.kvm, constants.R_OK | constants.W_OK)
    } catch (cause) {
      if (isMissing(cause))
        return {
          ok: false,
          why: 'not installed',
          reason: `${this.kvm} is not on this machine: Firecracker needs KVM`,
        }
      return {
        ok: false,
        why: 'failed',
        reason: `${this.kvm} cannot be opened by this user (${(cause as NodeJS.ErrnoException).code}): it needs to be in group kvm`,
      }
    }
    for (const [what, path] of [
      ['the guest kernel', this.kernel],
      ['the guest image', this.rootfs],
    ] as const) {
      if (!existsSync(path))
        return { ok: false, why: 'not installed', reason: `${what} is not at ${path}` }
    }
    let version: Executed
    try {
      version = await collect([this.binary, '--version'], {
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
        timeoutMs: 10_000,
      })
    } catch (cause) {
      if (!isMissing(cause, true))
        return { ok: false, why: 'failed', reason: (cause as Error).message }
      return { ok: false, why: 'not installed', reason: `${this.binary} is not on this machine` }
    }
    if (version.timedOut)
      return {
        ok: false,
        why: 'timed out',
        reason: `${this.binary} --version did not answer in 10 s`,
      }
    if (version.code !== 0)
      return {
        ok: false,
        why: 'failed',
        reason: lastLine(version.stderr) || `${this.binary} --version failed`,
      }
    return { ok: true, detail: firstLine(version.stdout) }
  }

  /** A box's folder: short, since its sockets are in it and a socket's path is held to about a hundred bytes. */
  folderOf(id: string): string {
    return join(this.root, 'b', createHash('sha256').update(id).digest('hex').slice(0, 12))
  }

  snapshotFolder(id: string): string {
    return join(this.root, 'snapshots', id)
  }

  async create(spec: SandboxSpec): Promise<Sandbox> {
    checkSpec(spec)
    if ((spec.shared ?? []).length > 0)
      throw new Unsupported(this.name, 'show a box a folder of this machine', WHY.share)
    const from = spec.from === undefined ? null : await this.readSnapshot(spec.from)
    if (spec.from !== undefined && !from)
      throw new Error(`there is no snapshot called ${spec.from}`)
    const dir = this.folderOf(spec.id)
    await mkdir(join(this.root, 'b'), { recursive: true })
    try {
      await mkdir(dir, { mode: 0o700 })
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'EEXIST')
        throw new Error(`there is already a box called ${spec.id}`)
      throw cause
    }
    const limits = { ...this.limits, ...spec.limits }
    const saved: Saved = {
      info: {
        id: spec.id,
        task: spec.task,
        provider: this.name,
        state: 'running',
        workdir: this.layout.workdir,
        user: { name: 'root', uid: 0, home: this.layout.home },
        egress: spec.egress ? this.layout.egress : null,
        created: new Date().toISOString(),
      },
      env: {
        ...baseEnv({ home: this.layout.home, user: 'root', provider: this.name }),
        ...spec.env,
      },
      limits,
      pid: null,
      egress: spec.egress?.socket ?? null,
    }
    const box = new FirecrackerBox(this, saved, dir, spec.secrets ?? {})
    try {
      // Its own copy of the disk: the snapshot's, or the image's.
      await copyDisk(
        from ? join(this.snapshotFolder(from.id), 'rootfs.ext4') : this.rootfs,
        join(dir, 'rootfs.ext4'),
      )
      if (saved.egress) await symlink(saved.egress, join(dir, `v.sock_${EGRESS_PORT}`))
      await box.save()
      if (from) await this.load(box, from.id)
      else await this.boot(box)
      await box.answers(this.startMs)
      return box
    } catch (cause) {
      await box.destroy().catch((err: Error) => {
        ;(cause as Error).message += ` (and the box could not be taken down: ${err.message})`
      })
      throw cause
    }
  }

  /** A Firecracker process for `box`, in its folder, its API answering. */
  async started(box: FirecrackerBox): Promise<void> {
    const dir = box.dir
    for (const name of ['api.sock', 'v.sock']) await rm(join(dir, name), { force: true })
    const log = await open(join(dir, 'firecracker.log'), 'a', 0o600)
    try {
      const child = spawn(this.binary, ['--api-sock', 'api.sock', '--id', box.info.id], {
        cwd: dir,
        detached: true,
        stdio: ['ignore', log.fd, log.fd],
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      })
      const failed = new Promise<never>((_, reject) => {
        child.once('error', reject)
        child.once('exit', (code, signal) =>
          reject(
            new Error(
              `firecracker ended as it started (${code ?? signal}): ${lastLine(readTail(join(dir, 'firecracker.log')))}`,
            ),
          ),
        )
      })
      failed.catch(() => {})
      child.unref()
      box.saved.pid = child.pid ?? null
      await box.save()
      const until = Date.now() + this.startMs
      while ((await stateOf(join(dir, 'api.sock'))) === null) {
        if (Date.now() > until)
          throw new Error(`firecracker did not answer in ${Math.round(this.startMs / 1000)} s`)
        await Promise.race([failed, sleep(50)])
      }
    } finally {
      await log.close()
    }
  }

  /** A box booted cold from its disk: what making one and starting one again share. */
  async boot(box: FirecrackerBox): Promise<void> {
    await this.started(box)
    const api = join(box.dir, 'api.sock')
    const { limits } = box.saved
    const args = [
      'console=ttyS0',
      'reboot=k',
      'panic=1',
      'pci=off',
      'quiet',
      'init=/opt/tade/init.sh',
      `tade.agent=${AGENT_PORT}`,
      `tade.pids=${limits.pids}`,
      ...(box.saved.egress
        ? [`tade.egress=${this.layout.egress}`, `tade.egress_port=${EGRESS_PORT}`]
        : []),
    ]
    await call(api, 'PUT', '/machine-config', {
      vcpu_count: Math.max(1, Math.ceil(limits.cpus)),
      mem_size_mib: Math.max(128, Math.floor(limits.memoryBytes / 1024 ** 2)),
      smt: false,
    })
    await call(api, 'PUT', '/boot-source', {
      kernel_image_path: this.kernel,
      boot_args: args.join(' '),
    })
    await call(api, 'PUT', '/drives/rootfs', {
      drive_id: 'rootfs',
      path_on_host: 'rootfs.ext4',
      is_root_device: true,
      is_read_only: false,
    })
    await call(api, 'PUT', '/vsock', { guest_cid: GUEST_CID, uds_path: 'v.sock' })
    await call(api, 'PUT', '/actions', { action_type: 'InstanceStart' })
  }

  /** A box made from a memory snapshot: its paths are relative, so they are this box's. */
  private async load(box: FirecrackerBox, snapshot: string): Promise<void> {
    await this.started(box)
    const at = this.snapshotFolder(snapshot)
    await call(join(box.dir, 'api.sock'), 'PUT', '/snapshot/load', {
      snapshot_path: join(at, 'state'),
      mem_backend: { backend_type: 'File', backend_path: join(at, 'memory') },
      resume_vm: true,
    })
  }

  async list(): Promise<SandboxInfo[]> {
    let names: string[]
    try {
      names = await readdir(join(this.root, 'b'))
    } catch (cause) {
      if (isMissing(cause)) return []
      throw cause
    }
    const found: SandboxInfo[] = []
    for (const name of names) {
      const saved = await readSaved(join(this.root, 'b', name))
      if (!saved) continue
      found.push({ ...saved.info, state: await stateHere(join(this.root, 'b', name)) })
    }
    return found
  }

  async reopen(
    id: string,
    secrets: Readonly<Record<string, string>> = {},
  ): Promise<Sandbox | null> {
    const dir = this.folderOf(id)
    const saved = await readSaved(dir)
    if (!saved || saved.info.id !== id) return null
    const box = new FirecrackerBox(this, saved, dir, secrets)
    box.info.state = await stateHere(dir)
    return box
  }

  async snapshots(): Promise<SnapshotInfo[]> {
    let names: string[]
    try {
      names = await readdir(join(this.root, 'snapshots'))
    } catch (cause) {
      if (isMissing(cause)) return []
      throw cause
    }
    const found: SnapshotInfo[] = []
    for (const name of names) {
      const one = await this.readSnapshot(name)
      if (one) found.push(one)
    }
    return found.sort((a, b) => a.created.localeCompare(b.created))
  }

  async forget(snapshot: string): Promise<void> {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(snapshot)) return
    await rm(this.snapshotFolder(snapshot), { recursive: true, force: true })
  }

  async readSnapshot(id: string): Promise<SnapshotInfo | null> {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)) return null
    try {
      return JSON.parse(
        await readFile(join(this.snapshotFolder(id), 'snapshot.json'), 'utf8'),
      ) as SnapshotInfo
    } catch (cause) {
      if (isMissing(cause)) return null
      throw cause
    }
  }
}

export class FirecrackerBox implements Sandbox {
  readonly info: SandboxInfo
  readonly saved: Saved
  readonly dir: string
  private readonly provider: FirecrackerProvider
  /** Its spec's secrets, in every process's environment and nowhere on disk. */
  private readonly secrets: Readonly<Record<string, string>>
  private readonly terminals = new Set<SandboxTerminal>()

  constructor(
    provider: FirecrackerProvider,
    saved: Saved,
    dir: string,
    secrets: Readonly<Record<string, string>>,
  ) {
    this.provider = provider
    this.saved = saved
    this.info = saved.info
    this.dir = dir
    this.secrets = secrets
  }

  /** Kept as a key is: its environment is in it. */
  async save(): Promise<void> {
    await writeKept(join(this.dir, 'box.json'), `${JSON.stringify(this.saved, null, 2)}\n`)
  }

  private get api(): string {
    return join(this.dir, 'api.sock')
  }

  /** Waits until its guest agent runs a program; thrown, in words, past `ms`. */
  async answers(ms: number): Promise<void> {
    const until = Date.now() + ms
    let last = ''
    for (;;) {
      const ran = await this.reach(
        { op: 'run', argv: ['true'], env: this.saved.env, cwd: '/' },
        {
          timeoutMs: 10_000,
        },
      )
      if (ran.code === 0) return
      last = lastLine(ran.stderr.toString('utf8'))
      if (Date.now() > until)
        throw new Error(
          `${this.info.id} booted but its guest did not answer in ${Math.round(ms / 1000)} s${last ? `: ${last}` : ''}`,
        )
      await sleep(100)
    }
  }

  /** The line that reaches the guest agent to ask it `ask`, from this machine. */
  private line(ask: object): BoxProgram {
    return {
      command: process.execPath,
      args: [CLIENT],
      env: {
        TADE_BOX_PROCESS: JSON.stringify(ask),
        TADE_BOX_UDS: 'v.sock',
        TADE_BOX_PORT: String(AGENT_PORT),
      },
      cwd: this.dir,
    }
  }

  /** One thing asked of the guest, its output kept as bytes. */
  private reach(
    ask: object,
    opts: { stdin?: Uint8Array | string; timeoutMs?: number } = {},
  ): Promise<{ code: number | null; stdout: Buffer; stderr: Buffer; timedOut: boolean }> {
    const line = this.line(ask)
    return new Promise((resolve, reject) => {
      const child = spawn(line.command, line.args, {
        cwd: line.cwd,
        env: line.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      const out: Buffer[] = []
      const err: Buffer[] = []
      let timedOut = false
      const timer =
        opts.timeoutMs === undefined
          ? null
          : setTimeout(() => {
              timedOut = true
              child.kill('SIGKILL')
            }, opts.timeoutMs)
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk))
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk))
      child.stdin.on('error', () => {})
      child.on('error', (cause) => {
        if (timer) clearTimeout(timer)
        reject(cause)
      })
      child.on('close', (code) => {
        if (timer) clearTimeout(timer)
        resolve({
          code: timedOut ? null : code,
          stdout: Buffer.concat(out),
          stderr: Buffer.concat(err),
          timedOut,
        })
      })
      child.stdin.end(opts.stdin === undefined ? undefined : Buffer.from(opts.stdin))
    })
  }

  /** What a process starts with: the box's own, its secrets unless the line is a terminal's, and what the call adds. */
  private envOf(
    added: Readonly<Record<string, string>> | undefined,
    opts: { secrets: boolean; terminal: boolean },
  ): Record<string, string> {
    return {
      ...this.saved.env,
      ...(opts.secrets ? this.secrets : {}),
      ...(opts.terminal ? { TERM: 'xterm-256color' } : {}),
      ...added,
    }
  }

  async exec(argv: readonly string[], options: ExecOptions = {}): Promise<Executed> {
    if (argv.length === 0) throw new Error('there is no program to run')
    const deadline = options.timeoutMs
    // The deadline is kept inside the box, by `timeout`, which ends what the
    // program started there; ending only the client out here would too, but
    // could not tell a deadline from the box going away.
    const inner =
      deadline === undefined
        ? [...argv]
        : ['timeout', '-s', 'KILL', `${Math.max(deadline, 1) / 1000}`, ...argv]
    const started = Date.now()
    const ran = await this.reach(
      {
        op: 'run',
        argv: inner,
        env: this.envOf(options.env, { secrets: true, terminal: false }),
        cwd: options.cwd ?? this.info.workdir,
      },
      {
        ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
        timeoutMs: (deadline ?? 24 * 3600_000) + REACH_MS,
      },
    )
    const stderr = ran.stderr.toString('utf8')
    if (ran.code === 125 && stderr.startsWith('the box did not answer'))
      throw new Error(`${this.info.id} could not run ${argv[0]}: ${lastLine(stderr)}`)
    const timedOut =
      ran.timedOut ||
      (deadline !== undefined &&
        (ran.code === 124 || ran.code === 137) &&
        Date.now() - started >= deadline)
    return {
      code: timedOut ? null : ran.code,
      stdout: ran.stdout.toString('utf8'),
      stderr,
      timedOut,
    }
  }

  terminal(argv: readonly string[], options: TerminalOptions): SandboxTerminal {
    if (argv.length === 0) throw new Error('there is no program to run')
    // The node draws this one itself, so it is handed the box's secrets as
    // every other process is: in the client's environment, never in a file.
    const line = this.line({
      op: 'run',
      terminal: true,
      argv,
      env: this.envOf(options.env, { secrets: true, terminal: true }),
      cwd: options.cwd ?? this.info.workdir,
      cols: options.cols,
      rows: options.rows,
    })
    const pty = openPty(line.command, line.args, {
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: line.cwd,
      env: line.env,
    })
    let closed = false
    const term: SandboxTerminal = {
      write: (bytes) =>
        pty.write(typeof bytes === 'string' ? bytes : Buffer.from(bytes).toString()),
      resize: (cols, rows) => pty.resize(cols, rows),
      onData: (listener) => {
        pty.onData(listener)
      },
      onExit: (listener) => {
        pty.onExit(({ exitCode }) => listener(exitCode))
      },
      // The client's terminal closed: it ends, and the guest agent hangs up
      // what it ran, as a window closing does.
      close: () => {
        if (closed) return
        closed = true
        this.terminals.delete(term)
        ;(pty as typeof pty & { destroy(): void }).destroy()
      },
    }
    this.terminals.add(term)
    return term
  }

  program(argv: readonly string[], options: ProgramOptions = {}): BoxProgram {
    if (argv.length === 0) throw new Error('there is no program to run')
    const terminal = options.terminal === true
    return this.line({
      op: 'run',
      terminal,
      argv,
      env: this.envOf(options.env, { secrets: !terminal, terminal }),
      cwd: options.cwd ?? this.info.workdir,
    })
  }

  async read(path: string): Promise<Uint8Array> {
    const ran = await this.reach({ op: 'read', path }, { timeoutMs: REACH_MS * 4 })
    if (ran.code !== 0)
      throw new Error(
        `${path} cannot be read in ${this.info.id}: ${lastLine(ran.stderr.toString('utf8'))}`,
      )
    return new Uint8Array(ran.stdout)
  }

  async write(path: string, bytes: Uint8Array | string, mode?: number): Promise<void> {
    const ran = await this.reach(
      { op: 'write', path, ...(mode === undefined ? {} : { mode }) },
      { stdin: bytes, timeoutMs: REACH_MS * 4 },
    )
    if (ran.code !== 0)
      throw new Error(
        `${path} cannot be written in ${this.info.id}: ${lastLine(ran.stderr.toString('utf8'))}`,
      )
  }

  async pause(): Promise<void> {
    await call(this.api, 'PATCH', '/vm', { state: 'Paused' })
    this.info.state = 'paused'
  }

  async resume(): Promise<void> {
    await call(this.api, 'PATCH', '/vm', { state: 'Resumed' })
    this.info.state = 'running'
  }

  /**
   * Kept whole: paused, its memory and the state of its devices written out,
   * its disk copied as it is at that moment, and carried on. The memory holds
   * whatever its processes held, its secrets among them, so every file of it
   * is this user's alone.
   */
  async snapshot(id: string): Promise<SnapshotInfo> {
    checkSnapshotId(id)
    const at = this.provider.snapshotFolder(id)
    if (await this.provider.readSnapshot(id))
      throw new Error(`there is already a snapshot called ${id}`)
    const writing = `${at}.${process.pid}.${Date.now()}`
    await mkdir(writing, { recursive: true, mode: 0o700 })
    const wasPaused = (await stateOf(this.api)) === 'Paused'
    try {
      if (!wasPaused) await call(this.api, 'PATCH', '/vm', { state: 'Paused' })
      try {
        await call(
          this.api,
          'PUT',
          '/snapshot/create',
          {
            snapshot_type: 'Full',
            snapshot_path: join(writing, 'state'),
            mem_file_path: join(writing, 'memory'),
          },
          10 * 60_000,
        )
        await copyDisk(join(this.dir, 'rootfs.ext4'), join(writing, 'rootfs.ext4'))
      } finally {
        if (!wasPaused) await call(this.api, 'PATCH', '/vm', { state: 'Resumed' })
      }
      for (const name of ['state', 'memory', 'rootfs.ext4']) await chmod(join(writing, name), 0o600)
      const info: SnapshotInfo = {
        id,
        provider: this.provider.name,
        kind: 'memory',
        box: this.info.id,
        task: this.info.task,
        created: new Date().toISOString(),
        bytes: null,
      }
      await writeFile(join(writing, 'snapshot.json'), `${JSON.stringify(info, null, 2)}\n`)
      await rename(writing, at)
      return info
    } catch (cause) {
      await rm(writing, { recursive: true, force: true }).catch((err: Error) => {
        ;(cause as Error).message +=
          ` (and what was begun of it could not be taken away: ${err.message})`
      })
      throw cause
    }
  }

  /**
   * Booted again from its disk as it is: whatever ran ends, and what was only
   * in its memory is gone. It has no folders shown to it to keep.
   */
  async restart(): Promise<void> {
    if (!existsSync(join(this.dir, 'rootfs.ext4')))
      throw new Error(`${this.info.id} cannot be started again: its disk in ${this.dir} is gone`)
    for (const term of [...this.terminals]) term.close()
    await this.flush()
    await this.end()
    await this.provider.boot(this)
    await this.answers(this.provider.startMs)
    this.info.state = 'running'
  }

  /**
   * Its guest asked to write out what it holds for its disk. Ending its
   * Firecracker is pulling the plug: a file written a moment before is in the
   * guest kernel's page cache, not yet on the disk, and a restart without this
   * came back without it (the real-VM suite's "keeps what is on its own
   * disk"). A paused box is resumed to be asked. One that does not answer is
   * started again all the same, since a box that hangs is what a restart is
   * for, and what it had not written is what it loses.
   */
  private async flush(): Promise<void> {
    const state = await stateOf(this.api)
    if (state === null || state === 'Not started') return
    if (state === 'Paused') await call(this.api, 'PATCH', '/vm', { state: 'Resumed' })
    await this.reach(
      { op: 'run', argv: ['sync'], env: this.saved.env, cwd: '/' },
      { timeoutMs: SYNC_MS },
    )
  }

  /** Its Firecracker ended, asked first and then killed, where it is still the one that holds it. */
  private async end(): Promise<void> {
    // The pid its folder says as well as the one this object was made with:
    // the box may have been started again through another handle on it (one
    // a provider made afresh reopened), and ending only the pid this one
    // remembers left that Firecracker running, its folder gone from under it.
    const onDisk = (await readSaved(this.dir))?.pid ?? null
    for (const pid of new Set([this.saved.pid, onDisk])) {
      if (pid === null || !(await holds(pid, this.info.id))) continue
      signal(pid, 'SIGTERM')
      const until = Date.now() + END_MS
      while (alive(pid) && Date.now() < until) await sleep(50)
      if (alive(pid)) signal(pid, 'SIGKILL')
      while (alive(pid)) await sleep(20)
    }
    this.saved.pid = null
  }

  async destroy(): Promise<void> {
    for (const term of [...this.terminals]) term.close()
    await this.end()
    await rm(this.dir, { recursive: true, force: true })
    this.info.state = 'stopped'
  }
}

async function readSaved(dir: string): Promise<Saved | null> {
  try {
    return JSON.parse(await readFile(join(dir, 'box.json'), 'utf8')) as Saved
  } catch (cause) {
    if (isMissing(cause)) return null
    throw cause
  }
}

/** What a box's Firecracker says it is doing; `stopped` where nothing answers. */
async function stateHere(dir: string): Promise<SandboxInfo['state']> {
  const state = await stateOf(join(dir, 'api.sock'))
  return state === 'Running' ? 'running' : state === 'Paused' ? 'paused' : 'stopped'
}

/** How long copying a disk that cannot be reflinked may take. */
const COPY_MS = 10 * 60_000

/**
 * The disk copied, sharing its blocks where the filesystem can (a reflink on
 * XFS, btrfs or APFS), and otherwise **kept sparse**. The image is a 16 GiB
 * file holding well under one, and Node's own fallback (`copyFile` without
 * `_FORCE`) writes every hole out as zeros: on ipax's tmpfs `/tmp`, where the
 * suite's boxes landed, each box took 16 GiB of memory and the third filled it
 * (ENOSPC, and every box's disk writes failing with it). GNU `cp` asks the
 * filesystem where the data is (SEEK_DATA) and copies only that; a node that
 * runs Firecracker is Linux, so it has one.
 */
async function copyDisk(from: string, to: string): Promise<void> {
  // Elsewhere than Linux — only ever the fake Firecracker, since KVM is
  // Linux's — Node's own: libuv forces a clone only on Linux (ENOSYS
  // elsewhere), and macOS's `cp` has no --sparse. APFS clones the file anyway.
  if (process.platform !== 'linux') {
    await copyFile(from, to, constants.COPYFILE_FICLONE)
    await chmod(to, 0o600)
    return
  }
  try {
    await copyFile(from, to, constants.COPYFILE_FICLONE_FORCE)
  } catch (cause) {
    // Not a filesystem that reflinks (or not one file system): copied below.
    const code = (cause as NodeJS.ErrnoException).code
    if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOTTY', 'EXDEV', 'EINVAL'].includes(code ?? '')) throw cause
    const copied = await collect(['cp', '--sparse=always', from, to], {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C' },
      timeoutMs: COPY_MS,
    })
    if (copied.timedOut || copied.code !== 0) {
      await rm(to, { force: true })
      throw new Error(
        `the disk ${from} could not be copied: ${copied.timedOut ? `cp did not finish in ${COPY_MS / 60_000} min` : lastLine(copied.stderr) || `cp failed (${copied.code})`}`,
      )
    }
  }
  await chmod(to, 0o600)
}

/** Whether `pid` is still the Firecracker holding box `id`: its command line names it. */
async function holds(pid: number, id: string): Promise<boolean> {
  if (!PROC) {
    // No /proc (only ever the fake Firecracker, on a Mac): `ps` says its command line.
    const said = await collect(['ps', '-o', 'command=', '-p', String(pid)], {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      timeoutMs: 10_000,
    })
    if (said.timedOut) throw new Error(`ps did not say what ${pid} is in 10 s`)
    return said.code === 0 && said.stdout.trim().split(/\s+/).includes(id)
  }
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').includes(id)
  } catch (cause) {
    // No such process is the answer; anything else is a look that failed.
    if (isMissing(cause) || (cause as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw cause
  }
}

/** Whether this machine has a /proc to read a process's command line and state in. */
const PROC = existsSync('/proc/self/stat')

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    // A zombie answers `kill -0` too; without /proc, Node reaps its own children, so one is not left as one.
    if (!PROC) return true
    return !readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.startsWith('Z')
  } catch (cause) {
    if (isMissing(cause) || (cause as NodeJS.ErrnoException).code === 'ESRCH') return false
    throw cause
  }
}

function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ESRCH') throw cause
  }
}

function readTail(path: string): string {
  try {
    return readFileSync(path, 'utf8').slice(-2_000)
  } catch (cause) {
    // Read into a message about something else, so its own failure is said there rather than thrown over it.
    return isMissing(cause) ? '' : `(its log could not be read: ${(cause as Error).message})`
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function lastLine(text: string): string {
  return text.trim().split('\n').at(-1)?.trim() ?? ''
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0]?.trim() ?? ''
}
