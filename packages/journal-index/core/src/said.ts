// What was said in a conversation, found again by its words: the second port
// beside the journal's index, and the one place Tade keeps words in order to
// find them.
//
// **What was said, never what a tool printed.** An entry is a person's words to
// an agent or to Tade, what either said back, what an agent thought, what it
// asked a person and what it was answered (`SAID_KINDS`). A call's output is
// long and is where secrets turn up, and a call's input is what a tool was
// handed rather than anything somebody said, so neither is a kind here, and
// `put` refuses one rather than holding it (`checkSaid`).
//
// **Derived, and always safe to delete.** The words are in a conversation's own
// record — an agent's harness's store, a server's conversation files — and the
// index is built from there, so a deleted index costs one read of each record.
// It keeps, per conversation, which record it read and how far (`SaidRead`), so
// catching up reads only what is new, and a record written again (its id
// changed) is read again from its first event.
//
// **It holds the words as they would be sent out, never raw.** Whoever feeds it
// cleans each text first, as the away view cleans what it sends (the keys Tade
// knows, credential shapes, machine paths), so a search can never answer
// whether part of a key was there. That is also why it is not the journal's
// index: the journal's index holds no line's words, and this holds nothing
// else.
//
// **Whose it is.** A row names the person it belongs to (`for`) and the project
// it is in. On a server, what a person may find is said in the query
// (`SaidSeen`): what is in a project they may read, and what is in no project
// and theirs (their own conversation with Tade). With no `seen`, everything —
// local Tade has one person.

/**
 * The kinds of thing said that are kept: words to an agent or to Tade (`sent`),
 * words back (`reply`), an agent's thinking (`thought`), what it asked a person
 * (`question`) and the answers it was given (`answered`). Never a call or what
 * it printed.
 */
export const SAID_KINDS = ['sent', 'reply', 'thought', 'question', 'answered'] as const
export type SaidKind = (typeof SAID_KINDS)[number]

/**
 * How much of one text is kept, in characters: a message with a file pasted
 * into it is found by its first 32k, and nobody types a search for its end.
 */
export const SAID_TEXT_MOST = 32_768

/** One thing said, in one conversation. */
export interface SaidEntry {
  /** Which conversation: `agent:<project>/<task>`, `orchestrator:<user>`, `thread:<project>/<task>`. */
  conversation: string
  /** Its number in its conversation's record: what reading it in place asks for. */
  n: number
  /** When, in milliseconds; nought where the record does not say. */
  at: number
  kind: SaidKind
  /** Who said it, where the record says: a user's id, `tade`, an agent. */
  author: string | null
  /** The person it belongs to on a server; null on local Tade, which has one. */
  for: string | null
  project: string | null
  task: string | null
  /** What was said, cleaned as it would be sent out. */
  text: string
}

/** How far one conversation has been read: which of its records, and its number read up to. */
export interface SaidRead {
  record: string
  through: number
}

/**
 * What one look at a conversation adds: its entries, and how far it read. A
 * look that found nothing said still moves `through`, so the next one does not
 * read the same calls again.
 */
export interface SaidBatch extends SaidRead {
  conversation: string
  entries: readonly SaidEntry[]
}

/**
 * What a person may find, on a server: what is in a project they may read, and
 * what is in no project and is theirs.
 */
export interface SaidSeen {
  person: string
  projects: readonly string[]
}

/** Where a page of results ends: the next page is everything older. */
export interface SaidCursor {
  at: number
  conversation: string
  n: number
}

export interface SaidQuery {
  /**
   * Every one of these is in what was said: each is the start of a word there,
   * any case, and one with several words in it (`refresh-token`) is those words
   * in that order.
   */
  words: readonly string[]
  /** Only what this person may see; absent, everything. */
  seen?: SaidSeen
  /** Only these conversations. */
  conversations?: readonly string[]
  /** Only these projects. */
  projects?: readonly string[]
  /** Only what is older than this. */
  before?: SaidCursor
  limit: number
}

/** One thing found: the entry, with the words around what was looked for in place of the whole text. */
export interface SaidHit extends Omit<SaidEntry, 'text'> {
  passage: string
}

/** What may be forgotten: one conversation, everything one person said, or all of it. */
export type SaidForget = { conversation: string } | { author: string } | 'everything'

export interface SaidCapabilities {
  durable: boolean
  shared: boolean
  /** Why, for each capability it lacks, in a sentence somebody can act on (R3). */
  why: Partial<Record<'durable' | 'shared', string>>
}

export interface SaidIndex {
  readonly name: string
  readonly capabilities: SaidCapabilities
  /**
   * Hold a batch, and how far it read. An entry whose conversation and number
   * are held already is replaced. A batch from another record than the one
   * held for its conversation first forgets everything of that conversation:
   * its numbers mean nothing in the new one.
   */
  put(batch: SaidBatch): Promise<void>
  /** How far a conversation has been read; null for one never read. */
  read(conversation: string): Promise<SaidRead | null>
  /** What has every word, newest first: by `at`, then conversation, then number, all descending. */
  search(query: SaidQuery): Promise<SaidHit[]>
  /**
   * Every project something held was said in, in name order: what a server
   * narrows to the ones a person may read to make their `SaidSeen`.
   */
  projects(): Promise<string[]>
  /** Forget what `scope` names, and for a conversation how far it was read. */
  forget(scope: SaidForget): Promise<void>
  close(): Promise<void>
}

/** What an index answers with once it has been closed: named, so nobody mistakes it for one that found nothing. */
export class SaidClosedError extends Error {
  constructor(name: string) {
    super(`the ${name} index of what was said is closed`)
    this.name = 'SaidClosedError'
  }
}

/**
 * A batch as it may be held: every entry of its own conversation and of a kind
 * that is said, and each text no longer than is kept. Thrown, so whatever fed
 * a call's output in reads why.
 */
export function checkSaid(batch: SaidBatch): SaidBatch {
  for (const one of batch.entries) {
    if (one.conversation !== batch.conversation) {
      throw new Error(
        `an entry of ${one.conversation} cannot be held as part of ${batch.conversation}`,
      )
    }
    if (!(SAID_KINDS as readonly string[]).includes(one.kind)) {
      throw new Error(
        `${String(one.kind)} is not something said: only ${SAID_KINDS.join(', ')} are kept, never what a tool printed`,
      )
    }
  }
  return {
    ...batch,
    entries: batch.entries.map((one) =>
      one.text.length > SAID_TEXT_MOST ? { ...one, text: one.text.slice(0, SAID_TEXT_MOST) } : one,
    ),
  }
}

/** A page's size is a whole number from one up, as the journal's index holds it. */
export function checkSaidLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(`a page of what was said is a whole number from one up, not ${limit}`)
  }
}

/**
 * The words of a text, as they are matched: lower case, split on anything
 * that is not a letter or a digit. The SQLite index's tokenizer
 * (`unicode61`, diacritics kept) splits the same way.
 */
export function saidTokens(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

/** Each word looked for, as the words it holds: empty ones dropped. */
export function queryTokens(words: readonly string[]): string[][] {
  return words.map(saidTokens).filter((one) => one.length > 0)
}

/**
 * Whether a text has every word: each one's words in order, the last of them
 * the start of a word (so `refr` finds `refresh`). The one meaning every
 * implementation is held to.
 */
export function hasWords(text: string, words: readonly string[]): boolean {
  const asked = queryTokens(words)
  if (asked.length === 0) return false
  const tokens = saidTokens(text)
  return asked.every((phrase) => {
    const last = phrase.length - 1
    for (let at = 0; at + last < tokens.length; at += 1) {
      let holds = true
      for (let i = 0; i < last && holds; i += 1) holds = tokens[at + i] === phrase[i]
      if (holds && (tokens[at + last] ?? '').startsWith(phrase[last] ?? '')) return true
    }
    return false
  })
}

/** Whether a person may see an entry: one in a project they may read, or one in none that is theirs. */
export function seenBy(entry: Pick<SaidEntry, 'project' | 'for'>, seen?: SaidSeen): boolean {
  if (seen === undefined) return true
  return entry.project !== null ? seen.projects.includes(entry.project) : entry.for === seen.person
}

/** Whether an entry answers a query's conditions other than its words and its page. */
export function saidWhere(entry: SaidEntry, query: SaidQuery): boolean {
  if (!seenBy(entry, query.seen)) return false
  if (query.conversations && !query.conversations.includes(entry.conversation)) return false
  if (query.projects && (entry.project === null || !query.projects.includes(entry.project)))
    return false
  return true
}

/** Whether one entry comes after another in a page (newer first), or after a cursor. */
export function olderThan(entry: SaidCursor, than: SaidCursor): boolean {
  if (entry.at !== than.at) return entry.at < than.at
  if (entry.conversation !== than.conversation) return entry.conversation < than.conversation
  return entry.n < than.n
}

/** How much of what was said a result shows. */
const PASSAGE = 160

/** Whole words around the first place the first word looked for is, on one line. */
export function passageOf(text: string, words: readonly string[]): string {
  const first = queryTokens(words)[0]?.[0] ?? ''
  const lower = text.toLowerCase()
  const found = Math.max(0, first === '' ? 0 : lower.indexOf(first))
  // Only what is near it: a text may be a long one.
  const near = text.slice(Math.max(0, found - PASSAGE * 2), found + PASSAGE * 4)
  const line = near.replace(/\s+/g, ' ').trim()
  if (line.length <= PASSAGE) return line
  const at = Math.max(0, line.toLowerCase().indexOf(first))
  const start = at < PASSAGE / 2 ? 0 : line.indexOf(' ', Math.floor(at - PASSAGE / 2)) + 1
  const from = Math.min(start, at)
  const end = line.lastIndexOf(' ', from + PASSAGE)
  return line.slice(from, Math.max(end, Math.min(at + first.length, from + 2 * PASSAGE)))
}

/** An entry as it is found: its passage in place of its text. */
export function hitOf(entry: SaidEntry, words: readonly string[]): SaidHit {
  const { text, ...rest } = entry
  return { ...rest, passage: passageOf(text, words) }
}
