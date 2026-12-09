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

async function stat(pid: number): Promise<Stat | null | 'gone'> {
  try {
    return statOf(await readFile(`/proc/${pid}/stat`, 'utf8'))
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
export async function leaderGone(pid: number): Promise<boolean> {
  const own = await stat(pid)
  if (own === null || own === 'gone' || own.session === pid) return false
  const leader = await stat(own.session)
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
