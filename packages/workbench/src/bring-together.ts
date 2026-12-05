import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type CheckLog,
  planFor,
  RunnerError,
  ranOutOfDisk,
  readChecks,
  sleptThrough,
  stoodAside,
} from '@tade/checks-core'
import { type Config, checksFor } from '@tade/core'
import { git } from '@tade/status'
import {
  batchDir,
  checkedOutAt,
  nodeWithoutTypeScript,
  prepared,
  takeTree,
  treeBusy,
} from './batch.ts'
import { runProjectChecks } from './checks.ts'

// Two machines' copies of one branch merged, and the result checked, in a tree
// that is nobody's: the project's batch tree (`batch.ts`), a clone under
// Tade's home, held by its turn for as long as this reads it. The rules are
// core's (`sync.ts`, "Bringing two machines together"); what is done with the
// answer is the window's (`app/src/wire/project-sync.ts`).
//
// **Nothing here can touch a checkout, a branch or a remote.** The merge is
// made on a detached HEAD in the clone, with no hook of anybody's, no
// remembered resolution (`rerere`) and nobody asked to sign, and only where
// git itself reports no conflict. What leaves the clone is one commit's
// objects, fetched into the checkout's repository with no ref and no
// `FETCH_HEAD`. A crash at any point leaves a clone in some state and nothing
// else, and the next time begins by taking it to the commit it wants.

/** How long the merge itself may take. */
const MERGE_MS = 120_000

/** How long one other git step may take. */
const GIT_MS = 60_000

/**
 * The most files a related run is handed. Past this the tests a merge touches
 * are most of them, and the full checks say it with no list to build.
 */
export const MOST_PATHS = 400

/** A lock file older than any git step here may take was left by a Tade that went. */
const LOCK_LEFT_MS = 2 * MERGE_MS

/** Who these runs are recorded as. */
export const BRING_BY = 'merge'

/** The git config a merge is made under, whatever the person's says. */
const PLAIN: readonly (readonly [string, string])[] = [
  ['core.hooksPath', '/dev/null'],
  ['rerere.enabled', 'false'],
  ['commit.gpgSign', 'false'],
  ['merge.verifySignatures', 'false'],
  ['merge.autoStash', 'false'],
  ['gc.auto', '0'],
  ['maintenance.auto', 'false'],
]
const PLAIN_ENV: Readonly<Record<string, string>> = Object.assign(
  { GIT_CONFIG_COUNT: String(PLAIN.length) },
  ...PLAIN.map(([key, value], i) => pair(i, key, value)),
)

/** What bringing two commits together came to. */
export type Brought =
  /** Merged with no conflict, checked green, and its objects are in the checkout's repository. */
  | { kind: 'merged'; sha: string; checks: readonly string[] }
  /** Git reported conflicts in these files. Nothing was kept. */
  | { kind: 'conflict'; files: readonly string[] }
  /** Merged with no conflict, and these checks failed on the result. */
  | { kind: 'red'; failed: readonly CheckLog[]; files: readonly string[] }
  /** Merged with no conflict, and this project says nothing to check it with: never landed unchecked. */
  | { kind: 'unchecked' }
  /** It could not be tried, and why; `busy` where that is somebody else's run and no news. */
  | { kind: 'cannot'; problem: string; busy: boolean }

export interface BringRequest {
  config: Config
  home: string
  /** $HOME, so a tail says `~`. */
  userHome: string
  project: string
  root: string
  /** The branch's commit here, and the one to bring into it. Both in the checkout's repository. */
  head: string
  target: string
  message: string
}

/** Merge `target` into `head` in the batch tree, and check the result. Never throws for what git or a check says. */
export async function bringTogether(opts: BringRequest): Promise<Brought> {
  const without = await nodeWithoutTypeScript({ root: opts.root, commit: opts.head })
  if (without !== null) return { kind: 'cannot', problem: without, busy: false }
  const turn = await takeTree(opts, `bringing ${opts.project}'s branch together`, 0)
  if ('held' in turn) {
    return { kind: 'cannot', problem: treeBusy(turn.held, opts.project), busy: true }
  }
  try {
    const merged = await mergeIn(opts)
    if (typeof merged !== 'string') return merged
    const ran = await checkAt(opts, merged)
    if (!Array.isArray(ran)) return ran
    const problem = await objectsInto(opts.root, batchDir(opts.home, opts.project), merged)
    if (problem !== null) return { kind: 'cannot', problem, busy: false }
    return { kind: 'merged', sha: merged, checks: ran }
  } catch (err) {
    // Somebody's run has the checkout or the machine: the next look's to try again.
    if (err instanceof RunnerError) {
      return { kind: 'cannot', problem: err.message, busy: err.trouble === 'busy' }
    }
    throw err
  } finally {
    await turn.release()
  }
}

/** The merge, made in the tree: its commit, or why there is none. Nothing is checked yet. */
async function mergeIn(opts: BringRequest): Promise<string | Brought> {
  const dir = batchDir(opts.home, opts.project)
  await leftLock(dir)
  const at = await checkedOutAt({ ...opts, commit: opts.head })
  if ('problem' in at) return { kind: 'cannot', problem: at.problem, busy: false }
  // Already all of it: the branch here has nothing the other lacks, so there is no merge to make.
  const ahead = await git(dir, ['merge-base', '--is-ancestor', opts.head, opts.target], GIT_MS)
  if (ahead.ok) {
    const moved = await checkedOutAt({ ...opts, commit: opts.target })
    return 'problem' in moved
      ? { kind: 'cannot', problem: moved.problem, busy: false }
      : opts.target
  }
  const merge = await git(
    dir,
    ['merge', '--no-ff', '--no-edit', '--quiet', '-m', opts.message, opts.target],
    MERGE_MS,
    { ...PLAIN_ENV, ...(await writtenBy(opts.root)) },
  )
  if (!merge.ok) {
    const unmerged = await git(dir, ['diff', '--name-only', '--diff-filter=U', '-z'], GIT_MS)
    const files = [...new Set(unmerged.stdout.split('\0').filter(Boolean))].sort()
    await git(dir, ['merge', '--abort'], GIT_MS)
    if (merge.timedOut) {
      return { kind: 'cannot', problem: 'the merge ran out of time', busy: false }
    }
    // Conflicts are git's own word, with the files: anything else is a merge that could not be made.
    return unmerged.ok && files.length > 0
      ? { kind: 'conflict', files }
      : { kind: 'cannot', problem: said(merge.stderr || merge.stdout), busy: false }
  }
  const made = await git(dir, ['rev-parse', 'HEAD', 'HEAD^1', 'HEAD^2'], GIT_MS)
  const [sha = '', first, second] = made.stdout.trim().split('\n')
  return made.ok && first === opts.head && second === opts.target
    ? sha
    : { kind: 'cannot', problem: 'the merge is not of the two commits asked for', busy: false }
}

/** The tree's merge checked: the checks that passed, or what it came to instead. */
async function checkAt(opts: BringRequest, sha: string): Promise<string[] | Brought> {
  const dir = batchDir(opts.home, opts.project)
  const ready = await prepared({ ...opts, commit: sha }, dir)
  if (ready !== null) return { kind: 'cannot', problem: ready.problem, busy: false }
  const read = await readChecks({
    name: opts.project,
    root: dir,
    test: opts.config.projects[opts.project]?.test_command,
    chosen: checksFor(opts.config, opts.project).run_here,
  })
  const paths = await touched(dir, opts, sha)
  // The commit hook and the tests both sides' changes touch; every check where
  // the project says no way to run part, or the merge touches too much for one.
  let related =
    read.checks.some((check) => check.related) && paths !== null && paths.length <= MOST_PATHS
  if (planFor(read.checks, { related }).length === 0) return { kind: 'unchecked' }
  const runIn = (quick: boolean) =>
    runProjectChecks({
      config: opts.config,
      project: opts.project,
      worktree: opts.root,
      runIn: dir,
      commit: sha,
      by: BRING_BY,
      home: opts.userHome,
      tadeHome: opts.home,
      ...(quick ? { related: true, paths: paths ?? [] } : {}),
    })
  let runs = await runIn(related)
  // Tests that stood aside because the merge reaches most of the suite
  // (`stoodAside`) did not run, so the hook alone would check nothing. The
  // merge goes to the full checks, the same as one that touches too many paths.
  if (related && runs.some(stoodAside)) {
    related = false
    runs = await runIn(false)
  }
  // In the quick look every check counts, the related one being required nowhere else.
  const counted = runs.filter((run) => related || run.required)
  const failed = counted.filter((run) => run.state === 'failed' || run.state === 'timed out')
  if (failed.length > 0) {
    const files = [...new Set(failed.flatMap((run) => run.failing?.files ?? []))].sort()
    return { kind: 'red', failed, files }
  }
  const passed = counted.filter((run) => run.state === 'passed')
  const neither = counted.filter((run) => run.state !== 'passed' && run.state !== 'skipped')
  if (neither.length > 0) {
    const disk = neither.some(ranOutOfDisk)
    const why = disk
      ? 'the machine ran out of disk'
      : neither.some(sleptThrough)
        ? 'the machine slept'
        : `${neither.map((run) => run.check).join(', ')} did not finish`
    return { kind: 'cannot', problem: `the merge could not be checked: ${why}`, busy: !disk }
  }
  // Nothing that ran is not something that passed.
  return passed.length === 0 ? { kind: 'unchecked' } : passed.map((run) => run.check)
}

/** Every file either side changed since the two parted, or null where git could not say. */
async function touched(dir: string, opts: BringRequest, sha: string): Promise<string[] | null> {
  const fork = await git(dir, ['merge-base', opts.head, opts.target], GIT_MS)
  if (!fork.ok) return null
  const diff = await git(
    dir,
    ['diff', '--name-only', '--no-renames', '-z', fork.stdout.trim(), sha],
    GIT_MS,
  )
  if (!diff.ok) return null
  const paths = diff.stdout.split('\0').filter(Boolean)
  return paths.length > 0 ? paths : null
}

/** The merge's objects in the checkout's repository, and nothing else of it: null, or why not. */
async function objectsInto(root: string, dir: string, sha: string): Promise<string | null> {
  const fetched = await git(
    root,
    ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', dir, 'HEAD'],
    GIT_MS,
    { GIT_CONFIG_COUNT: '2', ...pair(0, 'gc.auto', '0'), ...pair(1, 'maintenance.auto', 'false') },
  )
  const has = await git(root, ['cat-file', '-e', `${sha}^{commit}`], GIT_MS)
  return has.ok ? null : `the merge could not be read back: ${said(fetched.stderr)}`
}

/** Who the merge is written by: whoever commits in the checkout, which the clone's own config does not say. */
async function writtenBy(root: string): Promise<Record<string, string>> {
  const name = await git(root, ['config', '--get', 'user.name'], GIT_MS)
  const email = await git(root, ['config', '--get', 'user.email'], GIT_MS)
  const as = (name.ok && name.stdout.trim()) || 'Tade'
  const at = (email.ok && email.stdout.trim()) || 'tade@localhost'
  return {
    GIT_AUTHOR_NAME: as,
    GIT_AUTHOR_EMAIL: at,
    GIT_COMMITTER_NAME: as,
    GIT_COMMITTER_EMAIL: at,
  }
}

/** The tree's index lock taken away where a Tade that went left it. Its turn is held here, so nobody live has it. */
async function leftLock(dir: string): Promise<void> {
  const lock = join(dir, '.git', 'index.lock')
  const seen = await stat(lock).catch((err: NodeJS.ErrnoException) =>
    err.code === 'ENOENT' ? null : Promise.reject(err),
  )
  if (seen !== null && Date.now() - seen.mtimeMs > LOCK_LEFT_MS) await rm(lock, { force: true })
}

/**
 * The tasks whose commits in a range touch any of these files, by their
 * `Tade-Task:` trailers: read, never guessed, and a commit with none is
 * nobody's. Empty where git could not say.
 */
export async function tasksTouching(
  root: string,
  range: string,
  files: readonly string[],
): Promise<string[]> {
  if (files.length === 0) return []
  const log = await git(
    root,
    [
      'log',
      '--no-merges',
      '--format=%(trailers:key=Tade-Task,valueonly,separator=%x00)',
      range,
      '--',
      ...files.map((file) => `:(literal)${file}`),
    ],
    GIT_MS,
  )
  if (!log.ok) return []
  const tasks = log.stdout.split('\n').map((line) => (line.split('\0')[0] ?? '').trim())
  return [...new Set(tasks.filter(Boolean))].sort()
}

function pair(i: number, key: string, value: string): Record<string, string> {
  return { [`GIT_CONFIG_KEY_${i}`]: key, [`GIT_CONFIG_VALUE_${i}`]: value }
}

/** git's own reason, its first line. */
function said(stderr: string): string {
  return stderr.trim().split('\n')[0]?.slice(0, 300) || 'git gave no reason'
}
