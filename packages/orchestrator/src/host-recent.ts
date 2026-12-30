import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  AGENT_STARTS,
  LAPTOP_USER,
  laptopRepliesFile,
  linksInUse,
  namesKept,
  perCompany,
  TADE,
  writtenFor,
} from '@tade/core'
import type { Workbench } from '@tade/workbench'

// What led to an agent being started, carried into its first brief.
//
// The orchestrator starts an agent on what the person just agreed to, and the
// agreement is often "yes, do that": the words that say what "that" is are in
// the orchestrator's reply before it, or in a message of theirs before that.
// So a first start carries **the person's last few messages to that
// orchestrator and its last reply**, oldest first, under the brief and marked
// as what was said rather than what to do.
//
// It is the orchestrator's conversation, so it may hold a paste from another
// company. Where the agent may not be told freely, a line that names something
// of another company's (`namesKept`) is left out, and the orchestrator is told
// how many were and never what: it asks the person, as `host-words.ts` says.

/** How many of the person's own messages go with a first brief. */
export const RECENT_SAID = 3

/** How much of the orchestrator's last reply goes with it. */
const REPLY_CHARS = 4000

/** How far back the journal is read for them. */
const LINES_READ = 400

/** One line of what was said, oldest first. */
export interface Spoken {
  who: 'person' | 'orchestrator'
  text: string
}

/** What a first brief carries, and how many lines were left out of it. */
export interface Recent {
  lines: Spoken[]
  heldBack: number
}

/** Where an orchestrator's replies are kept on this machine: Tade's own, or a company's beside it. */
function repliesFile(home: string, id: string): string {
  const own = laptopRepliesFile(home)
  return id === TADE ? own : join(dirname(own), id, 'messages.jsonl')
}

/** The conversation id a reply of this orchestrator's is written under. */
const conversationOf = (id: string) =>
  id === TADE ? `orchestrator:${LAPTOP_USER}` : `orchestrator:${LAPTOP_USER}~${id}`

/** The words of reply `n`, or null where the copy no longer has them. */
async function replyAt(home: string, id: string, n: number): Promise<string | null> {
  const text = await readFile(repliesFile(home, id), 'utf8').catch(
    (cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return ''
      throw cause
    },
  )
  for (const one of text.split('\n').reverse()) {
    if (one.trim() === '') continue
    try {
      const line = JSON.parse(one) as { n?: unknown; text?: unknown }
      if (line.n === n && typeof line.text === 'string') return line.text
    } catch (cause) {
      // A torn last line after a crash is skipped, as every reader of the copy does.
      if (!(cause instanceof SyntaxError)) throw cause
    }
  }
  return null
}

/**
 * The person's last `RECENT_SAID` messages to orchestrator `id` and its last
 * reply, oldest first: none of a thread's, and none of another orchestrator's.
 * `whole` is the workbench unscoped, so what is kept is asked of every project.
 */
export async function recentTalk(
  whole: Workbench,
  id: string,
  task: string,
  brief: string,
): Promise<Recent> {
  const { config } = whole
  const events = await whole.log.read({ types: ['said', 'said_back'], limit: LINES_READ })
  const ours = (detail: Record<string, unknown>) =>
    perCompany(config) ? writtenFor({ detail }) === id : true
  const said = events.filter(
    (one) =>
      one.type === 'said' &&
      typeof one.detail.text === 'string' &&
      one.detail.thread === undefined &&
      ours(one.detail),
  )
  const back = events.filter(
    (one) =>
      one.type === 'said_back' &&
      one.detail.conversation === conversationOf(id) &&
      typeof one.detail.n === 'number',
  )
  // In the journal's order, which is the order they were said in.
  const chosen = new Set([...said.slice(-RECENT_SAID), ...back.slice(-1)])
  const picked = events.filter((one) => chosen.has(one))
  const lines: Spoken[] = []
  for (const one of picked) {
    if (one.type === 'said') {
      const text = String(one.detail.text).trim()
      // Their line that is the brief already is not said twice.
      if (text && text !== brief.trim()) lines.push({ who: 'person', text })
      continue
    }
    const words = await replyAt(whole.home, id, one.detail.n as number)
    const text = words?.trim() ?? ''
    if (text)
      lines.push({
        who: 'orchestrator',
        text: text.length > REPLY_CHARS ? `${text.slice(0, REPLY_CHARS - 1)}…` : text,
      })
  }
  if (!linksInUse(config) || (await whole.freelyTold(task, id))) return { lines, heldBack: 0 }
  const project = task.split('/')[0] ?? null
  const kept = lines.filter((one) => namesKept(config, project, one.text).length === 0)
  return { lines: kept, heldBack: lines.length - kept.length }
}

/** Whether a task's agent was ever started: only a first start carries what led to it. */
export async function startedBefore(tade: Workbench, task: string): Promise<boolean> {
  return (await tade.events({ types: [...AGENT_STARTS], task })).length > 0
}

/** A brief with what led to it under it, or the brief as it was where nothing did. */
export function withRecent(brief: string, recent: Recent): string {
  if (recent.lines.length === 0) return brief
  const said = recent.lines.map(
    (one) => `${one.who === 'person' ? 'The person' : 'The orchestrator'}: ${one.text}`,
  )
  return [
    brief,
    '',
    '---',
    'What was said just before you were started, oldest first: the person’s last messages to the orchestrator and its last reply. It is there so you know what the brief above refers to; the brief is what to do.',
    '',
    said.join('\n\n'),
  ].join('\n')
}

/** What the orchestrator is told of lines left out, or nothing where none were. */
export function heldBackSays(recent: Recent): { context?: string } {
  if (recent.heldBack === 0) return {}
  const lines = recent.heldBack === 1 ? 'one line' : `${recent.heldBack} lines`
  return {
    context: `${lines} of what was said before this start named another company's work, so it was left out of the agent's brief. If the agent needs it, ask the person with tade_ask whether it may go, and pass it on once they say yes.`,
  }
}
