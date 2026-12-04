import { createReadStream, createWriteStream, type Stats } from 'node:fs'
import {
  appendFile,
  type FileHandle,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { createGunzip, createGzip, gzip } from 'node:zlib'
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
// **The lines it keeps are kept past a restart, and where each is**
// (`copy-read.ts`), so a start reads those lines rather than the copy, and a
// few of them again from the copy to see it still holds them, and then what the
// copy grew by since the last of them. Each read back from its place instead, a
// start read nearly all of the copy: the live laptop's keeps one line in ten,
// a few kilobytes apart, so reading them back read what lay between them too —
// 52 MB of a 50 MB fixture (`quiet-machine.test.ts`). What is read now is what
// is kept: the shared reader's lines were 35 MB of the live 362 MB copy, and
// search's 91 MB.
//
// **Kept compressed** (`.kept.gz`), since kept plain they were those 126 MB on
// disk a second time. Appended as gzip members, one for each read's new lines,
// and written whole again once appending has doubled the file: a member of one
// line compresses its 91 MB to 60, the whole of them to 13 (`PACKED_FLOOR`).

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

/** How many kept lines picked across them are read again from the copy, beside the first and the last. */
const SAMPLED = 2

/**
 * Below this the kept lines are appended to without being written whole again
 * however much appending has grown them: a copy that keeps few lines is not
 * compressed anew every few appends. Above it, at twice what it was written whole.
 */
const PACKED_FLOOR = 64 * 1024

const gzipped = promisify(gzip)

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
  /** How many lines the file of each copy's kept lines holds, by machine id; none where it is not trusted. */
  private readonly linesKept = new Map<string, number>()
  /** How long that file is, and how long it was when it was last written whole, by machine id. */
  private readonly packs = new Map<string, { packed: number; size: number }>()
  /** Whether keeping the lines failed and was said: it is said once. */
  private troubled = false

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
      const texts: string[] = []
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
        texts.push(line)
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
      // The lines first, then where they are: places kept for lines that are not is a start read whole.
      if (
        records !== null &&
        (await this.keepLines(meta, records, was === undefined, texts, events.length))
      ) {
        await records.keep(
          { dev: found.dev, ino: found.ino },
          () => now.offs.length,
          (n, out, at) => {
            out.writeDoubleLE(now.offs[n] ?? 0, at)
            out.writeUInt32LE(now.lens[n] ?? 0, at + 8)
          },
        )
      }
      return now
    } finally {
      await handle.close()
    }
  }

  /** Where the lines a reader keeps of a copy are kept, compressed, beside where each is. */
  private linesPath(machine: string, keep: CopyKeep): string {
    return join(copiesReadDir(this.home), `${machine}.${keep.name}.kept.gz`)
  }

  /**
   * The lines just read kept, after those already kept: written anew where the
   * copy was read from its start, appended where the file holds every line
   * before them, and nothing otherwise. Whether the file holds every line now.
   * Never throws: what could not be kept is let go of, with where each is, and
   * said once, and the next start reads the copy whole.
   */
  private async keepLines(
    meta: { machine: string; name: string },
    records: KeptRecords,
    anew: boolean,
    texts: readonly string[],
    count: number,
  ): Promise<boolean> {
    const keep = this.keep as CopyKeep
    const path = this.linesPath(meta.machine, keep)
    if (!anew && this.linesKept.get(meta.machine) !== count - texts.length) return false
    if (!anew && texts.length === 0) return true
    const text = texts.length === 0 ? '' : `${texts.join('\n')}\n`
    const writing = `${path}.${process.pid}.writing`
    const pack = this.packs.get(meta.machine)
    this.linesKept.delete(meta.machine)
    this.packs.delete(meta.machine)
    try {
      await mkdir(copiesReadDir(this.home), { recursive: true })
      const member = await gzipped(text)
      let now: { packed: number; size: number }
      if (anew) {
        await writeFile(writing, member, { mode: 0o600 })
        await rename(writing, path)
        // Where an older Tade kept them plain, which is never read again.
        await rm(path.replace(/\.gz$/, ''), { force: true })
        now = { packed: member.length, size: member.length }
      } else {
        // Its length is kept beside how many lines it holds, so unknown here only were that not so.
        const was = pack ?? { packed: 0, size: 0 }
        await appendFile(path, member)
        now = { packed: was.packed, size: was.size + member.length }
        if (now.size > 2 * Math.max(was.packed, PACKED_FLOOR)) {
          const size = await repacked(path, writing, null)
          now = { packed: size, size }
        }
      }
      this.packs.set(meta.machine, now)
      this.linesKept.set(meta.machine, count)
      return true
    } catch (err) {
      records.again()
      const left = await Promise.all(
        [path, writing, records.path].map((one) => rm(one, { force: true })),
      ).then(
        () => '',
        (gone: unknown) => `; what was kept before could not be removed either: ${String(gone)}`,
      )
      if (!this.troubled) {
        this.troubled = true
        keep.warn?.(
          `the lines read of ${meta.name}'s journal could not be kept, so the next start reads its copy whole: ${err instanceof Error ? err.message : String(err)}${left}`,
        )
      }
      return false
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
   * line kept, as long as where it is says and of a kind this reader keeps, in
   * order, and the first, the last and some picked across them the same in the
   * copy. Null where it does not, which is said, and the copy is read whole.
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
    // Some read again from the copy: a line changed in place elsewhere is found only where it is picked.
    const picked = new Set([0, count - 1])
    for (let n = 0; n < SAMPLED; n++) picked.add(Math.floor(Math.random() * count))
    const events = await this.keptLines(meta, lens, picked).catch(
      (err: unknown) => `what was kept of its lines could not be read: ${String(err)}`,
    )
    if (typeof events === 'string') return this.doubted(records, meta, events)
    if (events === null) return null
    for (const n of picked) {
      const len = lens[n] as number
      const bytes = Buffer.alloc(len + 1)
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, offs[n] as number)
      if (bytesRead !== bytes.length || bytes[len] !== 10) {
        return this.doubted(records, meta, 'it was rewritten since it was read')
      }
      if (bytes.toString('utf8', 0, len) !== events.picked.get(n)) {
        return this.doubted(records, meta, 'what was kept of reading it does not agree with it')
      }
    }
    this.linesKept.set(meta.machine, count)
    this.packs.set(meta.machine, { packed: events.size, size: events.size })
    const lastAt = Date.parse(events.events.at(-1)?.ts ?? '')
    return {
      machine: meta.machine,
      name: meta.name,
      epoch: meta.epoch.id,
      // Read on from the last line kept: whatever the copy grew by since is read next.
      stamp: '',
      events: events.events,
      lastAt: Number.isFinite(lastAt) ? lastAt : null,
      at: end,
      tail: await tailOf(handle, end),
      offs,
      lens,
    }
  }

  /**
   * The lines kept of a copy, each as long as where it is says and of a kind
   * this reader keeps, in order, the text of those `picked`, and how long the
   * file they are kept in is; null where none were kept, as an older Tade kept
   * only where they are, or kept them plain, which is no doubt of anything; why
   * not, where they are not all there or do not line up.
   */
  private async keptLines(
    meta: { machine: string; name: string },
    lens: readonly number[],
    picked: ReadonlySet<number>,
  ): Promise<{ events: FleetEvent[]; picked: Map<number, string>; size: number } | string | null> {
    const path = this.linesPath(meta.machine, this.keep as CopyKeep)
    const found = await stat(path).catch(ifMissing(null))
    if (found === null) return null
    const events: FleetEvent[] = []
    const texts = new Map<number, string>()
    let why: string | null = null
    let seq = 0
    const take = (line: string, len: number) => {
      if (why !== null || events.length >= lens.length) return
      const n = events.length
      if (len !== lens[n]) {
        why = 'what was kept of its lines does not line up with where they were'
        return
      }
      const head = headOf(line)
      const event = head === null ? null : parsed(line)
      if (head === null || event === null || head.seq <= seq || !this.keeps(typeNow(head.type))) {
        why = 'what was kept of its lines is not lines of the kinds it keeps'
        return
      }
      seq = head.seq
      if (picked.has(n)) texts.set(n, line)
      events.push({ ...event, machine: meta.name })
    }
    let want = 0
    for (const len of lens) want += len + 1
    let total = 0
    try {
      await pipeline(
        createReadStream(path),
        createGunzip(),
        async (source: AsyncIterable<Buffer>) => {
          // The pieces of a line not ended by the last piece read.
          let parts: Buffer[] = []
          for await (const chunk of source) {
            total += chunk.length
            let begins = 0
            for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, begins)) {
              const bytes =
                parts.length > 0
                  ? Buffer.concat([...parts, chunk.subarray(begins, end)])
                  : chunk.subarray(begins, end)
              parts = []
              // Split on the newline byte, so a piece that ended inside a character is whole again here.
              take(bytes.toString('utf8'), bytes.length)
              begins = end + 1
            }
            if (begins < chunk.length) parts.push(Buffer.from(chunk.subarray(begins)))
          }
        },
      )
    } catch (err) {
      // Cut short: a start that ended while it appended to them.
      if ((err as NodeJS.ErrnoException | null)?.code === 'Z_BUF_ERROR') {
        return 'what was kept of its lines is not all there'
      }
      throw err
    }
    if (why === null && (events.length !== lens.length || total < want)) {
      why = 'what was kept of its lines is not all there'
    }
    if (why !== null) return why
    // Lines appended whose places were not: a start that ended between the two.
    let size = found.size
    if (total > want) {
      const writing = `${path}.${process.pid}.writing`
      size = await repacked(path, writing, want).finally(() => rm(writing, { force: true }))
    }
    return { events, picked: texts, size }
  }

  private doubted(records: KeptRecords, meta: { name: string }, why: string): null {
    records.doubt(`the copy of ${meta.name}'s journal is read whole: ${why}`)
    return null
  }
}

/**
 * The kept lines at `path`, the first `upTo` bytes of them where it is given,
 * compressed whole again and put in its place. How long the file is now.
 */
async function repacked(path: string, writing: string, upTo: number | null): Promise<number> {
  let left = upTo ?? Number.POSITIVE_INFINITY
  await pipeline(
    createReadStream(path),
    createGunzip(),
    async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        // Read to the end rather than stopped early, which the pipeline takes for a failure.
        if (left <= 0) continue
        const piece = chunk.length > left ? chunk.subarray(0, left) : chunk
        left -= piece.length
        yield piece
      }
    },
    createGzip(),
    createWriteStream(writing, { mode: 0o600 }),
  )
  const { size } = await stat(writing)
  await rename(writing, path)
  return size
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
