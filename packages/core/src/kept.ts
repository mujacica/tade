import { bytesSaid } from './backup.ts'

// What removing an agent kept of its work, as its `task_removed` line says it
// (`kept_files`, `kept_commits`, `kept_bytes`) and as a person reads it. The
// keeping is the workbench's (`kept.ts` there). Pure.

/** What a removal kept because main did not have it. */
export interface KeptWork {
  /** Files that were not committed, deleted ones included. */
  files: number
  /** Commits main does not have. */
  commits: number
  /** What the copy takes on the disk; the commits are in the repository already. */
  bytes: number
}

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

/** What a `task_removed` line says was kept, or null where nothing was. */
export function keptOf(detail: Readonly<Record<string, unknown>>): KeptWork | null {
  const files = count(detail.kept_files)
  const commits = count(detail.kept_commits)
  return files + commits === 0 ? null : { files, commits, bytes: count(detail.kept_bytes) }
}

/** The same, as the line carries it. */
export const keptDetail = (kept: KeptWork): Record<string, number> => ({
  kept_files: kept.files,
  kept_commits: kept.commits,
  kept_bytes: kept.bytes,
})

/** What is kept, in a few words: `2 uncommitted files and 1 commit, 12 KB`. */
export function keptWords(kept: KeptWork): string {
  const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  const parts = [
    ...(kept.files > 0 ? [many(kept.files, 'uncommitted file')] : []),
    ...(kept.commits > 0 ? [many(kept.commits, 'commit')] : []),
  ]
  return `${parts.join(' and ')}${kept.files > 0 ? `, ${bytesSaid(kept.bytes)}` : ''}`
}

/** Where what was kept comes back from, in the words every removal ends with. */
export const KEPT_BACK = 'bring it back from the to-do list'

/** What was kept and where it comes back from, as a sentence with no full stop. */
export const keptSaid = (kept: KeptWork): string => `${keptWords(kept)} kept: ${KEPT_BACK}`

/** What closing several says of those whose work was kept: nothing where there was none. */
export const closedKept = (count: number): string =>
  count === 0 ? '' : ` · ${count} had work main lacks, kept: ${KEPT_BACK}`
