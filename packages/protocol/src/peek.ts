import { z } from 'zod'
import { ProjectName } from './standing.ts'

// What the side down a window draws of a project's checkout and its notes, as
// a server's Tade says it (`peek` → `peeked`): CHANGES, FILES, GIT and NOTES,
// for the agent in front of you there or — with none — the project's own
// checkout, by the same rule a window here reads its own (`hereOf`).
//
// **Whose checkout it is, is the server's to say**: an agent working in a box
// works in a checkout on its node, which the server asks its node to read in
// the box (`Nodes.run`), and nothing of the box's tree is read on the server;
// any other is read where that Tade reads its own. One it could not read now
// says why (`unread`), and its lists are null — never empty, which would read
// as a checkout with nothing changed in it.
//
// **Asked, not streamed**, by a window standing in that project, again while
// it stands there, and **bounded to a frame** (`fitPeek`): a list that does not
// fit is cut and says how many it left out, never dropped in silence.

/** The most of one note's words a peek carries; the rest is counted (`NoteNow.cut`). */
export const NOTE_TOLD_MOST = 2_000

/** The most of git's marks a peek carries: what a folder's colour and a row's letter are read from. */
export const MARKS_MOST = 4_000

/** The most folders a peek names as open: past it, the deepest are drawn shut. */
export const OPEN_MOST = 64

const Path = z.string().min(1).max(1_000)

/** What a window asks of one project there: the agent in front, and the folders it opened. */
export const PeekAsk = z.strictObject({
  project: ProjectName,
  /** The agent in front of you there, by its id there; null for the project's own checkout. */
  task: z.string().min(3).max(300).nullable(),
  /** The folders opened in FILES, by their paths in the tree; null where FILES is shut, so no tree is read. */
  open: z.array(Path).max(OPEN_MOST).nullable(),
})
export type PeekAsk = z.infer<typeof PeekAsk>

/** A file changed, as CHANGES draws it (`Change`). */
export const ChangeNow = z.strictObject({
  path: Path,
  mark: z.string().min(1).max(2),
  added: z.int().nonnegative().nullable(),
  removed: z.int().nonnegative().nullable(),
})
export type ChangeNow = z.infer<typeof ChangeNow>

/** A file or folder in the tree, as FILES draws it (`FileEntry`). */
export const FileNow = z.strictObject({
  path: Path,
  name: z.string().min(1).max(255),
  depth: z.int().min(0).max(OPEN_MOST),
  folder: z.boolean(),
  open: z.boolean(),
})
export type FileNow = z.infer<typeof FileNow>

/** Where the work is, as GIT draws it: the repository, the branch, and the agent's own worktree. */
export const WhereNow = z.strictObject({
  /** The repository, as that machine writes it from its home. */
  repo: Path,
  branch: z.string().max(300).nullable(),
  base: z.string().max(300).nullable(),
  worktree: Path.nullable(),
  /** Where that is on that machine, from its home: the worktree, or the repository. */
  path: Path,
  links: z.array(z.strictObject({ title: z.string().max(300), url: z.url().max(2_000) })).max(16),
})
export type WhereNow = z.infer<typeof WhereNow>

/** A note, word for word as far as `NOTE_TOLD_MOST`, and what is known beside it (`NoteShown`). */
export const NoteNow = z.strictObject({
  text: z.string().max(NOTE_TOLD_MOST),
  /** How many characters of it were not sent. */
  cut: z.int().nonnegative(),
  at: z.string().min(1).max(40),
  summary: z.string().max(300).optional(),
  scope: z.string().max(300).nullable().optional(),
  also: z.array(z.string().max(300)).max(16).optional(),
  by: z.string().max(80).optional(),
  retired: z
    .strictObject({ by: z.string().max(80), at: z.string().max(40), because: z.string().max(300) })
    .optional(),
})
export type NoteNow = z.infer<typeof NoteNow>

/** Everything a peek says of one project's checkout and notes. */
export const PeekNow = z.strictObject({
  project: ProjectName,
  /** The agent it answered about; null for the project's own checkout. */
  task: z.string().min(3).max(300).nullable(),
  /** Null where there is no checkout of the project there to say it of. */
  where: WhereNow.nullable(),
  /** The branch CHANGES are counted from. */
  base: z.string().max(300).nullable(),
  /** Null where it has not been read yet, or could not be (`unread`). */
  changes: z.array(ChangeNow).max(2_000).nullable(),
  changesMore: z.int().nonnegative(),
  /** Null where it has not been read yet, could not be, or FILES was shut. */
  files: z.array(FileNow).max(2_000).nullable(),
  filesMore: z.int().nonnegative(),
  /** What git says about each file under it, by path: `M`, `A`, `D`, `R`, `U`, `!`. */
  marks: z.record(Path, z.string().min(1).max(2)),
  notes: z.array(NoteNow).max(200),
  notesMore: z.int().nonnegative(),
  retired: z.array(NoteNow).max(200),
  retiredMore: z.int().nonnegative(),
  /**
   * What of the checkout could not be read now, in words: why its lists are
   * null, or what is missing from them. Null where nothing is missing.
   */
  unread: z.string().max(300).nullable(),
})
export type PeekNow = z.infer<typeof PeekNow>

const size = (one: unknown) => new TextEncoder().encode(JSON.stringify(one)).length

/**
 * A peek cut to fit `most` bytes as JSON: each list to what its schema takes,
 * then a note's words to a tenth, then the last rows of the longest list a
 * tenth at a time, each counted — never more than it says. The marks go with
 * the rows: a mark is kept only for a path still drawn, or one under a folder
 * still drawn, which is what a folder's colour is read from.
 */
export function fitPeek(peek: PeekNow, most: number): PeekNow {
  const capped = <T>(rows: readonly T[] | null, cap: number) =>
    rows === null
      ? { rows: null, more: 0 }
      : { rows: rows.slice(0, cap), more: Math.max(0, rows.length - cap) }
  const changes = capped(peek.changes, 2_000)
  const files = capped(peek.files, 2_000)
  let out: PeekNow = {
    ...peek,
    changes: changes.rows,
    changesMore: peek.changesMore + changes.more,
    files: files.rows,
    filesMore: peek.filesMore + files.more,
    notes: peek.notes.slice(0, 200),
    notesMore: peek.notesMore + Math.max(0, peek.notes.length - 200),
    retired: peek.retired.slice(0, 200),
    retiredMore: peek.retiredMore + Math.max(0, peek.retired.length - 200),
  }
  out = { ...out, marks: marksUnder(out.marks, out.files, out.changes) }
  if (size(out) > most) {
    const shorter = (note: NoteNow): NoteNow => {
      const keep = NOTE_TOLD_MOST / 10
      if (note.text.length <= keep) return note
      return { ...note, text: note.text.slice(0, keep), cut: note.cut + note.text.length - keep }
    }
    out = { ...out, notes: out.notes.map(shorter), retired: out.retired.map(shorter) }
  }
  type Cut = 'changes' | 'files' | 'notes' | 'retired'
  const lengths = (one: PeekNow): Record<Cut, number> => ({
    changes: one.changes?.length ?? 0,
    files: one.files?.length ?? 0,
    notes: one.notes.length,
    retired: one.retired.length,
  })
  while (size(out) > most) {
    const now = lengths(out)
    const longest = (Object.keys(now) as Cut[]).reduce((a, b) => (now[b] > now[a] ? b : a))
    const count = now[longest]
    if (count === 0) break
    const drop = Math.max(1, Math.ceil(count / 10))
    const more = `${longest}More` as const
    out = {
      ...out,
      [longest]: (out[longest] ?? []).slice(0, count - drop),
      [more]: out[more] + drop,
    } as PeekNow
    out = { ...out, marks: marksUnder(out.marks, out.files, out.changes) }
  }
  // Nothing left to cut but the marks, which a row is still drawn without.
  return size(out) > most ? { ...out, marks: {} } : out
}

/** The marks of the paths drawn, and of every path under a folder drawn. */
function marksUnder(
  marks: Readonly<Record<string, string>>,
  files: readonly FileNow[] | null,
  changes: readonly ChangeNow[] | null,
): Record<string, string> {
  const paths = new Set([...(files ?? []), ...(changes ?? [])].map((one) => one.path))
  const folders = (files ?? []).filter((one) => one.folder).map((one) => `${one.path}/`)
  const kept: Record<string, string> = {}
  let count = 0
  for (const [path, mark] of Object.entries(marks)) {
    if (count >= MARKS_MOST) break
    if (!paths.has(path) && !folders.some((folder) => path.startsWith(folder))) continue
    kept[path] = mark
    count++
  }
  return kept
}
