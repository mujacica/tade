import { resolve } from 'node:path'
import { failingFilesIn, readOutcome } from '@tade/checks-core'
import { runProgram } from '@tade/core'
import { git } from '@tade/status'
import { treeWithPaths } from './batch.ts'

// The own-diff check: whether a red commit hook in a shared checkout is the
// committing agent's, or somebody else's uncommitted file.
//
// A related run of named paths already runs where nothing else uncommitted is
// (`runBatch` with `paths`: HEAD and those paths, in the batch tree). Run the
// same hook in the checkout as a commit of those paths would, and the two
// answers differ only in what else the checkout holds. Green in the clean tree
// and red in the checkout, the red is in a file the agent did not name — 995
// of 9,912 leftovers in thirty days blamed another agent's red tree, and five
// agents waited on one.
//
// So the checkout's red is put to whoever's file it is, by path, and the
// agent's own commit goes through anyway — made here, of exactly the tree the
// clean run read (`commitOwn`), never by handing the agent `--no-verify` or a
// hooks path. It refuses rather than commits wherever that tree is no longer
// what the paths hold: HEAD moved, a byte changed, a merge in the way. What it
// did is written on the commit (`Tade-Checked:`) and in the journal
// (`commit_let_through`) — in the journal alone with no attribution — and the run stays recorded as it ran, red included.

/** How long one git step may take. */
const GIT_MS = 60_000

/** The most of somebody else's paths named in one sentence; the rest are counted. */
const MOST_NAMED = 6

/** A file another agent's harness said it wrote, as `Workers.wrote` keeps it. */
export interface WroteBy {
  task: string
  path: string
  at: number
}

/** One uncommitted path the checkout's red may be over, and whose it is. */
export interface Breaking {
  path: string
  /** The tasks whose harness said they wrote it, newest first; empty is nobody Tade can say. */
  tasks: readonly string[]
  /** Whether the hook's output named this file, rather than it only being there. */
  named: boolean
}

/**
 * Every path the checkout holds that differs from HEAD — changed, staged,
 * gone or untracked — as a path from its root. Null where git could not say,
 * which is never "nothing else is there".
 */
export async function uncommittedIn(root: string): Promise<string[] | null> {
  const out = await git(root, ['status', '--porcelain=v2', '-z', '-uall', '--no-renames'], GIT_MS)
  if (!out.ok) return null
  const paths: string[] = []
  for (const entry of out.stdout.split('\0')) {
    if (entry === '') continue
    const kind = entry[0]
    // `1 XY sub mH mI mW hH hI path`, `u XY sub m1 m2 m3 mW h1 h2 h3 path`, `? path`.
    const fields = kind === '1' ? 8 : kind === 'u' ? 10 : kind === '?' ? 1 : -1
    if (fields < 0) continue
    const path = entry.split(' ').slice(fields).join(' ')
    if (path !== '') paths.push(path)
  }
  return paths
}

/**
 * A path an agent's harness wrote, as one from the checkout's root: harnesses
 * say a whole path, the checkout's or anywhere. Null outside it.
 */
export function fromRoot(root: string, path: string): string | null {
  const whole = resolve(root, path)
  const base = resolve(root)
  if (whole === base || !whole.startsWith(`${base}/`)) return null
  return whole.slice(base.length + 1)
}

/**
 * Whose uncommitted paths the checkout's red is over: every path it holds that
 * the committing agent did not name, those the hook's output named first, each
 * with whoever's harness said it wrote it. Pure.
 */
export function whoseRed(opts: {
  root: string
  /** What the checkout holds uncommitted (`uncommittedIn`). */
  uncommitted: readonly string[]
  /** The paths the committing agent named. */
  own: readonly string[]
  /** What the hook printed in the checkout. */
  tail: string
  wrote: readonly WroteBy[]
}): Breaking[] {
  const own = new Set(opts.own)
  const named = new Set([
    ...failingFilesIn(opts.tail),
    ...readOutcome(opts.tail, { places: 200 }).places.map((place) => place.path),
  ])
  const by = new Map<string, { task: string; at: number }[]>()
  for (const one of opts.wrote) {
    const path = fromRoot(opts.root, one.path)
    if (path === null) continue
    const list = by.get(path) ?? []
    list.push({ task: one.task, at: one.at })
    by.set(path, list)
  }
  const out: Breaking[] = []
  for (const path of opts.uncommitted) {
    if (own.has(path)) continue
    const tasks = [...(by.get(path) ?? [])]
      .sort((a, b) => b.at - a.at)
      .map((one) => one.task)
      .filter((task, i, all) => all.indexOf(task) === i)
    out.push({ path, tasks, named: [...named].some((one) => sameFile(one, path)) })
  }
  return out.sort((a, b) => Number(b.named) - Number(a.named) || a.path.localeCompare(b.path))
}

/** A path as a tool printed it — `./x.ts`, `x.ts(12,3)` already cut — against one from the root. */
function sameFile(printed: string, path: string): boolean {
  const plain = printed.replace(/^\.\//, '')
  return plain === path || plain.endsWith(`/${path}`)
}

/**
 * Which of `paths` are somebody else's: another agent's harness said it wrote
 * one, and this agent's never did. A path nobody claims is the agent's to name.
 * Pure.
 */
export function notOwnPaths(opts: {
  root: string
  task: string
  paths: readonly string[]
  wrote: readonly WroteBy[]
}): { path: string; tasks: string[] }[] {
  const out: { path: string; tasks: string[] }[] = []
  for (const path of opts.paths) {
    const writers = opts.wrote.filter((one) => fromRoot(opts.root, one.path) === path)
    if (writers.length === 0 || writers.some((one) => one.task === opts.task)) continue
    out.push({ path, tasks: [...new Set(writers.map((one) => one.task))] })
  }
  return out
}

/** The paths named in a sentence, the hook's own first, and how many more there were. */
export function breakingSaid(breaking: readonly Breaking[]): string {
  const shown = breaking.slice(0, MOST_NAMED).map((one) => {
    const whose = one.tasks.length > 0 ? one.tasks.join(' or ') : 'nobody Tade can say'
    return `${one.path} (${whose}${one.named ? ', named in its output' : ''})`
  })
  const more = breaking.length - shown.length
  return `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/**
 * The one sentence a let-through commit carries and the journal keeps: the
 * clean run that passed, and whose uncommitted files the checkout's is red
 * over. One line, since it is a trailer.
 */
export function letThroughSentence(opts: {
  check: string
  run: string
  commit: string
  breaking: readonly Breaking[]
}): string {
  return `${opts.check} passed on ${opts.commit.slice(0, 8)} with only these paths (run ${opts.run}); the shared checkout's is red over uncommitted ${breakingSaid(opts.breaking)}`
    .replace(/[\r\n]+/g, ' ')
    .trim()
}

/**
 * `message` with the trailers a let-through commit carries, as git places
 * them: `Tade-Checked:` and then `Tade-Task:` last, in the message's own
 * trailer paragraph, replacing a `Tade-Task:` already there.
 */
export async function withTrailers(
  root: string,
  message: string,
  trailers: { checked: string; task: string },
): Promise<string | { problem: string }> {
  const ran = await runProgram(
    'git',
    [
      'interpret-trailers',
      '--if-exists',
      'replace',
      '--trailer',
      `Tade-Checked: ${trailers.checked}`,
      '--trailer',
      `Tade-Task: ${trailers.task}`,
    ],
    { cwd: root, timeoutMs: GIT_MS, input: message.endsWith('\n') ? message : `${message}\n` },
  )
  if (ran.code !== 0)
    return { problem: `the trailers could not be added: ${firstLine(ran.stderr)}` }
  return ran.stdout
}

/**
 * Commit exactly `tree` — the tree the clean run read: `commit` with the
 * checkout's copies of `paths` — onto the checkout's HEAD, and nothing else.
 *
 * Refused, with why, wherever that is no longer what a commit of those paths
 * would hold: HEAD is not `commit`, or the paths' bytes are not what they
 * were (the tree worked out again differs), or a merge or a cherry-pick is in
 * progress, whose commit is not one of some paths. HEAD is moved only from
 * `commit` (`update-ref`'s old value), so a commit landing in between is a
 * refusal rather than a commit lost. The index entries of the paths are set to
 * what was committed; everybody else's index is left as it was.
 */
export async function commitOwn(opts: {
  root: string
  commit: string
  tree: string
  paths: readonly string[]
  message: string
  /** Not even this repository's reflog says Tade made it (`noAttributionFor`). */
  noAttribution?: boolean
}): Promise<{ sha: string; warning?: string } | { problem: string }> {
  for (const [head, what] of [
    ['MERGE_HEAD', 'merge'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ] as const) {
    if ((await git(opts.root, ['rev-parse', '-q', '--verify', head], GIT_MS)).ok) {
      return {
        problem: `a ${what} is in progress in the checkout, and its commit is not one of some paths: finish it with git commit`,
      }
    }
  }
  const head = await git(opts.root, ['rev-parse', '--verify', 'HEAD'], GIT_MS)
  if (!head.ok) return { problem: `HEAD could not be read: ${firstLine(head.stderr)}` }
  const now = head.stdout.trim()
  if (now !== opts.commit) {
    return {
      problem: `HEAD moved from ${opts.commit.slice(0, 8)} to ${now.slice(0, 8)} since the clean run, so what it passed is not what would be committed: run it again`,
    }
  }
  const again = await treeWithPaths({ root: opts.root, commit: now, paths: opts.paths })
  if ('problem' in again) return again
  if (again.tree !== opts.tree) {
    return {
      problem:
        'the paths’ bytes changed since the clean run, so what it passed is not what would be committed: run it again',
    }
  }
  const made = await runProgram('git', ['commit-tree', opts.tree, '-p', now, '-F', '-'], {
    cwd: opts.root,
    timeoutMs: GIT_MS,
    input: opts.message,
  })
  const sha = made.stdout.trim()
  if (made.code !== 0 || sha === '') {
    if (await nobodyCommits(opts.root)) {
      return {
        problem:
          'git does not know who commits here. Set it with git config --global user.name "Your Name" and git config --global user.email "you@example.com", then run it again',
      }
    }
    return { problem: `the commit could not be made: ${firstLine(made.stderr)}` }
  }
  const moved = await git(
    opts.root,
    [
      'update-ref',
      '-m',
      opts.noAttribution ? 'commit: let through' : 'commit: let through by Tade',
      'HEAD',
      sha,
      now,
    ],
    GIT_MS,
  )
  if (!moved.ok) {
    return {
      problem: `HEAD could not be moved to the commit, so nothing was committed: ${firstLine(moved.stderr)}`,
    }
  }
  // The index agrees with what was committed for these paths, as `git commit
  // --only` leaves it; nobody else's staged entries are touched.
  const reset = await git(opts.root, ['reset', '-q', '--', ...opts.paths], GIT_MS)
  if (!reset.ok) {
    return {
      sha,
      warning: `the index could not be brought up to it for these paths: ${firstLine(reset.stderr)}`,
    }
  }
  return { sha }
}

/**
 * Whether git has no name or address to commit under here, asked of git rather
 * than read out of what it printed. The commit is the person's, so Tade says
 * so and never puts a name of its own on it.
 */
async function nobodyCommits(root: string): Promise<boolean> {
  for (const who of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
    if ((await git(root, ['var', who], GIT_MS)).exitCode === 128) return true
  }
  return false
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0] ?? ''
}
