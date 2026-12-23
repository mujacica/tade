import type { SaidEntry, SaidIndex } from '@tade/journal-index-core'
import { cleanText, usePathRoots, type WorkCleaning, workSaid } from '@tade/web'
import type { SaidFound, WorkSource } from '@tade/workbench'
import type { WorkAdapter, WorkReading } from './work.ts'

// Searching what agents said through the index of what was said
// (`@tade/journal-index-core`'s `said.ts`), on the thread agents' records are
// read on: each record is first read into the index from where it was last read
// to, then the index is asked.
//
// **Only what was said goes in** — what each agent was told, said, thought,
// asked and was answered (`workSaid`) — never a call or what it printed, and
// each text cleaned as the away view cleans it before it is held, so the index
// never holds a key Tade knows and a search never finds one.
//
// **A look is bounded**: records are read newest agent first for at most
// `READ_MS` an ask, and an agent whose record is not all read yet is said
// (`behind`) and carried on with at the next ask, so the first search after a
// month of work answers in seconds with what it has, rather than in minutes.

/** How long one ask reads records into the index before it searches it. */
export const READ_MS = 4_000

/** How many events one look at a record reads. */
const PAGE = 500

/** The conversation an agent's record is, in the index. */
export const agentConversation = (task: string) => `agent:${task}`

/** One source to read in, and how it is cleaned. */
export interface SaidSource {
  source: WorkSource
  cleaning: WorkCleaning
}

/** What the indexed search answers: found newest first, whose record could not be read, and whose is not all in yet. */
export interface IndexedOut {
  found: SaidFound[]
  unread: { task: string; why: string }[]
  behind: string[]
}

/**
 * Read one agent's record into the index from where it was last read to, until it is all in or
 * `until` passes. Answers whether all of it is in.
 */
export async function readInto(
  index: SaidIndex,
  { source, cleaning }: SaidSource,
  adapter: WorkAdapter,
  reading: Pick<WorkReading, 'now' | 'wait'>,
  until: number,
  stopped: () => boolean,
): Promise<boolean> {
  const conversation = agentConversation(source.task)
  const project = source.task.split('/')[0] ?? null
  let held = await index.read(conversation)
  for (;;) {
    const page = await adapter.work(source.task, source.cwd, {
      ...(held ? { record: held.record } : {}),
      after: held?.through ?? -1,
      limit: PAGE,
    })
    // Another record than the one read before: read the new one from its first event.
    if (page.reset) {
      if (held === null) return true
      held = null
      continue
    }
    // No record yet: nothing to read, and nothing to remember about it.
    if (page.record === '') return true
    if (cleaning.roots !== undefined) usePathRoots(cleaning.roots)
    const entries: SaidEntry[] = []
    for (const one of page.events) {
      const text = workSaid(one, cleaning)
      if (text === null || text.trim() === '') continue
      entries.push({
        conversation,
        n: one.n,
        at: one.at,
        kind: one.kind as SaidEntry['kind'],
        author: null,
        for: null,
        project,
        task: source.task,
        text,
      })
    }
    await index.put({ conversation, record: page.record, through: page.next, entries })
    held = { record: page.record, through: page.next }
    if (!page.more) return true
    if (stopped() || reading.now() >= until) return false
    // The other asks have their turn between two pages.
    await reading.wait(0)
  }
}

/**
 * Every source read into the index for at most `READ_MS`, newest first as they come, then the
 * index asked for the words in those agents' conversations alone.
 */
export async function saidIndexed(
  index: SaidIndex,
  job: { sources: readonly SaidSource[]; words: readonly string[]; limit: number },
  reading: WorkReading,
  stopped: () => boolean,
): Promise<IndexedOut> {
  const unread: IndexedOut['unread'] = []
  const behind: string[] = []
  const until = reading.now() + READ_MS
  for (const one of job.sources) {
    const { task } = one.source
    if (stopped() || reading.now() >= until) {
      // Not looked at this time: what it held before is still found, and it is said.
      behind.push(task)
      continue
    }
    try {
      const all = await readInto(index, one, reading.adapter(one.source), reading, until, stopped)
      if (!all) behind.push(task)
    } catch (err) {
      unread.push({ task, why: err instanceof Error ? err.message : String(err) })
    }
  }
  const hits = await index.search({
    words: job.words,
    limit: job.limit,
    conversations: job.sources.map((one) => agentConversation(one.source.task)),
  })
  // Cleaned again as it is answered, with the keys Tade knows now: a key it came to know after a
  // line was held is taken out of it all the same.
  const cleanings = new Map(job.sources.map((one) => [one.source.task, one.cleaning]))
  const found = hits.map((hit) => {
    const task = hit.task ?? hit.conversation.slice('agent:'.length)
    const cleaning = cleanings.get(task)
    return {
      task,
      n: hit.n,
      at: hit.at > 0 ? new Date(hit.at).toISOString() : null,
      kind: hit.kind,
      tool: null,
      said: cleanText(hit.passage, cleaning?.known ?? [], cleaning?.roots).text,
    }
  })
  return { found, unread, behind }
}
