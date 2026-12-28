import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'

// The orchestrator's conversation, started fresh now and then.
//
// It used to be one conversation for as long as a home existed, and its
// harness reads the whole record at every start: 770 MB on the machine this
// was decided on, kept four times over (`~/.claude`, two other accounts and a
// linked laptop), and read again every time the orchestrator started. So once
// its record passes `FRESH_FROM_BYTES`, and no sooner than
// `FRESH_AT_MOST_EVERY_MS` after the last fresh start, the window asks it —
// between turns, never in one — to write what carries over (`handOverAsk`),
// and starts it on the next conversation (`nextConversation`), told that
// summary as a message, every live note again and the briefing.
//
// **What the summary may never drop** is `MUST_CARRY`: a summary without a
// heading for each is refused, said, and the conversation goes on as it was
// rather than losing an open question to the person.
//
// **The old conversation is kept**: nothing here deletes a record, and the
// window's history pages back into it (`orchestratorHistory`).
//
// **Which conversation is current is in `conversations.jsonl`** under the
// orchestrator's folder, one line per fresh start, append-only, a bad line
// skipped: a fact somebody decided, like a note, and read by things that never
// open the workbench (the record thread, `tade` questions) as well as by the
// window. Its summary lives there and nowhere else, so a start that never got
// to tell it tells it at the next.

/** The orchestrator's first conversation: what every home had before fresh starts, and still has until its first. */
export const FIRST_CONVERSATION = 'tade/orchestrator'

/** A conversation's name: the first, or the first with its number after it. */
export const CONVERSATION_NAME = /^tade\/orchestrator(?:\/[1-9][0-9]{0,5})?$/

/**
 * How large its record grows before it is started fresh. Small enough that a
 * start reads a fraction of what it did; large enough that a week of work is
 * one conversation.
 */
export const FRESH_FROM_BYTES = 200 * 1024 * 1024

/** At most about once a week, however fast the record grows: every fresh start costs a summary and some memory. */
export const FRESH_AT_MOST_EVERY_MS = 7 * 24 * 60 * 60_000

/**
 * What a summary must have a heading for, each, or it is refused. These are
 * the things that exist nowhere but in the conversation — a question the
 * orchestrator asked the person is in no journal line — and losing one is
 * somebody left waiting on an answer nobody remembers asking for.
 */
export const MUST_CARRY = [
  'Open questions to the person',
  'Decisions awaiting the person',
  'Agents waiting on an answer',
] as const

/** One fresh start, as `conversations.jsonl` keeps it. */
export const FreshStart = z.object({
  /** The conversation started. */
  session: z.string().regex(CONVERSATION_NAME),
  /** The one it was started after, which is kept. */
  from: z.string().regex(CONVERSATION_NAME),
  /** When, ISO. */
  began: z.string(),
  /**
   * Its record passed the size (`size`), another machine's conversation went on fresh first
   * (`followed`), or it has a project in it that it may not hear of any more (`apart`), and
   * then nothing is carried over.
   */
  why: z.enum(['size', 'followed', 'apart']),
  /** How large the record it was started after was, where it was measured. */
  bytes: z.number().nonnegative().optional(),
  /** The machine it followed, by what it calls itself. */
  machine: z.string().optional(),
  /** What the conversation before wrote to carry over, whole. Absent where it followed another machine, whose conversation carries it. */
  summary: z.string().min(1).optional(),
})
export type FreshStart = z.infer<typeof FreshStart>

/** Where the fresh starts are written down, in the folder of the orchestrator they are of (`orchestratorFolder`). */
export function conversationsPath(home: string, folder = 'orchestrator'): string {
  return join(home, folder, 'conversations.jsonl')
}

/** Every fresh start, oldest first; a line that is not one is skipped. None written is none made. */
export async function readFreshStarts(home: string, folder?: string): Promise<FreshStart[]> {
  const text = await readFile(conversationsPath(home, folder), 'utf8').catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw err
  })
  return freshStartsIn(text)
}

/** The fresh starts in the file's text, a line that does not parse skipped. */
export function freshStartsIn(text: string): FreshStart[] {
  const out: FreshStart[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const parsed = FreshStart.safeParse(JSON.parse(line))
      if (parsed.success) out.push(parsed.data)
    } catch (err) {
      // A line cut short by a crash is not a fresh start; anything else is.
      if (!(err instanceof SyntaxError)) throw err
    }
  }
  return out
}

/** One fresh start written down, after the line before it. */
export async function writeFreshStart(
  home: string,
  start: FreshStart,
  folder?: string,
): Promise<void> {
  const path = conversationsPath(home, folder)
  await mkdir(dirname(path), { recursive: true })
  await appendFile(path, `${JSON.stringify(FreshStart.parse(start))}\n`)
}

/** The conversation it talks in now: the newest fresh start's, or the first. */
export function currentConversation(starts: readonly FreshStart[]): {
  session: string
  /** When it began; null for the first, which nobody wrote down. */
  began: number | null
  start: FreshStart | null
} {
  const start = starts.at(-1) ?? null
  if (!start) return { session: FIRST_CONVERSATION, began: null, start: null }
  const began = Date.parse(start.began)
  return { session: start.session, began: Number.isNaN(began) ? null : began, start }
}

/** Every conversation it has talked in, newest first: what a history pages back through. */
export function conversationsNewestFirst(starts: readonly FreshStart[]): string[] {
  const out: string[] = []
  for (const name of [FIRST_CONVERSATION, ...starts.map((start) => start.session)].reverse()) {
    if (!out.includes(name)) out.push(name)
  }
  return out
}

/** Which conversation a name is, counted from the first: 1 for it. Null for a name that is not one. */
export function conversationNumber(session: string): number | null {
  if (!CONVERSATION_NAME.test(session)) return null
  if (session === FIRST_CONVERSATION) return 1
  return Number(session.slice(FIRST_CONVERSATION.length + 1))
}

/** The conversation after this one. */
export function nextConversation(session: string): string {
  return `${FIRST_CONVERSATION}/${(conversationNumber(session) ?? 1) + 1}`
}

/** Whether `a` is a conversation started after `b`. */
export function laterConversation(a: string, b: string): boolean {
  return (conversationNumber(a) ?? 0) > (conversationNumber(b) ?? 0)
}

export interface FreshLook {
  /** How large its record is now; null where its harness keeps none Tade can measure. */
  bytes: number | null
  /** When the conversation began; null for the first, which nobody wrote down and is old enough. */
  began: number | null
  now: number
}

/**
 * Whether its conversation is due to start fresh: its record past
 * `FRESH_FROM_BYTES`, and its conversation at least `FRESH_AT_MOST_EVERY_MS`
 * old. A record nobody could measure is never due — not measured is not small,
 * and not large either.
 */
export function freshDue(look: FreshLook): boolean {
  if (look.bytes === null || look.bytes < FRESH_FROM_BYTES) return false
  return look.began === null || look.now - look.began >= FRESH_AT_MOST_EVERY_MS
}

/** Megabytes, as a person reads them. */
export function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

/**
 * What the conversation that is ending is asked, as Tade's words: the summary
 * its successor starts from, under a heading for each of `MUST_CARRY`.
 */
export function handOverAsk(bytes: number | null): string {
  const grown = bytes === null ? 'Its record' : `Its record is ${megabytes(bytes)}, and it`
  return [
    `This is Tade, not the person. Tade is about to carry this conversation on in a fresh one. ${grown} is read again whole every time you start.`,
    'The fresh conversation is told every note again and a new briefing, and nothing else of this one but what you write now. Nothing is deleted: this conversation stays on disk and readable.',
    'Answer with the summary alone — no preamble, nothing after it — under these headings, each one there even when what is under it is "None":',
    '',
    ...MUST_CARRY.map((heading) => `## ${heading}`),
    '## Under way',
    '## What they asked for and how they want it',
    '',
    `Under the first three, every item, never one dropped or merged into another: ${MUST_CARRY.map((one) => one.toLowerCase()).join('; ')} — each with the task or project it is about, and the question in the words it was asked. Under "Under way", what you were tracking and why. Under the last, what they asked of you in this conversation that is not a note: how they like things done, and promises you made.`,
  ].join('\n')
}

/** Which of `MUST_CARRY` a summary has no heading for. */
export function carriedLeftOut(summary: string): string[] {
  const headings = summary.split('\n').map((line) =>
    line
      .replace(/^\s*#{1,6}\s*/, '')
      .replace(/[*_:]/g, '')
      .trim()
      .toLowerCase(),
  )
  return MUST_CARRY.filter((heading) => !headings.includes(heading.toLowerCase()))
}

/**
 * What the fresh conversation is told first, above the next thing said to it:
 * Tade's sentence about where it came from, then the summary in the words the
 * conversation before wrote it. Never the person's words, and never put in its
 * instructions, which head every request.
 */
export function carriedMessage(start: FreshStart): string | null {
  if (!start.summary) return null
  const size =
    start.bytes === undefined ? '' : `, whose record had grown to ${megabytes(start.bytes)}`
  return [
    `Tade started this conversation fresh on ${start.began.slice(0, 10)}, after the one before it (${start.from})${size}. That one is kept on disk and its pages can still be read. What it wrote to carry over, in its own words:`,
    '',
    start.summary,
  ].join('\n')
}

/** What a fresh conversation is asked as its first turn, under what was carried over: a line the person reads. */
export const FRESH_FIRST_ASK =
  'This is Tade, not the person: nobody has asked anything yet. Say in one line what is waiting on the person, or that nothing is.'
