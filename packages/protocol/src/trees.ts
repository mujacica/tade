import { z } from 'zod'
import { LineSpans, SpanLanguage } from './spans.ts'

// What a project's work has come to, as `tade/1` reads it (`place.ts`'s `tree` read, `trees`):
// its reviews and one review with its conversations, what one review changes in a file, a tree's
// checks and one check's log, what the automatic review raised, and one commit — **the very
// halves away's `GET /api/tree/:kind` answers a page with** (`@tade/web`'s `trees.ts`, the
// window's `web-trees.ts` and `web-reviews.ts`), so a phone's Reviews and Checks and the page's
// are one function of one tree.
//
// **Typed, not a generic page**: a device draws reviews, verdicts, threads, check rows and a log
// natively, and presses approve, resolve, comment, merge, run and overrule through `act` with the
// `rev` each answer carries — the verbs the page already sends.
//
// **Asked by name, as the route is**: `task` names the tree — a project's checkout by its name,
// or one task's own tree as `project/name`; `reviews`, `review` and `patch` name a project alone —
// and the query is the route's own less `project` and `task` (`kind=…` first). Nothing is a path
// but a file's inside its tree, which the machine confines there.
//
// **All of a file, to be edited** (`source`): the very answer away's `GET /api/tree/source` gives
// its editor — a text file of at most `SOURCE_MOST` bytes whose lines end one way and in which the
// cleaning finds nothing to take out — with its git blob id as `was`, which the `save` verb sends
// back and the machine checks, so a file an agent wrote since is never written over. It is longer
// than a frame, so it comes **a run of lines at a time**: `from` the first line, `next` the line
// the next run starts at (null at the end), asked again with `was`, so a run of another writing of
// it is `moved` rather than stitched onto the first. The whole text is every run's `lines` joined
// with `\n` — a file that ends in a newline ends in an empty line — and `crlf` says it is written
// back with `\r\n`. To a device whose hello says `spans`, each line carries its colours (`spans.ts`).
//
// **Bounded, in pieces**: a list is a page of rows (`from` says where the next starts); a log and
// a patch come a piece at a time, each cut at a line's end to fit one frame — `next` says where
// the next piece starts, its `skip` the lines of that piece already sent — and a line too long
// for a frame is cut and counted (`cut`), never sent whole.

/** The kinds a `tree` read answers: the reviews, the checks and their logs, the findings, a commit. */
export const TREE_KINDS = [
  'reviews',
  'review',
  'checks',
  'log',
  'findings',
  'commit',
  'patch',
  'source',
] as const
export type TreeKindSaid = (typeof TREE_KINDS)[number]

/** The kinds that name a project alone in `task`: a forge's reviews are a repository's. */
export const TREE_PROJECT_KINDS: readonly TreeKindSaid[] = ['reviews', 'review', 'patch']

/** The most of a piece's words one answer carries, in characters; a frame holds fewer once escaped. */
export const TREE_WORDS_MOST = 56 * 1024
/** The most reviews one `reviews` answer lists; `more` says there were others. */
export const TREE_REVIEWS_MOST = 200
/** The most files one answer lists: the page's own page of them. */
export const TREE_FILES_MOST = 200
/** The most conversations, comments in one, verdicts and remarks one `review` answer carries. */
export const TREE_THREADS_MOST = 20
export const TREE_COMMENTS_MOST = 50
/** The most of one comment's words one answer carries; the rest is counted on it (`cut`). */
export const TREE_COMMENT_MOST = 8_000
/** The most check rows, and the most failing files named on one. */
export const TREE_CHECKS_MOST = 100
export const TREE_FAILING_MOST = 50
/** The most findings one answer lists: the page's own page of them. */
export const TREE_FINDINGS_MOST = 40
/** The most lines one `source` answer carries; `next` says where the rest starts. */
export const TREE_SOURCE_LINES_MOST = 4_000
/** The most bytes of a file a `source` read opens: away's own `SOURCE_MOST`. */
export const TREE_SOURCE_MOST = 256 * 1024

const Words = (most: number) => z.string().max(most)
const Count = z.int().min(0).max(Number.MAX_SAFE_INTEGER)
const When = z.string().max(40)
/** Why there is nothing, in the words the page says (`TREE_WHYS`), or the forge's own; null where the page is the answer. */
const Why = Words(300).nullable()

/** Where somebody is reading: a project's checkout, or one task's own tree. */
export const TreeHeadSaid = z.strictObject({
  project: Words(200),
  /** The task, or the empty string for the project's checkout. */
  task: Words(300),
  /** The task works in the project's checkout, where what is not committed is nobody's. */
  shared: z.boolean(),
  branch: Words(300),
  base: Words(300),
  head: Words(64),
})

export const ChangedFileSaid = z.strictObject({
  path: Words(2_000),
  was: Words(2_000),
  what: z.enum(['added', 'removed', 'changed', 'renamed', 'new', 'conflict']),
  /** Lines, or null where git counts none: a binary file, or one it does not track. */
  added: Count.nullable(),
  removed: Count.nullable(),
})

export const TreeCommitRowSaid = z.strictObject({
  sha: z.string().regex(/^[0-9a-f]{40,64}$/),
  at: When,
  subject: Words(400),
  /** Whose it is, by its trailer: empty is nobody's it says. */
  task: Words(300),
  files: Count.nullable(),
  added: Count.nullable(),
  removed: Count.nullable(),
})

/** One commit, and the files it brought to the line it is on (`commit`). */
export const TreeCommitSaid = z.strictObject({
  commit: TreeCommitRowSaid.nullable(),
  files: z.array(ChangedFileSaid).max(TREE_FILES_MOST),
  all: Count,
  added: Count,
  removed: Count,
  from: Count,
  why: Why,
})
export type TreeCommitSaid = z.infer<typeof TreeCommitSaid>

/** Where the next piece starts: the machine's place in the bytes, and the lines of it already sent. */
export const TreeNext = z.strictObject({ from: Count, skip: Count })

/** One piece of a log or a patch, cut at a line's end to fit a frame (`log`, `patch`). */
export const TreePieceSaid = z.strictObject({
  words: Words(TREE_WORDS_MOST),
  /** Where the machine's piece starts, in bytes, and the lines of it this one skipped. */
  from: Count,
  skip: Count,
  /** Where the next starts; null at the end. */
  next: TreeNext.nullable(),
  /** Where the machine's piece before this one starts, to read back; null at the start. */
  before: Count.nullable(),
  /** How long the whole of it is, or null where nobody counted. */
  bytes: Count.nullable(),
  /** Which writing of it this is of: asked with it, a piece of another is `moved`. */
  mark: Words(80),
  /** More may still be written: a check that is running. */
  going: z.boolean(),
  /** Characters of a line too long for one frame that were not sent. */
  cut: Count,
  why: Why,
})
export type TreePieceSaid = z.infer<typeof TreePieceSaid>

/**
 * A run of a file's lines, to be edited (`source`): its blob's id (`was`) is what a `save` must
 * still find there, and the same on every run of one writing of it.
 */
export const TreeSourceSaid = z.strictObject({
  path: Words(2_000),
  /** Its blob's id as git makes one from its bytes, or the empty string where there is nothing. */
  was: z.union([z.literal(''), z.string().regex(/^[0-9a-f]{40,64}$/)]),
  /** Every line of it ends `\r\n`, and is written back so; `lines` hold them without the `\r`. */
  crlf: z.boolean(),
  /** How long it is on the disk, or null where nobody counted. */
  bytes: Count.nullable(),
  /** The first line of this run, counting from 0. */
  from: Count,
  /** Its lines from `from`; all of them joined with `\n` is the whole file. */
  lines: z.array(Words(TREE_WORDS_MOST)).max(TREE_SOURCE_LINES_MOST),
  /** The line the next run starts at, or null where this one reaches its end. */
  next: Count.nullable(),
  /** The language it was coloured as, to a device whose hello says `spans`. */
  language: SpanLanguage.optional(),
  /** Each line's colours, one for one with `lines`, to a device whose hello says `spans`. */
  spans: z.array(LineSpans).max(TREE_SOURCE_LINES_MOST).optional(),
  why: Why,
})
export type TreeSourceSaid = z.infer<typeof TreeSourceSaid>

export const CheckRowSaid = z.strictObject({
  id: Words(200),
  title: Words(300),
  /** The command, as the project says it. */
  run: Words(1_000),
  state: Words(40),
  required: z.boolean(),
  /** Why it does not run here, or the empty string. */
  skip: Words(300),
  summary: Words(1_000),
  seconds: z.number().min(0).nullable(),
  since: When,
  at: When,
  /** The commit it ran at, and whether it speaks for this one by having read the same bytes. */
  commit: Words(64),
  carried: z.boolean(),
  by: Words(300),
  /** The name its log was written down with — what a `log` read asks by — or the empty string. */
  log: Words(40),
  /** The end of what it printed is all there is. */
  tail: z.boolean(),
  failing: z.array(Words(1_000)).max(TREE_FAILING_MOST),
  more: Count,
})

/** A tree's checks, and what the required ones add up to there (`checks`). */
export const ChecksSaid = z.strictObject({
  tree: TreeHeadSaid.nullable(),
  checks: z.array(CheckRowSaid).max(TREE_CHECKS_MOST),
  /** What the required ones add up to here. `unknown` is never green. */
  state: z.enum(['pass', 'fail', 'unknown']),
  pending: Words(1_000),
  /** What the project says that Tade could not read. */
  unread: z.array(Words(1_000)).max(50),
  source: Words(1_000),
  running: z.strictObject({ since: When, by: Words(300), done: Count, total: Count }).nullable(),
  waiting: Words(1_000),
  trouble: Words(1_000),
  overruled: z
    .strictObject({
      by: Words(300),
      reason: Words(1_000),
      at: When,
      scope: Words(80),
      until: When,
    })
    .nullable(),
  /** What `check` and `overrule` must still find true. Opaque. */
  rev: Words(200),
  why: Why,
})
export type ChecksSaid = z.infer<typeof ChecksSaid>

/** One thing the automatic review asked about a change, and what was said of it. */
export const FindingSaid = z.strictObject({
  key: Words(300),
  /** The question in its own words. Never how sure it was: that is no reason. */
  asked: Words(2_000),
  file: Words(2_000),
  task: Words(300),
  at: When,
  stands: z.boolean(),
  /** What the agent whose change it is said: its word, and not a verdict. */
  account: z.strictObject({ did: Words(40), said: Words(2_000), at: When }).nullable(),
  /** Which way somebody else judged it. Never their sentence. */
  verdict: z.strictObject({ was: Words(40), at: When }).nullable(),
})

export const FindingsSaid = z.strictObject({
  findings: z.array(FindingSaid).max(TREE_FINDINGS_MOST),
  all: Count,
  open: Count,
  from: Count,
  /** `none` is nothing here that reads changes, which is not a reading that found nothing. */
  judge: z.enum(['here', 'none']),
  read: z
    .strictObject({ at: When, commit: Words(64), files: Count, moved: z.boolean() })
    .nullable(),
  part: Words(1_000),
  trouble: Words(1_000),
  why: Why,
})
export type FindingsSaid = z.infer<typeof FindingsSaid>

export const ReviewRowSaid = z.strictObject({
  number: Count,
  /** Its number as its forge writes one: `#412`. */
  said: Words(40),
  title: Words(1_000),
  url: Words(2_000),
  author: Words(300),
  mine: z.boolean(),
  waitingOnYou: z.boolean(),
  state: Words(40),
  checks: Words(40),
  decision: Words(40),
  conflicts: z.boolean(),
  blocked: Words(300),
  branch: Words(300),
  base: Words(300),
  task: Words(300),
  opened: When,
  updated: When,
})

/** A project's reviews (`reviews`). */
export const ReviewsSaid = z.strictObject({
  reviews: z.array(ReviewRowSaid).max(TREE_REVIEWS_MOST),
  /** How many there were past these. */
  more: Count,
  /** What one is called there: `pull request`. */
  one: Words(80),
  many: Words(80),
  why: Why,
})
export type ReviewsSaid = z.infer<typeof ReviewsSaid>

const CommentSaid = z.strictObject({
  by: Words(300),
  bot: z.boolean(),
  at: When,
  body: Words(TREE_COMMENT_MOST),
  /** Characters of its words that were not sent. */
  cut: Count,
})

export const ReviewThreadSaid = z.strictObject({
  id: Words(300),
  path: Words(2_000),
  line: Count.nullable(),
  resolved: z.boolean(),
  outdated: z.boolean(),
  /** What a reply inside it must still find true. Opaque. */
  rev: Words(200),
  comments: z.array(CommentSaid).max(TREE_COMMENTS_MOST),
  /** Comments in it past these. */
  more: Count,
})

/** One review with its verdicts, checks, files and conversations (`review`). */
export const ReviewSaid = z.strictObject({
  review: ReviewRowSaid.nullable(),
  verdicts: z
    .array(z.strictObject({ by: Words(300), bot: z.boolean(), kind: Words(40), at: When }))
    .max(TREE_COMMENTS_MOST),
  checks: z
    .array(
      z.strictObject({
        name: Words(300),
        state: Words(40),
        summary: Words(1_000),
        url: Words(2_000),
      }),
    )
    .max(TREE_CHECKS_MOST),
  files: z.array(ChangedFileSaid).max(TREE_FILES_MOST),
  /** Its conversations, the unanswered first, from `from` of `all`. */
  threads: z.array(ReviewThreadSaid).max(TREE_THREADS_MOST),
  all: Count,
  open: Count,
  from: Count,
  /** Why it cannot be merged from here now, or the empty string. */
  unmerged: Words(1_000),
  /** What `merge` must still find true. Opaque. */
  rev: Words(200),
  saying: z.strictObject({
    as: Words(300),
    where: Words(400),
    rev: Words(200),
    why: Words(1_000),
  }),
  /** The newest comments on all of it, newest last; null where nobody could look. */
  remarks: z
    .array(z.strictObject({ id: Words(300), ...CommentSaid.shape }))
    .max(TREE_COMMENTS_MOST)
    .nullable(),
  older: z.boolean(),
  why: Why,
})
export type ReviewSaid = z.infer<typeof ReviewSaid>

/** What each kind of `tree` read is answered with. */
export const TREE_SAID = {
  reviews: ReviewsSaid,
  review: ReviewSaid,
  checks: ChecksSaid,
  log: TreePieceSaid,
  findings: FindingsSaid,
  commit: TreeCommitSaid,
  patch: TreePieceSaid,
  source: TreeSourceSaid,
} as const satisfies Record<TreeKindSaid, z.ZodType>

/** A tree as a `tree` read names one: a project, or `project/name`. */
export const TREE_TASK = /^[a-z0-9][a-z0-9-]{0,199}(?:\/[a-z0-9][a-z0-9._-]{0,199})?$/

/**
 * What a `tree` read asks, or null where it asks for nothing a tree has: its kind, the tree it
 * names, and the rest of the route's query, which the machine reads and refuses as its route does.
 */
export function treeAsked(ask: {
  task: string
  query: string
  n: number | null
}): { kind: TreeKindSaid; project: string; task: string; rest: URLSearchParams } | null {
  if (ask.n !== null || ask.task.length > 300 || !TREE_TASK.test(ask.task)) return null
  const query = new URLSearchParams(ask.query)
  const kind = query.get('kind') ?? ''
  if (!(TREE_KINDS as readonly string[]).includes(kind) || query.getAll('kind').length > 1)
    return null
  // The tree is `task`'s to say, never the query's.
  if (query.has('project') || query.has('task')) return null
  const said = kind as TreeKindSaid
  const slash = ask.task.indexOf('/')
  if (TREE_PROJECT_KINDS.includes(said) && slash >= 0) return null
  const rest = new URLSearchParams(query)
  rest.delete('kind')
  return {
    kind: said,
    project: slash < 0 ? ask.task : ask.task.slice(0, slash),
    task: slash < 0 ? '' : ask.task,
    rest,
  }
}
