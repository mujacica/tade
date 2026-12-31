import type { ChatPage, ChatPlace } from '@tade/web'
import { PROTOCOL_VERSION, pathRoots } from '@tade/web'
import type { RecordJob } from './record.ts'
import { type Finding, recordStart } from './web-finding.ts'

// The conversation read further back than is held, for a window that holds
// only the newest of it (`AppOptions.earlierHeld`): each page is read out of
// the record on its thread (`record-door.ts`), sent, and let go. What a page
// scrolled back to costs this process nothing that stays.

/** How many places are remembered, so the page before one sent is not looked for from the end. */
const PLACES = 64
/** How many looks one page may take to find. Each is a second or two. */
const LOOKS = 20

const page = (rows: ChatPage['rows'], earlier: boolean): ChatPage => ({
  v: PROTOCOL_VERSION,
  rows,
  earlier,
  why: null,
})

/** The lines before one that is not held. Null where the record could not be read. */
export function pagesBack(
  one: Finding,
): (before: string, signal: AbortSignal) => Promise<ChatPage | null> {
  /** Where in the record the lines before one are, or how far back they were looked for. */
  const places = new Map<string, string>()
  const keep = (before: string, place: string) => {
    places.delete(before)
    places.set(before, place)
    const [oldest] = places.keys()
    if (places.size > PLACES && oldest !== undefined) places.delete(oldest)
  }
  return async (before, signal) => {
    const off: ChatPage = { ...page([], false), why: 'off' }
    try {
      const cleaning = { known: [...one.known()], places: one.places, roots: pathRoots() }
      const theirs = [...(await one.theirs())]
      const asked = (await one.asked?.()) ?? []
      for (let look = 0; look < LOOKS; look += 1) {
        if (!one.on()) return off
        const from = places.get(before) ?? recordStart(one)
        if (from === null) return page([], false)
        const first = one.transcript().entries[0]?.at ?? null
        const whose = one.id === undefined ? {} : { id: one.id }
        const job: RecordJob = {
          kind: 'before',
          before,
          from,
          first,
          theirs,
          asked,
          ...whose,
          ...cleaning,
        }
        const got = (await one.door.ask(job, signal)) as ChatPlace
        const oldest = got.rows[0]?.id
        if (got.older !== null) keep(oldest ?? before, got.older)
        // Turned off while it was being read: nothing of it goes out.
        if (!one.on()) return off
        if (oldest !== undefined || got.older === null) return page(got.rows, got.older !== null)
      }
      return null
    } catch (err) {
      // A place that could not be read is not asked for again.
      if (!signal.aborted) {
        places.delete(before)
        const why = err instanceof Error ? err.message : String(err)
        one.trouble(new Error(`what was said before could not be read: ${why}`))
      }
      return null
    }
  }
}
