import { createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { spawn as openPty } from '@lydell/node-pty'
import type { RequiredProgram } from '@tade/core/programs'
import {
  type Availability,
  type BoxProgram,
  baseEnv,
  checkSpec,
  collect,
  type ExecOptions,
  type Executed,
  isMissing,
  LINE_MARK,
  narrowKept,
  type ProgramOptions,
  type Sandbox,
  type SandboxCapabilities,
  type SandboxInfo,
  type SandboxProvider,
  type SandboxSpec,
  type SandboxTerminal,
  type SnapshotInfo,
  TarSnapshots,
  type TerminalOptions,
  Unsupported,
  withoutSecrets,
  writeKept,
} from '@tade/sandboxes-core'

// vessel's jail (`jail run`) as a box: on macOS a deny-by-default Seatbelt
// profile, on Linux user, mount, pid and net namespaces under Landlock and
// seccomp. Every program a box runs is started through `jail run`, which
// allows it the machine's programs read-only, its own home and workdir, the
// folders it was shown, and its egress socket by that one path — and nothing
// else of this user's. The work still runs as this user, on this kernel: the
// boundary is the kernel's own (`namespaces`), not a VM's, and what it does not
// hold is said in `WHY` and in vessel's README.

export interface JailOptions {
  /** Where its boxes' folders are kept. */
  root: string
  /** The `jail` binary; `jail` on PATH unless said. */
  jail?: string
  /**
   * Folders of the machine's every box may read and run, beside the system's
   * own: where its programs are (Homebrew's, a toolchain's). The node running
   * this one's folder is always among them.
   */
  programs?: readonly string[]
}

const WHY = {
  pause: 'its programs are processes of this user, which the jail does not stop together',
  nested: 'a jail cannot make another: it refuses the namespaces and mounts a container needs',
  limits:
    'on macOS nothing caps a box’s memory, CPU or processes beyond setrlimit, and on Linux the jail’s cgroup needs one delegated to it',
  snapshot: undefined,
} as const

/** What the jail cannot be run with, said in its words or why it could not be asked. */
async function asked(jail: string): Promise<Availability> {
  const ran = await collect([jail, '--version'], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    timeoutMs: 10_000,
  }).catch((cause: NodeJS.ErrnoException) => cause)
  if (ran instanceof Error) {
    if (ran.code === 'ENOENT') {
      return { ok: false, why: 'not installed', reason: `there is no ${jail} to run` }
    }
    return { ok: false, why: 'failed', reason: ran.message }
  }
  if (ran.timedOut)
    return { ok: false, why: 'timed out', reason: `${jail} --version did not answer in 10 s` }
  if (ran.code !== 0) {
    return {
      ok: false,
      why: 'failed',
      reason: `${jail} --version ended ${ran.code}: ${ran.stderr.trim()}`,
    }
  }
  return { ok: true, detail: ran.stdout.trim() }
}

interface Saved {
  info: SandboxInfo
  env: Record<string, string>
  shared: { path: string; writable: boolean }[]
}

/** The folder a path really is, which is what the jail's rules name; itself where it is not there yet. */
function real(path: string): string {
  try {
    return realpathSync(path)
  } catch (cause) {
    if (isMissing(cause)) return path
    throw cause
  }
}

export class JailProvider implements SandboxProvider {
  readonly name = 'jail'
  readonly capabilities: SandboxCapabilities = {
    boundary: 'namespaces',
    // Its home and workdir, kept as tars beside its boxes (`TarSnapshots`).
    snapshot: 'filesystem',
    pause: false,
    restart: true,
    share: 'live',
    nested: 'none',
    egress: 'node-proxy',
    limits: false,
    billing: 'own-hardware',
    why: { pause: WHY.pause, nested: WHY.nested, limits: WHY.limits },
  }
  readonly programs: readonly RequiredProgram[] = [
    {
      command: 'jail',
      title: 'vessel jail',
      why: 'running every agent in a sandbox of the kernel’s own: Seatbelt on macOS, namespaces with Landlock and seccomp on Linux',
      versionArgs: ['--version'],
      install: {
        instead: 'build it from vessel with `blood build jail.cli.main -o jail` and put it on PATH',
      },
    },
  ]
  private readonly root: string
  private readonly jail: string
  private readonly extra: readonly string[]
  private readonly kept: TarSnapshots

  constructor(options: JailOptions) {
    this.root = options.root
    this.jail = options.jail ?? 'jail'
    this.extra = [dirname(process.execPath), ...(options.programs ?? [])]
    // A dot first: no box can be called that (`SANDBOX_ID`).
    this.kept = new TarSnapshots({
      dir: join(options.root, '.snapshots'),
      provider: 'jail',
      // In its home's folder, which the box may write and the snapshot does not take.
      scratch: (box) => join(box.info.user.home, '.tade-snapshot.tar'),
    })
  }

  probe(): Promise<Availability> {
    return asked(this.jail)
  }

  async create(spec: SandboxSpec): Promise<Sandbox> {
    checkSpec(spec)
    if (spec.from !== undefined && !(await this.kept.read(spec.from))) {
      throw new Error(`there is no snapshot called ${spec.from}`)
    }
    const dir = join(this.root, spec.id)
    try {
      await mkdir(dir, { recursive: false })
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error(`there is already a box called ${spec.id}`)
      }
      await mkdir(this.root, { recursive: true })
      await mkdir(dir)
    }
    await mkdir(join(dir, 'work'))
    await mkdir(join(dir, 'home'))
    const me = userInfo()
    const info: SandboxInfo = {
      id: spec.id,
      task: spec.task,
      provider: this.name,
      state: 'running',
      // Resolved, so the path a box is told is the one the kernel checks (on macOS /tmp is /private/tmp).
      workdir: join(real(dir), 'work'),
      user: { name: me.username, uid: me.uid, home: join(real(dir), 'home') },
      egress: spec.egress?.socket ?? null,
      created: new Date().toISOString(),
    }
    const saved: Saved = {
      info,
      env: { ...spec.env },
      shared: (spec.shared ?? []).map((one) => ({
        path: one.path,
        writable: one.writable === true,
      })),
    }
    // Its secrets are held by the box in memory, and never here.
    await writeKept(join(dir, 'box.json'), `${JSON.stringify(saved, null, 2)}\n`)
    const box = new JailBox(saved, dir, spec.secrets ?? {}, this.kept, this.jail, this.extra)
    if (spec.from !== undefined) {
      try {
        await this.kept.restore(box, spec.from)
      } catch (cause) {
        await box.destroy().catch((err: Error) => {
          ;(cause as Error).message += ` (and the box could not be taken down: ${err.message})`
        })
        throw cause
      }
    }
    return box
  }

  snapshots(): Promise<SnapshotInfo[]> {
    return this.kept.list()
  }

  forget(snapshot: string): Promise<void> {
    return this.kept.forget(snapshot)
  }

  async list(): Promise<SandboxInfo[]> {
    let names: string[]
    try {
      names = await readdir(this.root)
    } catch (cause) {
      if (isMissing(cause)) return []
      throw cause
    }
    const found: SandboxInfo[] = []
    for (const name of names) {
      const saved = await readSaved(join(this.root, name))
      if (saved) found.push(saved.info)
    }
    return found
  }

  async reopen(
    id: string,
    secrets: Readonly<Record<string, string>> = {},
  ): Promise<Sandbox | null> {
    const dir = join(this.root, id)
    const saved = await readSaved(dir)
    if (!saved) return null
    await narrowKept(join(dir, 'box.json'))
    const env = withoutSecrets(saved.env, secrets)
    if (env) {
      saved.env = env
      await writeKept(join(dir, 'box.json'), `${JSON.stringify(saved, null, 2)}\n`)
    }
    return new JailBox(saved, dir, secrets, this.kept, this.jail, this.extra)
  }
}

async function readSaved(dir: string): Promise<Saved | null> {
  let text: string
  try {
    text = await readFile(join(dir, 'box.json'), 'utf8')
  } catch (cause) {
    if (isMissing(cause)) return null
    throw cause
  }
  const saved = JSON.parse(text) as Saved
  saved.shared ??= []
  return saved
}

/** The folders of the machine's programs, read-only to every box: Homebrew's where it is there. */
function machinePrograms(extra: readonly string[]): string[] {
  const found = new Set<string>()
  for (const one of ['/opt/homebrew', '/usr/local', ...extra]) {
    if (existsSync(one)) found.add(real(one))
  }
  // What the system already allows (/usr, /bin, /System on macOS) is the jail's own.
  return [...found].filter(
    (one) => (one !== '/usr' && !one.startsWith('/usr/')) || one.startsWith('/usr/local'),
  )
}

class JailBox implements Sandbox {
  readonly info: SandboxInfo
  private readonly env: Record<string, string>
  /** Its spec's secrets (`SandboxSpec.secrets`), handed to every process by `--pass`, never written. */
  private readonly secrets: Readonly<Record<string, string>>
  private readonly dir: string
  private readonly kept: TarSnapshots
  private readonly jail: string
  private readonly saved: Saved
  private readonly readOnly: string[]
  private readonly terminals = new Set<SandboxTerminal>()

  constructor(
    saved: Saved,
    dir: string,
    secrets: Readonly<Record<string, string>>,
    kept: TarSnapshots,
    jail: string,
    extra: readonly string[],
  ) {
    this.info = saved.info
    this.saved = saved
    this.dir = dir
    this.kept = kept
    this.jail = jail
    this.secrets = secrets
    this.readOnly = machinePrograms(extra)
    const path = [
      ...extra.map((one) => (one.endsWith('/bin') ? one : join(one, 'bin'))),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ]
    this.env = {
      ...baseEnv({
        home: saved.info.user.home,
        user: saved.info.user.name,
        provider: 'jail',
        path: [...new Set(path)].join(':'),
      }),
      ...saved.env,
    }
  }

  private inside(path: string): string {
    return isAbsolute(path) ? path : join(this.info.workdir, path)
  }

  /**
   * `jail run` with this box's rules, then `argv`. Every variable its
   * environment holds is passed by name (`--pass`), so the line names no value,
   * and a secret is on no command line.
   */
  private line(
    argv: readonly string[],
    cwd: string,
    env: Readonly<Record<string, string>>,
  ): string[] {
    const names = Object.keys(env)
    const args = ['run', '--net', 'off', '--cwd', cwd]
    // On macOS, every process it starts carries the box's name, so `jail end` finds what was
    // left running however it left (`endJailed`). Linux's pid namespace ends it by itself.
    if (process.platform === 'darwin') {
      args.push('--mark', markOf(this.info.id, this.info.created))
      // A run `execStoppable` will stop carries its line's mark too (`stopMarked`).
      const line = env[LINE_MARK]
      if (line) args.push('--mark', lineMark(this.info.id, line))
    }
    for (const one of this.readOnly) args.push('--ro', one)
    args.push('--rw', this.info.workdir, '--rw', this.info.user.home)
    for (const one of this.saved.shared) args.push(one.writable ? '--rw' : '--ro', real(one.path))
    if (this.info.egress) args.push('--socket', real(this.info.egress))
    for (const name of names) args.push('--pass', name)
    return [this.jail, ...args, '--', ...argv]
  }

  /**
   * The environment a jail is started with here: the box's own, what the call
   * adds, its secrets unless it is a person's terminal, and where programs are
   * for `jail` itself — and nothing else of this machine's.
   */
  private environment(
    cwd: string,
    added: Readonly<Record<string, string>> | undefined,
    withSecrets: boolean,
    extra: Record<string, string> = {},
  ): Record<string, string> {
    return {
      ...this.env,
      ...(withSecrets ? this.secrets : {}),
      PWD: cwd,
      ...extra,
      ...added,
    }
  }

  private start(cwd: string | undefined): string {
    return this.inside(cwd ?? this.info.workdir)
  }

  exec(argv: readonly string[], options: ExecOptions = {}): Promise<Executed> {
    const cwd = this.start(options.cwd)
    const env = this.environment(cwd, options.env, true)
    return collect(this.line(argv, cwd, env), {
      cwd: this.info.workdir,
      env,
      ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    })
  }

  terminal(argv: readonly string[], options: TerminalOptions): SandboxTerminal {
    if (!argv[0]) throw new Error('there is no program to run')
    const cwd = this.start(options.cwd)
    const env = this.environment(cwd, options.env, true, { TERM: 'xterm-256color' })
    const [file, ...args] = this.line(argv, cwd, env)
    const pty = openPty(file as string, args, {
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: this.info.workdir,
      env,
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
    if (!argv[0]) throw new Error('there is no program to run')
    const cwd = this.start(options.cwd)
    const env = this.environment(
      cwd,
      options.env,
      !options.terminal,
      options.terminal ? { TERM: 'xterm-256color' } : {},
    )
    const [command, ...args] = this.line(argv, cwd, env)
    return { command: command as string, args, env, cwd: this.info.workdir }
  }

  async read(path: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.owned(path)))
  }

  async write(path: string, bytes: Uint8Array | string, mode?: number): Promise<void> {
    const at = this.owned(path)
    await mkdir(dirname(at), { recursive: true })
    await writeFile(at, bytes, mode === undefined ? {} : { mode })
  }

  /**
   * A path the box may be read or written at from here: its own folder, or a
   * folder it was shown writable. What the jail would not let the box reach,
   * the node does not reach for it either.
   */
  private owned(path: string): string {
    const at = this.inside(path)
    const allowed = [real(this.dir), ...this.saved.shared.map((one) => real(one.path))]
    const resolved = real(dirname(at))
    for (const base of allowed) {
      const rel = relative(base, resolved)
      if (!rel.startsWith('..') && !isAbsolute(rel)) return at
    }
    throw new Error(`${path} is outside the box’s folders`)
  }

  snapshot(id: string): Promise<SnapshotInfo> {
    return this.kept.take(this, id)
  }

  /**
   * What a run `execStoppable` marked left running, ended from outside the box:
   * on macOS `jail end` finds every process whose profile carries the run's
   * mark, wherever it went, since the box cannot run `ps` (setuid) and has no
   * `/proc`. On Linux the box has `/proc`, and the stop from inside is used.
   */
  get stopMarked(): ((mark: string) => Promise<void>) | undefined {
    if (process.platform !== 'darwin') return undefined
    return (mark) => endJailed(lineMark(this.info.id, mark), this.jail)
  }

  async pause(): Promise<void> {
    throw new Unsupported('jail', 'pause a box', WHY.pause)
  }

  async resume(): Promise<void> {
    throw new Unsupported('jail', 'resume a box', WHY.pause)
  }

  /**
   * Nothing runs between programs: a box is its folders and its rules. What it
   * started is ended, and its folders are kept as they are. One whose folder
   * has gone cannot be started again.
   */
  async restart(): Promise<void> {
    if (!existsSync(join(this.dir, 'box.json'))) {
      throw new Error(`${this.info.id} cannot be started again: its folder ${this.dir} is gone`)
    }
    await this.endAll()
    this.info.state = 'running'
  }

  async destroy(): Promise<void> {
    await this.endAll()
    await rm(this.dir, { recursive: true, force: true })
  }

  /**
   * Everything this box started, ended: its terminals closed, and every
   * process left running found by what only a box's process can write — its
   * own home — and killed. Found by any provider made afresh, as a node started
   * again would find them, since it asks the processes and not a list kept here.
   */
  private async endAll(): Promise<void> {
    for (const term of [...this.terminals]) term.close()
    if (process.platform === 'darwin')
      await endJailed(markOf(this.info.id, this.info.created), this.jail)
  }
}

/**
 * The name a box's processes carry on macOS: its id and when it was made, so a
 * box made again under the same id is not taken for the one before it.
 */
export function markOf(id: string, created: string): string {
  return `tade.${id}.${Date.parse(created).toString(36)}`
}

/**
 * The name a run `execStoppable` marks carries on macOS: the box's id and the
 * run's mark, as the jail takes a name (letters, digits, dots and dashes, at
 * most 64). A mark that is not one already is said by its hash.
 */
export function lineMark(id: string, mark: string): string {
  const plain = `line.${id}.${mark}`
  if (/^[A-Za-z0-9.-]{1,64}$/.test(plain)) return plain
  return `line.${createHash('sha256').update(`${id}\0${mark}`).digest('hex').slice(0, 40)}`
}

/**
 * Every process a box started, wherever it went (a new session, `nohup …
 * &`), killed: `jail end` finds each process whose Seatbelt profile carries
 * the box's mark, and no other's, and kills it.
 */
export async function endJailed(mark: string, jail: string): Promise<void> {
  const ran = await collect([jail, 'end', mark], {
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    timeoutMs: 30_000,
  })
  if (ran.code !== 0) {
    throw new Error(
      `what the box marked ${mark} left running could not all be ended: ${ran.stderr.trim() || `jail end ended ${ran.code}`}`,
    )
  }
}
