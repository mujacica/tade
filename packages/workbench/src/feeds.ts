import { createReadStream, type Stats } from 'node:fs'
import {
  appendFile,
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
import { createInterface } from 'node:readline'
import {
  CHAIN_HASH,
  CHAIN_START,
  chainNext,
  type Epoch,
  type EventFilter,
  FEED_TYPES,
  type FeedSummary,
  type FleetEvent,
  feedDir,
  isEpoch,
  laterEpoch,
  MACHINE_ID,
  matchesFilter,
  PeerRoom,
  printable,
  type SyncState,
  type SyncSummary,
  type TadeEvent,
  travels,
  typeNames,
  typeNow,
} from '@tade/core'
import { linesFrom } from '@tade/core/file-lines'
import { type Answer, LinkError, SIGNED_OUT } from '@tade/remotes-core'
import { foldCopy } from './compact.ts'
import { copiesReadDir, KeptRecords } from './copy-read.ts'
import { ifMissing } from './machine-file.ts'

// Every machine's journal on every machine of the person's (`@tade/core`'s
// `feeds.ts` holds the rules): this machine's own served from its
// `events.jsonl`, and a copy of each other machine's kept under
// `<home>/machines/<id>/`, each with the hash chain over its lines.
//
// **One exchange, both ways, asked by the machine that holds the link**, as
// notes are (`notes-shared.ts`): the window that dials gives what the far side
// lacks and takes what it lacks, over the far side's own door (`POST
// /api/feeds/share`). It opens with each side's summary — per feed, `(epoch,
// seq, h)` — and where those agree, which is nearly always, that one request
// is all of it. Otherwise rounds follow: lines after the other's cursor, as
// many as fit a request (`GIVE_BYTES`, the far side reads 64 KB) or an answer
// (`ANSWER_BYTES`), and a line too long for one request given in pieces.
//
// **Relaying is what the exchange does anyway.** Every copy held here is
// offered as well as this machine's own journal, so a laptop that dials the
// hub takes the other laptop's journal from the hub's copy, and lines are
// verified by the chain whoever handed them over. Only the origin is believed
// over a copy that disagrees: two relays that hold different histories of a
// third machine both keep their own and say so, and the origin's own word, the
// next time it is heard, settles which goes on.
//
// **Nothing is thrown away.** A copy that stops agreeing — a new epoch, or the
// same numbers with another history — is set aside whole beside the new one,
// `<id>.<epoch>.jsonl`, and said (`feed_forked`).
//
// **Except a fold, which a copy follows.** A journal that folds its usage and
// empty schedule runs (`compact.ts`) begins a new epoch, and a copy of the old
// one folds itself by the same rule (`foldCopy`) into `events.jsonl.folding`
// and offers where that ends, `(seq, h)`, as its cursor in the new life: asked
// for as the lines after it, or answered as where it stands when the new life
// is given from the start. Whoever holds the new life checks the cursor
// against its own chain, as it checks every cursor, and where the two agree
// the folded copy is the copy — every line it held is in the new life, folded
// — and the exchange goes on from there instead of from line one. Where they
// do not (a restore, a copy a day behind, another version's rule), the copy is
// set aside and the new life fetched whole, as for any other epoch. Nothing
// new goes over the wire, so a machine on an older Tade does exactly that.

/** What one request may give, in bytes of lines: the far side reads no more than 64 KB of body. */
export const GIVE_BYTES = 48 * 1024

/** What one answer gives, in bytes of lines, before it leaves the rest for the next round. */
export const ANSWER_BYTES = 1024 * 1024

/** The longest line a feed may carry: a line longer than this stops that feed here, and is said. */
export const LINE_MOST = 4 * 1024 * 1024

/** The most rounds one exchange takes before it leaves the rest for the next. */
const ROUNDS_MOST = 64

/** How long a line given in pieces waits for its next piece before it is let go. */
const PIECE_WAITS_MS = 5 * 60_000

/** Who a machine is, as an exchange names it. */
export interface MachineNamed {
  id: string
  /** What it calls itself (`machineLabel`). */
  name: string
}

// ── One file of lines, and the chain over them ────────────────────────────────

/**
 * A mark is kept every this many lines held, or this many bytes of the file,
 * whichever comes first: where the reader stood at a line's end. Any line held
 * is found, and its chain made again, by reading on from the mark before it,
 * so a reader holds a mark per stretch rather than a hash per line. A copy of
 * 977,000 lines (361 MB) kept 52 bytes a line, 51 MB read and held at every
 * start; at about 44 lines a mark it is some 22,000 marks, 1.2 MB.
 */
const MARK_LINES = 64
const MARK_BYTES = 16 * 1024

/** What is kept of each mark past a restart: its place, the last number held, how many were and the chain. */
const MARK_RECORD = 8 + 8 + 8 + 32

/** How many stretches picked across what was kept are read again to see it holds, beside the last one. */
const SAMPLED = 2

/**
 * The start of a journal line as `EventLog` writes it, which is enough to know
 * its number and kind without parsing the rest — a journal of a quarter of a
 * million lines is read through once when a window opens, and on the thread
 * that draws.
 */
const LINE_HEAD = /^\{"seq":(\d+),"ts":"(?:[^"\\]|\\.)*","type":"([a-z_]+)"/

/** A line's number and kind, or null for a line that is not one. */
export function headOf(line: string): { seq: number; type: string } | null {
  const found = LINE_HEAD.exec(line)
  if (found !== null) return { seq: Number(found[1]), type: found[2] ?? '' }
  try {
    const parsed = JSON.parse(line) as Partial<TadeEvent>
    if (typeof parsed.seq !== 'number' || !Number.isSafeInteger(parsed.seq)) return null
    if (typeof parsed.type !== 'string') return null
    return { seq: parsed.seq, type: parsed.type }
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

/** Where a reader of a file stands at the end of a line: its place, the last number held, how many were and the chain at it. */
interface Stand {
  off: number
  seq: number
  n: number
  h: string
}

/** Where every reader begins. */
const BEGIN: Stand = { off: 0, seq: 0, n: 0, h: CHAIN_START }

/** One line held, read again from the file: its text, length in bytes, number and chain. */
interface Held {
  line: string
  len: number
  seq: number
  h: string
}

/**
 * One file of journal lines, and the chain over the ones that travel: this
 * machine's own `events.jsonl`, whose other lines are passed over, or a copy,
 * every line of which travels. What is held is where the reader stood at a
 * mark now and then (`MARK_LINES`, `MARK_BYTES`) and where it stands now —
 * never a line, nor a line's chain, both of which are read again from the
 * file on from the mark before them when they are asked for.
 */
export class FeedFile {
  readonly path: string
  private readonly all: boolean
  /** Where the reader stood at each mark, in order of place. */
  private marks: Stand[] = []
  /** Where it stands at the end of what was read. */
  private at: Stand = BEGIN
  /** The stretch last read again, for the next ask: an exchange asks about lines one after another. */
  private stretch: { from: number; to: number; lines: Held[] } | null = null
  private reading: Promise<void> | null = null
  /**
   * Reads and appends, one at a time: a read begun while lines are being
   * appended takes them, and the append would then count them again.
   */
  private turn: Promise<void> = Promise.resolve()
  /** What was read of it, kept past a restart (`copy-read.ts`): null for none. */
  private readonly kept: KeptRecords | null
  private takenUp = false
  /** The file's device and inode as it was last looked at, which what is kept is of. */
  private file: { dev: number; ino: number } | null = null

  constructor(path: string, all: boolean, kept: KeptRecords | null = null) {
    this.path = path
    this.all = all
    this.kept = kept
  }

  /** The highest number held, nought for none. */
  get seq(): number {
    return this.at.seq
  }

  /** How many lines are held. */
  get n(): number {
    return this.at.n
  }

  /** The chain at the last line held. */
  get chain(): string {
    return this.at.h
  }

  /** The chain at line `seq`, or null where no line held is that number. Nought is where every chain begins. */
  async hAt(seq: number): Promise<string | null> {
    if (seq === 0) return CHAIN_START
    if (seq === this.at.seq) return this.at.h
    if (seq > this.at.seq || seq < 0) return null
    const i = this.stretchHolding(seq)
    const mark = this.marks[i]
    if (mark !== undefined && mark.seq === seq) return mark.h
    const lines = await this.stretchOf(i)
    return lines.find((one) => one.seq === seq)?.h ?? null
  }

  /** The stretch a line of number `seq` is held in, if anywhere: the first mark at or past it, or the last stretch. */
  private stretchHolding(seq: number): number {
    let lo = 0
    let hi = this.marks.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if ((this.marks[mid]?.seq ?? 0) < seq) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /** The lines held in stretch `i`: after mark `i - 1`, up to mark `i` or what was read. */
  private async stretchOf(i: number): Promise<Held[]> {
    const from = this.marks[i - 1] ?? BEGIN
    const to = this.marks[i]?.off ?? this.at.off
    if (to <= from.off) return []
    const was = this.stretch
    if (was !== null && was.from === from.off && was.to === to) return was.lines
    const { lines } = await this.readOn(from, to)
    this.stretch = { from: from.off, to, lines }
    return lines
  }

  /** The file read on from `from` up to `to`, held as a read holds it: the lines held, and where it stands after. */
  private async readOn(from: Stand, to: number): Promise<{ lines: Held[]; stand: Stand }> {
    const lines: Held[] = []
    let stand = from
    const handle = await open(this.path, 'r')
    try {
      await linesFrom(handle, from.off, to, (line, off, len) => {
        const next = this.step(stand, line, off, len)
        if (next.n > stand.n) lines.push({ line, len, seq: next.seq, h: next.h })
        stand = next
      })
      return { lines, stand }
    } finally {
      await handle.close()
    }
  }

  /** Where a reader standing at `stand` stands after one whole line: past it, and on it where it is held. */
  private step(stand: Stand, line: string, off: number, len: number): Stand {
    const end = off + len + 1
    const head = line.trim() === '' ? null : headOf(line)
    if (head === null || head.seq <= stand.seq || (!this.all && !travels(head.type))) {
      return { ...stand, off: end }
    }
    return { off: end, seq: head.seq, n: stand.n + 1, h: chainNext(stand.h, line) }
  }

  /** Where it stands now, made a mark where enough was read since the last. */
  private markIfDue(): void {
    const last = this.marks.at(-1) ?? BEGIN
    if (this.at.n - last.n >= MARK_LINES || this.at.off - last.off >= MARK_BYTES) {
      this.marks.push(this.at)
    }
  }

  /**
   * Read what was written since the last read: a `stat` where nothing was. A
   * file shorter than what was read was rewritten, and is read again from the
   * start. One read at a time; a second caller waits for the first, and a
   * read waits for an append under way (`turn`).
   */
  catchUp(): Promise<void> {
    if (this.reading === null) {
      this.reading = this.inTurn(() => this.read()).finally(() => {
        this.reading = null
      })
    }
    return this.reading
  }

  /** `fn` run when what was asked of the file before it is done. */
  private inTurn(fn: () => Promise<void>): Promise<void> {
    const run = this.turn.then(fn)
    this.turn = run.catch(() => {})
    return run
  }

  private async read(): Promise<void> {
    const found = await stat(this.path).catch(ifMissing(null))
    const size = found?.size ?? 0
    if (found !== null) {
      this.file = { dev: found.dev, ino: found.ino }
      if (!this.takenUp && this.kept !== null) {
        this.takenUp = true
        await this.takeUp(this.kept, found)
      }
    }
    if (size < this.at.off) this.reset()
    if (size === this.at.off) return
    const handle = await open(this.path, 'r').catch(ifMissing(null))
    if (handle === null) return
    try {
      // A line still waiting for its newline is read again next time.
      await linesFrom(handle, this.at.off, size, (line, off, len) => {
        this.at = this.step(this.at, line, off, len)
        this.markIfDue()
      })
    } finally {
      await handle.close()
    }
    await this.keepNow()
  }

  // ── What was read, kept past a restart ────────────────────────────────────

  /**
   * Taken up from what was kept of reading it before, where that holds: the
   * stretch to its last mark and some picked across it read again, and the
   * file read on from that mark. Where it does not, it is read whole, and
   * that is said.
   */
  private async takeUp(kept: KeptRecords, found: Stats): Promise<void> {
    if (this.at.off > 0) return
    const records = await kept.load(found)
    if ('why' in records) {
      if (records.doubted) kept.doubt(`${this.path} is read whole: ${records.why}`)
      return
    }
    const count = records.length / MARK_RECORD
    if (count === 0) return
    const marks: Stand[] = new Array(count)
    let was = BEGIN
    for (let i = 0, at = 0; i < count; i++, at += MARK_RECORD) {
      const mark: Stand = {
        off: records.readDoubleLE(at),
        seq: records.readDoubleLE(at + 8),
        n: records.readDoubleLE(at + 16),
        h: records.toString('hex', at + 24, at + MARK_RECORD),
      }
      // In order, each past the one before: anything else was not kept by reading it.
      const whole = [mark.off, mark.seq, mark.n].every(Number.isSafeInteger)
      if (!whole || mark.off <= was.off || mark.seq < was.seq || mark.n < was.n) {
        kept.doubt(`${this.path} is read whole: what was kept of it is out of order`)
        return
      }
      marks[i] = mark
      was = mark
    }
    if (was.off > found.size) {
      kept.doubt(`${this.path} is read whole: it is shorter than when it was last read`)
      return
    }
    const why = await this.holds(marks).catch(
      (err: unknown) => `it could not be read again where it was kept: ${String(err)}`,
    )
    if (why !== null) {
      kept.doubt(`${this.path} is read whole: ${why}`)
      return
    }
    this.marks = marks
    this.at = was
    this.stretch = null
  }

  /** Why what was kept does not hold, or null where the stretches to its last mark and some across it read as kept. */
  private async holds(marks: Stand[]): Promise<string | null> {
    const picked = new Set([marks.length - 1])
    for (let n = 0; n < SAMPLED; n++) picked.add(Math.floor(Math.random() * marks.length))
    for (const i of picked) {
      const mark = marks[i] as Stand
      const { stand } = await this.readOn(marks[i - 1] ?? BEGIN, mark.off)
      if (stand.off !== mark.off) return 'it was rewritten since it was read'
      if (stand.seq !== mark.seq || stand.n !== mark.n || stand.h !== mark.h) {
        return 'what was kept of reading it does not agree with it any more'
      }
    }
    return null
  }

  /** What is held now, kept: the marks made since the last, appended. */
  private keepNow(): Promise<void> {
    if (this.kept === null || this.file === null) return Promise.resolve()
    return this.kept.keep(
      this.file,
      () => this.marks.length,
      (n, out, at) => {
        const mark = this.marks[n] ?? BEGIN
        out.writeDoubleLE(mark.off, at)
        out.writeDoubleLE(mark.seq, at + 8)
        out.writeDoubleLE(mark.n, at + 16)
        out.write(mark.h, at + 24, 32, 'hex')
      },
    )
  }

  private reset(): void {
    this.kept?.again()
    this.marks = []
    this.at = BEGIN
    this.stretch = null
  }

  /** The file put back by the one at `from` (a copy that followed a fold), and read again from the start. */
  replaced(from: string): Promise<void> {
    return this.inTurn(async () => {
      await rename(from, this.path)
      this.takenUp = true
      this.reset()
      await this.read()
    })
  }

  /**
   * The lines after `seq`, as many as fit `bytes` and always the first, read
   * back from the file exactly as they were written — and whether more follow.
   */
  async linesAfter(seq: number, bytes: number): Promise<{ lines: string[]; more: boolean }> {
    const lines: string[] = []
    if (seq >= this.at.seq) return { lines, more: false }
    let used = 0
    for (let i = this.stretchHolding(seq + 1); i <= this.marks.length; i++) {
      for (const one of await this.stretchOf(i)) {
        if (one.seq <= seq) continue
        if (lines.length > 0 && used + one.len > bytes) return { lines, more: true }
        used += one.len
        lines.push(one.line)
      }
    }
    return { lines, more: false }
  }

  /** Lines verified elsewhere, appended to this copy: each with its number and its chain. */
  append(lines: readonly { line: string; seq: number; h: string }[]): Promise<void> {
    if (lines.length === 0) return Promise.resolve()
    return this.inTurn(() => this.appendNow(lines))
  }

  private async appendNow(
    lines: readonly { line: string; seq: number; h: string }[],
  ): Promise<void> {
    await this.read()
    const text = `${lines.map((one) => one.line).join('\n')}\n`
    await appendFile(this.path, text, { mode: 0o600 })
    for (const one of lines) {
      const end = this.at.off + Buffer.byteLength(one.line) + 1
      this.at = { off: end, seq: one.seq, n: this.at.n + 1, h: one.h }
      this.markIfDue()
    }
    await this.keepNow()
  }
}

// ── A copy of another machine's journal ──────────────────────────────────────

/** What `feed.json` says of a copy. */
export interface CopyMeta {
  machine: string
  name: string
  epoch: Epoch
  /** Each copy set aside, oldest first: where it is kept, and why. */
  forks: { epoch: string; kept: string; why: 'chain' | 'epoch'; at: string }[]
}

interface Copy {
  meta: CopyMeta
  file: FeedFile
}

/** A copy set aside, for the line that says so. */
export interface Forked {
  machine: string
  name: string
  epoch: string
  /** Where the old copy is kept, or null where the copy here was kept and the other history refused. */
  kept: string | null
  why: 'chain' | 'epoch'
  /** Who handed the other history. */
  from: string
}

export async function readMeta(dir: string): Promise<CopyMeta | null> {
  const parsed = jsonOf<Partial<CopyMeta>>(
    await readFile(join(dir, 'feed.json'), 'utf8').catch(ifMissing(null)),
  )
  if (parsed === null || typeof parsed.machine !== 'string' || !MACHINE_ID.test(parsed.machine)) {
    return null
  }
  if (typeof parsed.name !== 'string' || !isEpoch(parsed.epoch)) return null
  return {
    machine: parsed.machine,
    name: printable(parsed.name).slice(0, 60),
    epoch: parsed.epoch,
    forks: Array.isArray(parsed.forks) ? parsed.forks : [],
  }
}

/** A file's JSON, or null for none or for text that is not JSON — which a copy can be, edited by hand. */
function jsonOf<T>(text: string | null): T | null {
  if (text === null) return null
  try {
    return JSON.parse(text) as T
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

async function writeMeta(dir: string, meta: CopyMeta): Promise<void> {
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, `feed.json.${process.pid}.writing`)
  await writeFile(tmp, `${JSON.stringify(meta, null, 2)}\n`)
  await rename(tmp, join(dir, 'feed.json'))
}

// ── What travels ────────────────────────────────────────────────────────────

/**
 * Lines of one feed, given: after which number of which life, with the chain
 * there, and either whole lines or one piece of a line too long for a request.
 */
export interface Given {
  machine: string
  name: string
  epoch: Epoch
  after: number
  h: string
  lines: string[]
  /** A piece of the line after these, from character `from`: `done` is its last piece. */
  piece?: { text: string; from: number; done: boolean }
  /** On an answer: more lines follow these. */
  more?: boolean
}

/** Lines of one feed asked for: after which number of which life, with the chain there. */
export interface Want {
  machine: string
  epoch: Epoch
  after: number
  h: string
}

/** What one request asks. `have` opens an exchange or closes it. */
export interface FeedsAsk {
  from: MachineNamed
  have?: FeedSummary[]
  /** Beside `have`: the notes' sum and the kept settings, for the state hash. */
  sync?: Omit<SyncSummary, 'feeds'>
  /** The last request of an exchange: the far side writes down where the two stand. */
  close?: boolean
  /**
   * Beside `close`: what the asker calls the far side (`remotes.<name>` there),
   * kept with where the two stand — how a wait written there names it.
   */
  calls?: string
  give: Given[]
  want: Want[]
}

/** What became of one feed given. */
export interface Took {
  machine: string
  /** Lines taken. */
  lines: number
  /** Where the copy there stands now, where it took or held any. */
  seq?: number
  h?: string
  /** Not taken, and why: `from the start` asks for the feed again from line one. */
  refused?: string
  /** A piece of a line held there, waiting for the rest. */
  pieces?: number
}

/** What the far side answers each request. */
export interface FeedsAnswer {
  machine: MachineNamed
  have?: FeedSummary[]
  sync?: Omit<SyncSummary, 'feeds'>
  lines: Given[]
  took: Took[]
  /** Where the two stand, as the far side wrote it down, on a closing request. */
  state?: SyncState
}

/** What a new copy costs before its first line, as `PeerRoom` counts it: its folder's `feed.json`. */
const COPY_BYTES = 1024

/**
 * A copy folded here as its origin folded its own, for that origin's new life:
 * where it ends once it is folded (`ready`), false where it could not be, and
 * whether its end was offered as the cursor in the new life yet — once is all
 * it gets, because whoever answered from the start after that does not hold
 * it.
 */
interface Following {
  epoch: string
  ready: { path: string; seq: number; h: string } | false | null
  folding: Promise<void>
  offered: boolean
}

/** Beside a copy, while it is folded to follow its origin. */
const FOLDING = 'events.jsonl.folding'

/**
 * How far lines given from the start chain, up to number `most`: the last
 * number reached and the chain there — the same walk `take` makes, stopped
 * where a line is not one or does not go on.
 */
function reachOf(lines: readonly string[], most: number): { seq: number; h: string } {
  let at = { seq: 0, h: CHAIN_START }
  for (const text of lines) {
    const head = headOf(text)
    if (head === null || head.seq <= at.seq || head.seq > most || !travels(head.type)) break
    at = { seq: head.seq, h: chainNext(at.h, text) }
  }
  return at
}

/** A refusal that means: give it again from line one. */
const FROM_START = 'from the start'

// ── The store ──────────────────────────────────────────────────────────────

/** Every feed this home holds: its own journal's, and a copy of each other machine's. */
export class Feeds {
  readonly home: string
  readonly me: MachineNamed & { epoch: Epoch }
  readonly own: FeedFile
  private readonly copies = new Map<string, Copy>()
  /** Lines given in pieces, waiting for the rest, by who gave them and where. */
  private readonly pieces = new Map<string, { text: string; at: number }>()
  private queue: Promise<unknown> = Promise.resolve()
  /**
   * How much more of what other machines give fits on this disk, all of it
   * together (`@tade/core`'s `peer-disk.ts`): copies set aside by forks, and
   * machines nobody here has heard of, count as much as any.
   */
  private readonly room: PeerRoom
  /** Where what was read of a copy could not be kept, or did not hold. */
  private readonly warn: ((text: string) => void) | undefined
  /** Copies being folded to follow their origin's new life, by machine (`Following`). */
  private readonly follows = new Map<string, Following>()

  private constructor(
    home: string,
    me: MachineNamed & { epoch: Epoch },
    room: PeerRoom,
    warn: ((text: string) => void) | undefined,
  ) {
    this.home = home
    this.me = me
    // Its chain is over the lines that travel, so what is kept of it is for those names.
    const kept = new KeptRecords(
      join(copiesReadDir(home), 'own.chain'),
      MARK_RECORD,
      `own chain\n${typeNames(FEED_TYPES).sort().join('\n')}`,
      warn,
      { renewed: true },
    )
    this.own = new FeedFile(join(home, 'events.jsonl'), false, kept)
    this.room = room
    this.warn = warn
  }

  /**
   * Every feed under a home, read; this machine's own journal too. Each is
   * read from where the last start left it, where what was kept of that
   * holds (`copy-read.ts`).
   */
  static async open(
    home: string,
    me: MachineNamed & { epoch: Epoch },
    opts: { room?: PeerRoom; warn?: (text: string) => void } = {},
  ): Promise<Feeds> {
    const feeds = new Feeds(home, me, opts.room ?? new PeerRoom(home), opts.warn)
    const entries = await readdir(join(home, 'machines'), { withFileTypes: true }).catch(
      ifMissing([]),
    )
    for (const entry of entries) {
      if (!entry.isDirectory() || !MACHINE_ID.test(entry.name) || entry.name === me.id) continue
      const dir = join(home, 'machines', entry.name)
      const meta = await readMeta(dir)
      if (meta === null || meta.machine !== entry.name) continue
      // A copy folded by a window that closed before it was offered: folded again when wanted.
      await rm(join(dir, FOLDING), { force: true })
      const file = feeds.copyFile(meta.machine)
      await file.catchUp()
      feeds.copies.set(meta.machine, { meta, file })
    }
    await feeds.own.catchUp()
    return feeds
  }

  /** The copy of one machine's journal, with what was read of it kept past a restart. */
  private copyFile(machine: string): FeedFile {
    const kept = new KeptRecords(
      join(copiesReadDir(this.home), `${machine}.chain`),
      MARK_RECORD,
      'chain',
      this.warn,
    )
    return new FeedFile(join(feedDir(this.home, machine), 'events.jsonl'), true, kept)
  }

  /** One thing at a time changes a copy, so two exchanges never append to one file at once. */
  private alone<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn)
    this.queue = run.catch(() => {})
    return run
  }

  /** Each feed held, summarised: this machine's own read up to now. */
  async summaries(): Promise<FeedSummary[]> {
    await this.own.catchUp()
    const own: FeedSummary = {
      machine: this.me.id,
      name: this.me.name,
      epoch: this.me.epoch,
      seq: this.own.seq,
      n: this.own.n,
      h: this.own.chain,
    }
    return [
      own,
      ...[...this.copies.values()].map((one) => ({
        machine: one.meta.machine,
        name: one.meta.name,
        epoch: one.meta.epoch,
        seq: one.file.seq,
        n: one.file.n,
        h: one.file.chain,
      })),
    ]
  }

  /** The chain at one number of one feed held here, or null. */
  hAt(machine: string, seq: number): Promise<string | null> {
    return this.feedOf(machine)?.file.hAt(seq) ?? Promise.resolve(null)
  }

  /** How far the copy held here of another machine's feed goes, or null for none held. */
  standOf(machine: string): { epoch: Epoch; seq: number; h: string } | null {
    const copy = this.copies.get(machine)
    return copy === undefined
      ? null
      : { epoch: copy.meta.epoch, seq: copy.file.seq, h: copy.file.chain }
  }

  /** The life of one feed held here, or null for one this home has none of. */
  epochOf(machine: string): Epoch | null {
    return this.feedOf(machine)?.epoch ?? null
  }

  /** The feed of one machine as held here, or null for one this home has none of. */
  private feedOf(machine: string): { file: FeedFile; epoch: Epoch; name: string } | null {
    if (machine === this.me.id) return { file: this.own, epoch: this.me.epoch, name: this.me.name }
    const copy = this.copies.get(machine)
    return copy === undefined
      ? null
      : { file: copy.file, epoch: copy.meta.epoch, name: copy.meta.name }
  }

  /**
   * What was asked for, given: the lines after the asker's cursor where the
   * chain there is this one's, and from the start where it is not — the
   * asker's own take then finds the fork. Null for a feed held nowhere here.
   */
  async give(want: Want, bytes: number): Promise<Given | null> {
    const feed = this.feedOf(want.machine)
    if (feed === null) return null
    await feed.file.catchUp()
    const same = want.epoch.id === feed.epoch.id
    const after = same && (await feed.file.hAt(want.after)) === want.h ? want.after : 0
    const { lines, more } = await feed.file.linesAfter(after, bytes)
    return {
      machine: want.machine,
      name: feed.name,
      epoch: feed.epoch,
      after,
      h: after === 0 ? CHAIN_START : want.h,
      lines,
      ...(more ? { more } : {}),
    }
  }

  /**
   * Lines of another machine's journal, handed over by `giver`, taken into the
   * copy here where they go on from it: each checked to be a line of a kind
   * that travels, numbered after the last, and chained onto the copy. Two
   * histories of one machine are a fork, kept and said (`Forked`).
   */
  take(
    given: Given,
    giver: MachineNamed,
    now: number,
  ): Promise<{ took: Took; forked: Forked | null }> {
    return this.alone(() => this.takeNow(given, giver, now))
  }

  private async takeNow(
    given: Given,
    giver: MachineNamed,
    now: number,
  ): Promise<{ took: Took; forked: Forked | null }> {
    const no = (refused: string): { took: Took; forked: Forked | null } => ({
      took: { machine: given.machine, lines: 0, refused },
      forked: null,
    })
    if (given.machine === this.me.id) return no('this machine’s own journal is its own')
    if (!MACHINE_ID.test(given.machine) || !isEpoch(given.epoch) || !CHAIN_HASH.test(given.h)) {
      return no('not a feed')
    }
    const origin = giver.id === given.machine
    let copy = this.copies.get(given.machine)
    let forked: Forked | null = null
    if (copy !== undefined && laterEpoch(given.epoch, copy.meta.epoch) < 0) {
      return no(`an earlier life of ${copy.meta.name}’s journal than the one held here`)
    }
    if (copy !== undefined && laterEpoch(given.epoch, copy.meta.epoch) > 0) {
      const step = await this.follow(copy, given)
      if ('took' in step) return { took: step.took, forked: null }
      if (step.copy !== null) copy = step.copy
    }
    if (copy === undefined || laterEpoch(given.epoch, copy.meta.epoch) > 0) {
      if (given.after !== 0) return no(FROM_START)
      // A new copy is a folder and its `feed.json` before any line: a machine
      // id made up per beat would be a folder per beat, so it asks for room too.
      if (!(await this.room.fits(COPY_BYTES, now))) return no(this.room.says())
      if (copy !== undefined) {
        await this.unfollow(copy.meta.machine)
        forked = await this.setAside(copy, 'epoch', giver, now)
      }
      copy = await this.begin(given, copy?.meta.forks ?? [])
    } else if (given.after <= copy.file.seq && (await copy.file.hAt(given.after)) !== given.h) {
      // The giver's history at its cursor is not this copy's.
      if (!origin) return this.refusedFork(copy, given, giver)
      if (given.after !== 0) return no(FROM_START)
      forked = await this.setAside(copy, 'chain', giver, now)
      copy = await this.begin(given, copy.meta.forks)
    } else if (given.after > copy.file.seq) {
      return no(FROM_START)
    }
    if (origin && given.name !== copy.meta.name && given.name.trim() !== '') {
      copy.meta = { ...copy.meta, name: printable(given.name).slice(0, 60) }
      await writeMeta(feedDir(this.home, given.machine), copy.meta)
    }
    const whole = [...given.lines]
    let pieces: number | undefined
    if (given.piece !== undefined) {
      const done = this.piece(given, giver, copy, now)
      if (typeof done === 'string') whole.push(done)
      else if (done === null) return no(FROM_START)
      else pieces = done
    }
    // Walk the lines from the giver's cursor: those this copy already holds
    // must chain to what it holds, and the rest go on from its end.
    let h = given.h
    let last = given.after
    const fresh: { line: string; seq: number; h: string }[] = []
    for (const line of whole) {
      const head = headOf(line)
      if (head === null || head.seq <= last || !travels(head.type) || line.length > LINE_MOST) {
        break
      }
      h = chainNext(h, line)
      last = head.seq
      if (head.seq <= copy.file.seq) {
        if ((await copy.file.hAt(head.seq)) === h) continue
        if (!origin) return this.refusedFork(copy, given, giver)
        // The origin's own history differs from the copy's: the copy goes
        // aside, and what was given is taken into a new one from nothing.
        const fork = await this.setAside(copy, 'chain', giver, now)
        await this.begin(given, copy.meta.forks)
        const again = await this.takeNow(given, giver, now)
        return { took: again.took, forked: fork }
      }
      fresh.push({ line, seq: head.seq, h })
    }
    const bytes = fresh.reduce((sum, one) => sum + Buffer.byteLength(one.line) + 1, 0)
    if (bytes > 0 && !(await this.room.fits(bytes, now))) return no(this.room.says())
    await copy.file.append(fresh)
    this.room.spent(bytes)
    return {
      took: {
        machine: given.machine,
        lines: fresh.length,
        seq: copy.file.seq,
        h: copy.file.chain,
        ...(pieces === undefined ? {} : { pieces }),
      },
      forked,
    }
  }

  /**
   * One piece of a line too long for a request, held until its last: the whole
   * line where this was it, how much is held where it was not, and null where
   * the piece does not follow what is held — the giver starts the line again.
   */
  private piece(
    given: Given,
    giver: MachineNamed,
    copy: Copy,
    now: number,
  ): string | number | null {
    const piece = given.piece
    if (piece === undefined) return 0
    for (const [key, held] of this.pieces)
      if (now - held.at > PIECE_WAITS_MS) this.pieces.delete(key)
    // Where the line goes: after every whole line given with it, which the
    // giver sends none of beside a piece.
    if (given.lines.length > 0 || given.after !== copy.file.seq) return null
    const key = `${giver.id}\n${given.machine}\n${given.epoch.id}\n${given.after}`
    const held = this.pieces.get(key)?.text ?? ''
    if (piece.from !== held.length) {
      this.pieces.delete(key)
      return null
    }
    const text = held + piece.text
    if (text.length > LINE_MOST) {
      this.pieces.delete(key)
      return null
    }
    if (piece.done) {
      this.pieces.delete(key)
      return text
    }
    this.pieces.set(key, { text, at: now })
    return text.length
  }

  /**
   * A new life of a machine's journal given to a copy of the old one: the copy
   * folded to follow it (`Following`). Hands back an answer to give instead of
   * taking anything — still folding, or the folded copy's end offered as where
   * it stands — or the copy as it now is: the folded one where the giver's
   * cursor is its end, and null where it cannot follow and is set aside as for
   * any other new life.
   */
  private async follow(copy: Copy, given: Given): Promise<{ took: Took } | { copy: Copy | null }> {
    const machine = copy.meta.machine
    const one = this.follows.get(machine)
    if (one === undefined || one.epoch !== given.epoch.id) {
      // A cursor in the new life that this copy never offered is not one it holds.
      if (given.after !== 0 || copy.file.n === 0) return { copy: null }
      this.startFollowing(copy, given.epoch)
      return {
        took: {
          machine,
          lines: 0,
          refused: `${copy.meta.name}’s journal began a new life, and the copy here is being folded to follow it before it is taken`,
        },
      }
    }
    if (one.ready === null) {
      return {
        took: {
          machine,
          lines: 0,
          refused: `the copy here of ${copy.meta.name}’s journal is still being folded to follow its new life`,
        },
      }
    }
    const ready = one.ready
    if (ready !== false && given.after === ready.seq && given.h === ready.h) {
      return { copy: await this.followed(copy, ready.path, given.epoch) }
    }
    // Any other cursor is the giver's guess, given again from the start.
    if (ready !== false && given.after !== 0) return { copy: null }
    if (ready !== false) {
      // Given from the start as far as where it ends: the chain is right here.
      const reach = reachOf(given.lines, ready.seq)
      if (reach.seq === ready.seq && reach.h === ready.h) {
        return { copy: await this.followed(copy, ready.path, given.epoch) }
      }
      if (reach.seq < ready.seq && !one.offered) {
        one.offered = true
        return { took: { machine, lines: 0, seq: ready.seq, h: ready.h } }
      }
    }
    await this.unfollow(machine)
    return { copy: null }
  }

  /** Begin folding a copy to follow its origin's new life, unless it is already. Returns at once. */
  private startFollowing(copy: Copy, epoch: Epoch): Following {
    const machine = copy.meta.machine
    const was = this.follows.get(machine)
    if (was !== undefined && was.epoch === epoch.id) return was
    const path = join(feedDir(this.home, machine), FOLDING)
    const one: Following = {
      epoch: epoch.id,
      ready: null,
      folding: Promise.resolve(),
      offered: false,
    }
    one.folding = (async () => {
      await was?.folding
      const size = (await stat(copy.file.path).catch(ifMissing(null)))?.size ?? 0
      // Folding writes no more than the copy is, and that is asked for like any copy.
      if (size === 0 || !(await this.room.fits(size, Date.now()))) {
        one.ready = false
        return
      }
      const done = await foldCopy(copy.file.path, path)
      this.room.spent(done.bytes)
      const folded = new FeedFile(path, true)
      await folded.catchUp()
      one.ready = folded.n === 0 ? false : { path, seq: folded.seq, h: folded.chain }
    })().catch((err: unknown) => {
      one.ready = false
      this.warn?.(
        `the copy here of ${copy.meta.name}’s journal could not be folded to follow its new life, so it is fetched again: ${String(err)}`,
      )
    })
    this.follows.set(machine, one)
    return one
  }

  /**
   * Where a copy folded to follow its origin's new life ends, offered as the
   * cursor to ask the new life from — folded first where it is not yet — or
   * null where it cannot follow it. Once: an answer from the start after this
   * is a giver that does not hold it.
   */
  async following(machine: string, epoch: Epoch): Promise<{ seq: number; h: string } | null> {
    const copy = this.copies.get(machine)
    if (copy === undefined || laterEpoch(epoch, copy.meta.epoch) <= 0) return null
    await copy.file.catchUp()
    if (copy.file.n === 0) return null
    const one = this.startFollowing(copy, epoch)
    await one.folding
    if (one.ready === null || one.ready === false || one.offered) return null
    one.offered = true
    return { seq: one.ready.seq, h: one.ready.h }
  }

  /** Settles once a copy being folded to follow its origin's new life is folded, or at once where none is. */
  async whenFolded(machine: string): Promise<void> {
    await this.follows.get(machine)?.folding
  }

  /** The folded copy made the copy, of the new life its origin's chain says it is. */
  private async followed(copy: Copy, path: string, epoch: Epoch): Promise<Copy> {
    const dir = feedDir(this.home, copy.meta.machine)
    this.follows.delete(copy.meta.machine)
    await copy.file.replaced(path)
    copy.meta = { ...copy.meta, epoch }
    await writeMeta(dir, copy.meta)
    return copy
  }

  /** A copy that will not follow a new life after all: what was folded of it goes. */
  private async unfollow(machine: string): Promise<void> {
    const one = this.follows.get(machine)
    if (one === undefined) return
    this.follows.delete(machine)
    await one.folding
    await rm(join(feedDir(this.home, machine), FOLDING), { force: true })
  }

  /** A relay's history of a machine that disagrees with the copy here: the copy kept, and the other said. */
  private refusedFork(
    copy: Copy,
    given: Given,
    giver: MachineNamed,
  ): { took: Took; forked: Forked } {
    return {
      took: {
        machine: given.machine,
        lines: 0,
        refused: `${giver.name} holds a different history of ${copy.meta.name}’s journal than this machine: both are kept until ${copy.meta.name} itself is heard`,
      },
      forked: {
        machine: copy.meta.machine,
        name: copy.meta.name,
        epoch: copy.meta.epoch.id,
        kept: null,
        why: 'chain',
        from: giver.name,
      },
    }
  }

  /** A new copy of one machine's journal, for the life `given` is of. */
  private async begin(given: Given, forks: CopyMeta['forks']): Promise<Copy> {
    this.room.spent(COPY_BYTES)
    const dir = feedDir(this.home, given.machine)
    await mkdir(dir, { recursive: true })
    const meta: CopyMeta = {
      machine: given.machine,
      name: printable(given.name).slice(0, 60) || given.machine.slice(0, 8),
      epoch: given.epoch,
      forks,
    }
    await writeFile(join(dir, 'events.jsonl'), '', { mode: 0o600 })
    await writeMeta(dir, meta)
    const copy = { meta, file: this.copyFile(given.machine) }
    this.copies.set(given.machine, copy)
    return copy
  }

  /** A copy set aside whole, beside where the next one begins: `<id>.<epoch>.jsonl`, numbered where that is taken. */
  private async setAside(
    copy: Copy,
    why: 'chain' | 'epoch',
    giver: MachineNamed,
    now: number,
  ): Promise<Forked> {
    const dir = feedDir(this.home, copy.meta.machine)
    let kept = join(dir, `${copy.meta.machine}.${copy.meta.epoch.id}.jsonl`)
    for (let n = 2; await stat(kept).then(() => true, ifMissing(false)); n++) {
      kept = join(dir, `${copy.meta.machine}.${copy.meta.epoch.id}.${n}.jsonl`)
    }
    await rename(copy.file.path, kept).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
    })
    copy.meta = {
      ...copy.meta,
      forks: [
        ...copy.meta.forks,
        { epoch: copy.meta.epoch.id, kept, why, at: new Date(now).toISOString() },
      ],
    }
    return {
      machine: copy.meta.machine,
      name: copy.meta.name,
      epoch: copy.meta.epoch.id,
      kept,
      why,
      from: giver.name,
    }
  }

  /** Where this machine and another last stood, kept beside that machine's copy for `tade machines`. */
  async keepSync(peer: MachineNamed, kept: KeptSync): Promise<void> {
    if (!MACHINE_ID.test(peer.id) || peer.id === this.me.id) return
    const dir = feedDir(this.home, peer.id)
    await mkdir(dir, { recursive: true })
    const was =
      kept.calls === undefined
        ? jsonOf<KeptSync>(await readFile(join(dir, 'sync.json'), 'utf8').catch(ifMissing(null)))
        : null
    const calls = typeof was?.calls === 'string' ? { calls: was.calls } : {}
    const tmp = join(dir, `sync.json.${process.pid}.writing`)
    await writeFile(tmp, `${JSON.stringify({ ...kept, ...calls }, null, 2)}\n`)
    await rename(tmp, join(dir, 'sync.json'))
  }
}

/** Where this machine and another stood, as `sync.json` keeps it. */
export interface KeptSync {
  id: string
  name: string
  /** Its name here (`remotes.<name>`), for a machine this one links to. */
  called?: string
  /**
   * What it calls this machine (`remotes.<name>` there), for a machine that
   * links to this one: how its waits name this one. Kept through an exchange
   * this machine dials, which does not say it.
   */
  calls?: string
  /**
   * What its link paired as, for a machine that links to this one: the name
   * its `machine_seen` lines carry, which need not be what it calls itself.
   */
  label?: string
  /** `to`: this machine dialled it. `from`: it dialled this one. */
  way: 'to' | 'from'
  state: SyncState
}

// ── The far half ────────────────────────────────────────────────────────────

/**
 * The far half, answered on the remote's own door: take what was given, then
 * answer what was asked for, and — opened or closed with a summary — this
 * side's own. `extras` is the notes' sum and the kept settings, asked only
 * where a summary is.
 */
export async function answerFeeds(
  feeds: Feeds,
  ask: FeedsAsk,
  opts: {
    extras: () => Promise<Omit<SyncSummary, 'feeds'>>
    now: number
    /** Written down here: a fork found, and where the two stand on a closing request. */
    forked?: (fork: Forked) => Promise<void>
    synced?: (
      peer: MachineNamed,
      here: SyncSummary,
      there: SyncSummary,
      calls: string | undefined,
    ) => Promise<SyncState | null>
  },
): Promise<FeedsAnswer> {
  const took: Took[] = []
  for (const given of ask.give) {
    const done = await feeds.take(given, ask.from, opts.now)
    took.push(done.took)
    if (done.forked !== null) await opts.forked?.(done.forked)
  }
  const lines: Given[] = []
  let bytes = 0
  for (const want of ask.want) {
    if (bytes >= ANSWER_BYTES) break
    const given = await feeds.give(want, ANSWER_BYTES - bytes)
    if (given === null) continue
    bytes += given.lines.reduce((sum, line) => sum + line.length, 0)
    lines.push(given)
  }
  const machine = { id: feeds.me.id, name: feeds.me.name }
  if (ask.have === undefined) return { machine, lines, took }
  const have = await feeds.summaries()
  const sync = await opts.extras()
  let state: SyncState | null = null
  if (ask.close === true && ask.sync !== undefined) {
    state =
      (await opts.synced?.(
        ask.from,
        { feeds: have, ...sync },
        { feeds: ask.have, ...ask.sync },
        ask.calls,
      )) ?? null
  }
  return { machine, have, sync, lines, took, ...(state === null ? {} : { state }) }
}

// ── The near half ───────────────────────────────────────────────────────────

/** What one exchange came to, from the side that asked. */
export interface FeedsShared {
  there: MachineNamed
  /** Lines taken here, and given there. */
  took: number
  gave: number
  forks: Forked[]
  /** Feeds the far side would not take, and why — a fork, a line too long. */
  refused: string[]
  /** Lines left for the next exchange. */
  left: number
  here: SyncSummary
  thereSummary: SyncSummary
}

/**
 * A remote that answered and would not share its journal — an older Tade, an
 * answer that is not one — as against one that could not be reached, which is
 * its link's to say.
 */
export class FeedsRefused extends LinkError {}

/** One feed being given: from where, on to the far side's cursor. */
interface Giving {
  machine: string
  after: number
  h: string
  /** Characters of the next line already given in pieces. */
  piece: number
}

/**
 * The near half, run by the window that holds the link: the summaries, the
 * rounds, then a closing summary each way, which is what the far side writes
 * down where the two stand from. `call` is one request to the far side's door;
 * it throws where the link could not make one.
 */
export async function shareFeeds(
  feeds: Feeds,
  call: (ask: FeedsAsk) => Promise<Answer>,
  opts: {
    name: string
    extras: () => Promise<Omit<SyncSummary, 'feeds'>>
    now?: () => number
    /**
     * Where the far side's copy of this machine's journal stood at the last
     * exchange, and which machine it is: what each is missing then goes with
     * the first request instead of a round trip after it.
     */
    last?: FeedsLast
    /** Only the lines, as soon as they can be had: no closing summary, so neither side writes down where the two stand. */
    quick?: boolean
  },
): Promise<FeedsShared> {
  const now = opts.now ?? Date.now
  const from = { id: feeds.me.id, name: feeds.me.name }
  const ask = async (body: FeedsAsk) => answerOf(await call(body), opts.name)
  const guess = opts.last === undefined ? null : await guessed(feeds, opts.last)
  const first = await ask({
    from,
    have: await feeds.summaries(),
    sync: await opts.extras(),
    give: guess?.give ?? [],
    want: guess?.want ?? [],
  })
  if (first.have === undefined) {
    throw new FeedsRefused('failed', `${opts.name} did not say which journals it holds`)
  }
  const there = first.machine
  const early = { took: 0, gave: 0, forks: [] as Forked[] }
  for (const want of guess?.want ?? []) {
    const given = first.lines.find((each) => each.machine === want.machine)
    // Anything but the lines right after this copy's is the rounds' to settle.
    if (given === undefined || given.after !== want.after || given.h !== want.h) continue
    const done = await feeds.take(given, there, now())
    early.took += done.took.lines
    if (done.forked !== null) early.forks.push(done.forked)
  }
  for (const took of first.took) early.gave += took.lines
  // Read after what came with the answer: where this side stands now.
  const here = await feeds.summaries()
  const out: FeedsShared = {
    there,
    took: early.took,
    gave: early.gave,
    forks: early.forks,
    refused: [],
    left: 0,
    here: { feeds: here, ...(await opts.extras()) },
    thereSummary: { feeds: first.have, ...(first.sync ?? { notes: '', settings: {}, pinned: [] }) },
  }
  const mine = new Map(here.map((one) => [one.machine, one]))
  const theirs = new Map(first.have.map((one) => [one.machine, one]))
  let giving: Giving[] = []
  let wanting: Want[] = []
  for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
    const m = mine.get(id)
    const t = theirs.get(id)
    const fromZero = { machine: id, after: 0, h: CHAIN_START, piece: 0 }
    // The far side's own journal is never given to it, and this one's never taken.
    if (t !== undefined && id !== feeds.me.id) {
      if (m === undefined || laterEpoch(t.epoch, m.epoch) > 0) {
        // A copy of an earlier life asks for the new one after where it ends
        // folded, which the far side gives from where its chain agrees.
        const at = m === undefined ? null : await feeds.following(id, t.epoch)
        wanting.push({ machine: id, epoch: t.epoch, after: at?.seq ?? 0, h: at?.h ?? CHAIN_START })
      } else if (laterEpoch(t.epoch, m.epoch) === 0) {
        if (t.seq > m.seq) wanting.push({ machine: id, epoch: t.epoch, after: m.seq, h: m.h })
        else if (t.seq === m.seq && t.h !== m.h) {
          wanting.push({ machine: id, epoch: t.epoch, after: 0, h: CHAIN_START })
        }
      }
    }
    if (m !== undefined && id !== there.id) {
      if (t === undefined || laterEpoch(m.epoch, t.epoch) > 0) giving.push(fromZero)
      else if (
        laterEpoch(m.epoch, t.epoch) === 0 &&
        m.seq >= t.seq &&
        (m.seq > t.seq || m.h !== t.h)
      ) {
        const at = await feeds.hAt(id, t.seq)
        giving.push(
          at === t.h && m.seq > t.seq ? { machine: id, after: t.seq, h: t.h, piece: 0 } : fromZero,
        )
      }
    }
  }
  for (let round = 0; round < ROUNDS_MOST && (giving.length > 0 || wanting.length > 0); round++) {
    const give = await givePage(feeds, giving)
    const answer = await ask({ from, give: give.map((one) => one.given), want: wanting })
    // What the far side took, and where each copy there stands now.
    const next: Giving[] = []
    for (const one of giving) {
      const sent = give.find((each) => each.given.machine === one.machine)
      if (sent === undefined) {
        next.push(one)
        continue
      }
      const took = answer.took.find((each) => each.machine === one.machine)
      out.gave += took?.lines ?? 0
      if (took?.refused === FROM_START) {
        if (one.after !== 0 || one.piece !== 0)
          next.push({ ...one, after: 0, h: CHAIN_START, piece: 0 })
        else
          out.refused.push(
            `${opts.name} would not take ${nameOf(here, one.machine)}’s journal from the start`,
          )
      } else if (took?.refused !== undefined) {
        out.refused.push(took.refused)
      } else if (took !== undefined) {
        const piece = sent.given.piece
        const advanced =
          piece !== undefined && !piece.done
            ? { ...one, piece: took.pieces ?? one.piece + piece.text.length }
            : { ...one, after: took.seq ?? one.after, h: took.h ?? one.h, piece: 0 }
        if (sent.more || (piece !== undefined && !piece.done)) next.push(advanced)
      }
    }
    giving = next
    // What came back for what was asked, taken here.
    const still: Want[] = []
    for (const want of wanting) {
      const given = answer.lines.find((each) => each.machine === want.machine)
      if (given === undefined) {
        // Not answered this round because the answer was full: asked again.
        if (answer.lines.length > 0) still.push(want)
        continue
      }
      const done = await feeds.take(given, there, now())
      out.took += done.took.lines
      if (done.forked !== null) out.forks.push(done.forked)
      if (done.took.refused === FROM_START) {
        if (want.after !== 0) still.push({ ...want, after: 0, h: CHAIN_START })
      } else if (done.took.refused !== undefined) {
        out.refused.push(done.took.refused)
      } else if (given.more === true && done.took.lines > 0) {
        still.push({
          ...want,
          epoch: given.epoch,
          after: done.took.seq ?? want.after,
          h: done.took.h ?? want.h,
        })
      }
    }
    wanting = still
    if (give.length === 0 && answer.lines.length === 0) break
  }
  out.left = giving.length + wanting.length
  if (opts.quick === true) {
    out.here = { ...out.here, feeds: await feeds.summaries() }
    return out
  }
  // The closing summaries: where both now stand, written down on both sides.
  const hereNow = await feeds.summaries()
  const extras = await opts.extras()
  const closing = await ask({
    from,
    have: hereNow,
    sync: extras,
    close: true,
    calls: opts.name,
    give: [],
    want: [],
  })
  out.here = { feeds: hereNow, ...extras }
  if (closing.have !== undefined) {
    out.thereSummary = { feeds: closing.have, ...(closing.sync ?? out.thereSummary) }
  }
  return out
}

/** Where an exchange left the far side, for the next one's first request. */
export interface FeedsLast {
  there: string
  /** Its copy of this machine's journal, or null where it held none. */
  mine: { seq: number; h: string } | null
}

/** What an exchange left, for the next (`FeedsLast`): its closing word where there was one. */
export function lastOf(feeds: Feeds, done: FeedsShared): FeedsLast {
  const mine = done.thereSummary.feeds.find((one) => one.machine === feeds.me.id)
  return { there: done.there.id, mine: mine === undefined ? null : { seq: mine.seq, h: mine.h } }
}

/**
 * What goes with the first request, by where the last exchange left the two:
 * the lines after the far side's copy of this journal, and an ask for the
 * lines after this side's copy of its. A guess that is wrong costs nothing
 * but its bytes: the far side checks each line's chain, and the rounds after
 * go by the summaries, as they would have.
 */
async function guessed(feeds: Feeds, last: FeedsLast): Promise<{ give: Given[]; want: Want[] }> {
  const copy = feeds.standOf(last.there)
  const want: Want[] =
    copy === null ? [] : [{ machine: last.there, epoch: copy.epoch, after: copy.seq, h: copy.h }]
  const { mine } = last
  if (mine === null) return { give: [], want }
  // Read up to now, so what was just written is what goes.
  await feeds.own.catchUp()
  if (feeds.own.seq <= mine.seq || (await feeds.hAt(feeds.me.id, mine.seq)) !== mine.h) {
    return { give: [], want }
  }
  const page = await givePage(feeds, [
    { machine: feeds.me.id, after: mine.seq, h: mine.h, piece: 0 },
  ])
  // A line too long for one request is the rounds' to send in pieces.
  const give = page.map((one) => one.given).filter((one) => one.piece === undefined)
  return { give, want }
}

function nameOf(summaries: readonly FeedSummary[], machine: string): string {
  return summaries.find((one) => one.machine === machine)?.name ?? machine.slice(0, 8)
}

/** One request's worth of what is being given: whole lines, or a piece of one too long for a request. */
async function givePage(
  feeds: Feeds,
  giving: readonly Giving[],
): Promise<{ given: Given; more: boolean }[]> {
  const out: { given: Given; more: boolean }[] = []
  let room = GIVE_BYTES
  for (const one of giving) {
    if (room <= 1024) break
    const epoch = feeds.epochOf(one.machine)
    if (epoch === null) continue
    const given = await feeds.give(
      { machine: one.machine, epoch, after: one.after, h: one.h },
      room,
    )
    if (given === null) continue
    const first = given.lines[0]
    // Every line is quoted once more in the body.
    const cost = (line: string) => JSON.stringify(line).length + 8
    if (first !== undefined && cost(first) > room) {
      // Too long for what is left of this request: a piece of it, alone, or the next request.
      if (out.length > 0) break
      if (first.length > LINE_MOST) continue
      const take = Math.floor((room - 512) / 2)
      const text = first.slice(one.piece, one.piece + take)
      out.push({
        given: {
          ...given,
          lines: [],
          piece: { text, from: one.piece, done: one.piece + text.length >= first.length },
        },
        more: true,
      })
      break
    }
    const lines: string[] = []
    for (const line of given.lines) {
      if (cost(line) > room) break
      room -= cost(line)
      lines.push(line)
    }
    const more = given.more === true || lines.length < given.lines.length
    const { more: _more, ...rest } = given
    out.push({ given: { ...rest, lines }, more })
  }
  return out
}

/** What the far side answered, as this side reads it: a refusal in words, or the answer, checked. */
function answerOf(answer: Answer, name: string): FeedsAnswer {
  if (answer.status !== 200) throw new FeedsRefused('failed', refusedSays(answer, name))
  const body = answer.body as Partial<FeedsAnswer> | null
  const machine = body?.machine
  if (
    body === null ||
    typeof machine?.id !== 'string' ||
    !MACHINE_ID.test(machine.id) ||
    !Array.isArray(body.lines) ||
    !Array.isArray(body.took)
  ) {
    throw new FeedsRefused('failed', `${name} answered with something that is not its journals`)
  }
  return {
    machine: {
      id: machine.id,
      name: typeof machine.name === 'string' ? printable(machine.name).slice(0, 60) : '',
    },
    ...(Array.isArray(body.have) ? { have: body.have.filter(isSummary) } : {}),
    ...(body.sync !== undefined && isExtras(body.sync) ? { sync: body.sync } : {}),
    lines: body.lines.filter(isGiven),
    took: body.took.filter(
      (one): one is Took => typeof one?.machine === 'string' && typeof one.lines === 'number',
    ),
    ...(body.state !== undefined ? { state: body.state } : {}),
  }
}

/** Whether a value is a feed summary another machine could have made. */
export function isSummary(value: unknown): value is FeedSummary {
  const one = value as Partial<FeedSummary> | null
  return (
    typeof one?.machine === 'string' &&
    MACHINE_ID.test(one.machine) &&
    typeof one.name === 'string' &&
    isEpoch(one.epoch) &&
    typeof one.seq === 'number' &&
    Number.isSafeInteger(one.seq) &&
    typeof one.n === 'number' &&
    typeof one.h === 'string' &&
    CHAIN_HASH.test(one.h)
  )
}

function isGiven(value: unknown): value is Given {
  const one = value as Partial<Given> | null
  return (
    typeof one?.machine === 'string' &&
    MACHINE_ID.test(one.machine) &&
    typeof one.name === 'string' &&
    isEpoch(one.epoch) &&
    typeof one.after === 'number' &&
    typeof one.h === 'string' &&
    CHAIN_HASH.test(one.h) &&
    Array.isArray(one.lines) &&
    one.lines.every((line) => typeof line === 'string')
  )
}

function isExtras(value: unknown): value is Omit<SyncSummary, 'feeds'> {
  const one = value as Partial<SyncSummary> | null
  return (
    typeof one?.notes === 'string' &&
    typeof one.settings === 'object' &&
    one.settings !== null &&
    Array.isArray(one.pinned)
  )
}

/** A share the remote answered and would not take, in words. */
function refusedSays(answer: Answer, name: string): string {
  if (answer.status === 404) {
    return `${name}'s Tade does not keep other machines' journals: it is older than this one, or its window is not open there — update it, or open it`
  }
  if (answer.status === 401 || answer.status === 204) return SIGNED_OUT
  const said = (answer.body as { said?: unknown } | null)?.said
  return `${name} would not share its journal (${answer.status})${typeof said === 'string' ? `: ${printable(said)}` : ''}`
}

// ── Reading every feed, for a question ───────────────────────────────────────

/** One copy held under a home, as `tade machines` reads it without the window. */
export interface CopyHeld {
  meta: CopyMeta
  /** Lines in the copy now. */
  lines: number
  sync: KeptSync | null
}

/** Every copy of another machine's journal held under a home, with where it last stood. Throws only where one is there and could not be read. */
export async function copiesHeld(home: string): Promise<CopyHeld[]> {
  const out: CopyHeld[] = []
  const entries = await readdir(join(home, 'machines'), { withFileTypes: true }).catch(
    ifMissing([]),
  )
  for (const entry of entries) {
    if (!entry.isDirectory() || !MACHINE_ID.test(entry.name)) continue
    const dir = join(home, 'machines', entry.name)
    const meta = await readMeta(dir)
    const sync = jsonOf<KeptSync>(
      await readFile(join(dir, 'sync.json'), 'utf8').catch(ifMissing(null)),
    )
    if (meta === null && sync === null) continue
    out.push({
      meta: meta ?? {
        machine: entry.name,
        name: sync?.name ?? entry.name.slice(0, 8),
        epoch: { id: '', at: '' },
        forks: [],
      },
      lines: meta === null ? 0 : await countLines(join(dir, 'events.jsonl')),
      sync,
    })
  }
  return out
}

async function countLines(path: string): Promise<number> {
  let n = 0
  try {
    for await (const line of createInterface({
      input: createReadStream(path),
      crlfDelay: Infinity,
    })) {
      if (line.trim() !== '') n++
    }
  } catch (err) {
    return ifMissing(n)(err)
  }
  return n
}

/**
 * Every line of every copy held under a home, each labelled with the machine
 * it came from — what a question about the whole fleet folds (`tade logs
 * --fleet`, `tade stats --fleet`). **For a command, never the window**: it
 * reads every copy whole, and the window's reader keeps its place
 * (`copy-lines.ts`). Each feed by itself, oldest first; the
 * caller folds each apart or orders them by time, and never compares one
 * feed's numbers with another's. A copy taken away while it is read is left
 * out; one there that cannot be read throws.
 */
export async function readFeeds(
  home: string,
  filter: Omit<EventFilter, 'limit' | 'since'> = {},
): Promise<{ name: string; machine: string; events: FleetEvent[] }[]> {
  const out: { name: string; machine: string; events: FleetEvent[] }[] = []
  const entries = await readdir(join(home, 'machines'), { withFileTypes: true }).catch(
    ifMissing([]),
  )
  for (const entry of entries) {
    if (!entry.isDirectory() || !MACHINE_ID.test(entry.name)) continue
    const meta = await readMeta(join(home, 'machines', entry.name))
    if (meta === null) continue
    const path = join(home, 'machines', entry.name, 'events.jsonl')
    if (((await stat(path).catch(ifMissing(null)))?.size ?? 0) === 0) continue
    const events = await readCopy(home, meta, filter)
    if (events !== null) out.push({ name: meta.name, machine: meta.machine, events })
  }
  return out
}

/**
 * The lines of one copy held under a home, each labelled with the machine it
 * came from; null where the copy was taken away while it was read. One there
 * that cannot be read throws.
 */
export async function readCopy(
  home: string,
  meta: Pick<CopyMeta, 'machine' | 'name'>,
  filter: Omit<EventFilter, 'limit' | 'since'> = {},
): Promise<FleetEvent[] | null> {
  const events: FleetEvent[] = []
  // Asked for a few kinds, a line of any other is passed over on its head
  // alone: a hub keeps every machine's journal, and a name is checked
  // against all of them whenever a task is made.
  const kinds =
    filter.types === undefined ? null : new Set<string>(filter.types.map((one) => typeNow(one)))
  try {
    const input = createReadStream(join(home, 'machines', meta.machine, 'events.jsonl'))
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (line.trim() === '') continue
      if (kinds !== null) {
        const head = headOf(line)
        if (head !== null && !kinds.has(typeNow(head.type))) continue
      }
      try {
        const event = JSON.parse(line) as TadeEvent
        if (matchesFilter(event, filter)) events.push({ ...event, machine: meta.name })
      } catch (err) {
        // A line that will not parse is skipped, never thrown over.
        if (!(err instanceof SyntaxError)) throw err
      }
    }
  } catch (err) {
    // A copy taken away while it was read is one this home does not hold.
    return ifMissing(null)(err)
  }
  return events
}

/** Where one copy held under a home last stood, and what it calls itself; null where none is kept there. */
export async function copyKept(
  home: string,
  machine: string,
): Promise<{ meta: CopyMeta | null; sync: KeptSync | null }> {
  const dir = join(home, 'machines', machine)
  const meta = await readMeta(dir)
  const sync = jsonOf<KeptSync>(
    await readFile(join(dir, 'sync.json'), 'utf8').catch(ifMissing(null)),
  )
  return { meta, sync }
}
