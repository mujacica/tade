import { GIT_MS, git, parseStatusV2 } from './git.ts'
import { problemWith } from './processes.ts'

/** What removing a worktree would lose, judged from its contents rather than commit identities. */
export interface WorktreeLoss {
  /** The branch HEAD is on, where status could read it. */
  branch: string | null
  /** The base its commits were compared with. */
  base: string
  /** Every uncommitted path, untracked ones included; null where status could not look. */
  dirty: readonly string[] | null
  /** Git's own two letters for each dirty path. */
  xy: Readonly<Record<string, string>>
  /**
   * Whether HEAD has content the base lacks: true where merging it would change the base's
   * tree, false where it would not, and null where git could not answer. A branch merely behind
   * the base, a squash merge and a merge redone under another commit id all answer false.
   */
  unique: boolean | null
  /** Why the check could not answer, or null where it could. */
  problem: string | null
}

/**
 * The work a removal would lose in one worktree. Uncommitted changes come from `git status`
 * there, never a diff from the base. Committed work is compared by content: a three-way merge
 * of HEAD into the base that would leave the base's tree unchanged has nothing unique to lose.
 *
 * This is a one-off check before a removal, not a poll. A look that fails is unknown, never
 * clean: the caller keeps the worktree or asks, and says what could not be checked.
 */
export async function worktreeLoss(
  worktree: string,
  baseRef: string,
  gitMs = GIT_MS,
  mergeMs = Math.max(20_000, gitMs),
): Promise<WorktreeLoss> {
  const unknown = (problem: string, part: Partial<WorktreeLoss> = {}): WorktreeLoss => ({
    branch: null,
    base: baseRef,
    dirty: null,
    xy: {},
    unique: null,
    problem,
    ...part,
  })
  try {
    const looked = await git(
      worktree,
      ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'],
      gitMs,
    )
    if (!looked.ok) {
      return unknown(
        `git status failed: ${problemWith('git', looked, gitMs) ?? firstLine(looked.stderr)}`,
      )
    }
    const status = parseStatusV2(looked.stdout)
    const dirty = [...status.paths].sort()
    const xy = Object.fromEntries(
      Object.entries(status.xy).sort(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0)),
    )
    const base = await git(worktree, ['rev-parse', '--verify', `${baseRef}^{tree}`], gitMs)
    if (!base.ok) {
      return unknown(`git could not resolve ${baseRef}: ${firstLine(base.stderr)}`, {
        branch: status.head,
        dirty,
        xy,
      })
    }
    const baseTree = base.stdout.trim()
    const merged = await git(worktree, ['merge-tree', '--write-tree', baseRef, 'HEAD'], mergeMs)
    // merge-tree exits 1 for conflicts. The conflicted result is work the base does not
    // already have; any other failure is an answer git could not give, not a clean branch.
    if (!merged.ok && merged.exitCode !== 1) {
      return unknown(`git could not compare HEAD with ${baseRef}: ${firstLine(merged.stderr)}`, {
        branch: status.head,
        dirty,
        xy,
      })
    }
    const mergedTree = merged.stdout.split('\n')[0]?.trim() ?? ''
    if (merged.ok && (baseTree === '' || mergedTree === '')) {
      return unknown(`git gave no tree comparing HEAD with ${baseRef}`, {
        branch: status.head,
        dirty,
        xy,
      })
    }
    return {
      branch: status.head,
      base: baseRef,
      dirty,
      xy,
      unique: merged.ok ? mergedTree !== baseTree : true,
      problem: null,
    }
  } catch (err) {
    return unknown(err instanceof Error ? err.message : String(err))
  }
}

function firstLine(s: string): string {
  return s.split('\n')[0] ?? ''
}
