import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type FleetEvent,
  MACHINE_ID,
  QUEUED_THERE_READS,
  type TadeEvent,
  typeNow,
} from '@tade/core'
import { linesFrom, tailOf } from '@tade/core/file-lines'
import { FLEET_WAIT_READS } from '@tade/core/fleet-waits'
import { headOf, readMeta } from './feeds.ts'
import { ifMissing } from './machine-file.ts'

// The copies of other machines' journals kept under a home (`feeds.ts`), read
// and then kept up: **the first look reads a copy, every later one reads what
// it grew by**.
//
// A hub's copy of a busy laptop's journal is hundreds of megabytes and grows
// every few seconds. Everything that asked it a question used to read all of
// it, so a hub spent half its time reading one file: 355 MB, four times a
// minute, and each orchestrator start parsed a million lines into memory and
// kept them. So the lines are filtered by kind on the way in — nobody asks what
// a turn cost on another machine — and only the ones kept are parsed.
//
// **A window has one reader for a home** (`copyLines`): the queue's waits, the
// orchestrator's briefing and the names other machines used are one reading.

/** Lines of one copy of the kinds its reader keeps. */
export interface CopyHeldLines {
  machine: string
  /** What that machine calls itself. */
  name: string
  /**
   * Oldest first. The same list for as long as it is the same copy, with each
   * line that arrives added at its end — so what is folded over it is folded
   * over the new ones alone (`@tade/core`'s `lines-index.ts`), where a list
   * made again for each new line was read whole for each. Another list where
   * the copy was rewritten, is of another life or is called something else.
   */
  events: readonly FleetEvent[]
  /** When its newest line of any kind was written, by its own clock; null for none. */
  lastAt: number | null
}

interface Held extends CopyHeldLines {
  events: FleetEvent[]
  stamp: string
  epoch: string
  /** Where the last whole line read ended, and the bytes before it (`tailOf`). */
  at: number
  tail: string
}

/** What `copyLines`'s one reader keeps: what its readers ask about. */
const SHARED: ReadonlySet<string> = new Set<string>([
  ...FLEET_WAIT_READS,
  ...QUEUED_THERE_READS,
  // The briefing's section for each machine (`fleetSections`).
  'run_started',
  'run_exited',
  'state_change',
  'queue_held',
  'permission_request',
  'permission_granted',
  'permission_denied',
])

export class CopyLines {
  private readonly home: string
  private readonly keeps: (type: string) => boolean
  private readonly held = new Map<string, Held>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(home: string, keeps: (type: string) => boolean) {
    this.home = home
    this.keeps = keeps
  }

  /** Every copy under the home. One taken away is left out; one that cannot be read throws. */
  async all(): Promise<CopyHeldLines[]> {
    const entries = await readdir(join(this.home, 'machines'), { withFileTypes: true }).catch(
      ifMissing([]),
    )
    const out: CopyHeldLines[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !MACHINE_ID.test(entry.name)) continue
      const meta = await readMeta(join(this.home, 'machines', entry.name))
      if (meta === null) continue
      const one = await this.one(meta)
      if (one !== null) out.push(one)
    }
    return out
  }

  /**
   * One copy, read up to now; null where there is none. One read at a time,
   * so two that ask at once never both read the same new lines.
   */
  one(meta: {
    machine: string
    name: string
    epoch: { id: string }
  }): Promise<CopyHeldLines | null> {
    const run = this.queue.then(() => this.read(meta))
    // How this read went is its own caller's; the next starts anyway.
    this.queue = Promise.allSettled([run])
    return run
  }

  private async read(meta: {
    machine: string
    name: string
    epoch: { id: string }
  }): Promise<Held | null> {
    const path = join(this.home, 'machines', meta.machine, 'events.jsonl')
    const found = await stat(path).catch(ifMissing(null))
    if (found === null) {
      this.held.delete(meta.machine)
      return null
    }
    const stamp = `${found.size}:${found.mtimeMs}`
    let was = this.held.get(meta.machine)
    // Labelled with what it called itself then, or of another life: begun again.
    if (was && (was.name !== meta.name || was.epoch !== meta.epoch.id)) was = undefined
    if (was?.stamp === stamp) return was
    const handle = await open(path, 'r').catch(ifMissing(null))
    if (handle === null) {
      this.held.delete(meta.machine)
      return null
    }
    try {
      // Rewritten under this reader: what was read means nothing any more.
      if (was && (found.size < was.at || (await tailOf(handle, was.at)) !== was.tail)) {
        was = undefined
      }
      const fresh: FleetEvent[] = []
      let lastAt = was?.lastAt ?? null
      const at = await linesFrom(handle, was?.at ?? 0, found.size, (line) => {
        const head = headOf(line)
        if (head === null) return
        const when = Date.parse(/"ts":"([^"]+)"/.exec(line)?.[1] ?? '')
        if (Number.isFinite(when)) lastAt = when
        if (!this.keeps(typeNow(head.type))) return
        const event = parsed(line)
        if (event !== null) fresh.push({ ...event, machine: meta.name })
      })
      const tail = await tailOf(handle, at)
      // Added to only now, with nothing left that can fail: a read that threw
      // part way is made again, and would add the same lines a second time.
      const events = was?.events ?? []
      for (const event of fresh) events.push(event)
      const now: Held = {
        machine: meta.machine,
        name: meta.name,
        epoch: meta.epoch.id,
        stamp,
        events,
        lastAt,
        at,
        tail,
      }
      this.held.set(meta.machine, now)
      return now
    } finally {
      await handle.close()
    }
  }
}

/** A line's event, or null for a line that will not parse, which is skipped. */
function parsed(line: string): TadeEvent | null {
  try {
    return JSON.parse(line) as TadeEvent
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

/**
 * The lines of tasks not removed since, and of none: what is left to say of a
 * machine. Of fifteen thousand tasks a busy one's journal names, a hundred are
 * still there, and everything a briefing says is about those.
 */
export function linesLeft(events: readonly FleetEvent[]): FleetEvent[] {
  const gone = new Set<string>()
  for (const event of events) {
    if (event.task === null) continue
    if (event.type === 'task_removed') gone.add(event.task)
    else if (event.type === 'task_created') gone.delete(event.task)
  }
  return events.filter((event) => event.task === null || !gone.has(event.task))
}

const readers = new Map<string, CopyLines>()

/** The one reader of a home's copies in this process, for the kinds in `SHARED`. */
export function copyLines(home: string): CopyLines {
  let one = readers.get(home)
  if (!one) {
    one = new CopyLines(home, (type) => SHARED.has(type))
    readers.set(home, one)
  }
  return one
}
