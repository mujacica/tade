import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { type ConversationRef, MARKS, type Mark, surfaceOf } from '@tade/integrations-core'

/** The journal a current mark is written to, and where a failed write is said. */
export interface MarkJournal {
  append(input: EventInput): Promise<unknown>
  trouble(message: string): void
}

/**
 * The current mark on each person's own message (`Integration.mark`: Slack's
 * reactions), by `<surface>#<its id>`. The journal's `surface_marked` lines are
 * read back at a start, so the next mark takes the last one off rather than
 * adding itself beside it; the platform is never asked to read its reactions back.
 */
export class SlackMarks {
  private readonly current = new Map<string, Mark | null>()

  private key(at: ConversationRef, external: string): string {
    return `${surfaceOf(at)}#${external}`
  }

  /** The current mark, or null for none or one not known yet. */
  get(at: ConversationRef, external: string): Mark | null {
    return this.current.get(this.key(at, external)) ?? null
  }

  /** Keep the next mark in memory while the platform is asked to draw it. */
  set(at: ConversationRef, external: string, to: Mark | null): void {
    this.current.set(this.key(at, external), to)
  }

  /** Read one journal line back; lines of every other kind are nothing here. */
  remember(event: TadeEvent): void {
    if (event.type !== 'surface_marked') return
    const d = event.detail
    if (
      typeof d.integration !== 'string' ||
      typeof d.place !== 'string' ||
      typeof d.thread !== 'string' ||
      typeof d.external !== 'string'
    )
      return
    const mark = markRead(d.mark)
    if (mark === undefined) return
    const at = { integration: d.integration, place: d.place, thread: d.thread }
    this.current.set(this.key(at, d.external), mark)
  }

  /** Write the mark the platform accepted, so a restart remembers it. */
  async written(
    at: ConversationRef,
    external: string,
    mark: Mark | null,
    journal: MarkJournal,
  ): Promise<void> {
    try {
      await journal.append({
        type: 'surface_marked',
        actor: `integration:${at.integration}`,
        detail: {
          integration: at.integration,
          place: at.place,
          thread: at.thread,
          external,
          mark,
        },
      })
    } catch (cause) {
      journal.trouble(
        `the mark on ${at.integration} message ${external} was not written down: ${words(cause)}`,
      )
    }
  }
}

/** A mark read back from the journal; undefined for a missing or unknown one. */
function markRead(value: unknown): Mark | null | undefined {
  if (value === null) return null
  return typeof value === 'string' ? MARKS.find((one) => one === value) : undefined
}

const words = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
