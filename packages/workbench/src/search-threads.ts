import {
  type Config,
  type EventFilter,
  isThreadAgent,
  ownerId,
  ownersFrom,
  PLACE_LINES,
  perCompany,
  placesFrom,
  type TadeEvent,
  topicOfAgent,
} from '@tade/core'
import { saidWords } from './said.ts'
import { readThreadWords, toldTo } from './thread-words.ts'

// A thread agent searching the person's other threads (design §9.1): words in this machine's
// topic threads' own files (`<home>/threads/<key>/thread.jsonl`), newest first, each hit with its
// thread's title, channel and date — the thread twin of `tade_search_said`.
//
// **Topics only.** A topic is the thread a person starts, and nobody's project; a task's thread is
// its project's work, which a thread agent is not told of (D10's rule for notes, kept here too), so
// it is not searched. **Never the asker's own thread**: that is its own conversation already.
// **Never another orchestrator's**, where there are several: a thread of a company's channel finds
// that company's threads alone, and only what was said with it (`toldTo`).
//
// Read on the window's thread, but bounded: at most `FILES_MOST` threads' files, newest written
// first, each read whole (a thread's file is a few kilobytes; one never written in reads as none),
// and a file that cannot be read is named rather than passed over. A summary beside a thread is a
// line of its file and is found like its words.

/** The tool's name. */
export const SEARCH_THREADS = 'tade_search_threads'

/** How many hits one ask answers at most, and where nobody says. */
export const THREAD_HITS_MOST = 20

/** How many threads' files one ask reads at most: the newest. */
export const FILES_MOST = 300

/** How many characters of a hit's line are kept around the words. */
const AROUND = 220

/** One line that has the words, as it is sent back. */
export interface ThreadHit {
  thread: string
  title: string
  channel: string
  at: string
  /** Its line in its thread's file. */
  n: number
  who: string
  said: string
}

/** What the search needs: Tade's home, and the journal's lines about places and threads. */
export interface ThreadSearchHost {
  home: string
  readonly config: Config
  events(filter: EventFilter): Promise<TadeEvent[]>
}

/** A line cut around the first word found, on one line. */
function around(text: string, word: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= AROUND) return flat
  const at = Math.max(0, flat.toLowerCase().indexOf(word) - Math.floor(AROUND / 3))
  const cut = flat.slice(at, at + AROUND)
  return `${at > 0 ? '…' : ''}${cut}${at + AROUND < flat.length ? '…' : ''}`
}

/** Who wrote a line, as a hit says it. */
function whoOf(author: string): string {
  if (author === 'you' || author.startsWith('device ')) return 'the person'
  if (author === 'agent') return 'its agent'
  return author === 'tade' ? 'Tade' : author
}

/**
 * The topic threads whose words have every one of `words`, newest first, never `asker`'s own:
 * at most `limit` hits, and the threads whose file could not be read, with why.
 */
export async function searchThreads(
  on: ThreadSearchHost,
  ask: { words: readonly string[]; asker: string | null; limit: number },
): Promise<{ hits: ThreadHit[]; unread: { thread: string; why: string }[]; searched: number }> {
  const told = await on.events({ types: PLACE_LINES })
  const places = placesFrom(told)
  const owners = ownersFrom(told)
  const ownerOf = (topic: string) =>
    perCompany(on.config) ? ownerId(on.config, owners.topic(topic) ?? null) : undefined
  const owner = ask.asker === null ? undefined : ownerOf(ask.asker)
  const channelName = new Map(places.channels.map((one) => [one.key, one.name]))
  const topics = [...places.threads]
    .filter(([key, told]) => key.startsWith('topic:') && key !== ask.asker && told.started)
    .filter(([key]) => ownerOf(key) === owner)
    .sort(([, a], [, b]) => (b.started?.at ?? 0) - (a.started?.at ?? 0))
  const hits: ThreadHit[] = []
  const unread: { thread: string; why: string }[] = []
  let searched = 0
  for (const [key, told] of topics) {
    if (searched >= FILES_MOST) break
    searched++
    let lines: Awaited<ReturnType<typeof readThreadWords>>
    try {
      lines = toldTo(owner, await readThreadWords(on.home, key))
    } catch (err) {
      unread.push({ thread: key, why: err instanceof Error ? err.message : String(err) })
      continue
    }
    const home = told.movedTo ?? told.started?.home ?? ''
    const channel = `#${channelName.get(home as never) ?? home.slice(home.indexOf(':') + 1)}`
    const title = told.title ?? told.started?.title ?? key
    for (const line of lines) {
      const lower = line.text.toLowerCase()
      if (!ask.words.every((word) => lower.includes(word))) continue
      hits.push({
        thread: key,
        title,
        channel,
        at: line.at,
        n: line.n,
        who: whoOf(line.author),
        said: around(line.text, ask.words[0] ?? ''),
      })
    }
  }
  // Newest first; lines of one moment by where they are in their file, the later first.
  hits.sort((a, b) => b.at.localeCompare(a.at) || b.n - a.n)
  return { hits: hits.slice(0, ask.limit), unread, searched }
}

/** What the tool answers: a line each, newest first, and what could not be read. */
export function threadHitsText(
  answer: Awaited<ReturnType<typeof searchThreads>>,
  words: readonly string[],
): string {
  const asked = words.map((one) => `"${one}"`).join(', ')
  const where = `${answer.searched} other thread${answer.searched === 1 ? '' : 's'}`
  const lines =
    answer.hits.length === 0
      ? [`Nothing said in ${where} has all of ${asked}.`]
      : [
          `Found ${answer.hits.length} with ${asked} in ${where}, newest first:`,
          ...answer.hits.map(
            (one) =>
              `- “${one.title}” in ${one.channel} · ${one.at.slice(0, 16).replace('T', ' ')} · ${one.who}: ${one.said}`,
          ),
        ]
  for (const one of answer.unread) lines.push(`Could not read ${one.thread}: ${one.why}`)
  return lines.join('\n')
}

/**
 * A thread agent's search, answered: refused, in words, for any agent that is not one — the
 * person's threads are lent to the agents that live in them — and for an ask with no words.
 */
export async function agentSearchesThreads(
  on: ThreadSearchHost,
  call: { task: string; input: Record<string, unknown> },
): Promise<string> {
  if (!isThreadAgent(call.task)) {
    throw new Error(`${SEARCH_THREADS} is for the agent of a thread, and ${call.task} is not one`)
  }
  const words = saidWords(typeof call.input.text === 'string' ? call.input.text : '')
  if (words.length === 0) throw new Error('say what to look for: words of 2 letters or more')
  const asked = Number(call.input.limit)
  const limit =
    Number.isFinite(asked) && asked > 0
      ? Math.min(THREAD_HITS_MOST, Math.floor(asked))
      : THREAD_HITS_MOST
  const answer = await searchThreads(on, { words, asker: topicOfAgent(call.task), limit })
  return threadHitsText(answer, words)
}
