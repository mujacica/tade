import type { Stats } from 'node:fs'
import { type FileHandle, open, readdir, stat } from 'node:fs/promises'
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
import { copiesReadDir, KeptRecords } from './copy-read.ts'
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
//
// **Where the lines it keeps are is kept past a restart** (`copy-read.ts`), so
// a start reads those lines, by their places, and then what the copy grew by
// since the last of them: about 80 MB of a 361 MB copy, where it was all of it.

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
  /** Where each of `events` is in the copy, and how long its line is. */
  offs: number[]
  lens: number[]
}

/** What is kept of each line read past a restart: its place and length. */
const LINE_RECORD = 8 + 4

/** How far apart two kept lines may be and still be read back in one read. */
const NEAR = 4096

/** The most one read back of kept lines takes. */
const READ_MOST = 1024 * 1024

/** What a reader keeps past a restart: its name, and what it keeps, in words that change when that does. */
export interface CopyKeep {
  name: string
  of: string
  /** Where what was read could not be kept, or did not hold. */
  warn?: (text: string) => void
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
  private readonly keep: CopyKeep | null
  /** What was read of each copy, kept past a restart, by machine id. */
  private readonly records = new Map<string, KeptRecords>()
  /** The machines whose copies were taken up from what was kept, or tried. */
  private readonly takenUp = new Set<string>()

  constructor(home: string, keeps: (type: string) => boolean, keep: CopyKeep | null = null) {
    this.home = home
    this.keeps = keeps
    this.keep = keep
  }

  /** Where trouble keeping what was read is said, where nothing was given to say it when this was made. */
  set warn(warn: (text: string) => void) {
    if (this.keep !== null) this.keep.warn ??= warn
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
    const records = this.recordsOf(meta.machine)
    try {
      // Rewritten under this reader: what was read means nothing any more.
      if (was && (found.size < was.at || (await tailOf(handle, was.at)) !== was.tail)) {
        was = undefined
      }
      if (was === undefined && records !== null && !this.takenUp.has(meta.machine)) {
        this.takenUp.add(meta.machine)
        was = (await this.takeUp(meta, handle, found, records)) ?? undefined
      }
      // Begun again from the start: what was kept of reading it is written anew.
      if (was === undefined) records?.again()
      const fresh: FleetEvent[] = []
      const offs: number[] = []
      const lens: number[] = []
      let lastAt = was?.lastAt ?? null
      const at = await linesFrom(handle, was?.at ?? 0, found.size, (line, off, len) => {
        const head = headOf(line)
        if (head === null) return
        const when = Date.parse(/"ts":"([^"]+)"/.exec(line)?.[1] ?? '')
        if (Number.isFinite(when)) lastAt = when
        if (!this.keeps(typeNow(head.type))) return
        const event = parsed(line)
        if (event === null) return
        fresh.push({ ...event, machine: meta.name })
        offs.push(off)
        lens.push(len)
      })
      const tail = await tailOf(handle, at)
      // Added to only now, with nothing left that can fail: a read that threw
      // part way is made again, and would add the same lines a second time.
      const events = was?.events ?? []
      const placed = { offs: was?.offs ?? [], lens: was?.lens ?? [] }
      for (const event of fresh) events.push(event)
      for (let n = 0; n < offs.length; n++) {
        placed.offs.push(offs[n] as number)
        placed.lens.push(lens[n] as number)
      }
      const now: Held = {
        machine: meta.machine,
        name: meta.name,
        epoch: meta.epoch.id,
        stamp,
        events,
        lastAt,
        at,
        tail,
        ...placed,
      }
      this.held.set(meta.machine, now)
      await records?.keep(
        { dev: found.dev, ino: found.ino },
        () => now.offs.length,
        (n, out, at) => {
          out.writeDoubleLE(now.offs[n] ?? 0, at)
          out.writeUInt32LE(now.lens[n] ?? 0, at + 8)
        },
      )
      return now
    } finally {
      await handle.close()
    }
  }

  private recordsOf(machine: string): KeptRecords | null {
    const keep = this.keep
    if (keep === null) return null
    let one = this.records.get(machine)
    if (one === undefined) {
      one = new KeptRecords(
        join(copiesReadDir(this.home), `${machine}.${keep.name}.lines`),
        LINE_RECORD,
        keep.of,
        (text) => keep.warn?.(text),
      )
      this.records.set(machine, one)
    }
    return one
  }

  /**
   * Taken up from what was kept of reading it before, where that holds: every
   * line kept read back from its place and found to be a line of a kind this
   * reader keeps, in order. Null where it does not, which is said, and the
   * copy is read whole.
   */
  private async takeUp(
    meta: { machine: string; name: string; epoch: { id: string } },
    handle: FileHandle,
    found: Stats,
    records: KeptRecords,
  ): Promise<Held | null> {
    const loaded = await records.load(found)
    if ('why' in loaded) {
      return loaded.doubted ? this.doubted(records, meta, loaded.why) : null
    }
    const count = loaded.length / LINE_RECORD
    if (count === 0) return null
    const offs: number[] = new Array(count)
    const lens: number[] = new Array(count)
    let end = 0
    for (let n = 0, at = 0; n < count; n++, at += LINE_RECORD) {
      offs[n] = loaded.readDoubleLE(at)
      lens[n] = loaded.readUInt32LE(at + 8)
      if ((offs[n] as number) < end) return this.doubted(records, meta, 'it is out of order')
      end = (offs[n] as number) + (lens[n] as number) + 1
    }
    if (end > found.size) {
      return this.doubted(records, meta, 'it is shorter than when it was last read')
    }
    const events: FleetEvent[] = []
    let seq = 0
    for (let first = 0; first < count; ) {
      // Lines close together read back in one read, the newline after each with it.
      let last = first
      const from = offs[first] as number
      while (
        last + 1 < count &&
        (offs[last + 1] as number) - ((offs[last] as number) + (lens[last] as number)) <= NEAR &&
        (offs[last + 1] as number) + (lens[last + 1] as number) - from < READ_MOST
      ) {
        last++
      }
      const to = (offs[last] as number) + (lens[last] as number) + 1
      const bytes = Buffer.alloc(to - from)
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, from)
      if (bytesRead !== bytes.length) {
        return this.doubted(records, meta, 'it was rewritten since it was read')
      }
      for (let n = first; n <= last; n++) {
        const start = (offs[n] as number) - from
        const stop = start + (lens[n] as number)
        if (bytes[stop] !== 10) {
          return this.doubted(records, meta, 'it was rewritten since it was read')
        }
        const line = bytes.toString('utf8', start, stop)
        const head = headOf(line)
        const event = head === null ? null : parsed(line)
        if (head === null || event === null || head.seq <= seq || !this.keeps(typeNow(head.type))) {
          return this.doubted(records, meta, 'what was kept of reading it does not agree with it')
        }
        seq = head.seq
        events.push({ ...event, machine: meta.name })
      }
      first = last + 1
    }
    const lastAt = Date.parse(events.at(-1)?.ts ?? '')
    return {
      machine: meta.machine,
      name: meta.name,
      epoch: meta.epoch.id,
      // Read on from the last line kept: whatever the copy grew by since is read next.
      stamp: '',
      events,
      lastAt: Number.isFinite(lastAt) ? lastAt : null,
      at: end,
      tail: await tailOf(handle, end),
      offs,
      lens,
    }
  }

  private doubted(records: KeptRecords, meta: { name: string }, why: string): null {
    records.doubt(`the copy of ${meta.name}'s journal is read whole: ${why}`)
    return null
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
export function copyLines(home: string, warn?: (text: string) => void): CopyLines {
  let one = readers.get(home)
  if (!one) {
    one = new CopyLines(home, (type) => SHARED.has(type), {
      name: 'shared',
      of: [...SHARED].sort().join(' '),
    })
    readers.set(home, one)
  }
  if (warn !== undefined) one.warn = warn
  return one
}
