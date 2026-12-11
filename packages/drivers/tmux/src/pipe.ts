import { lstatSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// How a lane's output gets out of tmux: `pipe-pane` hands what the pane prints
// to `cat`, which appends it to a file of this instance's that the poller
// reads. Two things about that are easy to get wrong, and what a command that
// prints and exits at once said is what either costs: the pipe has to be
// attached in the invocation that opens the window (`open` in `index.ts`), and
// tmux calling a pane dead is not `cat` having written down the last of it
// (`written`, read by `reap`).

/**
 * The `pipe-pane` that writes what a pane prints to `pipe`, and says when it
 * has written the last of it.
 *
 * `cat` ends when tmux closes the pipe — as the pane dies from tmux 3.8, and
 * only with the window before that — and takes the file's write permission
 * away once it has: the one way to say so that adds nothing to the folder. A
 * marker file would be one more entry made after a lane was closed, in a
 * folder `shutdown` may be removing at that moment.
 */
export function piping(window: string, pipe: string): string[] {
  const file = shellArg(pipe)
  return ['pipe-pane', '-O', '-t', window, `cat >> ${file}; chmod a-w ${file}`]
}

/**
 * Whether the `cat` writing `pipe` has written the last of it and ended. A
 * file not there yet is a `cat` that has not started, which is not one that
 * has finished.
 */
export function written(pipe: string): boolean {
  // The file itself, never what a link in its place points at (`OutputFolder`).
  const file = lstatSync(pipe, { throwIfNoEntry: false })
  return file !== undefined && (file.mode & 0o222) === 0
}

/**
 * Whether what a dead pane's pipe has written holds the last line the pane
 * drew: `rows` its capture down to its foot, `written` the tail of its file.
 *
 * Where tmux keeps a dead pane's pipe open (3.3a–3.7) `cat` never ends, so it
 * never says it is done (`written`), and a `cat` the machine was slow to run
 * left a lane that printed and exited at once reported exited with nothing
 * heard — one lane in eight on CI's 3.6, every time with `cat` held back. tmux
 * hands the pipe the last of it before it calls the pane dead, so the dead
 * pane's own rows are what is still to come, and the last of them is enough.
 * Compared without whitespace or escapes, because a drawn row is laid out and
 * the bytes are not; one drawn in a way the bytes never spelled — written over
 * after a `\r` — is waited for as long as a status is, and no longer.
 */
export function caughtUp(rows: readonly string[], written: string): boolean {
  const drawn = rows.map(squash).filter((row) => row !== '')
  // tmux's own word on a dead pane is drawn on it and never went down the pipe.
  if (drawn.at(-1)?.startsWith(DEAD)) drawn.pop()
  const last = drawn.at(-1)
  return last === undefined || squash(written.replace(SEQUENCES, '')).includes(last)
}

/** How `remain-on-exit-format` starts, as every tmux the driver runs on says it, squashed. */
const DEAD = 'Paneisdead('

// biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences are what it takes out.
const SEQUENCES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]*[0-~])/g

/** A row or a stretch of bytes as the characters that show, with nothing between them. */
function squash(text: string): string {
  return text.replace(/[\s\p{Cc}]+/gu, '')
}

/**
 * The folder a driver's pipe files go in. Made when the first lane needs one,
 * not with the driver: a driver is made just to be asked whether tmux is here
 * (`chooseDriver`, `tade setup --check`), and one that tmux was not here for was
 * never let go of, so it left an empty folder behind each time. Removed by
 * `remove`, after which the next lane makes another.
 */
export class OutputFolder {
  private dir: string | null = null
  private n = 0
  private readonly make: () => string

  /**
   * `make` is where the folder is made: this machine's temporary folder, or
   * one a box writes into and this machine reads (`place.ts`). What is in a
   * folder somebody else can write to is read as it is — every read here and
   * in the driver refuses to follow a link — so a box cannot swap one of this
   * machine's files in for its output.
   */
  constructor(make: () => string = () => mkdtempSync(join(tmpdir(), 'tade-tmux-'))) {
    this.make = make
  }

  /** A new file for one lane's output, or for what one read of a lane's rows found (`read`). */
  next(kind: 'lane' | 'read' = 'lane'): string {
    if (this.dir === null) this.dir = this.make()
    return join(this.dir, `${kind}-${++this.n}.out`)
  }

  /** Take the folder away, retrying where tmux may still be writing to it. */
  remove(retry: boolean): void {
    if (this.dir === null) return
    const retries = retry ? { maxRetries: 5, retryDelay: 20 } : {}
    rmSync(this.dir, { recursive: true, force: true, ...retries })
    this.dir = null
  }
}

// And how a value gets into tmux whole, through tmux and the shell it hands
// some of them to.

/**
 * An argument tmux reads as itself. tmux ends a command at any argument that
 * ends in `;`, not only at a `;` on its own, so a lane's directory or a value
 * of its environment that ended in one split the call opening it, and what
 * followed was read as a command: `unknown command`. An argument ending in
 * `\;` is tmux's way of saying a `;` that ends nothing.
 */
export function literal(arg: string): string {
  return arg.endsWith(';') ? `${arg.slice(0, -1)}\\;` : arg
}

export function quote(argv: string[]): string {
  return argv.map(shellArg).join(' ')
}

export function shellArg(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}
