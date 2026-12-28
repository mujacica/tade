import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { runProgram } from '@tade/core'
import type { Route } from '@tade/egress'

// The task's repository in its box (design §6.2): a checkout on its branch,
// made by the node outside the box, in a folder of the node's the box sees at
// the same path (`SandboxSpec.shared`) — its agent's working folder. The same
// path inside and out is what lets the server's Tade run a tool for the agent
// where it works (`call`'s `cwd`) on a machine that is both, and lets the
// node's supervision read what the agent's harness writes about it.
//
// **From the node's warm mirror** (`Mirrors`, design §12.5: "clones never"):
// a bare mirror of each repository the node has been asked for, fetched before
// every checkout, so a clone is a copy on this disk rather than the network.
// Its `origin` is then the repository itself again, so nothing in the box
// knows of the mirror. **Or from the project's environment** (`environments.ts`):
// its checkout with the dependencies installed, copied and moved onto the
// task's branch (`onBranch`), which both share.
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

/** How long a mirror's fetch may take before the mirror is used as it is, and that said. */
export const FETCH_MS = 5 * 60_000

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
async function git(
  args: string[],
  opts: { cwd?: string; ms?: number; env?: Record<string, string> } = {},
): Promise<string> {
  const ran = await runProgram('git', args, {
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
    timeoutMs: opts.ms ?? GIT_MS,
    maxBuffer: 1024 * 1024,
    // Nobody is there to type a password for an address that asks for one, in a
    // terminal or in the window an editor's askpass opens (VS Code sets one in
    // every shell of its): git waits for that until the deadline. Empty, it
    // also keeps git from `core.askPass` and `SSH_ASKPASS`.
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', ...opts.env },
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
 * was at `dir` is replaced. Cloned from `mirror` where the node keeps one of
 * `repo.from` (`Mirrors.warm`), and from `repo.from` itself otherwise; either
 * way its `origin` is `repo.from`. Thrown, in git's words, where it could not be.
 */
export async function checkOut(dir: string, repo: Checkout, mirror?: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
  await mkdir(dirname(dir), { recursive: true, mode: 0o700 })
  // `--` first: whatever `from` is, it is never read as an option.
  await git(
    ['clone', '--quiet', '--no-hardlinks', '--no-checkout', '--', mirror ?? repo.from, dir],
    {
      ms: CLONE_MS,
    },
  )
  if (mirror) await git(['remote', 'set-url', 'origin', repo.from], { cwd: dir })
  await onBranch(dir, repo)
}

/**
 * A copy of an environment's checkout (`from`) made the task's at `dir`:
 * copied whole — its installed dependencies are the point — sharing no file
 * with it (a reflink where the disk can, a plain copy where it cannot, never a
 * hard link, which a box could write through), its remote branches brought up
 * to date from `mirror`, and moved onto the task's branch (`onBranch`).
 */
export async function copyCheckout(
  from: string,
  dir: string,
  repo: Checkout,
  mirror: string | null,
): Promise<void> {
  await rm(dir, { recursive: true, force: true })
  await mkdir(dirname(dir), { recursive: true, mode: 0o700 })
  const copied = await runProgram('cp', ['-a', '--reflink=auto', '--', from, dir], {
    timeoutMs: CLONE_MS,
  })
  if (copied.code !== 0) {
    // A `cp` with no `--reflink` (BSD's): a plain copy, which is all it would have made.
    await rm(dir, { recursive: true, force: true })
    const plain = await runProgram('cp', ['-a', '--', from, dir], { timeoutMs: CLONE_MS })
    if (plain.code !== 0)
      throw new Error(
        `the environment's checkout could not be copied: ${plain.stderr.trim() || `cp exited ${plain.code}`}`,
      )
  }
  await git(['remote', 'set-url', 'origin', repo.from], { cwd: dir })
  const source = mirror ?? repo.from
  // Its branches as they are now, not as they were when the environment was built.
  await git(['fetch', '--quiet', '--prune', '--', source, '+refs/heads/*:refs/remotes/origin/*'], {
    cwd: dir,
    ms: CLONE_MS,
  })
  // What a task before wrote in the environment's hook is not this task's.
  await rm(join(dir, '.git', 'hooks', 'commit-msg'), { force: true })
  await onBranch(dir, repo)
}

/**
 * A clone moved onto the task's branch — the repository's where it has one,
 * made at `base` where it does not — with who its commits are by and what
 * each ends with: what a checkout made fresh and one copied from an
 * environment share.
 */
async function onBranch(dir: string, repo: Checkout): Promise<void> {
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

/** What a mirror's git is given to reach a private repository: a token, for every address under `upstream`. */
export interface MirrorCredential {
  /** The forge's address (a git route's `upstream`): the header goes to it and nowhere else. */
  upstream: string
  /** The user name the token goes with in Basic auth: `x-access-token` for a GitHub App. */
  user: string
  secret: string
}

/**
 * The credential a repository at `from` is reached with: the token of the git
 * route whose `upstream` it is under, where this node holds one. The node's
 * own, never a person's: a mirror is shared by every box made from it, as the
 * proxy's git route is.
 */
export function mirrorCredential(
  from: string,
  routes: Readonly<Record<string, Route>>,
  secret: (name: string) => string | undefined,
): MirrorCredential | undefined {
  for (const route of Object.values(routes)) {
    if (route.kind !== 'git') continue
    const upstream = route.upstream.replace(/\/+$/, '')
    if (!from.startsWith(`${upstream}/`)) continue
    const token = secret(route.credential)
    if (token) return { upstream, user: route.user, secret: token }
  }
  return undefined
}

/**
 * The environment one mirror's clone or fetch is given: the credential as
 * git's own header for that forge's addresses, and no helper that could
 * answer instead — in the environment, never on the command line, which
 * anybody on the machine can read, and never in the mirror's config, which a
 * box's clone of it would copy.
 */
function credentialEnv(credential: MirrorCredential): Record<string, string> {
  const basic = Buffer.from(`${credential.user}:${credential.secret}`, 'utf8').toString('base64')
  return {
    GIT_CONFIG_COUNT: '2',
    // An empty helper clears every helper configured before it: nothing else answers.
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: `http.${credential.upstream.replace(/\/+$/, '')}/.extraHeader`,
    GIT_CONFIG_VALUE_1: `Authorization: Basic ${basic}`,
  }
}

/** A repository's mirror on the node: `<home>/m/<hash of where it is cloned from>.git`. */
export function mirrorFolder(home: string, from: string): string {
  return join(home, 'm', `${createHash('sha256').update(from).digest('hex').slice(0, 16)}.git`)
}

/**
 * The node's warm mirrors (design §12.5): a bare mirror of every repository
 * it has been asked to check out, made the first time and fetched before each
 * use after, one fetch at a time per mirror. **A mirror that cannot be fetched
 * still serves what it has** — a forge down, the machine offline — and that is
 * said (`say`), never silent: a task's branch may then be older here than
 * there. One that cannot even be made is thrown, and nothing is checked out.
 */
export class Mirrors {
  private readonly home: string
  private readonly say: (message: string) => void
  private readonly fetchMs: number
  private readonly credential: (from: string) => MirrorCredential | undefined
  /** What each mirror is doing now, so a second start waits on the first's fetch rather than beside it. */
  private readonly busy = new Map<string, Promise<string>>()

  constructor(opts: {
    home: string
    say: (message: string) => void
    fetchMs?: number
    /**
     * The token a repository at `from` is reached with, read at each clone
     * and fetch so a replaced one is used at once — the same the box's proxy
     * attaches on its git route. None, and git is given nothing: a public
     * repository, or one this node holds no token for.
     */
    credential?: (from: string) => MirrorCredential | undefined
  }) {
    this.home = opts.home
    this.say = opts.say
    this.fetchMs = opts.fetchMs ?? FETCH_MS
    this.credential = opts.credential ?? (() => undefined)
  }

  /** The mirror of `from`, as fresh as it can be made now. */
  warm(from: string): Promise<string> {
    const dir = mirrorFolder(this.home, from)
    const was = this.busy.get(dir) ?? Promise.resolve(dir)
    const now = was
      .catch(() => dir)
      .then(() => this.freshen(dir, from))
      .finally(() => {
        if (this.busy.get(dir) === now) this.busy.delete(dir)
      })
    this.busy.set(dir, now)
    return now
  }

  /** Where each repository a mirror is of is written beside it: what `held` lists. */
  private static fromFile(dir: string): string {
    return `${dir}.from`
  }

  /** Beside a mirror its master seeded over `tade/1`: never fetched here (`freshened`). */
  private static seededFile(dir: string): string {
    return `${dir}.seeded`
  }

  /** The repositories this node holds a mirror of, as a start names them. */
  async held(): Promise<string[]> {
    const root = join(this.home, 'm')
    const absent = (err: NodeJS.ErrnoException) => {
      // No mirror made yet, or one put away while this looked: nothing held. Anything else is thrown.
      if (err.code === 'ENOENT') return null
      throw err
    }
    const names = (await readdir(root).catch(absent)) ?? []
    const out: string[] = []
    for (const name of names) {
      if (!name.endsWith('.git.from')) continue
      const from = await readFile(join(root, name), 'utf8').catch(absent)
      if (from && existsSync(join(root, name.slice(0, -'.from'.length)))) out.push(from)
    }
    return out
  }

  /**
   * A bundle of `from` fetched into its mirror — made from it where there is
   * none — by a master whose repository is a path this machine cannot read
   * (`tade/1`'s `seed`). A mirror seeded so is fetched from nothing after:
   * its master seeds it again before each start.
   */
  seeded(from: string, bundle: string): Promise<string> {
    const dir = mirrorFolder(this.home, from)
    const was = this.busy.get(dir) ?? Promise.resolve(dir)
    const now = was
      .catch(() => dir)
      .then(async () => {
        if (!existsSync(dir)) {
          await mkdir(dirname(dir), { recursive: true, mode: 0o700 })
          await git(['init', '--quiet', '--bare', dir], { ms: GIT_MS })
        }
        await git(['bundle', 'verify', '--quiet', bundle], { cwd: dir, ms: GIT_MS })
        await git(['fetch', '--quiet', '--no-tags', bundle, '+refs/heads/*:refs/heads/*'], {
          cwd: dir,
          ms: CLONE_MS,
        })
        // Its `origin` is where a start names it from, as a mirror cloned there has.
        await git(['config', 'remote.origin.url', from], { cwd: dir, ms: GIT_MS })
        await writeFile(Mirrors.fromFile(dir), from, { mode: 0o600 })
        await writeFile(Mirrors.seededFile(dir), '', { mode: 0o600 })
        return dir
      })
      .finally(() => {
        if (this.busy.get(dir) === now) this.busy.delete(dir)
      })
    this.busy.set(dir, now)
    return now
  }

  private async freshen(dir: string, from: string): Promise<string> {
    const made = await this.freshened(dir, from)
    await writeFile(Mirrors.fromFile(dir), from, { mode: 0o600 })
    return made
  }

  private async freshened(dir: string, from: string): Promise<string> {
    // A mirror its master seeded is of a path only the master can read: it is
    // seeded again before each start, and fetching it here could only fail.
    // Marked when seeded, never guessed from the path, because a repository on
    // this machine that went missing must still be said (`could not be fetched`).
    if (existsSync(Mirrors.seededFile(dir)) && existsSync(dir)) return dir
    const credential = this.credential(from)
    const env = credential ? credentialEnv(credential) : undefined
    if (!existsSync(dir)) {
      await mkdir(dirname(dir), { recursive: true, mode: 0o700 })
      // Made beside it and renamed, so a clone cut off is never taken for a mirror.
      const making = `${dir}.${process.pid}.new`
      await rm(making, { recursive: true, force: true })
      try {
        await git(['clone', '--quiet', '--mirror', '--', from, making], {
          ms: CLONE_MS,
          ...(env ? { env } : {}),
        })
        await rename(making, dir)
      } catch (cause) {
        await rm(making, { recursive: true, force: true }).catch((err: Error) => {
          ;(cause as Error).message +=
            ` (and what was begun of the mirror could not be removed: ${err.message})`
        })
        throw cause
      }
      return dir
    }
    try {
      await git(['fetch', '--quiet', '--prune', 'origin'], {
        cwd: dir,
        ms: this.fetchMs,
        ...(env ? { env } : {}),
      })
    } catch (cause) {
      this.say(
        `the mirror of ${from} could not be fetched, so what it held is used: ${(cause as Error).message}`,
      )
    }
    return dir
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
