import { type WorkCleaning, workSaid } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import type { AgentWord } from '../frame.ts'
import type { WorkAdapter } from './work.ts'

// What an agent said, for its thread (THREADS-FLOW.md §4.5): the newest of its replies, read out of
// its own record on the thread agents' records are read on, as `work-said.ts` reads one into the
// index — never copied into the journal, never on the window's thread.
//
// **A look is bounded**: one page of the record's newest events (`WORDS_PAGE`), never the record
// from its beginning, and of what that page holds only the newest `WORDS_MOST` replies, each cut
// to `WORD_MOST` characters. A long-running agent whose page is all calls says nothing here rather
// than costing a walk back through megabytes; its thread still has its journal lines.
//
// Each reply is cleaned by the rule of everything else sent out of a record (`workSaid`): the keys
// Tade knows, credential shapes, machine paths.

/** How many of a record's newest events one look reads. */
export const WORDS_PAGE = 200

/** How many replies one look hands back: the newest. */
export const WORDS_MOST = 40

/** How many characters of one reply are kept: a whole reply, as its thread draws it (`THREAD_LINE_WORDS`). */
export const WORD_MOST = 12_000

/** What one look answers: which record, and its newest replies, oldest first. */
export interface WordsOut {
  record: string
  words: AgentWord[]
}

/** The newest replies in one agent's record, read in one bounded page. */
export async function agentWords(
  source: WorkSource,
  cleaning: WorkCleaning,
  adapter: WorkAdapter,
): Promise<WordsOut> {
  const page = await adapter.work(source.task, source.cwd, { limit: WORDS_PAGE })
  // One message is one reply: words still being written, then stored, keep the newest of the name.
  const byMessage = new Map<string, AgentWord>()
  for (const one of page.events) {
    if (one.kind !== 'reply' || one.at <= 0) continue
    const said = workSaid(one, cleaning)?.trim() ?? ''
    if (said === '') continue
    const says = said.length > WORD_MOST ? `${said.slice(0, WORD_MOST - 1)}…` : said
    const key = one.message ?? `#${one.n}`
    byMessage.delete(key)
    byMessage.set(key, { n: one.n, at: one.at, says })
  }
  const words = [...byMessage.values()].sort((a, b) => a.n - b.n).slice(-WORDS_MOST)
  return { record: page.record, words }
}
