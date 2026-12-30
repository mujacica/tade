import { createHash } from 'node:crypto'
import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { KeptLines } from './kept-read.ts'

// Whose a commit, a review or a comment is, where nothing in the repository or
// on the forge may say (`noAttributionFor`).
//
// Tade reads that out of what it wrote there itself: a commit's `Tade-Task:`
// trailer, a review's, the marker in a comment. With no attribution none of
// them is written, so the same facts are kept here instead, in Tade's own
// home, at the moment they are true. What is already in a repository is still
// read, and wins: this only answers where nothing there does.
//
// **Never guessed.** A line is written only by whoever saw the thing made: the
// agent host, which sees the commits an agent's own command made; the review
// extension, which opened the review or posted the comment. A commit no line
// names is nobody's, exactly as one with no trailer always was. A rebase or a
// squash on another machine makes a commit no line names, which is the price
// of not writing in it.
//
// One file for the home and not one for each project: a commit id and a
// review's address name one thing anywhere. Append-only, one line at a time,
// because several processes write it: a window and each agent host.

const Line = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('commit'),
    sha: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
    task: z.string().min(1),
    at: z.string(),
  }),
  z.object({
    kind: z.literal('review'),
    /** `host/owner/name#number`, lower case (`reviewAddress`). */
    review: z.string().min(1),
    task: z.string().min(1),
    at: z.string(),
  }),
  z.object({
    kind: z.literal('comment'),
    /** Its words, hashed (`wordsHash`): never the words. */
    words: z.string().min(1),
    /** What its marker would have said. */
    id: z.string().min(1),
    at: z.string(),
  }),
])
export type AttributionLine = z.infer<typeof Line>

/** What the record says, folded: later lines win. */
export interface Attribution {
  /** Each commit's task, by its whole id. */
  commits: ReadonlyMap<string, string>
  /** Each review's task, by `reviewAddress`. */
  reviews: ReadonlyMap<string, string>
  /** What a comment Tade posted is, by `wordsHash`. */
  comments: ReadonlyMap<string, string>
}

export const NOTHING_ATTRIBUTED: Attribution = {
  commits: new Map(),
  reviews: new Map(),
  comments: new Map(),
}

export function attributionFile(home: string): string {
  return join(home, 'attribution.jsonl')
}

/** One review's address, the same however its host or repository was typed. */
export function reviewAddress(ref: { host: string; repo: string; number: number }): string {
  return `${ref.host}/${ref.repo}#${ref.number}`.toLowerCase()
}

/** A comment's words as they are known again: a forge may change its line ends and trim it. */
export function wordsHash(body: string): string {
  return createHash('sha256').update(body.replace(/\r\n?/g, '\n').trim()).digest('hex')
}

// Kept against the file, so a beat that asks reads nothing while it stands.
const kept = new KeptLines<AttributionLine>((text) => {
  try {
    const parsed = Line.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch (err) {
    // A line cut off by a crash is no line: the rest still stand.
    if (err instanceof SyntaxError) return null
    throw err
  }
})

/** The whole record. A home with none has attributed nothing; one that cannot be read throws. */
export async function readAttribution(home: string): Promise<Attribution> {
  const read = await kept.read(attributionFile(home))
  if (!read) return NOTHING_ATTRIBUTED
  const commits = new Map<string, string>()
  const reviews = new Map<string, string>()
  const comments = new Map<string, string>()
  for (const line of read.items) {
    if (line?.kind === 'commit') commits.set(line.sha, line.task)
    else if (line?.kind === 'review') reviews.set(line.review, line.task)
    else if (line?.kind === 'comment') comments.set(line.words, line.id)
  }
  return { commits, reviews, comments }
}

type Unstamped<T> = T extends unknown ? Omit<T, 'at'> : never

/** Write down what is not written yet, a line each. */
export async function recordAttribution(
  home: string,
  lines: readonly Unstamped<AttributionLine>[],
  now = Date.now(),
): Promise<void> {
  const known = await readAttribution(home)
  const fresh = lines.filter((line) =>
    line.kind === 'commit'
      ? known.commits.get(line.sha) !== line.task
      : line.kind === 'review'
        ? known.reviews.get(line.review) !== line.task
        : known.comments.get(line.words) !== line.id,
  )
  if (fresh.length === 0) return
  const path = attributionFile(home)
  await mkdir(dirname(path), { recursive: true })
  const at = new Date(now).toISOString()
  // One write, so another process's line never lands inside one of these.
  await appendFile(path, fresh.map((line) => `${JSON.stringify({ ...line, at })}\n`).join(''), {
    mode: 0o600,
  })
}

/**
 * Whose a commit is: its trailer, or the record where it has none. `said` is
 * the trailer's value as git printed it, several split already.
 */
export function taskOfCommit(
  sha: string,
  said: string | null | undefined,
  recorded: ReadonlyMap<string, string> | undefined,
): string | null {
  return said?.trim() || recorded?.get(sha) || null
}

/** A line of a message that names Tade the way its own trailers do. */
const OWN_LINE = /^[ \t]*Tade-[A-Za-z][A-Za-z-]*:/m

/** What an assistant signs with: its own name, its maker's, or what it is. */
const AI =
  '(?:claude(?: code)?|anthropic|openai|chatgpt|gpt-?\\d[\\w.-]*|codex|copilot|gemini|cursor|devin|aider|tade|ai|llm|an? (?:ai |coding )?(?:agent|assistant|model)|the (?:ai|agent|assistant|model))'

/**
 * The shapes in which a commit, a review or a reply says a tool did the work,
 * where nothing may (`noAttributionFor`): Tade's own trailers, a co-author that
 * is an assistant, a "Generated with …" line naming one, an "AI-assisted"
 * note, the robot emoji. **Shapes, never words**: a change may be *about*
 * Claude, a model or Tade, and a sentence that says so is somebody's to write;
 * a person as co-author is somebody's too.
 */
const SIGNED: readonly RegExp[] = [
  OWN_LINE,
  new RegExp(`^[ \\t]*Co-Authored-By:[^\\n]*(?:\\b${AI}\\b|noreply@anthropic)[^\\n]*$`, 'im'),
  new RegExp(
    `^[^\\n]*\\b(?:Generated|Created|Written|Made|Authored|Opened|Built|Produced|Drafted|Coded)\\s+(?:with|by|using|via)\\s+\\W{0,2}${AI}\\b[^\\n]*$`,
    'im',
  ),
  /^[^\n]*\bAI[- ](?:generated|assisted|authored|written)\b[^\n]*$/im,
  /\u{1F916}/u,
]

/** The first line of some words that signs them as a tool's work (`SIGNED`), or null. */
export function attributionIn(words: string): string | null {
  for (const shape of SIGNED) {
    const found = shape.exec(words)
    if (found) return found[0].trim() || found[0]
  }
  return null
}

/** Said once, where a commit was made saying a tool made it (`attributionIn`) and may not. */
export function trailerWarning(task: string, shas: readonly string[]): string {
  const which = shas.map((sha) => sha.slice(0, 9)).join(', ')
  return `${task} committed ${which} with a line saying a tool made it, though this project keeps Tade’s name out of its commits, and any AI’s or agent’s. Nothing was stopped: reword ${shas.length === 1 ? 'it' : 'them'} before it is pushed`
}

/**
 * The commits a reflog says were made where it was kept, not moved onto: a
 * commit, a revert, a merge made, and an amend of one of those. A replayed one
 * is left out, since a reflog does not say whose it was before.
 */
export function madeInReflog(text: string): Set<string> {
  const made = new Set<string>()
  for (const line of text.split('\n')) {
    const [head = '', why = ''] = line.split('\t')
    const [old = '', sha = ''] = head.split(' ')
    if (
      /^commit \(amend\)/.test(why)
        ? made.has(old)
        : /^(?:commit(?! \(cherry-pick\))|revert)\b|: Merge made by /.test(why)
    )
      made.add(sha)
  }
  return made
}

/**
 * Whether some words carry one of Tade's own trailers (`Tade-Task:`,
 * `Tade-Session:`) or any other line signing them as a tool's work (`attributionIn`).
 */
export function carriesTrailer(words: string): boolean {
  return attributionIn(words) !== null
}
