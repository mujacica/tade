import { cacheFrom } from '@tade/core/cache'
import type { TadeEvent } from '@tade/core/events'
import type { Line } from './conversations.ts'

// What a finished task teaches about how it was asked for (design §14.2,
// Devin's session insights): a short look back said with its end, in its
// thread — what the request lacked, and the request that would not have
// needed it.
//
// **Derived, never told.** It is put together from what happened — the
// questions its agent had to ask in the thread and the answers its requester
// gave, what its requester added while it worked, the rails it ran into — so
// it needs no model and says nothing that did not happen. It is never a note:
// a note is a person's own words, and this is Tade's reading of a task. A
// person who wants it kept says so, and their words become one.
//
// **Quiet when there is nothing to learn**: a task asked for well, that asked
// nothing, was steered by nobody and ran into no rail, says nothing more than
// that it is done — a look back on every task is noise nobody reads.

/** The most of a question or an answer quoted, so the look back stays short. */
const QUOTED = 160

const quote = (text: string) => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > QUOTED ? `${one.slice(0, QUOTED - 1)}…` : one
}

export interface InsightFacts {
  task: string
  /** Who asked for it: their messages in the thread are answers and additions. */
  user: string
  /** What they asked for, verbatim. */
  intent: string
  /** Its thread, oldest first: its agent's questions (author `agent:<task>`) and everybody's replies. */
  thread: readonly Line[]
  /** Its journal lines: its `egress_refused` and `usage`. */
  lines: readonly TadeEvent[]
}

/** The question a thread line of its agent's asks, without the words Tade put round it. */
function asked(text: string, task: string): string {
  return text
    .replace(new RegExp(`^❓ ${task.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} asks: `), '')
    .replace(/\nReply in this thread to answer\.$/, '')
}

/** What a finished task teaches about how it was asked for, in lines; empty for nothing worth saying. */
export function insightOf(f: InsightFacts): string[] {
  const agent = `agent:${f.task}`
  const pairs: { q: string; a: string | null }[] = []
  const added: string[] = []
  for (const line of f.thread) {
    if (line.author === agent) {
      pairs.push({ q: asked(line.text, f.task), a: null })
      continue
    }
    if (line.author !== f.user) continue
    const open = pairs.at(-1)
    if (open && open.a === null) open.a = line.text
    else added.push(line.text)
  }
  const out: string[] = []
  if (pairs.length) {
    out.push(
      `It had to ask ${pairs.length === 1 ? 'one question' : `${pairs.length} questions`}: ${pairs
        .map(
          (p) =>
            `“${quote(p.q)}”${p.a === null ? ' (not answered here)' : ` — you said “${quote(p.a)}”`}`,
        )
        .join('; ')}.`,
    )
  }
  if (added.length)
    out.push(
      `You added ${added.length === 1 ? 'one thing' : `${added.length} things`} while it worked: ${added.map((a) => `“${quote(a)}”`).join('; ')}.`,
    )
  const told = [...pairs.flatMap((p) => (p.a === null ? [] : [p.a])), ...added]
  if (told.length)
    out.push(
      `A request that would not have waited on any of it: “${quote(f.intent)} — ${told.map(quote).join('; ')}”.`,
    )
  const rails = new Set<string>()
  for (const e of f.lines) {
    if (e.type !== 'egress_refused' || e.task !== f.task) continue
    const d = e.detail
    if (d.why === 'budget' && d.level === 'task' && typeof d.limitUsd === 'number')
      rails.add(`its $${d.limitUsd.toFixed(2)} budget`)
    else if (d.why === 'budget') rails.add(`a ${d.level === 'person' ? 'day' : 'month'}’s budget`)
    else if (d.why === 'give up' && typeof d.limit === 'number')
      rails.add(
        d.cap === 'calls' ? `the cap of ${d.limit} model calls` : `the cap of ${d.limit} minutes`,
      )
  }
  if (rails.size)
    out.push(
      `It was stopped by ${[...rails].join(' and ')}: a smaller first step would have fitted.`,
    )
  const cache = cacheFrom(f.lines.filter((e) => e.task === f.task))[0]
  if (cache && cache.misses > 0)
    out.push(
      `${cache.misses} of its model calls read nothing from the prompt cache behind the same instructions, and paid for the whole prompt again.`,
    )
  return out
}
