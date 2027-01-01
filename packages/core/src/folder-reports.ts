import type { Linking } from './links.ts'
import { isInside } from './paths.ts'

// What a linked project's agents reached for outside it (`folder_reached`, written where its
// folders are held: `harnesses/durable/src/folder-block.ts`), as the person reads it beside the
// project's settings, with Allow and Block — the web's project page and the window's Settings ›
// Projects alike, so both say the same rows.
//
// Pure, over the journal's lines and the config as it is now: a place let through since
// (`projects.<name>.allow.folders`) is no longer listed, and one blocked since says so.

/** One place and program its agents reached for, the newest time. */
export interface FolderReport {
  task: string
  /** What kind of kept place it is (`PLACE_KINDS`): `project`, `home`, `account`, `startup`, `web`. */
  place: string
  /** Whose, or which, as the person reads it: another project, an account, a shell's file. */
  name: string
  program: string
  /** What was reached for: a path on this machine, or Tade's web page. */
  path: string
  blocked: boolean
  at: number
}

/** How many are listed: the newest. */
export const FOLDER_REPORTS_MOST = 20

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Whether a path is what was allowed or inside it, as the config writes it (from `/` or `~/`). */
const allowedAt = (path: string, open: readonly string[]): boolean =>
  // `~/` is no place to Windows, so those are compared as they are written.
  open.some((one) => isInside(path, one) || isInside(path, one, 'posix'))

/**
 * A project's reports, newest first, each place and program once, at most
 * `FOLDER_REPORTS_MOST`; none let through since. `lines` are `folder_reached` lines, any order.
 */
export function folderReports(
  lines: readonly { type: string; task?: string | null; at?: number; detail?: unknown }[],
  config: Pick<Linking, 'projects'>,
  project: string,
): FolderReport[] {
  const open = config.projects[project]?.allow?.folders ?? []
  const seen = new Map<string, { report: FolderReport; n: number }>()
  for (const [n, line] of lines.entries()) {
    if (line.type !== 'folder_reached') continue
    const task = line.task ?? ''
    if (task.split('/')[0] !== project) continue
    const detail = (line.detail ?? {}) as Record<string, unknown>
    const report: FolderReport = {
      task,
      place: text(detail.place),
      name: text(detail.name),
      program: text(detail.program),
      path: text(detail.path),
      blocked: detail.blocked === true,
      at: line.at ?? 0,
    }
    if (report.path === '' || allowedAt(report.path, open)) continue
    const key = `${report.blocked} ${report.place} ${report.name} ${report.program}`
    const was = seen.get(key)
    if (was === undefined || was.report.at <= report.at) seen.set(key, { report, n })
  }
  // Newest first; of two at the same moment, the one written later.
  return [...seen.values()]
    .sort((a, b) => b.report.at - a.report.at || b.n - a.n)
    .slice(0, FOLDER_REPORTS_MOST)
    .map((one) => one.report)
}

/**
 * Whether Allow can let one through by writing it into `projects.<name>.allow.folders`:
 * a whole path, as the config takes one, with nothing in it the list's own spaces would split.
 */
export const lettable = (report: Pick<FolderReport, 'path'>): boolean =>
  /^(?:\/|~\/)\S*$/.test(report.path) && !report.path.includes(',')

/** The list `projects.<name>.allow.folders` is once one more is let through, as its row writes it. */
export function allowedWith(had: readonly string[], path: string): string {
  return [...new Set([...had, path])].sort().join(' ')
}

/** What a report says in a line: whose, by what, and what became of it. */
export const reportSaid = (report: FolderReport): string =>
  `${report.name}, by ${report.program} (${report.blocked ? 'blocked' : 'reported, not stopped'})`
