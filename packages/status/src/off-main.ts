import { taskOfCommit } from '@tade/core'
import { GIT_MS, git, parseWorktreeList } from './git.ts'
import { problemWith } from './processes.ts'

// Which of a task's own commits its project's local main lacks.
//
// Agents in a shared checkout finish their work on the branch it is on. One
// that committed in a worktree it made itself has work nobody else builds on,
// and local main falls behind it: that task is not finished (`tade_done`), and
// removing it says what would be left where nobody looks.
//
// Whose a commit is, is its `Tade-Task:` trailer or Tade's own record, never a
// guess. One that main has under another id is not missing: a rebase and a
// cherry-pick keep the author's time and the subject, and a squash keeps the
// content, which a merge that would change nothing shows. The same rule reads a
// branch of a task's own (`lackedBy`), for every commit on it, whoever made it.

/** A commit main lacks. */
export interface OffMainCommit {
  sha: string
  subject: string
}

export interface OffMain {
  /** The branch the work belongs on: the one the project's checkout is on. */
  branch: string
  /** Newest first. */
  commits: OffMainCommit[]
}

const LINE = '%H%x00%at%x00%(trailers:key=Tade-Task,valueonly,separator=%x2C)%x00%P%x00%s'

/** A commit as the rule reads it. */
interface Listed extends OffMainCommit {
  /** When its author made it, in seconds. */
  at: number
  /** What a rebase and a cherry-pick keep: the author's time and the subject. */
  same: string
  /** The task it is, by its trailer or Tade's record. */
  whose: string | null
  /** Every task its trailers name. */
  named: string[]
  parents: number
}

type Ask = (...args: string[]) => Promise<string>

/** Git there, throwing where it could not answer. */
function asking(at: string, ms: number): Ask {
  return async (...args) => {
    const ran = await git(at, args, ms)
    if (!ran.ok)
      throw new Error(`git ${args[0]} failed: ${problemWith('git', ran, ms) ?? ran.stderr}`)
    return ran.stdout
  }
}

async function listed(
  ask: Ask,
  recorded: ReadonlyMap<string, string> | undefined,
  args: readonly string[],
): Promise<Listed[]> {
  return (await ask('log', `--format=${LINE}`, ...args)).split('\n').flatMap((line) => {
    const [sha = '', at = '', says = '', parents = '', subject = ''] = line.split('\0')
    if (sha === '') return []
    const named = says.split(',').map((one) => one.trim())
    return [
      {
        sha,
        subject,
        at: Number(at),
        same: `${at} ${subject}`,
        whose: taskOfCommit(sha, named[0], recorded) ?? null,
        named,
        parents: parents.split(' ').filter(Boolean).length,
      },
    ]
  })
}

/** The most commits named in one sentence; the rest are counted. */
const MOST_NAMED = 5

/** Throws where git could not look, which is never "main has it all". */
export async function offMain(
  root: string,
  task: string,
  opts: { recorded?: ReadonlyMap<string, string>; gitMs?: number } = {},
): Promise<OffMain> {
  const ms = opts.gitMs ?? GIT_MS
  const ask = asking(root, ms)
  const head = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], ms)
  // No repository, or one with no commit yet: there is nothing for a branch to lack.
  // Any other failure is a look that could not be taken.
  if (!head.ok && (head.exitCode === 1 || /not a git repository/i.test(head.stderr)))
    return { branch: 'main', commits: [] }
  const on = await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], ms)
  const branch = (on.ok && on.stdout.trim()) || 'main'
  const main = await git(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/main'], ms)
  const landed = ['HEAD', ...(main.ok ? [main.stdout.trim()] : [])]
  // A detached worktree's HEAD is on no branch, so each is named.
  const heads = parseWorktreeList(await ask('worktree', 'list', '--porcelain', '-z')).flatMap(
    (one) => (one.head && !/^0+$/.test(one.head) ? [one.head] : []),
  )
  const list = (...args: string[]) => listed(ask, opts.recorded, ['--no-merges', ...args])
  const away = (await list('--branches', ...new Set(heads), '--not', ...landed)).filter(
    (one) => one.whose === task,
  )
  if (away.length === 0) return { branch, commits: [] }
  // What landed since and says it is this task's, several agents' work in one commit included.
  const here = (await list(...landed, '--not', ...away.map((one) => one.sha))).filter(
    (one) => one.whose === task || one.named.includes(task),
  )
  return { branch, commits: await missing(root, away, here, 'HEAD', ms) }
}

/**
 * The commits these tips reach that `base` lacks, whoever made them, newest
 * first: what deleting a task's own branch and worktree would leave nowhere.
 * Throws where git could not look, or had not answered by `withinMs`.
 */
export async function lackedBy(
  at: string,
  base: string,
  tips: readonly string[],
  opts: { recorded?: ReadonlyMap<string, string>; gitMs?: number; withinMs?: number } = {},
): Promise<OffMainCommit[]> {
  const ms = opts.gitMs ?? GIT_MS
  const ask = asking(at, ms)
  // One whose whole adds nothing is there already, however its commits were put together.
  const differ: string[] = []
  for (const tip of tips) if (!(await nothingNew(at, base, tip, ms))) differ.push(tip)
  if (differ.length === 0) return []
  const away = await listed(ask, opts.recorded, [...differ, '--not', base, '--'])
  if (away.length === 0) return []
  const here = await listed(ask, opts.recorded, [base, '--not', ...differ, '--'])
  const until = opts.withinMs === undefined ? null : Date.now() + opts.withinMs
  return missing(at, away, here, base, ms, until)
}

/** Of `away`, what none of `here` is and `into` has nothing of. */
async function missing(
  at: string,
  away: readonly Listed[],
  here: readonly Listed[],
  into: string,
  ms: number,
  until: number | null = null,
): Promise<OffMainCommit[]> {
  const same = new Set(here.map((one) => one.same))
  const commits: OffMainCommit[] = []
  for (const one of away) {
    if (same.has(one.same)) continue
    if (until !== null && Date.now() > until)
      throw new Error(`git had not compared its ${away.length} commits in time`)
    // A merge nobody changed anything in is only the commits it joined, each looked at itself.
    if (one.parents === 2 && (await mergedAsIs(at, one.sha, ms))) continue
    const its = here.filter(
      (each) => one.whose !== null && (each.whose === one.whose || each.named.includes(one.whose)),
    )
    // Several agents' work put in one commit by whoever combined it, which names each: taken at its
    // word for what was made before it, since combining may have changed the lines.
    if (its.some((each) => each.named.length > 1 && each.at >= one.at)) continue
    // Against each of those as it landed too: main may have changed the same lines since.
    let has = false
    for (const each of [into, ...its.map((landed) => landed.sha)]) {
      has = await nothingNew(at, each, one.sha, ms)
      if (has) break
    }
    if (!has) commits.push({ sha: one.sha, subject: one.subject })
  }
  return commits
}

/** Whether a merge is what git makes of its two parents, with nothing settled or added by hand. */
async function mergedAsIs(at: string, sha: string, ms: number): Promise<boolean> {
  const own = await asking(at, ms)('show', '--remerge-diff', '--format=', '--name-only', sha)
  return own.trim() === ''
}

/** Whether merging a commit into another would change nothing. A conflict would. */
async function nothingNew(root: string, into: string, sha: string, ms: number): Promise<boolean> {
  const [tree, merged] = await Promise.all([
    git(root, ['rev-parse', `${into}^{tree}`], ms),
    git(root, ['merge-tree', '--write-tree', into, sha], ms),
  ])
  return tree.ok && merged.ok && merged.stdout.split('\n')[0]?.trim() === tree.stdout.trim()
}

/** The commits by id and subject, the first few named and the rest counted. */
export function commitsNamed(commits: readonly OffMainCommit[]): string {
  const named = commits.slice(0, MOST_NAMED).map((one) => `${one.sha.slice(0, 9)} (${one.subject})`)
  const more = commits.length - named.length
  return `${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/** What is said of a task whose commits main lacks, or null where it has them all. */
export function offMainSaid(off: OffMain | null | undefined): string | null {
  if (!off || off.commits.length === 0) return null
  return `local ${off.branch} doesn't have ${commitsNamed(off.commits)}`
}
