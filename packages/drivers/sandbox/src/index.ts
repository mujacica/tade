import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import type { RequiredProgram } from '@tade/core'
import type { AdoptHint, Availability, LaneHandle, LaneSpec } from '@tade/drivers-core'
import { quote, TmuxDriver, type TmuxPlace } from '@tade/drivers-tmux'
import type { Sandbox } from '@tade/sandboxes-core'

// Lanes inside a box: tmux running there, holding every lane, so an agent in a
// box goes on working when the node that started it is restarted, and the
// node started again finds it (`adopt`) — the design's sandbox driver (§6.2).
//
// It is the tmux driver, run somewhere else (`TmuxPlace`): every tmux it asks
// and the client it keeps are started by the line the box hands over for a
// program inside it (`Sandbox.program`), and a lane's output is written by
// `cat` inside the box into a folder the box shares with this machine, at the
// same path, where the poll reads it. Everything the tmux driver learned —
// ordering writes, the kept client, piping in the same breath as the window,
// a dead pane that is not yet a written-down pipe — holds here as it does
// there, because it is the same code.
//
// **The server is the box's, by a path in the box's own home** (`-S`), never a
// name: tmux falls back to `/tmp` for a folder it cannot use, and in a box with
// no boundary (`none`) that is this machine's `/tmp`, where a name could reach
// this machine's own lanes. A path can only fail.
//
// **Nothing of this machine's environment reaches the box**: the tmux client
// runs with what the box hands over and nothing else, and that is what the
// server — started by the first client — gives every lane.
//
// **A process id tmux names is the box's** unless the box contains nothing
// (`sharesProcesses`), so for any other the tmux driver reports no pid and its
// looks at `/proc` and its signals stay off (`ownProcesses: false`): the same
// number here is somebody else's process, and a status probe or a test that
// signalled it would be signalling theirs. What the looks were for is a
// client that outlived its terminal and a tmux that never looked at a child;
// the first is a person's terminal, which a box's lanes are opened in over
// `tade/1` instead, and the second is answered by the tmux driver's grace.
//
// **Not in the workbench's registry**, which makes a driver out of a config:
// one of these is made by a node for a box it holds (`@tade/node`), and a
// `workspace.driver: sandbox` nothing could give a box to would be a setting
// Tade accepts and cannot keep.

export interface SandboxDriverOptions {
  /** The box the lanes run in. */
  box: Sandbox
  /**
   * A folder of this machine's the box sees at the same path and may write
   * into (`SandboxSpec.shared`): where a lane's output is written there and
   * read here. Its own, made by whoever made the box, and never shared with
   * another box.
   */
  folder: string
  /**
   * Whether the box's processes are this machine's own, by the same ids — a
   * box with no boundary (`SandboxCapabilities.boundary: 'none'`). Only then
   * does a lane have a pid, and only then does the driver look at `/proc` or
   * signal anything tmux names. Not unless said.
   */
  sharesProcesses?: boolean
  /**
   * The folder in the box its tmux keeps its server's socket in: the box's
   * own home's `.tade-tmux` unless said. A box whose home is deep in this
   * machine's (one with no boundary keeps it in the node's) is given a short
   * folder of its own here, because a socket's path is held to about a
   * hundred bytes; never a shared one, and never another box's.
   */
  serverDir?: string
  /** The session holding one window per lane. */
  session?: string
  /** How often output and dead panes are checked. */
  pollMs?: number
  trouble?: (problem: Error) => void
}

/** Where in the box tmux keeps its server's socket: the box's own home, never a shared folder. */
const SERVER_DIR = '.tade-tmux'

/**
 * The longest a socket's path may be: a Unix socket's is held to 104 bytes on
 * macOS and 108 on Linux, and tmux says only "File name too long" past it.
 */
export const SOCKET_PATH_MAX = 100

/** The socket's own name in its folder. */
const SOCKET = 'lanes'

/** Where a box's tmux server's socket is: in `serverDir`, or the box's own home. */
export function serverSocket(home: string, serverDir?: string): string {
  return `${serverDir ?? `${home}/${SERVER_DIR}`}/${SOCKET}`
}

/**
 * Why a socket cannot be at a path, naming it and the limit; null where it can.
 * Said before tmux is asked, which would say only that a name is too long.
 */
export function socketTooLong(socket: string): string | null {
  const bytes = Buffer.byteLength(socket)
  return bytes > SOCKET_PATH_MAX
    ? `its lanes' tmux socket ${socket} would be ${bytes} bytes long, past the ${SOCKET_PATH_MAX} a socket's path may be: give it a shorter folder`
    : null
}

export class SandboxDriver extends TmuxDriver {
  override readonly id = 'sandbox'
  override readonly programs: readonly RequiredProgram[] = [
    {
      command: 'tmux',
      title: 'tmux',
      // A box sees the machine's programs (gVisor's image is the host's), so
      // the tmux that holds its lanes is this machine's.
      why: 'holding the lanes inside each box, so agents go on working when the node restarts',
      versionArgs: ['-V'],
      oldest: '3.2',
      install: { brew: 'tmux', apt: 'tmux', dnf: 'tmux' },
    },
  ]
  private readonly box: Sandbox
  private readonly serverDir: string
  /** The server's folder made in the box, once. */
  private made: Promise<void> | null = null

  constructor(opts: SandboxDriverOptions) {
    const serverDir = opts.serverDir ?? `${opts.box.info.user.home}/${SERVER_DIR}`
    super({
      socketPath: serverSocket(opts.box.info.user.home, serverDir),
      session: opts.session ?? 'tade',
      env: {},
      place: inBox(opts.box, opts.folder, opts.sharesProcesses ?? false),
      ...(opts.pollMs === undefined ? {} : { pollMs: opts.pollMs }),
      ...(opts.trouble ? { trouble: opts.trouble } : {}),
    })
    this.box = opts.box
    this.serverDir = serverDir
  }

  override async available(): Promise<Availability> {
    try {
      await this.ready()
    } catch (cause) {
      return { ok: false, reason: (cause as Error).message }
    }
    return super.available()
  }

  override async open(spec: LaneSpec): Promise<LaneHandle> {
    await this.ready()
    return super.open(spec)
  }

  override async adopt(hint: AdoptHint): Promise<LaneHandle[]> {
    await this.ready()
    return super.adopt(hint)
  }

  /** The folder the server's socket goes in, made in the box where there is none. */
  private ready(): Promise<void> {
    const tooLong = socketTooLong(`${this.serverDir}/${SOCKET}`)
    if (tooLong) return Promise.reject(new Error(`${this.box.info.id}: ${tooLong}`))
    this.made ??= this.box
      .exec(['mkdir', '-p', '-m', '700', this.serverDir], { timeoutMs: 10_000 })
      .then((ran) => {
        if (ran.code !== 0) throw new Error(ran.stderr.trim() || `mkdir exited ${ran.code}`)
      })
      .catch((cause: Error) => {
        // Asked again next time: a box that could not then may by then.
        this.made = null
        throw new Error(`${this.box.info.id} has no folder for its lanes' tmux: ${cause.message}`)
      })
    return this.made
  }
}

/** A box as the place tmux runs (`TmuxPlace`). */
export function inBox(box: Sandbox, folder: string, sharesProcesses: boolean): TmuxPlace {
  return {
    start: (argv, env) => box.program(argv, { env }),
    line: (argv) => {
      const started = box.program(argv, { terminal: true })
      const env = Object.entries(started.env).map(([key, value]) => `${key}=${value}`)
      // A person's terminal has an environment of its own, and none of it is the box's.
      return `cd ${quote([started.cwd])} && exec ${quote(['env', '-i', ...env, started.command, ...started.args])}`
    },
    find: async (command, env) => {
      const ran = await box.exec(['sh', '-c', 'command -v -- "$0"', command], {
        env,
        timeoutMs: 10_000,
      })
      const found = ran.stdout.split('\n')[0]?.trim() ?? ''
      return ran.code === 0 && found !== '' ? found : null
    },
    folder: () => mkdtempSync(join(folder, 'lanes-')),
    ownProcesses: sharesProcesses,
  }
}
