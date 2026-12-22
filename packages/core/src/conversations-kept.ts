// What becomes of a removed task's agent conversation, as one answer
// (`conversations.keep`).
//
// It was five keys in two places — `disk.transcripts` and
// `disk.transcripts_days` for what the sweep did to a conversation a harness
// kept of its own, `conversations.archive`, `keep_days` and `keep_gb` for
// what became of the one Tade kept — and they were one question somebody
// comes with: how long are conversations kept? So it is one row now, written
// the way it is said: `14 days, 10 GB`, `delete` or `keep`. What the five
// said is read as this (`CONVERSATIONS_KEPT`, `gone.ts`).
//
// Pure: no `node:` import, because the away view's page reads it in a browser.

/** What a removed task's conversation is kept for, read. */
export type ConversationsKept =
  | {
      how: 'archive'
      /** Days after it was archived before it goes; 0 is no age limit. */
      days: number
      /** How big every archived one may come to together, in GB; 0 is no size limit. */
      gb: number
    }
  /** Taken away with its task. */
  | { how: 'delete' }
  /** Kept compressed, and never let go of. */
  | { how: 'keep' }

export const CONVERSATIONS_KEPT_BY_DEFAULT = '14 days, 10 GB'

/** What the value has to look like, for whoever typed something else. */
export const CONVERSATIONS_KEPT_SAID =
  'say how long and how much, like `14 days, 10 GB` (either alone is fine), or `delete` to take a conversation away with its task, or `keep` to keep every one'

/**
 * How long after a task was removed, or its project closed and gone quiet, a
 * conversation its harness kept of its own is compressed — or deleted, where
 * the answer is `delete`. It was `disk.transcripts_days`, never changed by
 * anybody, and is a constant now.
 */
export const CONVERSATIONS_SETTLE_DAYS = 30

/** `conversations.keep` read, or null for words that say none of it. */
export function conversationsKept(said: string): ConversationsKept | null {
  const text = said.trim().toLowerCase()
  if (text === 'delete') return { how: 'delete' }
  if (text === 'keep') return { how: 'keep' }
  const parts = text.split(/\s*,\s*|\s+(?=\d)/).filter((one) => one !== '')
  if (parts.length === 0 || parts.length > 2) return null
  let days: number | undefined
  let gb: number | undefined
  for (const part of parts) {
    const read = /^(\d+(?:\.\d+)?)\s*(days?|d|gb)$/.exec(part)
    if (!read) return null
    const value = Number(read[1])
    if (read[2] === 'gb') {
      if (gb !== undefined) return null
      gb = value
    } else {
      if (days !== undefined || !Number.isInteger(value)) return null
      days = value
    }
  }
  return { how: 'archive', days: days ?? 0, gb: gb ?? 0 }
}

/** The answer written the way it is read: what the five old keys come to, say. */
export function conversationsKeptSaid(kept: ConversationsKept): string {
  if (kept.how !== 'archive') return kept.how
  if (kept.days === 0 && kept.gb === 0) return 'keep'
  return [kept.days > 0 ? `${kept.days} days` : '', kept.gb > 0 ? `${kept.gb} GB` : '']
    .filter((one) => one !== '')
    .join(', ')
}

/** What a config's `conversations.keep` says; the schema refuses words that say nothing. */
export function conversationsKeptOf(config: {
  conversations: { keep: string }
}): ConversationsKept {
  return (
    conversationsKept(config.conversations.keep) ??
    (conversationsKept(CONVERSATIONS_KEPT_BY_DEFAULT) as ConversationsKept)
  )
}
