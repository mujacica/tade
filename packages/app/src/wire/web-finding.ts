import { setImmediate } from 'node:timers/promises'
import {
  type ChatIn,
  type ChatPlace,
  type FindAsk,
  type FoundPage,
  NO_PLACE,
  NOT_FOUND,
  type Places,
  pathRoots,
  type WebFinding,
} from '@tade/web'
import { chatLines } from '../away.ts'
import { type AskedLine, READ_FROM_END, type Transcript } from '../transcript.ts'
import { HELD, NEWEST, type RecordJob, spotOf } from './record.ts'
import { RecordBusy, type RecordDoor } from './record-door.ts'

// The window's half of finding something in the conversation (`@tade/web`'s
// `finding.ts`): first in the lines the window holds, then in the record. Both
// are read on the record's thread (`record-door.ts`).

/** How much of what the window holds is handed to the thread in one go. */
const BATCH = 2 * 1024 * 1024
/** The most lines in one go. */
const LINES = 200

export interface Finding {
  door: RecordDoor
  /** Which orchestrator's record it is: Tade's unless said. */
  id?: string
  /** Whether a device may read the conversation now. */
  on(): boolean
  transcript(): Transcript
  /** Whether the window reads the record back itself, so its `earlier` says if there is more. */
  reads: boolean
  /** What the person is known to have said. */
  theirs(): Promise<ReadonlySet<string>>
  /** What was said in threads its orchestrator may hear of. */
  asked?(): Promise<readonly AskedLine[]>
  known(): readonly string[]
  places: Places
  /** A record that could not be read, said at the machine. */
  trouble(err: Error): void
}

export function findingFor(one: Finding): WebFinding {
  /** Ask the thread, and say what went wrong where it did. */
  const asked = async <T>(
    signal: AbortSignal,
    instead: (why: 'off' | 'unread' | 'busy') => T,
    does: () => Promise<T>,
  ): Promise<T> => {
    if (!one.on()) return instead('off')
    try {
      const found = await does()
      // Turned off while it was being read: nothing of it goes out.
      return one.on() ? found : instead('off')
    } catch (err) {
      if (err instanceof RecordBusy) return instead('busy')
      if (!signal.aborted) {
        const why = err instanceof Error ? err.message : String(err)
        one.trouble(new Error(`the conversation could not be searched: ${why}`))
      }
      return instead('unread')
    }
  }
  const whose = one.id === undefined ? {} : { id: one.id }
  const cleaning = () => ({ known: [...one.known()], places: one.places, roots: pathRoots() })
  const onRecord = async () => ({
    ...cleaning(),
    first: one.transcript().entries[0]?.at ?? null,
    theirs: [...(await one.theirs())],
    asked: (await one.asked?.()) ?? [],
  })
  const find = (job: RecordJob, signal: AbortSignal) =>
    one.door.ask(job, signal) as Promise<FoundPage>

  /** The lines the window holds before `before`, the newest batch first. */
  const held = async (ask: FindAsk, before: string, signal: AbortSignal): Promise<FoundPage> => {
    const lines = chatLines(one.transcript()).filter((line) => line.id < before)
    for (const batch of batchesOf(lines)) {
      // The window draws and answers keys between two of them.
      await setImmediate()
      const got = await find(
        { kind: 'held', lines: batch, words: ask.words, ...cleaning() },
        signal,
      )
      const oldest = batch[0]?.id ?? ''
      if (got.next !== null) return got
      // One batch with something in it is an answer; the next ask carries on before it.
      if (got.found.length > 0) return { ...got, next: `${HELD}~${oldest}` }
    }
    return { ...NOT_FOUND(null), next: recordStart(one) }
  }

  return {
    find: (ask, signal) =>
      asked(signal, NOT_FOUND, async () => {
        const spot = ask.from === null ? null : spotOf(ask.from)
        if (spot === null || spot.page === HELD) {
          return await held(ask, spot === null ? ask.before : spot.id, signal)
        }
        return await find(
          {
            kind: 'find',
            words: ask.words,
            from: ask.from ?? NEWEST,
            ...whose,
            ...(await onRecord()),
          },
          signal,
        )
      }),
    place: (ask, signal) =>
      asked(signal, NO_PLACE, async () => {
        const { page, around } = ask
        const job: RecordJob = { kind: 'place', page, around, ...whose, ...(await onRecord()) }
        return (await one.door.ask(job, signal)) as ChatPlace
      }),
  }
}

/** Where the record is read from: just before what the window holds. Null where there is no more. */
export function recordStart(one: Finding): string | null {
  const { earlier } = one.transcript()
  if (earlier === null) return one.reads ? null : NEWEST
  return earlier.cursor === READ_FROM_END ? NEWEST : earlier.cursor
}

/** Lines in batches, the newest first and each oldest first, without what a call answered. */
export function batchesOf(lines: readonly ChatIn[]): ChatIn[][] {
  const batches: ChatIn[][] = []
  let batch: ChatIn[] = []
  let size = 0
  for (const line of lines.toReversed()) {
    const at = line.text.length + sizeOf(line.call?.input)
    if (batch.length > 0 && (size + at > BATCH || batch.length >= LINES)) {
      batches.push(batch.reverse())
      batch = []
      size = 0
    }
    batch.push(line.call === null ? line : { ...line, call: { ...line.call, result: null } })
    size += at
  }
  if (batch.length > 0) batches.push(batch.reverse())
  return batches
}

/** How many characters there are in something a call was handed. */
function sizeOf(value: unknown): number {
  if (typeof value === 'string') return value.length
  if (typeof value !== 'object' || value === null) return 8
  let size = 8
  for (const one of Object.values(value)) size += sizeOf(one)
  return size
}
