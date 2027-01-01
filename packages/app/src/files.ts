// The FILES tree down the side: the folder you are working in, with the
// folders you opened opened.
//
// Pure given something that lists a folder, so what is shown — the order, what
// is left out, how deep it goes — is tested without a disk. The disk, and how
// often it is read, is `live.ts`'s business.

import { isBelow } from '@tade/core/pure'
export interface FileEntry {
  /** Relative to the folder the tree is of, with `/` between parts. */
  path: string
  name: string
  /** How many folders down: 0 for what is at the top. */
  depth: number
  folder: boolean
  /** A folder whose contents are listed under it. */
  open: boolean
}

export interface Listed {
  name: string
  folder: boolean
}

/**
 * Left out of every listing: git's own folder, and the file Finder leaves
 * everywhere. Nobody opens these from a sidebar, and `.git` alone would be the
 * longest thing in it. Tade's own folder used to be here too, and is not: none
 * of it is in a checkout any more.
 */
const HIDDEN = new Set(['.git', '.DS_Store'])

/** No sidebar is long enough to be worth reading past this. */
export const TREE_MAX = 2_000

/**
 * The tree, top to bottom: folders before files at each level, each in name
 * order, and an open folder's contents straight under it.
 */
export function treeOf(
  expanded: readonly string[],
  list: (folder: string) => readonly Listed[],
  max = TREE_MAX,
): FileEntry[] {
  const open = new Set(expanded)
  const out: FileEntry[] = []
  const walk = (folder: string, depth: number) => {
    const entries = list(folder)
      .filter((entry) => !HIDDEN.has(entry.name))
      .slice()
      .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (out.length >= max) return
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`
      const opened = entry.folder && open.has(path)
      out.push({ path, name: entry.name, depth, folder: entry.folder, open: opened })
      if (opened) walk(path, depth + 1)
    }
  }
  walk('', 0)
  return out
}

/**
 * What git says about each file in a worktree, from `git status --porcelain=v2
 * -z`, as the letter VS Code shows beside it: `M`odified, `A`dded, `D`eleted,
 * `R`enamed, `U`ntracked, or `!` for a conflict. Tade's own record is left out.
 */
export function marksFrom(status: string): Record<string, string> {
  const marks: [string, string][] = []
  const fields = status.split('\0')
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]
    if (!field) continue
    const parts = field.split(' ')
    const xy = parts[1] ?? '..'
    switch (field[0]) {
      case '1':
        marks.push([parts.slice(8).join(' '), markFor(xy)])
        break
      case '2':
        marks.push([parts.slice(9).join(' '), markFor(xy)])
        i++ // the original path is the next field
        break
      case 'u':
        marks.push([parts.slice(10).join(' '), markFor(xy)])
        break
      case '?':
        marks.push([field.slice(2), markFor('??')])
        break
    }
  }
  return Object.fromEntries(marks)
}

/** The kinds of change porcelain v2 writes only on a conflicted (`u`) line. */
const CONFLICTED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

/**
 * The letter one of git's own two (`XY`) is drawn as: `??` is a file git does
 * not track, a conflict's codes are only ever a conflict's, and a rename or a
 * copy is the only change whose code says `R` or `C` — so the code alone says
 * all a porcelain line does, and status can hand the code over instead.
 */
export function markFor(xy: string): string {
  if (xy === '??') return 'U'
  if (CONFLICTED.has(xy)) return '!'
  if (/[RC]/.test(xy)) return 'R'
  return xy.includes('A') ? 'A' : xy.includes('D') ? 'D' : 'M'
}

/** Every path's mark, out of what status said of each (`GitSnapshot.xy`). */
export function marksOf(xy: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(xy).map(([path, code]) => [path, markFor(code)]))
}

/**
 * The mark a folder takes from what is inside it: a conflict first, then a
 * change, then only new files — the one that most needs looking at.
 */
export function folderMark(folder: string, marks: Readonly<Record<string, string>>): string | null {
  const inside = Object.entries(marks).filter(([path]) => isBelow(path, folder, 'posix'))
  if (inside.length === 0) return null
  const has = (mark: string) => inside.some(([, one]) => one === mark)
  if (has('!')) return '!'
  if (has('M') || has('R') || has('D')) return 'M'
  return 'U'
}
