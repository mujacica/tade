import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'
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
  type ProgramOptions,
  type Sandbox,
  type SandboxCapabilities,
  type SandboxInfo,
  type SandboxProvider,
  type SandboxSpec,
  type SandboxTerminal,
  type TerminalOptions,
  Unsupported,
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
  snapshot: 'a folder on this machine is kept as it is; there is nothing to snapshot',
  pause:
    'its programs are ordinary processes on this machine, which nothing groups to stop together',
  nested: 'it runs whatever this machine runs, with nothing between',
  limits: 'nothing caps a process on this machine beyond what caps the node itself',
} as const

interface Saved {
  info: SandboxInfo
  env: Record<string, string>
}

export class NoneProvider implements SandboxProvider {
  readonly name = 'none'
  readonly capabilities: SandboxCapabilities = {
    boundary: 'none',
    snapshot: 'none',
    pause: false,
    nested: 'none',
    egress: 'node-proxy',
    limits: false,
    billing: 'own-hardware',
    why: WHY,
  }
  private readonly root: string

  constructor(options: NoneOptions) {
    this.root = options.root
  }

  async probe(): Promise<Availability> {
    return { ok: true, detail: 'no sandbox: work runs on this machine as the node’s user' }
  }

  async create(spec: SandboxSpec): Promise<Sandbox> {
    checkSpec(spec)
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
    await writeFile(join(dir, 'box.json'), `${JSON.stringify(saved, null, 2)}\n`)
    return new NoneBox(saved, dir)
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

  async reopen(id: string): Promise<Sandbox | null> {
    const dir = join(this.root, id)
    const saved = await readSaved(dir)
    return saved ? new NoneBox(saved, dir) : null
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
  private readonly dir: string
  private readonly terminals = new Set<SandboxTerminal>()

  constructor(saved: Saved, dir: string) {
    this.info = saved.info
    this.dir = dir
    this.env = {
      ...baseEnv({ home: saved.info.user.home, user: saved.info.user.name, provider: 'none' }),
      ...saved.env,
    }
  }

  private inside(path: string): string {
    return isAbsolute(path) ? path : join(this.info.workdir, path)
  }

  exec(argv: readonly string[], options: ExecOptions = {}): Promise<Executed> {
    return collect(argv, {
      cwd: this.inside(options.cwd ?? this.info.workdir),
      env: { ...this.env, ...options.env },
      ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    })
  }

  terminal(argv: readonly string[], options: TerminalOptions): SandboxTerminal {
    const [file, ...args] = argv
    if (!file) throw new Error('there is no program to run')
    const pty = openPty(file, args, {
      name: 'xterm-256color',
      cols: options.cols,
      rows: options.rows,
      cwd: this.inside(options.cwd ?? this.info.workdir),
      env: { ...this.env, TERM: 'xterm-256color', ...options.env },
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
    // box's environment in place of the node's, in the box's folder.
    return {
      command,
      args,
      env: {
        ...this.env,
        ...(options.terminal ? { TERM: 'xterm-256color' } : {}),
        ...options.env,
      },
      cwd: this.inside(options.cwd ?? this.info.workdir),
    }
  }

  async read(path: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.inside(path)))
  }

  async write(path: string, bytes: Uint8Array | string, mode?: number): Promise<void> {
    const at = this.inside(path)
    // A box with no boundary may still only be written into through its own folder.
    if (relative(this.dir, at).startsWith('..')) {
      throw new Error(`${path} is outside the box’s folder`)
    }
    await mkdir(dirname(at), { recursive: true })
    await writeFile(at, bytes, mode === undefined ? {} : { mode })
  }

  async pause(): Promise<void> {
    throw new Unsupported('none', 'pause a box', WHY.pause)
  }

  async resume(): Promise<void> {
    throw new Unsupported('none', 'resume a box', WHY.pause)
  }

  async destroy(): Promise<void> {
    for (const term of [...this.terminals]) term.close()
    await endStartedIn(this.info.user.home)
    await rm(this.dir, { recursive: true, force: true })
  }
}

/**
 * Every process still running that a box started, ended: "gone, with
 * everything in it" (`Sandbox.destroy`). A box with no boundary has no
 * namespace to tear down, and a program started to outlive its command (a
 * node's relay, `nohup … &`) is in no group anybody is holding, so they are
 * found by what each started with: this box's own `HOME`, which is a folder
 * no other box or program has. Found again after a restart too, which a list
 * of process groups kept in memory would not be. Linux's `/proc`; where there
 * is none, nothing here can find them, and that is said rather than passed.
 */
export async function endStartedIn(home: string, proc = '/proc'): Promise<void> {
  let pids: string[]
  try {
    pids = (await readdir(proc)).filter((name) => /^\d+$/.test(name))
  } catch (cause) {
    if (isMissing(cause)) {
      throw new Error(
        `there is no ${proc} here to find what the box at ${home} left running, so it may still be running`,
      )
    }
    throw cause
  }
  const mark = Buffer.from(`\0HOME=${home}\0`)
  for (const pid of pids) {
    if (Number(pid) === process.pid) continue
    let environ: Buffer
    try {
      environ = await readFile(join(proc, pid, 'environ'))
    } catch (cause) {
      // Gone since the folder was read, or somebody else's process: neither is this box's.
      if (isMissing(cause, true) || (cause as NodeJS.ErrnoException).code === 'ESRCH') continue
      throw cause
    }
    if (!Buffer.concat([Buffer.from('\0'), environ]).includes(mark)) continue
    try {
      process.kill(Number(pid), 'SIGKILL')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ESRCH') throw cause
    }
  }
}
