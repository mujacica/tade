import { createReadStream, createWriteStream, type Stats } from 'node:fs'
import {
  appendFile,
  type FileHandle,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { createGunzip, createGzip, gunzip, gzip } from 'node:zlib'
import {
  type FleetEvent,
  MACHINE_ID,
  QUEUED_THERE_READS,
  type TadeEvent,
  typeNow,
} from '@tade/core'
import { linesFrom, tailOf } from '@tade/core/file-lines'
import { FLEET_WAIT_READS, SETTLED_KEEPS, settledLine, settledTasks } from '@tade/core/fleet-waits'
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
//
// **A task removed there is settled** where its reader says so (`settles`),
// each time they are written whole: its lines let go of from those kept as
// they are, and what the rules still ask of it kept beside them (`.settled.gz`,
// `settledTasks` in `@tade/core`'s `fleet-waits.ts`). The live laptop's were
// 35.4 MB of lines, 34.4 MB of them of 15,523 tasks removed, which a start read
// back whole. They are kept as lines are, read back at a start and merged in by
// `seq`, and never in place of a line of a task still there.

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
  /** The lines kept as they are in the copy: `events` but those settled. */
  kept: FleetEvent[]
  /** Where each of `kept` is in the copy, and how long its line is. */
  offs: number[]
  lens: number[]
  /** The lines of tasks removed there, settled (`settledTasks`), oldest first. */
  settled: FleetEvent[]
  /** Where the last line settled ended in the copy; 0 for none. */
  through: number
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
const gunzipped = promisify(gunzip)

/** What a reader keeps past a restart: its name, and what it keeps, in words that change when that does. */
export interface CopyKeep {
  name: string
  of: string
  /** Where what was read could not be kept, or did not hold. */
  warn?: (text: string) => void
  /**
   * Whether the lines of a task removed there are settled past a restart
   * (`settledTasks`): only for a reader whose lines are asked no more than the
   * rules in `@tade/core`'s `fleet-waits.ts` ask, which search's are not.
   */
  settles?: boolean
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
      const placed = { kept: was?.kept ?? [], offs: was?.offs ?? [], lens: was?.lens ?? [] }
      for (const event of fresh) events.push(event)
      for (let n = 0; n < offs.length; n++) {
        placed.kept.push(fresh[n] as FleetEvent)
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
        settled: was?.settled ?? [],
        through: was?.through ?? 0,
      }
      this.held.set(meta.machine, now)
      // The lines first, then where they are: places kept for lines that are not is a start read whole.
      if (
        records !== null &&
        (await this.keepLines(meta, records, now, was === undefined, texts))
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

  /** Where the lines it settled of a copy are kept, compressed (`settle`). */
  private settledPath(machine: string, keep: CopyKeep): string {
    return join(copiesReadDir(this.home), `${machine}.${keep.name}.settled.gz`)
  }

  /**
   * The lines just read kept, after those already kept: written anew where the
   * copy was read from its start, appended where the file holds every line
   * before them, and nothing otherwise — and, each time it is written whole,
   * the lines of tasks removed settled (`settle`). Whether the file holds
   * every line of `held.kept` now. Never throws: what could not be kept is let
   * go of, with where each is, and said once, and the next start reads the
   * copy whole.
   */
  private async keepLines(
    meta: { machine: string; name: string },
    records: KeptRecords,
    held: Held,
    anew: boolean,
    texts: readonly string[],
  ): Promise<boolean> {
    const keep = this.keep as CopyKeep
    const path = this.linesPath(meta.machine, keep)
    const settledPath = this.settledPath(meta.machine, keep)
    const count = held.kept.length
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
      }
      if (anew || now.size > 2 * Math.max(now.packed, PACKED_FLOOR)) {
        const settled = keep.settles
          ? await this.settle(held, path, settledPath, writing, anew)
          : null
        const size = settled ?? (anew ? null : await repacked(path, writing, null))
        if (size !== null) now = { packed: size, size }
      }
      this.packs.set(meta.machine, now)
      this.linesKept.set(meta.machine, held.kept.length)
      return true
    } catch (err) {
      records.again()
      const left = await Promise.all(
        [path, writing, records.path, settledPath, `${writing}.settled`].map((one) =>
          rm(one, { force: true }),
        ),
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

  /**
   * The lines of tasks removed there (`settledTasks`) let go of from those
   * kept as they are — written whole again without them — and kept settled in
   * a file beside them (`settledLine`), with where the last of them ended in
   * the copy, so a start reads on from past it. The kept lines first: settled
   * lines that are still among them would be read twice, where kept lines
   * fewer than where they are is a start read whole. How long the file of kept
   * lines is now, or null where nothing was settled; settled lines from before
   * are let go of where they were kept anew.
   */
  private async settle(
    held: Held,
    path: string,
    settledPath: string,
    writing: string,
    anew: boolean,
  ): Promise<number | null> {
    const gone = settledTasks(held.events)
    const drop = held.kept.map((one) => one.task !== null && gone.has(one.task))
    if (!drop.includes(true)) {
      if (anew) await rm(settledPath, { force: true })
      return null
    }
    const left = { kept: [] as FleetEvent[], offs: [] as number[], lens: [] as number[] }
    const fresh: FleetEvent[] = []
    let through = held.through
    for (let n = 0; n < drop.length; n++) {
      const one = held.kept[n] as FleetEvent
      const off = held.offs[n] as number
      const len = held.lens[n] as number
      if (drop[n]) {
        const kept = settledLine(one)
        if (kept !== null) fresh.push(kept)
        through = Math.max(through, off + len + 1)
      } else {
        left.kept.push(one)
        left.offs.push(off)
        left.lens.push(len)
      }
    }
    const settled = bySeq(held.settled, fresh)
    if (settled === null) throw new Error('a line of a task removed there was settled twice')
    const size = await without(path, writing, drop)
    const lines = [JSON.stringify({ through }), ...settled.map((one) => JSON.stringify(one))]
    await writeFile(`${writing}.settled`, await gzipped(`${lines.join('\n')}\n`), { mode: 0o600 })
    await rename(`${writing}.settled`, settledPath)
    Object.assign(held, left, { settled, through })
    return size
  }

  /**
   * The lines settled of a copy, each of a kind a settled task keeps and this
   * reader keeps, in order, and where the last of them ended in the copy; none
   * where none were; why not, where they are not that.
   */
  private async settledLines(meta: {
    machine: string
    name: string
  }): Promise<{ events: FleetEvent[]; through: number } | string> {
    const keep = this.keep as CopyKeep
    const none = { events: [], through: 0 }
    if (!keep.settles) return none
    const bytes = await readFile(this.settledPath(meta.machine, keep)).catch(ifMissing(null))
    if (bytes === null) return none
    const text = await gunzipped(bytes).then(
      (out) => out.toString('utf8'),
      // Cut short, as a start that ended while it wrote them would leave them: said, with why.
      (err: unknown) =>
        new Error(`not all there: ${err instanceof Error ? err.message : String(err)}`),
    )
    if (text instanceof Error) return `what was settled of its lines is ${text.message}`
    if (!text.endsWith('\n')) return 'what was settled of its lines is not all there'
    const [head, ...rest] = text.slice(0, -1).split('\n')
    const through = (parsedJson(head ?? '') as { through?: unknown } | null)?.through
    if (typeof through !== 'number' || !Number.isSafeInteger(through) || through < 0) {
      return 'what was settled of its lines does not say where they end'
    }
    const events: FleetEvent[] = []
    let seq = 0
    for (const line of rest) {
      const event = parsed(line)
      const type = event === null ? '' : typeNow(event.type)
      if (
        event === null ||
        typeof event.seq !== 'number' ||
        event.seq <= seq ||
        !Object.hasOwn(SETTLED_KEEPS, type) ||
        !this.keeps(type)
      ) {
        return 'what was settled of its lines is not lines of the kinds it keeps'
      }
      seq = event.seq
      events.push({ ...event, machine: meta.name })
    }
    return { events, through }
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
    const settled = await this.settledLines(meta).catch(
      (err: unknown) => `what was settled of its lines could not be read: ${String(err)}`,
    )
    if (typeof settled === 'string') return this.doubted(records, meta, settled)
    if (settled.through > found.size) {
      return this.doubted(records, meta, 'it is shorter than when it was last read')
    }
    const all = bySeq(settled.events, events.events)
    if (all === null) {
      return this.doubted(records, meta, 'what was settled of its lines is kept as it is too')
    }
    this.linesKept.set(meta.machine, count)
    this.packs.set(meta.machine, { packed: events.size, size: events.size })
    const lastAt = Date.parse(all.at(-1)?.ts ?? '')
    // Read on from the last line kept or settled: whatever the copy grew by since is read next.
    const at = Math.max(end, settled.through)
    return {
      machine: meta.machine,
      name: meta.name,
      epoch: meta.epoch.id,
      stamp: '',
      events: all,
      lastAt: Number.isFinite(lastAt) ? lastAt : null,
      at,
      tail: await tailOf(handle, at),
      kept: events.events,
      offs,
      lens,
      settled: settled.events,
      through: settled.through,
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

/**
 * The kept lines at `path` but those `drop` says, compressed whole again and
 * put in its place. How long the file is now. Throws where it holds another
 * number of lines than `drop` is long.
 */
async function without(path: string, writing: string, drop: readonly boolean[]): Promise<number> {
  let n = 0
  await pipeline(
    createReadStream(path),
    createGunzip(),
    async function* (source: AsyncIterable<Buffer>) {
      // The pieces of a line not ended by the last piece read.
      let parts: Buffer[] = []
      for await (const chunk of source) {
        let begins = 0
        for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, begins)) {
          if (drop[n] === false) yield Buffer.concat([...parts, chunk.subarray(begins, end + 1)])
          parts = []
          n++
          begins = end + 1
        }
        if (begins < chunk.length) parts.push(Buffer.from(chunk.subarray(begins)))
      }
      if (parts.length > 0) n++
    },
    createGzip(),
    createWriteStream(writing, { mode: 0o600 }),
  )
  if (n !== drop.length) {
    await rm(writing, { force: true })
    throw new Error(`the file of its kept lines holds ${n} of them, not ${drop.length}`)
  }
  const { size } = await stat(writing)
  await rename(writing, path)
  return size
}

/**
 * Two lists of lines, each oldest first, as one by `seq`; null where a line
 * of one is a line of the other.
 */
function bySeq(a: readonly FleetEvent[], b: readonly FleetEvent[]): FleetEvent[] | null {
  if (a.length === 0) return [...b]
  if (b.length === 0) return [...a]
  const out: FleetEvent[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    const x = a[i]
    const y = b[j]
    if (x !== undefined && y !== undefined && x.seq === y.seq) return null
    if (y === undefined || (x !== undefined && x.seq < y.seq)) {
      out.push(x as FleetEvent)
      i++
    } else {
      out.push(y)
      j++
    }
  }
  return out
}

/** A line's event, or null for a line that will not parse, which is skipped. */
function parsed(line: string): TadeEvent | null {
  const one = parsedJson(line)
  return one === null ? null : (one as TadeEvent)
}

/** A line's value, or null for one that will not parse. */
function parsedJson(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

/**
 * The lines of tasks removed there settled (`settledTasks`, `settledLine`),
 * and every line of the rest: what a briefing says of a machine. Of fifteen
 * thousand tasks a busy one's journal names, a hundred are still there, and
 * everything a briefing *lists* is about those — but its queued work waits on
 * the others too (`queuedThere`, `followWait`), and a wait on a task removed
 * there is a wait no more only while its `task_removed` is still read.
 */
export function linesSettled(events: readonly FleetEvent[]): FleetEvent[] {
  const gone = settledTasks(events)
  const out: FleetEvent[] = []
  for (const event of events) {
    const kept = event.task !== null && gone.has(event.task) ? settledLine(event) : event
    if (kept !== null) out.push(kept)
  }
  return out
}

const readers = new Map<string, CopyLines>()

/** The one reader of a home's copies in this process, for the kinds in `SHARED`. */
export function copyLines(home: string, warn?: (text: string) => void): CopyLines {
  let one = readers.get(home)
  if (!one) {
    one = new CopyLines(home, (type) => SHARED.has(type), {
      name: 'shared',
      // What a settled task keeps is part of what is kept: kept by another, a start reads the copy whole.
      of: `${[...SHARED].sort().join(' ')} settled ${JSON.stringify(SETTLED_KEEPS)}`,
      settles: true,
    })
    readers.set(home, one)
  }
  if (warn !== undefined) one.warn = warn
  return one
}
