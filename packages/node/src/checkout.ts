import { createHash } from 'node:crypto'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { runProgram } from '@tade/core'

// The task's repository in its box (design §6.2): a checkout on its branch,
// made by the node outside the box, in a folder of the node's the box sees at
// the same path (`SandboxSpec.shared`) — its agent's working folder. The same
// path inside and out is what lets the server's Tade run a tool for the agent
// where it works (`call`'s `cwd`) on a machine that is both, and lets the
// node's supervision read what the agent's harness writes about it.
//
// **Plain, every time** — phase 1's: a clone of the repository, its branch
// checked out, and nothing else. Blueprints, snapshots and warm mirrors are
// phase 4's.
//
// **Never the repository's own files**: cloned with `--no-hardlinks`, so the
// objects in the box are copies. A clone from a path on the same disk links
// them by default, and the box's user is the node's own outside it, who may
// make a linked file writable and change the repository it came from.
//
// **Gone with the box**, so its work is brought back first: the master fetches
// the task's branch out of this folder into the project's repository after
// every turn its agent ends, when the agent ends, and before it asks for the
// box to be stopped (`Workbench.bringBack`, design §6.2). Stopping a box takes
// its checkout.

/** How long a clone may take: as long as a repository's history. */
const CLONE_MS = 10 * 60_000

/** How long anything else asked of git here may take. */
const GIT_MS = 60_000

/** Who a checkout's commits are by where it was given nobody and git finds nobody either. */
const NOBODY = [
  ['user.name', 'Tade'],
  ['user.email', 'tade@localhost'],
] as const

export interface Checkout {
  /** Where it is cloned from: a path on this machine, or an `https://` address. */
  from: string
  /** The task's branch, made at `base` where the repository has none. */
  branch: string
  base: string
  /** Who its commits are by, written into the checkout's own config. */
  author?: { name: string; email: string }
  /**
   * What every commit carries at its end — `Co-authored-by: …`, `Tade-Task: …`
   * — added by a `commit-msg` hook written into the checkout (`trailersHook`).
   */
  trailers?: readonly string[]
}

/** A box's checkout: `<home>/w/<hash>`, short, because sockets live under the node's home too. */
export function checkoutFolder(home: string, box: string): string {
  return join(home, 'w', createHash('sha256').update(box).digest('hex').slice(0, 10))
}

/** One git command, run directly (never a wrapper) in its own group, with a deadline; thrown with what git said. */
async function git(args: string[], opts: { cwd?: string; ms?: number } = {}): Promise<string> {
  const ran = await runProgram('git', args, {
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
    timeoutMs: opts.ms ?? GIT_MS,
    maxBuffer: 1024 * 1024,
    // Nobody is there to type a password for an address that asks for one.
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
  if (ran.code === 0) return ran.stdout
  const said = ran.stderr.trim().split('\n').slice(-3).join(' ')
  const why = ran.missing
    ? 'git is not installed here'
    : ran.timedOut
      ? `it took longer than ${Math.round((opts.ms ?? GIT_MS) / 1000)}s`
      : said || `it exited ${ran.code}`
  throw new Error(`git ${args[0]} failed: ${why}`)
}

/**
 * Why a checkout may not simply be removed: it holds work nobody committed —
 * a change, or a file git neither tracks nor ignores — or git could not say
 * whether it does, which is kept as if it did. Null where it holds none.
 */
export async function uncommittedIn(dir: string): Promise<string | null> {
  try {
    const said = await git(['status', '--porcelain=v2', '-z', '--untracked-files=all'], {
      cwd: dir,
    })
    return said.length > 0 ? 'work nobody committed' : null
  } catch (cause) {
    return `work git could not account for (${(cause as Error).message})`
  }
}

/**
 * The repository checked out at `dir` on its branch: the branch as the
 * repository has it where it has one, made at `base` where it does not. What
 * was at `dir` is replaced. Thrown, in git's words, where it could not be.
 */
export async function checkOut(dir: string, repo: Checkout): Promise<void> {
  await rm(dir, { recursive: true, force: true })
  await mkdir(dirname(dir), { recursive: true, mode: 0o700 })
  // `--` first: whatever `from` is, it is never read as an option.
  await git(['clone', '--quiet', '--no-hardlinks', '--no-checkout', '--', repo.from, dir], {
    ms: CLONE_MS,
  })
  // Nothing printed is no such branch; anything git could not do is thrown.
  const theirs =
    (
      await git(['for-each-ref', '--format=%(objectname)', `refs/remotes/origin/${repo.branch}`], {
        cwd: dir,
      })
    ).trim() || null
  await git(['checkout', '--quiet', '-B', repo.branch, theirs ?? repo.base], { cwd: dir })
  if (repo.author) {
    await git(['config', 'user.name', repo.author.name], { cwd: dir })
    await git(['config', 'user.email', repo.author.email], { cwd: dir })
  } else {
    // Given nobody (`repoForBox` found no identity in the project), a fresh
    // server user's commits would fail with `empty ident name` on Linux, so
    // what git cannot find here is Tade's own, as Tade's other commits are.
    // `--default ''` answers an unset key with nothing, so any other failure throws.
    for (const [key, value] of NOBODY) {
      const set = (await git(['config', '--default', '', key], { cwd: dir })).trim() !== ''
      if (!set) await git(['config', key, value], { cwd: dir })
    }
  }
  if (repo.trailers?.length) {
    const hooks = join(dir, '.git', 'hooks')
    await mkdir(hooks, { recursive: true })
    await writeFile(join(hooks, 'commit-msg'), trailersHook(repo.trailers), { mode: 0o755 })
    // Whatever the node's umask, it runs.
    await chmod(join(hooks, 'commit-msg'), 0o755)
  }
}

/** A word for a POSIX shell, in single quotes: nothing in it is read as anything but itself. */
const quoted = (word: string) => `'${word.replace(/'/g, `'\\''`)}'`

/**
 * The `commit-msg` hook that ends every commit with `trailers` (design §8.3:
 * the App's commits carry the requester as co-author, and the task): git's own
 * `interpret-trailers`, which adds one only where the message does not already
 * end with it, so an agent that wrote one itself is not given two.
 *
 * **Attribution, never a gate**: the hook is the checkout's, in a box whose
 * agent may change it, and a project that points `core.hooksPath` elsewhere
 * runs its own instead. What makes a commit attributable is still its
 * `Tade-Task:` trailer, read where it is pushed; this is what puts it there
 * without an agent having to remember.
 */
export function trailersHook(trailers: readonly string[]): string {
  return [
    '#!/bin/sh',
    "# Written by Tade's node: what every commit made here ends with.",
    `exec git interpret-trailers --in-place --if-exists addIfDifferent ${trailers
      .map((one) => `--trailer ${quoted(one)}`)
      .join(' ')} "$1"`,
    '',
  ].join('\n')
}
