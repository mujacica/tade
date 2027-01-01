import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { delimiter, dirname, isAbsolute, join, relative } from 'node:path'
import { spawn as openPty } from '@lydell/node-pty'
import {
  type Availability,
  type BoxProgram,
  baseEnv,
  checkSpec,
  collect,
  type ExecOptions,
  type Executed,
  isMissing,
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

// No sandbox at all: the work runs on this machine, as the node's own user,
// in a folder of its own. Personal mode allows it, labelled as what it is
// (design §7.1); team mode refuses it. It keeps the contract's shape — a
// workdir and a home of its own, only the environment its spec names, its
// egress socket where a box's would be — and says plainly which parts it
// cannot keep, so every surface that reads its capabilities says "no
// sandbox" rather than implying one.

export interface NoneOptions {
  /** Where its boxes' folders are kept. */
  root: string
}

const WHY = {
  boundary:
    'it is no sandbox: the work runs on this machine as the node’s own user, and can read whatever that user can',
  pause:
    'its programs are ordinary processes on this machine, which nothing groups to stop together',
  nested: 'it runs whatever this machine runs, with nothing between',
  limits: 'nothing caps a process on this machine beyond what caps the node itself',
} as const

// A box with no boundary runs this machine's programs (`WHY.nested`), so it
// finds them where this machine does — Homebrew's node and git, or a CI
// runner's tool cache, are in none of the usual folders — and the node it runs
// first is the one running this, which is what gVisor's image carries too.
const BOX_PATH = [
  dirname(process.execPath),
  process.env.PATH || baseEnv({ home: '', user: '', provider: 'none' }).PATH,
].join(delimiter)

interface Saved {
  info: SandboxInfo
  env: Record<string, string>
}

export class NoneProvider implements SandboxProvider {
  readonly name = 'none'
  readonly capabilities: SandboxCapabilities = {
    boundary: 'none',
    // Its home and workdir, kept as tars beside its boxes (`TarSnapshots`).
    snapshot: 'filesystem',
    pause: false,
    restart: true,
    share: 'live',
    nested: 'none',
    egress: 'node-proxy',
    limits: false,
    billing: 'own-hardware',
    why: WHY,
  }
  private readonly root: string
  private readonly kept: TarSnapshots

  constructor(options: NoneOptions) {
    this.root = options.root
    // A dot first: no box can be called that (`SANDBOX_ID`).
    this.kept = new TarSnapshots({
      dir: join(options.root, '.snapshots'),
      provider: 'none',
      scratch: (box) => join(dirname(box.info.workdir), 'tade-snapshot.tar'),
    })
  }

  async probe(): Promise<Availability> {
    return { ok: true, detail: 'no sandbox: work runs on this machine as the node’s user' }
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
      workdir: join(dir, 'work'),
      user: { name: me.username, uid: me.uid, home: join(dir, 'home') },
      egress: spec.egress?.socket ?? null,
      created: new Date().toISOString(),
    }
    const saved: Saved = { info, env: { ...spec.env } }
    // Its secrets are held by the box in memory, and never here.
    await writeKept(join(dir, 'box.json'), `${JSON.stringify(saved, null, 2)}\n`)
    const box = new NoneBox(saved, dir, spec.secrets ?? {}, this.kept)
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
    // A box made before its file was kept as a key is narrowed as it is taken back.
    await narrowKept(join(dir, 'box.json'))
    // And one made before its secrets were held apart has them taken out of it.
    const env = withoutSecrets(saved.env, secrets)
    if (env) {
      saved.env = env
      await writeKept(join(dir, 'box.json'), `${JSON.stringify(saved, null, 2)}\n`)
    }
    return new NoneBox(saved, dir, secrets, this.kept)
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
  return JSON.parse(text) as Saved
}

class NoneBox implements Sandbox {
  readonly info: SandboxInfo
  private readonly env: Record<string, string>
  /** Its spec's secrets (`SandboxSpec.secrets`), in every process's environment and nowhere on disk. */
  private readonly secrets: Readonly<Record<string, string>>
  private readonly dir: string
  private readonly kept: TarSnapshots
  private readonly terminals = new Set<SandboxTerminal>()

  constructor(
    saved: Saved,
    dir: string,
    secrets: Readonly<Record<string, string>>,
    kept: TarSnapshots,
  ) {
    this.info = saved.info
    this.dir = dir
    this.kept = kept
    this.secrets = secrets
    this.env = {
      ...baseEnv({
        home: saved.info.user.home,
        user: saved.info.user.name,
        provider: 'none',
        path: BOX_PATH,
      }),
      ...saved.env,
    }
  }

  private inside(path: string): string {
    return isAbsolute(path) ? path : join(this.info.workdir, path)
  }

  /**
   * Where a program starts, and its `PWD` saying so as a shell's `cd` would: a
   * shell's `pwd` then says the folder as the box names it, not as the system
   * resolves it (on macOS /tmp is /private/tmp). One that does not name the
   * folder is ignored by the shell, so a caller's own is still allowed.
   */
  private startIn(cwd: string | undefined): { cwd: string; env: { PWD: string } } {
    const at = this.inside(cwd ?? this.info.workdir)
    return { cwd: at, env: { PWD: at } }
  }

  exec(argv: readonly string[], options: ExecOptions = {}): Promise<Executed> {
    const start = this.startIn(options.cwd)
    return collect(argv, {
      cwd: start.cwd,
      env: { ...this.env, ...this.secrets, ...start.env, ...options.env },
      ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    })
  }

  terminal(argv: readonly string[], options: TerminalOptions): SandboxTerminal {
    const [file, ...args] = argv
    if (!file) throw new Error('there is no program to run')
    const start = this.startIn(options.cwd)
    const pty = openPty(file, args, {
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: start.cwd,
      env: { ...this.env, ...this.secrets, ...start.env, TERM: 'xterm-256color', ...options.env },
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
    const [command, ...args] = argv
    if (!command) throw new Error('there is no program to run')
    // Nothing between this machine and the box: the program itself, with the
    // box's environment in place of the node's, in the box's folder — and its
    // secrets, but for a terminal's, whose line is anybody's to read.
    const start = this.startIn(options.cwd)
    return {
      command,
      args,
      env: {
        ...this.env,
        ...(options.terminal ? {} : this.secrets),
        ...start.env,
        ...(options.terminal ? { TERM: 'xterm-256color' } : {}),
        ...options.env,
      },
      cwd: start.cwd,
    }
  }

  async read(path: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.inside(path)))
  }

  async write(path: string, bytes: Uint8Array | string, mode?: number): Promise<void> {
    const at = this.inside(path)
    // A box with no boundary may still only be written into through its own folder.
    const from = relative(this.dir, at)
    // On another drive there is no way from one to the other, and `relative` says the whole path.
    if (from.startsWith('..') || isAbsolute(from)) {
      throw new Error(`${path} is outside the box’s folder`)
    }
    await mkdir(dirname(at), { recursive: true })
    await writeFile(at, bytes, mode === undefined ? {} : { mode })
  }

  snapshot(id: string): Promise<SnapshotInfo> {
    return this.kept.take(this, id)
  }

  async pause(): Promise<void> {
    throw new Unsupported('none', 'pause a box', WHY.pause)
  }

  async resume(): Promise<void> {
    throw new Unsupported('none', 'resume a box', WHY.pause)
  }

  /**
   * There is nothing to start: a box that contains nothing is its folder. What
   * it started is ended (`endStartedIn`), as a box stopping ends what runs in
   * it, and its folder is kept as it is. One whose folder has gone is gone.
   */
  async restart(): Promise<void> {
    if (!existsSync(join(this.dir, 'box.json')))
      throw new Error(`${this.info.id} cannot be started again: its folder ${this.dir} is gone`)
    for (const term of [...this.terminals]) term.close()
    await endStartedIn(this.info.user.home)
    this.info.state = 'running'
  }

  async destroy(): Promise<void> {
    for (const term of [...this.terminals]) term.close()
    await endStartedIn(this.info.user.home)
    await removeFolder(this.dir)
  }
}

const END_GRACE_MS = 250
const END_KILL_MS = 5_000
const REMOVE_RETRY_MS = 1_000
const END_POLL_MS = 20

/**
 * Every process still running that a box started, ended: "gone, with
 * everything in it" (`Sandbox.destroy`). A box with no boundary has no
 * namespace to tear down, and a program started to outlive its command (a
 * node's relay, `nohup … &`) is in no group anybody is holding, so they are
 * found by what each started with: this box's own `HOME`, which is a folder
 * no other box or program has. Found again after a restart too, which a list
 * of process groups kept in memory would not be. Linux's `/proc`; where there
 * is none, `ps` (`startedInByPs`); where neither can say, nothing here can find
 * them, and that is said rather than passed.
 *
 * They are told to end first, and waited for: a process can write in its box
 * as it closes, and removing the folder underneath it can fail with ENOTEMPTY.
 * One that ignores the request is killed after a bounded grace period, then
 * waited for again rather than left running beside a removed folder — up to
 * `END_KILL_MS`, past which what is still there is said by pid and, where
 * `/proc` says it, its state: one in uninterruptible sleep (`D`) cannot take
 * a SIGKILL until the kernel lets it go, and nothing here can make it. A
 * zombie (`Z`) has ended — it runs nothing and writes nothing, and is its
 * parent's to reap — so it is not waited for at all.
 */
export async function endStartedIn(
  home: string,
  proc = '/proc',
  ps: readonly string[] = ['ps'],
): Promise<void> {
  let pids = await startedIn(home, proc, ps)
  if (pids.length === 0) return
  for (const pid of pids) end(pid, 'SIGTERM')

  const grace = Date.now() + END_GRACE_MS
  while (Date.now() < grace) {
    await sleep(END_POLL_MS)
    pids = await startedIn(home, proc, ps)
    if (pids.length === 0) return
  }
  for (const pid of pids) end(pid, 'SIGKILL')

  const killed = Date.now() + END_KILL_MS
  while (pids.length > 0) {
    if (Date.now() >= killed) {
      const left = await Promise.all(
        pids.map(async (pid) => {
          const state = await stateOf(proc, pid)
          return state === 'D' ? `${pid} (in uninterruptible sleep, D)` : String(pid)
        }),
      )
      throw new Error(
        `what the box at ${home} left running did not end after SIGKILL: ${left.join(', ')}`,
      )
    }
    await sleep(END_POLL_MS)
    pids = await startedIn(home, proc, ps)
    for (const pid of pids) end(pid, 'SIGKILL')
  }
}

/**
 * A process's state letter, as `/proc/<pid>/stat` says it after the command's
 * closing parenthesis (which a command may itself contain, so the last one),
 * or null where there is no such file to read — no `/proc`, or gone since,
 * as `startedIn` passes over an environment it cannot read. Anything else is
 * thrown, as there.
 */
async function stateOf(proc: string, pid: number): Promise<string | null> {
  let stat: string
  try {
    stat = await readFile(join(proc, String(pid), 'stat'), 'utf8')
  } catch (cause) {
    if (isMissing(cause, true) || (cause as NodeJS.ErrnoException).code === 'ESRCH') return null
    throw cause
  }
  return /^\s*(\S)/.exec(stat.slice(stat.lastIndexOf(')') + 1))?.[1] ?? null
}

/** The processes whose environment names this box's home, by the machine's own process list. */
async function startedIn(home: string, proc: string, ps: readonly string[]): Promise<number[]> {
  let names: string[]
  try {
    names = (await readdir(proc)).filter((name) => /^\d+$/.test(name))
  } catch (cause) {
    if (!isMissing(cause)) throw cause
    return (await startedInByPs(home, ps, proc)).filter(running)
  }
  const mark = Buffer.from(`\0HOME=${home}\0`)
  const found: number[] = []
  for (const name of names) {
    const pid = Number(name)
    if (pid === process.pid) continue
    let environ: Buffer
    try {
      environ = await readFile(join(proc, name, 'environ'))
    } catch (cause) {
      // Gone since the folder was read, or somebody else's process: neither is this box's.
      if (isMissing(cause, true) || (cause as NodeJS.ErrnoException).code === 'ESRCH') continue
      throw cause
    }
    if (!Buffer.concat([Buffer.from('\0'), environ]).includes(mark)) continue
    // Ended, though its parent has not reaped it yet: nothing left to end or wait for.
    if ((await stateOf(proc, pid)) === 'Z') continue
    found.push(pid)
  }
  return found.filter(running)
}

/** Whether a pid is still a process, rather than a stale entry in a process listing. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function end(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ESRCH') throw cause
  }
}

/** Remove a box after its writers are gone, allowing a final write to race the first removal. */
async function removeFolder(dir: string): Promise<void> {
  const deadline = Date.now() + REMOVE_RETRY_MS
  for (;;) {
    try {
      await rm(dir, { recursive: true, force: true })
      return
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOTEMPTY' || Date.now() >= deadline)
        throw cause
      await sleep(END_POLL_MS)
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * This user's processes that started with `HOME=<home>`, where there is no
 * `/proc` (macOS): BSD `ps -E` prints a process's environment after its
 * arguments, so each line is read against the same process's line without
 * `-E`, and only what follows the arguments is its environment — a command
 * that merely names the box's home is not one of its processes. macOS shows
 * no environment for its own signed programs (`/bin/sh`, `sleep`), so one of
 * those left running in a box is not found; what Tade starts in one (node, its
 * relay, a harness) is.
 */
async function startedInByPs(home: string, ps: readonly string[], proc: string): Promise<number[]> {
  const look = async (flags: string): Promise<Map<number, string>> => {
    const ran = await collect([...ps, flags, '-o', 'pid=,command='], {
      env: { ...process.env, LC_ALL: 'C' },
      timeoutMs: 10_000,
    }).catch((cause: Error) => ({ code: null, stdout: '', stderr: cause.message }))
    if (ran.code !== 0) {
      throw new Error(
        `there is no ${proc} here, and ${ps.join(' ')} ${flags} could not list processes either (${ran.stderr.trim() || `it ended ${ran.code}`}), so what the box at ${home} left running may still be running`,
      )
    }
    const lines = new Map<number, string>()
    for (const line of ran.stdout.split('\n')) {
      const found = /^\s*(\d+) (.*)$/.exec(line)
      if (found) lines.set(Number(found[1]), found[2] as string)
    }
    return lines
  }
  const bare = await look('-wwx')
  const withEnv = await look('-wwxE')
  const pids: number[] = []
  for (const [pid, line] of withEnv) {
    const command = bare.get(pid)
    // Gone between the two looks, or another process since under the same pid.
    if (command === undefined || !line.startsWith(command) || pid === process.pid) continue
    if (` ${line.slice(command.length)} `.includes(` HOME=${home} `)) pids.push(pid)
  }
  return pids
}
