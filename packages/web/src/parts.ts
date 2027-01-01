import type { ChatRow } from './protocol.ts'

// What has just been said, sent the moment it is rather than on the next beat.
//
// The projection moves on the window's beat, every two seconds, and a delta is
// the whole of a row that changed. That is right for a page that was away and
// slow for words being written. So between beats a page that asked for it
// (`?parts=1`) is sent **parts**: the words that came after the ones already
// sent, or a row whole where it is new or changed some other way.
//
// **A part is never the only record of itself.** It moves no revision, is kept
// in no ring and may be lost: the next delta carries the row whole. A part that
// does not continue what a page holds (`was` is not its length) is left alone.
//
// **A part says which row of which thing it is part of** (`in`, `id`), and
// nothing else about it, so an agent's turn being written can be sent the same
// way and a page applies it with the same three lines.
//
// Pure: no `node:`, no clock, nothing awaited.

/** Words that follow what was already sent of one row, or one row whole. */
export type Part =
  | { in: 'chat'; id: string; was: number; words: string }
  | { in: 'chat'; id: string; row: ChatRow }
  /** What the call being written is about to do (`TalkIn.writing`), or null once it is not. */
  | { in: 'writing'; said: string | null }

/** How many of the newest lines are looked at for a part: a turn's few that are moving. */
export const PARTS_OF = 12

/** How long words wait to be sent together, in milliseconds: five times a second. */
export const PARTS_EVERY_MS = 200

/** Whether a stream's address asks for parts, which only the Desk's does. */
export function wantsParts(url: string): boolean {
  const at = url.indexOf('?')
  return at !== -1 && new URLSearchParams(url.slice(at + 1)).get('parts') === '1'
}

/** What was last sent of the newest lines, and what to send now they moved. */
export class Parts {
  private sent = new Map<string, { words: string; rest: string }>()
  private writing: string | null = null

  /** What these rows — the newest of the conversation, oldest first — are beyond what was sent. */
  of(rows: readonly ChatRow[], writing: string | null = null): Part[] {
    const now = new Map<string, { words: string; rest: string }>()
    const out: Part[] = []
    for (const row of rows.slice(-PARTS_OF)) {
      const words = row.text?.words ?? ''
      const rest = JSON.stringify({ ...row, text: null })
      const was = this.sent.get(row.id)
      now.set(row.id, { words, rest })
      if (was !== undefined && was.rest === rest && was.words === words) continue
      if (was !== undefined && was.rest === rest && was.words !== '' && words.startsWith(was.words))
        out.push({
          in: 'chat',
          id: row.id,
          was: was.words.length,
          words: words.slice(was.words.length),
        })
      else out.push({ in: 'chat', id: row.id, row })
    }
    this.sent = now
    // After the rows: the words it went on from are whole on the page before it says so.
    if (writing !== this.writing) out.push({ in: 'writing', said: writing })
    this.writing = writing
    return out
  }

  /** Nobody is listening: the next page is sent what is new to it whole. */
  clear(): void {
    this.sent.clear()
    this.writing = null
  }
}
