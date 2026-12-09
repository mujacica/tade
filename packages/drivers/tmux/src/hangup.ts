import { readFile } from 'node:fs/promises'

// A terminal that closed while something else still held its other end.
//
// A terminal window closing closes its end of the pty (the master), and the
// kernel hangs up the tmux client running in it. Where anything else still
// holds that master, closing it hangs up nothing, and what ends the client is
// the shell it was started from ending: on Linux a session leader that ends
// hangs up its terminal and sends SIGHUP to its foreground job
// (`disassociate_ctty`). gVisor does not (`sandboxes/gvisor/test/hangup.test.ts`),
// so there the client outlived its terminal, tmux listed it attached, and the
// lane kept the closed terminal's size for good.
//
// Something else holding the master is ordinary: node-pty opens it without
// close-on-exec, so every program a process starts after opening a terminal
// inherits it — the tmux client a Tade started again keeps for its looks
// (`control.ts`) held the master of every terminal open before it. Measured in
// gVisor (release-20261130.0): the reproducer is `HELD` in
// `sandboxes/gvisor/test/held.test.ts`.
//
// So the driver sends the hang-up the kernel would have: a client whose
// session's leader has ended is told SIGHUP, which is how tmux's own client
// takes a terminal that went (it lets go and ends). On Linux the kernel
// already has, and this finds nothing. Read out of `/proc`, so where there is
// none — macOS — it can never tell, and leaves every client be.

/** How often the clients are looked at: a closed terminal is let go of within this, and no poll pays for it. */
export const HANGUP_LOOK_MS = 1_000

/** What `/proc/<pid>/stat` says of a process: its state, and the session it is in. */
interface Stat {
  state: string
  session: number
}

/** The fields after the command's name, which may itself hold spaces and brackets. */
export function statOf(text: string): Stat | null {
  const after = text.slice(text.lastIndexOf(')') + 2).split(' ')
  const [state = '', , , session = ''] = after
  const n = Number(session)
  return state !== '' && Number.isInteger(n) && n > 0 ? { state, session: n } : null
}

/** How a `/proc/<pid>/stat` is read: the machine's own, or a test's. */
export type ReadProc = (path: string) => Promise<string>

const readProc: ReadProc = (path) => readFile(path, 'utf8')

async function stat(pid: number, read: ReadProc): Promise<Stat | null | 'gone'> {
  try {
    return statOf(await read(`/proc/${pid}/stat`))
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' : null
  }
}

/**
 * Whether the session `pid` is in has lost its leader: true only where that
 * was read. A leader that is a zombie has ended — Linux hangs up at the end,
 * not at the reaping — and a pid since taken by another process is not the
 * leader unless it leads that session. Anything that cannot be read is false.
 */
export async function leaderGone(pid: number, read: ReadProc = readProc): Promise<boolean> {
  const own = await stat(pid, read)
  if (own === null || own === 'gone' || own.session === pid) return false
  const leader = await stat(own.session, read)
  if (leader === null) return false
  return leader === 'gone' || leader.state === 'Z' || leader.session !== own.session
}

/** Hang up a client the kernel should have: gone already, or not ours to signal, is nothing to do. */
export function hangUp(pid: number): void {
  try {
    process.kill(pid, 'SIGHUP')
  } catch (cause) {
    // Ended between the look and this, or not this user's: either way, nothing left to do.
    const code = (cause as NodeJS.ErrnoException).code
    if (code !== 'ESRCH' && code !== 'EPERM') throw cause
  }
}

/** A terminal tmux lists as looking at a window: its client's pid, and the window. */
export interface Looking {
  id: string
  window: string
}

export interface HangUpsOptions {
  read?: ReadProc
  /** How a client is hung up; `hangUp` unless a test counts them. */
  signal?: (pid: number) => void
  now?: () => number
}

/**
 * The terminals looking at the lanes, less any whose terminal went without
 * tmux being told, which are hung up as the kernel would have. Looked for
 * once a second (`HANGUP_LOOK_MS`) rather than on every poll — the poll runs
 * forty times a second — and then at most two reads of `/proc` for each
 * terminal on a live lane, none for one already hung up: what a look costs is
 * held per terminal by `test/hangup-cost.test.ts`. One hung up stays out until
 * tmux stops listing it, so the lane is not made its size again while it goes.
 */
export class HangUps {
  private lookedAt = Number.NEGATIVE_INFINITY
  private readonly hungUp = new Set<string>()
  private readonly read: ReadProc
  private readonly signal: (pid: number) => void
  private readonly now: () => number

  constructor(opts: HangUpsOptions = {}) {
    this.read = opts.read ?? readProc
    this.signal = opts.signal ?? hangUp
    this.now = opts.now ?? Date.now
  }

  /** `viewers` less those hung up; `windows` are the live lanes' windows, the only ones looked at. */
  async without<T extends Looking>(viewers: T[], windows: ReadonlySet<string>): Promise<T[]> {
    const listed = new Set(viewers.map((one) => one.id))
    for (const id of this.hungUp) if (!listed.has(id)) this.hungUp.delete(id)
    const now = this.now()
    if (now - this.lookedAt >= HANGUP_LOOK_MS) {
      this.lookedAt = now
      for (const one of viewers) {
        if (!windows.has(one.window) || this.hungUp.has(one.id)) continue
        if (!(await leaderGone(Number(one.id), this.read))) continue
        this.signal(Number(one.id))
        this.hungUp.add(one.id)
      }
    }
    return this.hungUp.size === 0 ? viewers : viewers.filter((one) => !this.hungUp.has(one.id))
  }
}
