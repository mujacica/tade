import { type FileEntry, type Listed, marksFrom, treeOf } from '@tade/app/files'
import type { Change, Frame, NoteShown } from '@tade/app/frame'
import { diffFrom, withUntracked } from '@tade/app/reality'
import type { Shell } from '@tade/checks-core'
import {
  type ChangeNow,
  type FileNow,
  NOTE_TOLD_MOST,
  type NoteNow,
  OPEN_MOST,
  type PeekAsk,
  type PeekNow,
  type WhereNow,
} from '@tade/protocol/peek'
import { noProject } from './server-standing.ts'

// What a project's checkout and notes hold, as a Tade Server's own Tade says it
// over `tade/1` (`peek`, `@tade/protocol`'s `peek.ts`): CHANGES, FILES, GIT and
// NOTES for the agent in front of a window there, or the project's own
// checkout with none — **by the rule this Tade's own side follows** (`hereOf`
// over its `Live`, `here`), so a window elsewhere draws what one here would.
//
// **An agent in a box works in a checkout on its node**, so its tree is read
// in the box, by a line its shell runs there (`Workbench.inBox`, the shell its
// checks run in): `git status` and the diff since where it branched, and a
// listing of each folder opened — nothing of the box's tree is read on the
// server. A box no node holds now is said (`unread`), its lists null: not
// looked at, never an empty checkout. A box is asked at most once every
// `BOX_LOOK_MS` for the same folders, however many windows look at it.

/** What this Tade's own side draws of a project's checkout (`hereOf`). */
export type HereDrawn = Pick<Frame, 'files' | 'fileMarks' | 'where' | 'changes' | 'base'>

/** What answering a peek reads, out of the server's own Tade. */
export interface PeekDoors {
  /** The projects this Tade has. */
  projects(): readonly string[]
  /** What its own side would draw for the project and agent asked; null before it has looked at anything. */
  here(ask: PeekAsk): HereDrawn | null
  /** Its notes about the project and everything, and the ones retired (`Live.notes`). */
  notes(project: string): readonly NoteShown[]
  retired(project: string): readonly NoteShown[]
  /** Whether its agents work in boxes on its nodes: then an agent's checkout is its box's alone. */
  boxes: boolean
  /** A shell in a task's box, in its checkout; null where no node holds that box now. */
  inBox(task: string): Promise<Shell | null>
  /** The branch a task's changes are counted from. */
  baseOf(task: string): string | null
  /** Where a task's work came from — an issue, a trace — as its own side links it. */
  links(task: string): readonly { title: string; url: string }[]
  now(): number
}

/** How long one box's answer is kept for the same folders: a window asks again every few seconds. */
export const BOX_LOOK_MS = 3_000

/** How long a line in a box that reads its checkout may take. */
const BOX_LINE_MS = 15_000

/** What each part of a box's answer may print: together, under what a node's `run` sends back whole. */
const BRANCH_MOST = 300
const STATUS_MOST = 7_000
const DIFF_MOST = 3_500
const LISTINGS_MOST = 7_000

/** Why an agent's checkout is not read where no node holds its box now. */
export const noBox = (task: string): string =>
  `${task}’s box is on no node linked now, so its checkout cannot be read`

/** Said where a part of a box's answer was longer than one look carries. */
const MORE_THAN_CARRIED =
  'more is changed or listed in its box than one look carries, and the rest is not drawn'

/** A peek reader for a server's Tade: each ask answered, a box's answers kept for `BOX_LOOK_MS`. */
export function peeker(doors: PeekDoors): (ask: PeekAsk) => Promise<PeekNow | string> {
  const kept = new Map<string, { at: number; read: Promise<BoxRead> }>()
  const boxRead = (task: string, open: readonly string[] | null): Promise<BoxRead> => {
    const key = JSON.stringify([task, open])
    const now = doors.now()
    const was = kept.get(key)
    if (was && now - was.at < BOX_LOOK_MS) return was.read
    for (const [one, held] of kept) if (now - held.at >= BOX_LOOK_MS) kept.delete(one)
    const read = readBox(doors, task, open)
    kept.set(key, { at: now, read })
    return read
  }
  return (ask) => peekOf(doors, ask, boxRead)
}

export async function peekOf(
  doors: PeekDoors,
  ask: PeekAsk,
  boxRead: (task: string, open: readonly string[] | null) => Promise<BoxRead> = (task, open) =>
    readBox(doors, task, open),
): Promise<PeekNow | string> {
  if (!doors.projects().includes(ask.project)) return noProject(ask.project)
  if (ask.task !== null && !ask.task.startsWith(`${ask.project}/`)) {
    return `${ask.task} is not a task of ${ask.project}’s`
  }
  // Only a folder inside the checkout is listed: never one above it, nor one named from the root.
  const open = ask.open === null ? null : ask.open.filter(inside).slice(0, OPEN_MOST)
  // An agent's box is never read here, git and all — its own `.git` could
  // name what git runs — so for one the project's own checkout is all this
  // Tade's side is asked of, and the rest is read in the box.
  const boxed = doors.boxes && ask.task !== null
  const here = doors.here(
    boxed ? { project: ask.project, task: null, open: null } : { ...ask, open },
  )
  const notes = {
    notes: doors.notes(ask.project).map(noteOf),
    notesMore: 0,
    retired: doors.retired(ask.project).map(noteOf),
    retiredMore: 0,
  }
  const where = here?.where ? whereOf(here.where) : null
  if (boxed && ask.task !== null) {
    const read = await boxRead(ask.task, open)
    const base = doors.baseOf(ask.task)
    return {
      project: ask.project,
      task: ask.task,
      // The repository and where the work came from are the server's; the
      // branch and the checkout, the box's.
      where: where && {
        ...where,
        branch: read.branch === null ? null : cut(read.branch, 300),
        base: base === null ? null : cut(base, 300),
        worktree: read.root === null ? null : cut(read.root, 1_000),
        path: read.root === null ? where.path : cut(read.root, 1_000),
        links: doors.links(ask.task).flatMap(linkOf).slice(0, 16),
      },
      base,
      changes: read.changes?.flatMap(changeOf) ?? null,
      changesMore: 0,
      files: read.files?.flatMap(fileOf) ?? null,
      filesMore: 0,
      marks: marksOf(read.marks),
      ...notes,
      unread: read.unread,
    }
  }
  return {
    project: ask.project,
    task: ask.task,
    where,
    base: here?.base ?? null,
    changes: here?.changes?.flatMap(changeOf) ?? null,
    changesMore: 0,
    files: open === null ? null : (here?.files?.flatMap(fileOf) ?? null),
    filesMore: 0,
    marks: marksOf(here?.fileMarks ?? {}),
    ...notes,
    unread: null,
  }
}

/** What a box's checkout said, read in the box. */
export interface BoxRead {
  /** The checkout, as a path in the box; null where no node holds it. */
  root: string | null
  branch: string | null
  changes: Change[] | null
  files: FileEntry[] | null
  marks: Record<string, string>
  unread: string | null
}

async function readBox(
  doors: PeekDoors,
  task: string,
  open: readonly string[] | null,
): Promise<BoxRead> {
  const none = (unread: string): BoxRead => ({
    root: null,
    branch: null,
    changes: null,
    files: null,
    marks: {},
    unread,
  })
  // A box that could not be looked for is said as that, never as one no node holds.
  const shell = await doors.inBox(task).catch((err: Error) => err)
  if (shell instanceof Error) return none(`${task}’s box could not be found: ${shell.message}`)
  if (shell === null) return none(noBox(task))
  const folders = open === null ? null : ['', ...open]
  const ran = await shell
    .run(boxLookLine(doors.baseOf(task), folders), { ms: BOX_LINE_MS })
    .catch((err: Error) => err)
  if (ran instanceof Error) return none(`${task}’s box could not be read: ${ran.message}`)
  if (ran.code !== 0 || ran.cut > 0) {
    return none(
      ran.timedOut
        ? `${task}’s box took too long to say what its checkout holds`
        : `${task}’s box could not say what its checkout holds`,
    )
  }
  const read = boxReadFrom(ran.output, open)
  return { root: shell.root, ...read }
}

/** Quoted for `sh`, whatever it says. */
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/**
 * The line run in a box that says what its checkout holds: its branch, `git
 * status`, the diff since where it branched (`diffSince`'s, in the box) and
 * each folder opened listed — each part cut short where it runs long, and
 * apart by a separator no path holds.
 */
export function boxLookLine(base: string | null, folders: readonly string[] | null): string {
  const from = base ? `$(git merge-base HEAD ${quoted(base)} 2>/dev/null || echo HEAD)` : 'HEAD'
  const parts = [
    `git symbolic-ref --short -q HEAD 2>/dev/null | head -c ${BRANCH_MOST}`,
    `git status --porcelain=v2 -z --untracked-files=all 2>/dev/null | head -c ${STATUS_MOST}`,
    `from=${from}; git diff --name-status -z "$from" 2>/dev/null | head -c ${DIFF_MOST}`,
    `git diff --numstat -z "$from" 2>/dev/null | head -c ${DIFF_MOST}`,
  ]
  if (folders !== null && folders.length > 0) {
    const each = Math.max(200, Math.floor(LISTINGS_MOST / folders.length))
    parts.push(
      `for d in ${folders.map(quoted).join(' ')}; do printf '\\035%s\\n' "$d"; ls -1Ap -- "./$d" 2>/dev/null | head -c ${each}; done`,
    )
  }
  return `${parts.join("; printf '\\036'; ")}; true`
}

/** What a box's answer to `boxLookLine` says, each part read as far as it is whole. */
export function boxReadFrom(output: string, open: readonly string[] | null): Omit<BoxRead, 'root'> {
  const [branch = '', status = '', names = '', numstat = '', listings] = output.split('\x1e')
  const longer =
    status.length >= STATUS_MOST || names.length >= DIFF_MOST || numstat.length >= DIFF_MOST
  const marks = marksFrom(whole(status))
  const untracked = Object.keys(marks).filter((path) => marks[path] === 'U')
  const changes = withUntracked(diffFrom(whole(names), whole(numstat)), untracked)
  let listed = false
  const folders = new Map<string, Listed[]>()
  for (const part of (listings ?? '').split('\x1d').slice(1)) {
    const end = part.indexOf('\n')
    const folder = end < 0 ? part : part.slice(0, end)
    const lines = end < 0 ? [] : part.slice(end + 1).split('\n')
    // A listing cut short ends in a name cut short: not a name.
    if (!part.endsWith('\n')) {
      lines.pop()
      listed = true
    }
    folders.set(
      folder,
      lines
        .filter((line) => line !== '' && line !== './' && line !== '../')
        .map((line) =>
          line.endsWith('/')
            ? { name: line.slice(0, -1), folder: true }
            : { name: line, folder: false },
        ),
    )
  }
  const files =
    open === null || !folders.has('') ? null : treeOf(open, (folder) => folders.get(folder) ?? [])
  return {
    branch: branch.trim() === '' ? null : branch.trim(),
    changes,
    files,
    marks,
    unread: longer || listed ? MORE_THAN_CARRIED : null,
  }
}

/** A `-z` output as far as its last whole field. */
function whole(zeroed: string): string {
  const end = zeroed.lastIndexOf('\0')
  return end < 0 ? '' : zeroed.slice(0, end + 1)
}

/** A folder's path in the tree, inside the checkout: no part that climbs out, and none from the root. */
function inside(path: string): boolean {
  if (path === '' || path.startsWith('/')) return false
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

const cut = (text: string, most: number) => (text.length > most ? text.slice(0, most) : text)

function changeOf(change: Change): ChangeNow[] {
  if (change.path === '' || change.path.length > 1_000) return []
  return [
    {
      path: change.path,
      mark: cut(change.mark || 'M', 2),
      added: change.added !== null && change.added >= 0 ? change.added : null,
      removed: change.removed !== null && change.removed >= 0 ? change.removed : null,
    },
  ]
}

function fileOf(entry: FileEntry): FileNow[] {
  if (entry.path === '' || entry.path.length > 1_000 || entry.name === '') return []
  if (entry.name.length > 255 || entry.depth > OPEN_MOST) return []
  return [
    {
      path: entry.path,
      name: entry.name,
      depth: entry.depth,
      folder: entry.folder,
      open: entry.open,
    },
  ]
}

function marksOf(marks: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [path, mark] of Object.entries(marks)) {
    if (path !== '' && path.length <= 1_000 && mark !== '') out[path] = cut(mark, 2)
  }
  return out
}

/** A link only where it is one: what `WhereNow` holds is an address and a title. */
function linkOf(link: { title: string; url: string }): WhereNow['links'] {
  if (!URL.canParse(link.url) || link.url.length > 2_000) return []
  return [{ title: cut(link.title, 300), url: link.url }]
}

function whereOf(where: NonNullable<Frame['where']>): WhereNow {
  const shown = where.shownPath ?? where.path
  return {
    repo: cut(where.repo, 1_000) || '~',
    branch: where.branch === null ? null : cut(where.branch, 300),
    base: where.base === null ? null : cut(where.base, 300),
    worktree: where.worktree === null ? null : cut(where.worktree, 1_000),
    path: cut(shown, 1_000) || '~',
    links: (where.links ?? []).flatMap(linkOf).slice(0, 16),
  }
}

function noteOf(note: NoteShown): NoteNow {
  const text = cut(note.text, NOTE_TOLD_MOST)
  return {
    text,
    cut: note.text.length - text.length,
    at: cut(note.at, 40),
    ...(note.summary ? { summary: cut(note.summary, 300) } : {}),
    ...(note.scope !== undefined
      ? { scope: note.scope === null ? null : cut(note.scope, 300) }
      : {}),
    ...(note.also ? { also: note.also.slice(0, 16).map((one) => cut(one, 300)) } : {}),
    ...(note.by ? { by: cut(note.by, 80) } : {}),
    ...(note.retired
      ? {
          retired: {
            by: cut(note.retired.by, 80),
            at: cut(note.retired.at, 40),
            because: cut(note.retired.because, 300),
          },
        }
      : {}),
  }
}
