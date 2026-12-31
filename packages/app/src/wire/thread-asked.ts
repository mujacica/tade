import type { TadeEvent } from '@tade/core'
import type { AskedLine, InThread } from '../transcript.ts'
import type { ThreadsShown } from './threads.ts'

// A question asked in a thread, as the conversation of the orchestrator it went to shows it: where
// it was asked and by whom, from what the journal has of the thread — never out of the sentence
// Tade puts over the words. Read as a turn begins, and again where a record is read back.

/** How many lines said in threads a record read back is matched against: the newest. */
const LINES_MOST = 2_000

/** What a thread is called before anybody named it. */
export const UNNAMED_THREAD = 'New thread'

/** A channel's name as somebody reads it: `#releases`. */
export function labelOf(key: string, shown: ThreadsShown): string {
  const all = [...shown.area.channels, ...shown.area.archived]
  const known = all.find((one) => one.key === key)
  return known ? `#${known.name}` : `#${key.slice(key.indexOf(':') + 1)}`
}

/** The thread the line `seq` is in, naming only a channel its orchestrator may hear of. */
export function inThread(
  key: string,
  seq: number,
  shown: ThreadsShown | null,
  hears: (place: string) => boolean,
): InThread {
  const one = shown?.fold.byKey.get(key)
  if (!shown || !one) return { key, channel: null, title: null, fresh: false }
  const home = one.channels.find(hears)
  return {
    key,
    // One in no channel is in `#general` (`whereSaid`); one in none it may hear of says none.
    channel: home ? labelOf(home, shown) : one.channels.length === 0 ? '#general' : null,
    title: one.title === UNNAMED_THREAD || one.title === '' ? null : one.title,
    fresh: one.root?.seq === seq,
  }
}

/** Who said a line in a thread, as `byOf` writes it: a device only where the line names it. */
export function saidBy(event: TadeEvent): string {
  const { by, device, surface } = event.detail
  if (event.type === 'thread_started') return typeof by === 'string' ? by : ''
  if (typeof device === 'string') return `device ${device}`
  // Said on a device before its line named which.
  return surface === 'device' ? 'a paired device' : 'you'
}

/** Whether the person said it, here or on a device: one the orchestrator began itself asked it nothing. */
export const saidByPerson = (from: string): boolean =>
  from === 'you' || /^(device |a paired device$)/.test(from)

/** Whether a line said in a thread, or the words that began one, asked this orchestrator (`to`). */
export function askedOf(event: TadeEvent, id: string): boolean {
  if (event.type !== 'said' && event.type !== 'thread_started') return false
  const { thread, to } = event.detail
  return (
    typeof thread === 'string' &&
    Array.isArray(to) &&
    to.includes(id) &&
    saidByPerson(saidBy(event))
  )
}

/** What the person said in threads, oldest first, of those that may be heard of. */
export function askedLines(
  events: readonly TadeEvent[],
  shown: ThreadsShown,
  hears: { thread: (key: string) => boolean; place: (key: string) => boolean },
): AskedLine[] {
  const may = new Map<string, boolean>()
  const out: AskedLine[] = []
  for (let n = events.length - 1; n >= 0 && out.length < LINES_MOST; n -= 1) {
    const event = events[n]
    if (event?.type !== 'said' && event?.type !== 'thread_started') continue
    const { thread, text, said } = event.detail
    const words = event.type === 'said' ? text : said
    if (typeof thread !== 'string' || typeof words !== 'string') continue
    const from = saidBy(event)
    if (!saidByPerson(from)) continue
    if (!may.has(thread)) may.set(thread, hears.thread(thread))
    if (may.get(thread) !== true) continue
    const at = Date.parse(event.ts)
    out.push({ at, text: words, from, in: inThread(thread, event.seq, shown, hears.place) })
  }
  return out.reverse()
}
