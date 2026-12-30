import { createHash } from 'node:crypto'
import { z } from 'zod'

// What a project's work has come to, for a page: what changed, its commits, its
// checks and their whole logs, its reviews, and its files.
//
// **Asked by name.** A tree is a project's checkout or one task's own, and the
// window finds where that is; a commit is its whole id, a log the name its run
// was written down with, a review its number. The one path on the wire is a
// file's inside its tree, and the window's half confines it there, links
// followed, before it is opened (`web-trees.ts`).
//
// **In pieces, and never whole.** A list is a page of rows; a diff, a log and a
// file are read a piece at a time from a place the last piece named, each
// cleaned with what stands on either side of it (`cleanPiece`). A piece says
// which writing of the thing it is of, so a page never joins two.

/** How many rows of each list one answer carries. */
export const TREE_PAGES = {
  files: 200,
  commits: 40,
  folder: 400,
  threads: 20,
  findings: 40,
} as const
/** How much of a diff, a log or a file one piece reads, and looks at on either side, in bytes. */
export const TREE_PIECE = 48 * 1024
export const TREE_ASIDE = 16 * 1024
/** The longest line that is read: past it a line is said to be too long, never cut. */
export const TREE_LINE = 256 * 1024

/** Why there is nothing, in the words a page says. */
export const TREE_WHYS = {
  early: 'Tade has not looked yet',
  off: 'this Tade does not read it',
  none: 'it is not there',
  gone: 'it is gone',
  moved: 'it changed while it was being read',
  binary: 'it is not text',
  'long line': 'one line of it is too long to read here',
  'not kept': 'only its end was kept',
  nothing: 'it printed nothing',
  unread: 'it could not be read',
  slow: 'it took too long to read',
  busy: 'too much is being read at once',
  'too big': 'it is too big to edit here',
  'kept here':
    'it holds what looks like a key, or names where this machine keeps things, and neither leaves it',
  'line ends': 'its lines end in more than one way',
} as const
export type TreeWhy = keyof typeof TREE_WHYS
/** A why of Tade's own, or somebody else's words: the forge's, another machine's. */
type Why = TreeWhy | (string & {}) | null

/** Where somebody is reading: a project's checkout, or one task's own tree. */
export interface TreeHead {
  project: string
  /** The task, or the empty string for the project's checkout. */
  task: string
  /** The task works in the project's checkout, where what is not committed is nobody's. */
  shared: boolean
  branch: string
  /** What its changes are measured from, or the empty string for its last commit. */
  base: string
  /** The commit it is at; the empty string where there is none. */
  head: string
}

export interface ChangedFile {
  path: string
  /** What it was called, where it was renamed. */
  was: string
  what: 'added' | 'removed' | 'changed' | 'renamed' | 'new' | 'conflict'
  /** Lines, or null where git counts none: a binary file, or one it does not track. */
  added: number | null
  removed: number | null
}

export interface ChangesPage {
  tree: TreeHead | null
  files: ChangedFile[]
  /** How many there are, and how many lines over every one that was counted. */
  all: number
  added: number
  removed: number
  from: number
  why: Why
}

export interface CommitRow {
  sha: string
  at: string
  subject: string
  /** Whose it is, by its trailer: empty is nobody's it says. */
  task: string
  files: number | null
  added: number | null
  removed: number | null
}

export interface CommitsPage {
  tree: TreeHead | null
  commits: CommitRow[]
  from: number
  /** Where the next page starts; null at the end. */
  next: number | null
  why: Why
}

export interface CommitPage extends Omit<ChangesPage, 'tree'> {
  commit: CommitRow | null
}

/** One piece of a diff, a log or a file. `from`, `next` and `before` count its bytes. */
export interface TreePiece {
  words: string
  from: number
  /** Where the next piece starts; null at the end. */
  next: number | null
  /** Where this one starts, to ask for the piece before it; null at the start. */
  before: number | null
  /** How long the whole of it is, or null where nobody counted. */
  bytes: number | null
  /** Which writing of it this is of: a piece of another is `moved`. */
  mark: string
  /** More may still be written: a check that is running. */
  going: boolean
  why: Why
  /** The language its lines were coloured as, where the machine coloured them (`Coloured`). */
  language?: string | null
  /** Each of its lines' colours, one for one: `[from, to, kind, …]` (`@tade/protocol`'s `spans.ts`). */
  spans?: number[][]
}

export interface CheckRow {
  id: string
  title: string
  /** The command, as the project says it. */
  run: string
  state: string
  required: boolean
  /** Why it does not run here, or the empty string. */
  skip: string
  summary: string
  seconds: number | null
  /** When it started, while it is running; when it ended, once it has. ISO, or empty. */
  since: string
  at: string
  /** The commit it ran at, and whether it speaks for this one by having read the same bytes. */
  commit: string
  carried: boolean
  by: string
  /** The file everything it printed is in, or the empty string. */
  log: string
  /** The end of what it printed is all there is. */
  tail: boolean
  /** The files it named as failing, and how many more it named. */
  failing: string[]
  more: number
}

/** Somebody let a push past a red check, and why. */
export interface Overruled {
  by: string
  reason: string
  at: string
  /** The words the record has: the next push, this task, this project. */
  scope: string
  until: string
}

export interface ChecksPage {
  tree: TreeHead | null
  checks: CheckRow[]
  /** What the required ones add up to here. `unknown` is never green. */
  state: 'pass' | 'fail' | 'unknown'
  /** What is still to run, in words, or the empty string. */
  pending: string
  /** What the project says that Tade could not read. */
  unread: string[]
  /** Where its checks were read from. */
  source: string
  running: {
    since: string
    by: string
    done: number
    total: number
  } | null
  /** A run asked for here that has not started: what it waits for. */
  waiting: string
  /** Why the last run asked for here did not happen. */
  trouble: string
  overruled: Overruled | null
  /** What an act on these must still find true. Opaque. */
  rev: string
  why: Why
}

/** One thing the automatic review asked about a change, and what was said of it. */
export interface FindingOut {
  key: string
  /** The question in its own words. Never how sure it was: that is no reason. */
  asked: string
  /** The file it was most about, or the empty string. */
  file: string
  task: string
  at: string
  /** The newest reading of that change still raises it. */
  stands: boolean
  /** What the agent whose change it is said: its word, and not a verdict. */
  account: { did: string; said: string; at: string } | null
  /** Which way somebody else judged it. Never their sentence. */
  verdict: { was: string; at: string } | null
}

export interface FindingsPage {
  findings: FindingOut[]
  all: number
  /** How many stand and have no verdict. */
  open: number
  from: number
  /** `none` is nothing here that reads changes, which is not a reading that found nothing. */
  judge: 'here' | 'none'
  /** The newest reading of this task's change; null where none was made, or a project is asked about. */
  read: { at: string; commit: string; files: number; moved: boolean } | null
  /** What that reading left out, in its own words, or the empty string. */
  part: string
  /** What could not be looked at now, or the empty string. */
  trouble: string
  why: Why
}

/** One review, as a list says it. */
export interface ReviewRow {
  number: number
  /** Its number as its forge writes one: `#412`. */
  said: string
  title: string
  url: string
  author: string
  mine: boolean
  waitingOnYou: boolean
  state: string
  checks: string
  decision: string
  conflicts: boolean
  blocked: string
  branch: string
  base: string
  task: string
  opened: string
  updated: string
}

export interface ReviewsPage {
  reviews: ReviewRow[]
  /** What one is called there: `pull request`. */
  one: string
  many: string
  why: Why
}

export interface ReviewThread {
  id: string
  path: string
  line: number | null
  resolved: boolean
  outdated: boolean
  /** What a reply inside it must still find true (`sayRev`). Opaque. */
  rev: string
  comments: { by: string; bot: boolean; at: string; body: string }[]
}

/** A comment on a review as a whole: somebody's words, drawn as words. */
export interface ReviewRemark {
  id: string
  /** Empty where the forge names nobody. */
  by: string
  bot: boolean
  at: string
  body: string
}

/** Who a comment from here goes out as, and where it goes. */
export interface ReviewSaying {
  /** The account on the forge, or the empty string where none may write there. */
  as: string
  /** The repository and its host: `acme/api on github.com`. */
  where: string
  /** What a comment on all of it must still find true. Opaque. */
  rev: string
  /** Why nothing can be written from here, or the empty string. */
  why: string
}

export interface ReviewPage {
  review: ReviewRow | null
  verdicts: { by: string; bot: boolean; kind: string; at: string }[]
  checks: { name: string; state: string; summary: string; url: string }[]
  files: ChangedFile[]
  /** Its conversations, the unanswered first. */
  threads: ReviewThread[]
  all: number
  open: number
  from: number
  /** Why it cannot be merged from here now, or the empty string. */
  unmerged: string
  /** What a merge must still find true: its head, and how it stands. Opaque. */
  rev: string
  saying: ReviewSaying
  /** The newest comments on all of it, newest last; null where nobody could look. */
  remarks: ReviewRemark[] | null
  /** There are older ones, which are not here. */
  older: boolean
  why: Why
}

/**
 * All of one file, to be edited (`source`): never cut, so what is saved is all
 * of it. Only a text file of at most `SOURCE_MOST` bytes, whose lines end one
 * way, in which the cleaning a piece of it is sent through finds nothing to
 * take out — anything else is why there is nothing, and is edited at the machine.
 */
export interface SourcePage {
  path: string
  /** Its words, with every `\r\n` read as `\n` where that is how each line ends (`crlf`). */
  text: string
  /** Its blob's id as git makes one from these bytes: what a save must still find there. */
  blob: string
  /** Every line of it ends `\r\n`, and is written back so. */
  crlf: boolean
  /** How long it is on the disk, or null where nobody counted. */
  bytes: number | null
  why: Why
  /** The language it was coloured as, where the machine coloured it. */
  language?: string | null
  /** Each of its lines' colours, one for one with `text`'s lines (`spans.ts`). */
  spans?: number[][]
}

export interface FolderPage {
  path: string
  entries: { name: string; what: 'folder' | 'file' | 'link' | 'other'; size: number | null }[]
  all: number
  from: number
  why: Why
}

/** What each kind of ask is answered with. */
export interface TreeAnswers {
  changes: ChangesPage
  commits: CommitsPage
  commit: CommitPage
  diff: TreePiece
  checks: ChecksPage
  log: TreePiece
  findings: FindingsPage
  reviews: ReviewsPage
  review: ReviewPage
  patch: TreePiece
  folder: FolderPage
  file: TreePiece
  source: SourcePage
}
export type TreeKind = keyof TreeAnswers

export const noTreePiece = (why: Why): TreePiece => ({
  words: '',
  from: 0,
  next: null,
  before: null,
  bytes: null,
  mark: '',
  going: false,
  why,
})
const noFiles = (why: Why) => ({ files: [], all: 0, added: 0, removed: 0, from: 0, why })

/** The answer of each kind that says there is none, and why. */
export const NOTHING: { [K in TreeKind]: (why: Why) => TreeAnswers[K] } = {
  changes: (why) => ({ tree: null, ...noFiles(why) }),
  commits: (why) => ({ tree: null, commits: [], from: 0, next: null, why }),
  commit: (why) => ({ commit: null, ...noFiles(why) }),
  diff: noTreePiece,
  checks: (why) => ({
    tree: null,
    checks: [],
    state: 'unknown',
    pending: '',
    unread: [],
    source: '',
    running: null,
    waiting: '',
    trouble: '',
    overruled: null,
    rev: 'k',
    why,
  }),
  log: noTreePiece,
  findings: (why) => ({
    findings: [],
    all: 0,
    open: 0,
    from: 0,
    judge: 'none',
    read: null,
    part: '',
    trouble: '',
    why,
  }),
  reviews: (why) => ({ reviews: [], one: 'review', many: 'reviews', why }),
  review: (why) => ({
    review: null,
    verdicts: [],
    checks: [],
    files: [],
    threads: [],
    all: 0,
    open: 0,
    from: 0,
    unmerged: '',
    rev: 'm',
    saying: { as: '', where: '', rev: '', why: '' },
    remarks: [],
    older: false,
    why,
  }),
  patch: noTreePiece,
  folder: (why) => ({ path: '', entries: [], all: 0, from: 0, why }),
  file: noTreePiece,
  source: (why) => ({ path: '', text: '', blob: '', crlf: false, bytes: null, why }),
}

/** What an act on a tree's checks assumes: the commit, how it stood, and what last ran. */
export function checksRev(facts: {
  head: string
  state: ChecksPage['state']
  running: boolean
  /** When the newest run of any check here ended, in milliseconds. */
  newest: number
}): string {
  const at = Math.max(0, Math.trunc(facts.newest)).toString(36)
  return `k${facts.head.slice(0, 12)}.${facts.state[0]}${facts.running ? 'r' : 'i'}.${at}`
}

/** What a merge assumes: the commit that was read, and how the review stood. */
export function reviewRev(facts: { head: string; state: string; decision: string }): string {
  return `m${facts.head.slice(0, 40)}.${facts.state[0] ?? ''}${facts.decision[0] ?? ''}`
}

/**
 * What a comment assumes: where it goes, who it goes out as, and how the review
 * and that conversation stood. Posting one moves it, so the same press again
 * finds something else there.
 */
export function sayRev(facts: {
  host: string
  repo: string
  number: number
  state: string
  title: string
  updated: string
  as: string
  thread: { id: string; resolved: boolean; comments: readonly string[] } | null
}): string {
  const { host, repo, number, state, title, updated, as, thread } = facts
  const all = [host, repo, number, state, title, updated, as]
  const said = thread === null ? [] : [thread.id, thread.resolved, ...thread.comments]
  const digest = createHash('sha256').update(JSON.stringify([all, said]))
  return `c${digest.digest('hex').slice(0, 40)}`
}

const Project = z
  .string()
  .max(200)
  .regex(/^[a-z0-9][a-z0-9-]*$/)
const Task = z
  .string()
  .max(200)
  .regex(/^(?:[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*)?$/)
const Whole = z.string().regex(/^\d{1,12}$/)
const Sha = z.string().regex(/^[0-9a-f]{40}$/)
const Mark = z.string().max(80)
const named = (part: string): boolean => part !== '' && part !== '.' && part !== '..'
/** A path inside a tree: no way out of one, nothing absolute, and nothing of git's own. */
const inside = (path: string): boolean =>
  !path.includes('\0') && path.split('/').every(named) && !/^\.git(?:\/|$)/i.test(path)
const Path = z.string().min(1).max(2_000).refine(inside)
/** A file's path inside a tree, as every ask and the `save` verb take one. */
export const TreePath = Path

const Tree = { project: Project, task: Task.default('') }
const From = { from: Whole.default('0') }
const Piece = { ...From, mark: Mark.default('') }

const WANTED = {
  changes: z.strictObject({ ...Tree, ...From }),
  commits: z.strictObject({ ...Tree, ...From }),
  commit: z.strictObject({ ...Tree, sha: Sha, ...From }),
  diff: z.strictObject({
    ...Tree,
    sha: z.union([z.literal(''), Sha]).default(''),
    path: Path,
    was: z.union([z.literal(''), Path]).default(''),
    ...Piece,
  }),
  checks: z.strictObject(Tree),
  /** `end` asks for the piece that ends there; nought is the end of the log. */
  log: z.strictObject({
    ...Tree,
    check: z.string().min(1).max(200),
    log: z
      .string()
      .max(40)
      .regex(/^[a-z0-9.-]*$/)
      .default(''),
    ...Piece,
    end: z.union([z.literal(''), Whole]).default(''),
  }),
  findings: z.strictObject({ ...Tree, ...From }),
  reviews: z.strictObject({ project: Project }),
  review: z.strictObject({ project: Project, number: Whole, ...From }),
  patch: z.strictObject({ project: Project, number: Whole, path: Path, ...Piece }),
  folder: z.strictObject({ ...Tree, path: z.union([z.literal(''), Path]).default(''), ...From }),
  file: z.strictObject({ ...Tree, path: Path, ...Piece }),
  source: z.strictObject({ ...Tree, path: Path }),
} as const

type Read<K extends TreeKind> = z.infer<(typeof WANTED)[K]>
/** An ask, with its counts as numbers and its one `end` as a number or null. */
export type TreeWanted<K extends TreeKind = TreeKind> = Omit<Read<K>, 'from' | 'number' | 'end'> & {
  [N in Extract<keyof Read<K>, 'from' | 'number'>]: number
} & { [N in Extract<keyof Read<K>, 'end'>]: number | null }

export function isTreeKind(kind: string): kind is TreeKind {
  return Object.hasOwn(WANTED, kind)
}

/** What a request's query asks for, or null where it asks for nothing there is. */
export function treeWanted<K extends TreeKind>(
  kind: K,
  query: URLSearchParams,
): TreeWanted<K> | null {
  const read = WANTED[kind].safeParse(Object.fromEntries(query))
  if (!read.success) return null
  const given = read.data as Record<string, string>
  if (given.task && !given.task.startsWith(`${given.project}/`)) return null
  const out: Record<string, unknown> = { ...given }
  for (const name of ['from', 'number']) if (name in given) out[name] = Number(given[name])
  if ('end' in given) out.end = given.end === '' ? null : Number(given.end)
  return out as TreeWanted<K>
}

/** The most of a file that is opened to be edited, in bytes. */
export const SOURCE_MOST = 256 * 1024

/**
 * A blob's id as git makes one: `sha1("blob <length>\0" + bytes)`. Asked of
 * the bytes themselves rather than of git, so a file git does not track has one
 * too, and nothing is spawned to say whether a file moved.
 */
export function blobOf(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

/** How a text's lines end: all with `\n`, all with `\r\n`, or more than one way. */
export function lineEndsOf(text: string): 'lf' | 'crlf' | 'mixed' {
  const crlf = text.split('\r\n').length - 1
  const lf = text.split('\n').length - 1 - crlf
  const cr = text.split('\r').length - 1 - crlf
  if (cr > 0 || (crlf > 0 && lf > 0)) return 'mixed'
  return crlf > 0 ? 'crlf' : 'lf'
}

/**
 * All of a file as a page may edit it, or why it may not: `kept` says whether
 * the cleaning a piece of it would be sent through takes nothing out, so a key
 * never crosses whole where a piece of it would have crossed cut.
 */
export function sourceOf(
  path: string,
  bytes: Uint8Array,
  kept: (text: string) => boolean,
): SourcePage {
  const no = (why: TreeWhy): SourcePage => ({ ...NOTHING.source(why), path, bytes: bytes.length })
  if (bytes.length > SOURCE_MOST) return no('too big')
  if (bytes.includes(0)) return no('binary')
  let text: string
  try {
    // The mark at its start is kept, so it is written back as it was.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch (err) {
    // A fatal decoder says bytes that are not UTF-8 with a TypeError, and only with one.
    if (!(err instanceof TypeError)) throw err
    return no('binary')
  }
  const ends = lineEndsOf(text)
  if (ends === 'mixed') return no('line ends')
  if (!kept(text)) return no('kept here')
  const crlf = ends === 'crlf'
  return {
    path,
    text: crlf ? text.replaceAll('\r\n', '\n') : text,
    blob: blobOf(bytes),
    crlf,
    bytes: bytes.length,
    why: null,
  }
}

/** The window's half. None of it writes anything, and none of it throws for what is not there. */
export interface WebTrees {
  read<K extends TreeKind>(kind: K, wanted: TreeWanted<K>): Promise<TreeAnswers[K]>
}

/** How one stretch of bytes is read, and how long the whole of it is where that is known. */
export interface Stretch {
  read(from: number, length: number): Promise<Uint8Array>
  bytes: number | null
}

/** A piece cut out of a stretch, with what stands on either side of it. */
export interface Cut {
  before: string
  piece: string
  after: string
  from: number
  next: number | null
}

/** One piece from `from` to the last line's end in it. Never more read than that asks for. */
export async function pieceFrom(
  stretch: Stretch,
  from: number,
): Promise<Cut | 'binary' | 'long line'> {
  const first = Math.max(0, from - TREE_ASIDE)
  const lead = from - first
  const take = async (most: number) => {
    const want = lead + most + TREE_ASIDE
    const bytes = Buffer.from(await stretch.read(first, want))
    return { bytes, mine: bytes.subarray(lead), over: bytes.length < want }
  }
  let { bytes, mine, over } = await take(TREE_PIECE)
  let ends = over && mine.length <= TREE_PIECE
  let cut = ends ? mine.length : lineEnd(mine, TREE_PIECE)
  if (cut === 0 && mine.length > 0) {
    // A line longer than a piece is read to its end, as far as one is read.
    ;({ bytes, mine, over } = await take(TREE_LINE))
    ends = over && mine.length <= TREE_LINE && mine.indexOf(0x0a) < 0
    cut = ends ? mine.length : mine.subarray(0, TREE_LINE).indexOf(0x0a) + 1
    if (cut === 0) return 'long line'
  }
  if (bytes.includes(0)) return 'binary'
  const next = from + cut
  return {
    before: bytes.subarray(0, lead).toString('utf8'),
    piece: mine.subarray(0, cut).toString('utf8'),
    after: mine.subarray(cut).toString('utf8'),
    from,
    next: cut === mine.length && over ? null : next,
  }
}

/** The piece that ends at `end`, from the first line that starts in it. */
export async function pieceUpTo(
  stretch: Stretch & { bytes: number },
  end: number,
): Promise<Cut | 'binary' | 'long line'> {
  const to = Math.min(end, stretch.bytes)
  const start = Math.max(0, to - TREE_PIECE)
  const first = Math.max(0, start - TREE_ASIDE)
  const length = Math.min(stretch.bytes, to + TREE_ASIDE) - first
  const bytes = Buffer.from(await stretch.read(first, length))
  if (bytes.includes(0)) return 'binary'
  const mine = bytes.subarray(start - first, to - first)
  // Not from the middle of a line, unless the line is all there is of it.
  const skip = start === 0 ? 0 : mine.indexOf(0x0a) + 1
  if (start > 0 && (skip === 0 || skip >= mine.length)) return 'long line'
  return {
    before: bytes.subarray(0, start - first + skip).toString('utf8'),
    piece: mine.subarray(skip).toString('utf8'),
    after: bytes.subarray(to - first).toString('utf8'),
    from: start + skip,
    next: to < stretch.bytes ? to : null,
  }
}

/** Just past the last line's end in the first `most` bytes; 0 where there is none. */
function lineEnd(bytes: Buffer, most: number): number {
  return bytes.subarray(0, most).lastIndexOf(0x0a) + 1
}
