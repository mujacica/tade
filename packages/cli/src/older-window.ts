import { runProgram } from '@tade/core'
import { heldBy } from '@tade/workbench/lock'
import { type CheckoutRunning, runningCheckout } from '@tade/workbench/programs'
import { openedAs } from '@tade/workbench/upgrade'

// A window keeps the code it opened with for as long as it stays open — days,
// across an update — while a command run in a shell runs what is checked out
// now. What the command writes for the window to read (`web-devices.jsonl`,
// `config.yaml`) is in the newest shape, and an older window's reader may skip
// it: that is how a device `tade web pair` let in was refused as having no
// session (TADE-Y). Readers are made to tolerate what they can; this is the
// sentence for the rest, said by the command that wrote it.
//
// By commit, out of the window's own `tade_opened` (a reload keeps the pid
// and writes a newer one), and only where git here places the window's commit
// as an ancestor of this one's: a window ahead, apart, on an install, or one
// git could not place says nothing, because "older" is the one claim made.

/** How long git is given to place one commit against another. */
const PLACE_MS = 5_000

const SHA = /^[0-9a-f]{40}$/

/**
 * The line to say where a window is open on this home and runs a commit older
 * than this process's, or null — none open, the same commit, or nothing here
 * can say it is older. Throws only where the journal could not be read, which
 * the caller says rather than taking it for "not older".
 */
export async function olderWindow(
  home: string,
  here: CheckoutRunning | null = runningCheckout(),
): Promise<string | null> {
  if (here === null) return null
  const pid = await heldBy(home)
  if (pid === null) return null
  const there = (await openedAs(home, pid))?.commit
  if (typeof there !== 'string' || !SHA.test(there) || there === here.commit) return null
  const placed = await runProgram('git', ['merge-base', '--is-ancestor', there, here.commit], {
    cwd: here.root,
    timeoutMs: PLACE_MS,
  })
  if (placed.code !== 0) return null
  return `the window open on this home runs ${there.slice(0, 9)}, older than this ${here.commit.slice(0, 9)}: reload it (its strip says \`reload Tade\`) before what this just wrote takes effect`
}
