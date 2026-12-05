import { constants } from 'node:fs'
import {
  appendFile,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  BESIDE_ASKED,
  BESIDE_NAME,
  CONVERSATION_NAME,
  type ConversationAsk,
  ConversationReply,
  FIRST_CONVERSATION,
  feedDir,
  Lease,
  type LeaseAnswer,
  type LeaseOp,
  laterConversation,
  MACHINE_ID,
  type MachineNamed,
  PeerRoom,
  SHARE_ANSWER,
  SHARE_LINE,
} from '@tade/core'

export type { LeaseAnswer, MachineNamed } from '@tade/core'
export { LEASE_MS, RENEW_MS } from '@tade/core'

import {
  type ConversationEntry,
  type ConversationFormat,
  clashSays,
  mergeOwn,
} from './conversation.ts'
import {
  appendLines,
  CONVERSATION_CHAIN_START,
  type ConversationRecord,
  ConversationRecords,
  writeLines,
} from './conversation-file.ts'
import { conversationKeptDir } from './conversation-kept.ts'
import { ifMissing } from './sessions.ts'

// One orchestrator conversation on every machine: each machine's half of it.
//
// **What is kept.** This machine's own record, which is the harness's and is
// only ever appended to (`ConversationReplica.take`), and a copy of each other
// machine's conversation entries, canonical and in its order, under
// `<home>/machines/<id>/conversation.jsonl` beside the copy of its journal —
// written only by whoever holds this home, as feeds are. A copy is that
// machine's record as it last said it, so it only ever grows too; one that
// stops agreeing with the chain it was sent under is taken again whole.
//
// **The exchange** (`exchange`, the near half; `answer`, the far half): the
// machine that dials first says who it is and learns what the far side holds
// of it, then gives its entries after that and asks for the far side's after
// what it holds, each count with the chain over the lines up to it. A line too
// long for one request goes in pieces. It runs until neither side has
// anything the other lacks.
//
// **Settling** (`settle`) is what makes the copies part of this machine's own
// record, and only at a turn boundary: a copy that holds everything this
// record does and more is *adopted* — its extra entries appended in its order,
// no marker — and a copy and a record that each hold entries the other lacks
// are a fork, *merged* (`mergeOwn`), which only ever happens with
// the turn lease held, so two machines never merge one fork twice. A line of a
// shape nobody knows stops it, said in words, and both stay as they are.
//
// **Neither record is ever read whole to settle one.** Which entries only one
// side holds is counted as entries arrive (`Pairing`), and only those lines
// are read back from disk. Reading both records to merge one turn took 3 GB
// and froze the window 15 s on the conversation of 600 MB this was found on.
//
// **The files beside a record travel with it** (`ConversationFormat.besideOf`,
// Claude Code's large tool results): an entry names one by its name there,
// and the model reads it when it needs more than the entry holds, so a copy
// without it is a conversation that points at nothing. Each side says, every
// request, which of the files the other's entries name it lacks — from the
// bytes it holds of one, in `<copy>/<name>.part` until the last piece — and
// the other gives a piece of the first it has, or says it has it nowhere,
// once. A file is written once and never changes, so a name is all that is
// compared. Files ride in a request only where it gives no entries, since a
// request is the hub's 64 KB, and an exchange goes on while they move; whether
// it is `complete` is still the entries', which is what a merge waits for.
// Settling puts what came beside this machine's own record, where the entries
// taken in name it.
//
// **Which machine said each entry** goes with it (`ConversationReply.said`),
// keyed by when it was written there, because the record never says and every
// screen marks another machine's line with its name (`@tade/app`'s
// `withLater`). An asker gives only what it said itself — what it took from
// the far side is there already — and the far side answers with who said each
// line it gives, as far as it knows: the entries it took in since it last
// started, and its own after that. Anything else is `null`, drawn unmarked,
// never guessed. A merge's copy keeps when the original was written, so it is
// said to be whoever's the original was.
//
// **The turn lease** (`TurnLease`) is the hub's: one turn at a time across
// the fleet while machines can reach it. It runs out by itself (`LEASE_MS`)
// unless renewed, so a machine that went away mid-turn holds nobody up long.

/** How much one request gives, and how much one answer carries. */
const GIVE_BYTES = 48 * 1024
const ANSWER_BYTES = SHARE_ANSWER

/** How much of a file one request gives — `SHARE_LINE` in base64 — and one answer carries. */
const GIVE_FILE = (SHARE_LINE / 4) * 3
const ANSWER_FILE = (ANSWER_BYTES / 4) * 3

/**
 * The longest line of another machine's conversation held while its pieces
 * arrive: a large tool result travels beside the entries as a file, so a line
 * this long is no entry anybody wrote — and held in memory, it is the window's.
 */
const PIECE_MOST = 16 * 1024 * 1024

/** A piece of a file beside a record, in base64. */
export interface BesidePiece {
  name: string
  from: number
  data: string
  done: boolean
}

/** What one side of the exchange says of the files beside the records. */
export interface BesideSaid {
  /** What it lacks of the other's, each from the bytes it holds of it. */
  lacks: { name: string; from: number }[]
  /** A piece of one the other lacks. */
  piece?: BesidePiece
  /** The ones the other lacks that it has nowhere. */
  gone: string[]
}

/**
 * Which machine an entry was said on, by when it was written
 * (`ConversationLine.at`): `on` null where whoever says cannot tell.
 */
export interface SaidOn {
  at: string
  on: string | null
}

/** The far side's answer to one request of the exchange. */
export interface ConversationAnswer {
  machine: MachineNamed
  harness: string
  /** What it holds of the asker's entries now, after taking what was given. */
  held: { after: number; h: string; piece?: number }
  /** Its own entries from `after`, as many as fit, or a piece of the next where one did not. */
  after: number
  lines: string[]
  piece?: { text: string; from: number; done: boolean }
  /** It has more after these. */
  more: boolean
  /** Who said each of `lines`, and the line `piece` is of. Absent from an older Tade. */
  said?: SaidOn[]
  /** How many entries it holds in all. */
  entries: number
  lease?: LeaseAnswer
  /** Why nothing was taken or given: a harness that is not the asker's, a line it does not know. */
  refused?: string
  /** Which of the orchestrator's conversations it talks in; absent for the first. */
  session?: string
  /** The files beside the records, where the harness keeps any. */
  files?: BesideSaid
}

/**
 * The hub's lease on whose turn it is: core's `Lease`, the one every duty a
 * hub keeps is held under too (`DutyBoard`). In memory: a hub that restarts
 * begins with nobody's turn.
 */
export class TurnLease extends Lease {}

/** What settling one copy into this record came to. */
export type Settled =
  | { from: string; took: 0; refused?: string }
  | {
      from: string
      took: number
      /** Two that forked made one: `left` is how many of the other's turns were too long to copy in. */
      merged: null | { trunk: string; other: string; left: number }
      /** The entries taken in that another machine said, where it is known which, once each. */
      said: { at: string; on: string }[]
    }

export interface SharedConversationOptions {
  home: string
  me: MachineNamed
  /** Which harness this machine's orchestrator runs on. */
  harness: string
  format: ConversationFormat
  /** This machine's own record of the conversation. */
  record: string
  /**
   * Which of the orchestrator's conversations that record is (`fresh.ts`): the
   * first where none is said. Two machines on different ones are kept apart —
   * a copy of each is kept by conversation, and an exchange between them is
   * refused in words — so a fresh conversation never takes in the one before.
   */
  session?: string
  /**
   * Another machine talks in a conversation started after this one's: whoever
   * runs the orchestrator here follows it, between turns. Said each time it is
   * seen, so whoever acts on it says it once.
   */
  newer?: (session: string, from: MachineNamed) => void
  /** Canonical lines appended to this machine's own record, for this machine (`ConversationReplica.take`). */
  take: (lines: readonly string[], leaf: string | null) => Promise<void>
  /** A file beside a record that could not be read or put in place: said, and the rest carries on. */
  warn?: (text: string) => void
  /** Said where the conversation is drawn: a record read whole at a start, and why. */
  say?: (text: string) => void
  /**
   * How much more of what other machines give fits on this disk (`PeerRoom`,
   * `@tade/core`'s `peer-disk.ts`), shared with the copies of their journals.
   * One of its own under `home` where none is handed over.
   */
  room?: PeerRoom
  /**
   * The records already read in this process, so an orchestrator started again
   * does not read a conversation of hundreds of megabytes again. Its own
   * where none is handed over, which keeps what it reads under `home`
   * (`conversationKeptDir`).
   */
  records?: ConversationRecords
}

/** How long a record has to be for reading it whole, with nothing kept of it, to be said: a second or so. */
const SAY_WHOLE_FROM = 16 * 1024 * 1024

/** How much of what a copy adds is taken into the record at a time, in bytes of lines. */
const ADOPT_BYTES = 1024 * 1024

/**
 * Two records paired by id: what only one of them holds, kept up as each
 * grows, so asking costs what arrived since it was last asked.
 */
class Pairing {
  private readonly a: ConversationRecord
  private readonly b: ConversationRecord
  private atA = 0
  private atB = 0
  private begunA = 0
  private begunB = 0
  /** Ids only the first holds, and only the second, each in its record's order. */
  onlyA = new Set<string>()
  onlyB = new Set<string>()
  /** An id the two hold different entries under, where there is one. */
  clash: string | null = null

  constructor(a: ConversationRecord, b: ConversationRecord) {
    this.a = a
    this.b = b
  }

  /** Counted up to what both hold now. */
  async look(): Promise<void> {
    if (this.begunA !== this.a.begun || this.begunB !== this.b.begun) {
      this.begunA = this.a.begun
      this.begunB = this.b.begun
      this.atA = 0
      this.atB = 0
      this.onlyA = new Set()
      this.onlyB = new Set()
      this.clash = null
    }
    this.atA = await this.pair(this.a, this.atA, this.b, this.onlyA, this.onlyB)
    this.atB = await this.pair(this.b, this.atB, this.a, this.onlyB, this.onlyA)
  }

  private async pair(
    from: ConversationRecord,
    at: number,
    with_: ConversationRecord,
    onlyFrom: Set<string>,
    onlyWith: Set<string>,
  ): Promise<number> {
    for (let place = at; ; place++) {
      const entry = from.entryAt(place)
      if (!entry) return place
      const there = with_.digestOf(entry.id)
      if (there === null) onlyFrom.add(entry.id)
      else {
        onlyWith.delete(entry.id)
        if (there !== entry.digest) this.clash ??= entry.id
      }
      if (place % 10_000 === 9_999) await new Promise((resolve) => setImmediate(resolve))
    }
  }
}

interface Copy {
  name: string
  record: ConversationRecord
  /** This machine's record paired with it. */
  pairing: Pairing
  /** A line given in pieces, held until its last. */
  piece: string
  /** Where the files its entries name are kept (`conversationFilesPath`). */
  dir: string
  /** The ones known to be there whole. */
  have: Set<string>
  /** The ones its machine said it has nowhere: not asked for again. */
  gone: Set<string>
  /** Who said its entries not settled here yet, by when they were written, as far as it is known. */
  said: Map<string, string | null>
}

/**
 * Where a home keeps its copy of another machine's conversation: beside the
 * copy of its journal (`feedDir`), which refuses anything but a machine id, so
 * no caller can make a path out of an id nothing checked.
 */
export function conversationCopyPath(
  home: string,
  machine: string,
  session: string = FIRST_CONVERSATION,
): string {
  // Only ever one of the orchestrator's conversations: a name is part of the path.
  if (!CONVERSATION_NAME.test(session)) {
    throw new Error(
      `a copy is kept only for one of the orchestrator's conversations, not ${session}`,
    )
  }
  // The first keeps the name it always had, so a copy kept before fresh
  // conversations is still the first's; each later one has its own.
  const later = session === FIRST_CONVERSATION ? '' : `-${session.split('/').at(-1)}`
  return join(feedDir(home, machine), `conversation${later}.jsonl`)
}

/** Where a home keeps the files beside another machine's record its entries name, by their names there. */
export function conversationFilesPath(home: string, machine: string): string {
  return join(feedDir(home, machine), 'conversation')
}

/**
 * The machines whose conversation a home keeps a copy of, with what each
 * calls itself: what a hub takes up again after it restarts, before anybody
 * has asked it anything.
 */
export async function conversationCopies(home: string): Promise<MachineNamed[]> {
  const out: MachineNamed[] = []
  const entries = await readdir(join(home, 'machines'), { withFileTypes: true }).catch(
    ifMissing([]),
  )
  for (const entry of entries) {
    // The folders a remote's name keeps (`machineDir`) are not copies of anybody's.
    if (!entry.isDirectory() || !MACHINE_ID.test(entry.name)) continue
    const name = await readFile(join(feedDir(home, entry.name), 'conversation.name'), 'utf8').catch(
      ifMissing(null),
    )
    if (name !== null && name.trim() !== '') out.push({ id: entry.name, name: name.trim() })
  }
  return out
}

/** Said where two machines talk in different conversations of the orchestrator's. */
export function apartConversations(
  there: string,
  theirs: string,
  here: string,
  ours: string,
): string {
  const [ahead, on, behind, still] = laterConversation(theirs, ours)
    ? [there, theirs, here, ours]
    : [here, ours, there, theirs]
  return `${ahead} has gone on in a fresh conversation (${on}) and ${behind} is still in ${still}, so the two are kept apart until ${behind} follows, between its turns`
}

/** Said where two machines run their orchestrator on different harnesses. */
export function sameHarness(there: string, theirs: string, here: string, ours: string): string {
  return `every machine has to run the orchestrator on the same harness for it to be one conversation: ${there} runs ${theirs} and ${here} runs ${ours}, so each keeps its own until one of them is changed (orchestrator.harness)`
}

export class SharedConversation {
  readonly me: MachineNamed
  readonly harness: string
  /** Which of the orchestrator's conversations this record is. */
  readonly session: string
  readonly own: ConversationRecord
  private readonly opts: SharedConversationOptions
  private readonly copies = new Map<string, Copy>()
  /** What each far machine holds of this one's, as it last said. */
  private readonly hold = new Map<string, { after: number; h: string; piece: number }>()
  /** Where this record keeps the files its entries name; null where the harness keeps none. */
  private readonly beside: string | null
  /** What each far machine lacks of the files this one's entries name, as it last said. */
  private readonly lacking = new Map<string, { name: string; from: number }[]>()
  /** The files already beside this record, so settling does not look again. */
  private readonly placed = new Set<string>()
  /** The files known to be here somewhere, so none is asked for again. */
  private readonly held = new Set<string>()
  /** What was said about a file, once each. */
  private readonly warned = new Set<string>()
  /** How much more of what other machines give fits here. */
  private readonly room: PeerRoom
  private readonly records: ConversationRecords
  /**
   * The end of what changes the copies, so each change starts after the last
   * has finished (`serially`). Requests from one machine overlap — a turn's
   * exchange starts while the beat's is still going, or a request the link
   * gave up on is still being answered when the next arrives — and two that
   * give the same piece each wrote the `.part` and renamed it, the second
   * from nothing (TADE-G), as two giving the same lines appended them twice.
   */
  private tail: Promise<unknown> = Promise.resolve()
  /** Who said each entry this record took in since this machine started, by when it was written. */
  private readonly saidOn = new Map<string, string | null>()
  /**
   * How many entries the record held when this machine first looked at it:
   * whose those were it cannot tell, and every later one not taken in is its own.
   */
  private knownFrom: number | null = null

  constructor(opts: SharedConversationOptions) {
    this.opts = opts
    this.room = opts.room ?? new PeerRoom(opts.home)
    this.me = opts.me
    this.harness = opts.harness
    this.session = opts.session ?? FIRST_CONVERSATION
    this.records =
      opts.records ??
      new ConversationRecords({
        dir: conversationKeptDir(opts.home),
        machine: opts.me.id,
        ...(opts.warn ? { warn: opts.warn } : {}),
      })
    this.own = this.records.own(opts.record, opts.format)
    this.beside = opts.format.besideOf?.(opts.record) ?? null
  }

  /**
   * `change` once every change to the copies before it has finished, however
   * that one ended: its failure is its caller's, from `run`, and the next
   * change waits only for it to settle.
   */
  private serially<T>(change: () => Promise<T>): Promise<T> {
    const run = this.tail.then(change)
    this.tail = Promise.allSettled([run])
    return run
  }

  /** The copy of one machine's, looked at now. */
  private async copyOf(machine: MachineNamed): Promise<Copy> {
    let copy = this.copies.get(machine.id)
    if (!copy) {
      const record = this.records.copy(
        conversationCopyPath(this.opts.home, machine.id, this.session),
        this.opts.format,
      )
      copy = {
        name: machine.name,
        record,
        pairing: new Pairing(this.own, record),
        piece: '',
        dir: conversationFilesPath(this.opts.home, machine.id),
        have: new Set(),
        gone: new Set(),
        said: new Map(),
      }
      this.copies.set(machine.id, copy)
    }
    if (copy.name !== machine.name || !copy.record.entries) await writeName(this.opts.home, machine)
    copy.name = machine.name
    await copy.record.look()
    return copy
  }

  /** The machines whose copies a home already keeps, taken up: what a hub settles after it restarts. */
  async known(machines: readonly MachineNamed[]): Promise<void> {
    await this.sayWhole(machines)
    // Whose what the record holds now is, nothing here can say: every later entry it can.
    await this.own.look()
    this.knownFrom ??= this.own.entries
    for (const machine of machines) if (machine.id !== this.me.id) await this.copyOf(machine)
  }

  /**
   * Said before reading, where a record is read whole rather than from what
   * was kept of it: what did not hold, always; nothing kept yet, only where
   * reading it takes long enough to wait for.
   */
  private async sayWhole(machines: readonly MachineNamed[]): Promise<void> {
    const say = this.opts.say
    if (!say) return
    const records: [string, ConversationRecord][] = [['this machine’s own', this.own]]
    for (const machine of machines) {
      if (machine.id === this.me.id) continue
      const path = conversationCopyPath(this.opts.home, machine.id, this.session)
      records.push([`the copy of ${machine.name}’s`, this.records.copy(path, this.opts.format)])
    }
    const whole: string[] = []
    for (const [whose, record] of records) {
      const why = await record.opening()
      if (why && (why.doubted || why.bytes >= SAY_WHOLE_FROM)) {
        whole.push(`${whose} (${Math.round(why.bytes / 1e6)} MB): ${why.why}`)
      }
    }
    if (whole.length > 0) {
      say(
        `Reading the conversation whole after this start, so a turn waits for it — ${whole.join('; ')}.`,
      )
    }
  }

  // ── The far half ──────────────────────────────────────────────────────────

  /** Take what one request gives, and answer with what the asker lacks. The lease is the caller's. */
  answer(ask: ConversationAsk): Promise<ConversationAnswer> {
    return this.serially(() => this.answerNow(ask))
  }

  private async answerNow(ask: ConversationAsk): Promise<ConversationAnswer> {
    await this.own.look()
    this.knownFrom ??= this.own.entries
    const nothing = { after: 0, lines: [], more: false, said: [], entries: this.own.entries }
    if (ask.harness !== this.harness) {
      return {
        machine: this.me,
        harness: this.harness,
        held: { after: 0, h: CONVERSATION_CHAIN_START },
        ...nothing,
        ...this.sessionSaid(),
        refused: sameHarness(ask.from.name, ask.harness, this.me.name, this.harness),
      }
    }
    if (ask.from.id === this.me.id) throw new Error('a machine asked itself for its conversation')
    const theirs = ask.session ?? FIRST_CONVERSATION
    if (theirs !== this.session) {
      this.seen(theirs, ask.from)
      return {
        machine: this.me,
        harness: this.harness,
        held: { after: 0, h: CONVERSATION_CHAIN_START },
        ...nothing,
        ...this.sessionSaid(),
        refused: apartConversations(ask.from.name, theirs, this.me.name, this.session),
      }
    }
    const copy = await this.copyOf(ask.from)
    // What an asker gives is what it said itself: what it took from here is here already.
    const refused = ask.give ? await this.taken(copy, ask.give, copy.name) : undefined
    let out: Omit<ConversationAnswer, 'machine' | 'harness' | 'held'> = nothing
    if (ask.want) {
      const { at, ...given } = await this.give(this.own, ask.want, ANSWER_BYTES)
      const said = at.flatMap((one, n) =>
        one === '' ? [] : [{ at: one, on: this.whoseAt(one, given.after + n) }],
      )
      out = { ...given, said, entries: this.own.entries }
    }
    if (ask.files?.give) await this.takeFile(copy, ask.files.give)
    for (const name of ask.files?.gone ?? []) copy.gone.add(name)
    const files = await this.filesFor(
      ask.from.id,
      ask.files?.want ?? [],
      out.lines.length === 0 && !('piece' in out) ? ANSWER_FILE : 0,
    )
    return {
      machine: this.me,
      harness: this.harness,
      held: holdOf(copy),
      ...out,
      entries: this.own.entries,
      ...this.sessionSaid(),
      ...(refused ? { refused } : {}),
      ...(this.beside ? { files: { lacks: await this.wanting(copy), ...files } } : {}),
    }
  }

  /**
   * Lines given, into the copy: appended where they follow it, the copy begun
   * again where they begin from nothing, and nothing done where they do neither
   * — the answer's `held` says where to give from instead.
   */
  private async taken(
    copy: Copy,
    give: NonNullable<ConversationAsk['give']>,
    saidBy?: string,
  ): Promise<string | undefined> {
    const record = copy.record
    const follows = give.after === record.entries && give.h === record.chainAt(record.entries)
    if (!follows) {
      if (give.after !== 0) return undefined
      await writeLines(record.path, [])
      await record.look()
      copy.piece = ''
    }
    const lines = [...give.lines]
    const piece = give.piece
    if (piece) {
      if (piece.from === copy.piece.length) copy.piece += piece.text
      else if (piece.from === 0) copy.piece = piece.text
      // Out of step: dropped, and `held.piece` asks for the line from its start.
      else copy.piece = ''
      if (copy.piece.length > PIECE_MOST) {
        copy.piece = ''
        return `a line from ${copy.name} ran past ${PIECE_MOST / 1024 ** 2} MB in pieces, which no entry is, so its copy here stays as it was`
      }
      if (piece.done && copy.piece.length >= piece.from + piece.text.length) {
        lines.push(copy.piece)
        copy.piece = ''
      }
    }
    const written: string[] = []
    for (const line of lines) {
      const read = this.opts.format.read(line)
      if (read.kind !== 'entry') {
        const what = read.kind === 'unknown' ? read.why : 'the harness’s own bookkeeping'
        return `a line from ${copy.name} is not an entry of the conversation Tade knows (${what}), so its copy here stays as it was`
      }
      written.push(read.at)
    }
    const bytes = lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0)
    if (bytes > 0 && !(await this.room.fits(bytes, Date.now()))) {
      return `${copy.name}’s conversation was not taken: ${this.room.says()}`
    }
    await appendLines(record.path, lines)
    this.room.spent(bytes)
    await record.look()
    if (saidBy !== undefined) {
      for (const at of written) if (at !== '' && !copy.said.has(at)) copy.said.set(at, saidBy)
    }
    return undefined
  }

  /**
   * Who said the entry of this record at `place`, written at `at`: whoever it
   * was taken in from, since this machine started; this machine, for one
   * written here since — a merge's copy as its original, found by `at`; null
   * for anything older, which it cannot tell.
   */
  private whoseAt(at: string, place: number): string | null {
    const said = this.saidOn.get(at)
    if (said !== undefined) return said
    const first = this.own.placeOf(at) ?? place
    return this.knownFrom !== null && first >= this.knownFrom ? this.me.name : null
  }

  /** A record's lines after `want`, as many as fit — from the start where `want` does not agree with it. */
  private async give(
    record: ConversationRecord,
    want: { after: number; h: string; piece?: number },
    bytes: number,
  ): Promise<{
    after: number
    lines: string[]
    piece?: { text: string; from: number; done: boolean }
    more: boolean
    /** When each of `lines` was written, or the line `piece` is of: `''` where it does not say. */
    at: string[]
  }> {
    const agrees = want.after <= record.entries && record.chainAt(want.after) === want.h
    const after = agrees ? want.after : 0
    const fits: string[] = []
    let used = 0
    for (const line of await record.canonical(after, bytes)) {
      if (line.length > SHARE_LINE || (fits.length > 0 && used + line.length > bytes)) break
      fits.push(line)
      used += line.length
    }
    const next = after + fits.length
    if (fits.length === 0 && next < record.entries) {
      // One line too long for a request: a piece of it, from where the far side has it.
      const [line = ''] = await record.canonical(next, 1)
      const from = agrees && want.piece !== undefined && want.piece <= line.length ? want.piece : 0
      const text = line.slice(from, from + SHARE_LINE)
      return {
        after: next,
        lines: [],
        piece: { text, from, done: from + text.length >= line.length },
        more: true,
        at: [this.writtenAt(line)],
      }
    }
    return {
      after,
      lines: fits,
      more: next < record.entries,
      at: fits.map((line) => this.writtenAt(line)),
    }
  }

  /** When a canonical line says it was written: `''` where it does not. */
  private writtenAt(line: string): string {
    const read = this.opts.format.read(line)
    return read.kind === 'entry' ? read.at : ''
  }

  // ── The near half ─────────────────────────────────────────────────────────

  /**
   * One exchange with the machine at the other end of `send`, until neither
   * holds anything the other lacks. Throws what the link threw, and a line it
   * could not take; answers what the far side refused, which is said rather
   * than retried. A `take` the far side would not grant stops it at once.
   *
   * `send` answers whatever the far side's door sent back, unread: every
   * answer is checked here (`ConversationReply`) before anything is taken
   * from it, and one that is not an answer, says it is this machine, or
   * changes machine partway throws — so no caller can trust one by a cast.
   */
  async exchange(
    send: (ask: ConversationAsk) => Promise<unknown>,
    lease?: { op: LeaseOp; key: string },
    rounds = Number.POSITIVE_INFINITY,
  ): Promise<{
    there: MachineNamed
    took: number
    /** Neither side lacks anything the other holds: false where `rounds` ran out first. */
    complete: boolean
    /** The far side holds every entry this one had to give. */
    given: boolean
    refused?: string
    lease?: LeaseAnswer
  }> {
    // First who this is and, with it, the lease: what the far side holds of
    // this machine comes back with it, so nothing is given twice.
    const opened = this.answerOf(
      await send({
        from: this.me,
        harness: this.harness,
        ...this.sessionSaid(),
        ...(lease ? { lease } : {}),
      }),
      null,
    )
    const answered = { there: opened.machine, ...(opened.lease ? { lease: opened.lease } : {}) }
    // Seen before what it refused: a far side further on refuses, and says where.
    this.seen(opened.session ?? FIRST_CONVERSATION, opened.machine)
    if (opened.refused) {
      return { ...answered, took: 0, complete: false, given: false, refused: opened.refused }
    }
    if (lease?.op === 'take' && opened.lease?.granted === false) {
      return { ...answered, took: 0, complete: false, given: false }
    }
    const there = opened.machine.id
    const copy = await this.copyOf(opened.machine)
    this.hold.set(there, { ...opened.held, piece: opened.held.piece ?? 0 })
    this.lacking.set(there, this.saidOf(opened, copy.name).lacks)
    // Only a far side that said what it lacks reads files: an older one's door refuses the field.
    const speaks = this.beside !== null && opened.files !== undefined
    let took = 0
    let whole = false
    let given = false
    for (let round = 0; round < rounds; round++) {
      await this.own.look()
      const give = await this.giving(there)
      const files = speaks
        ? await this.filesFor(
            there,
            this.lacking.get(there) ?? [],
            give.lines.length === 0 && !give.piece ? GIVE_FILE : 0,
          )
        : null
      const wants = files ? await this.wanting(copy) : []
      const reply = await send({
        from: this.me,
        harness: this.harness,
        ...this.sessionSaid(),
        give,
        want: holdOf(copy),
        ...(files
          ? {
              files: {
                want: wants,
                ...(files.piece ? { give: files.piece } : {}),
                gone: files.gone,
              },
            }
          : {}),
      })
      const answer = this.answerOf(reply, opened.machine)
      if (answer.refused) {
        return { ...answered, took, complete: false, given, refused: answer.refused }
      }
      this.hold.set(there, { ...answer.held, piece: answer.held.piece ?? 0 })
      const said = this.saidOf(answer, copy.name)
      this.lacking.set(there, said.lacks)
      // Who said what it gives, as it says: an older Tade says nothing, and those stay unknown.
      for (const one of answer.said ?? []) if (one.at !== '') copy.said.set(one.at, one.on)
      const { refused, grew } = await this.serially(async () => {
        if (said.piece) await this.takeFile(copy, said.piece)
        for (const name of said.gone) copy.gone.add(name)
        const before = copy.record.entries
        const refused = await this.taken(copy, {
          after: answer.after,
          h:
            answer.after === 0
              ? CONVERSATION_CHAIN_START
              : (copy.record.chainAt(answer.after) ?? ''),
          lines: answer.lines,
          ...(answer.piece ? { piece: answer.piece } : {}),
        })
        return { refused, grew: copy.record.entries - before }
      })
      if (refused) throw new Error(refused)
      took += Math.max(0, grew)
      const theyHold =
        answer.held.after === this.own.entries &&
        answer.held.h === this.own.chainAt(this.own.entries) &&
        !answer.held.piece
      given = theyHold
      whole = theyHold && !answer.more && !answer.piece
      // Files go on moving after the entries are whole, until a round moves
      // none, this side owes the far one nothing it said it lacks, and wants
      // nothing it has not asked for — the entries just taken may name some.
      const moved =
        files !== null &&
        (files.piece !== undefined ||
          files.gone.length > 0 ||
          said.piece !== undefined ||
          said.gone.length > 0)
      if (whole && !moved && !(speaks && (await this.unsettled(there, said.lacks, copy, wants)))) {
        return { ...answered, took, complete: true, given }
      }
    }
    return { ...answered, took, complete: whole, given }
  }

  /** Which conversation this is, as a request or an answer says it: nothing for the first. */
  private sessionSaid(): { session?: string } {
    return this.session === FIRST_CONVERSATION ? {} : { session: this.session }
  }

  /** Another machine said which conversation it talks in: one started after this one's is followed. */
  private seen(session: string, from: MachineNamed): void {
    if (!CONVERSATION_NAME.test(session) || !laterConversation(session, this.session)) return
    this.opts.newer?.(session, from)
  }

  /**
   * One answer of the far side's, checked for its shape before anything reads
   * it: from a machine that is not this one, and — after the first — from the
   * one that answered first. Throws, in words, what it is not.
   */
  private answerOf(raw: unknown, first: MachineNamed | null): ConversationAnswer {
    const parsed = ConversationReply.safeParse(raw)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const where = issue?.path.length ? ` (${issue.path.join('.')})` : ''
      throw new Error(
        `an answer that is not one of the conversation's exchange came back${where}, so nothing of it is taken`,
      )
    }
    const answer = parsed.data
    if (answer.machine.id === this.me.id) {
      throw new Error(
        `an answer came back as from this machine (${this.me.name}), so nothing of it is taken`,
      )
    }
    if (first && answer.machine.id !== first.id) {
      throw new Error(
        `an answer came back from ${answer.machine.name} partway through an exchange with ${first.name}, so nothing of it is taken`,
      )
    }
    return answer
  }

  /** What to give: this record's lines after what the far side holds, or from the start where that does not agree. */
  private async giving(machine: string): Promise<NonNullable<ConversationAsk['give']>> {
    const hold = this.hold.get(machine) ?? { after: 0, h: CONVERSATION_CHAIN_START, piece: 0 }
    const out = await this.give(this.own, hold, GIVE_BYTES)
    // Who said it is not given: the far side takes what an asker gives as its own.
    return {
      after: out.after,
      h: this.own.chainAt(out.after) ?? CONVERSATION_CHAIN_START,
      lines: out.lines,
      ...(out.piece ? { piece: out.piece } : {}),
    }
  }

  // ── The files beside the records ──────────────────────────────────────────

  /** What a far side said of the files, with nothing it sent that is not a name beside a record. */
  private saidOf(answer: ConversationAnswer, from: string): BesideSaid {
    const files = answer.files
    if (!this.beside || !files) return { lacks: [], gone: [] }
    const named = (name: unknown): name is string =>
      typeof name === 'string' && BESIDE_NAME.test(name)
    const piece = files.piece
    if (piece && !(named(piece.name) && typeof piece.data === 'string')) {
      throw new Error(`${from} sent a file that is not one kept beside the conversation`)
    }
    return {
      lacks: (Array.isArray(files.lacks) ? files.lacks : [])
        .filter((one) => named(one?.name) && Number.isInteger(one.from) && one.from >= 0)
        .slice(0, BESIDE_ASKED),
      ...(piece ? { piece } : {}),
      gone: (Array.isArray(files.gone) ? files.gone : []).filter(named),
    }
  }

  /**
   * What this side lacks of the files a copy's entries name, each from the
   * bytes it holds — never one it has anywhere, its own given back included.
   */
  private async wanting(copy: Copy): Promise<{ name: string; from: number }[]> {
    const out: { name: string; from: number }[] = []
    for (const name of copy.record.beside.keys()) {
      if (out.length >= BESIDE_ASKED) break
      if (copy.have.has(name) || copy.gone.has(name) || this.held.has(name)) continue
      if (!BESIDE_NAME.test(name)) continue
      const path = join(copy.dir, name)
      if ((await sizeOf(path)) !== null) {
        copy.have.add(name)
        continue
      }
      if ((await this.found(name)) !== null) {
        this.held.add(name)
        continue
      }
      out.push({ name, from: (await sizeOf(`${path}.part`)) ?? 0 })
    }
    return out
  }

  /**
   * For what a far machine lacks: a piece of the first it lacks that this one
   * has, in at most `bytes`, and the ones it has nowhere — leaving out one a
   * copy here is still waiting for, which may yet come.
   */
  private async filesFor(
    machine: string,
    lacks: readonly { name: string; from: number }[],
    bytes: number,
  ): Promise<{ piece?: BesidePiece; gone: string[] }> {
    if (!this.beside) return { gone: [] }
    const gone: string[] = []
    let piece: BesidePiece | undefined
    for (const { name, from } of lacks) {
      const path = await this.found(name)
      if (path === null) {
        if (!this.coming(name, machine)) gone.push(name)
        continue
      }
      if (piece || bytes === 0) continue
      piece = (await this.pieceOf(path, name, from, bytes)) ?? undefined
      if (!piece) gone.push(name)
    }
    return { ...(piece ? { piece } : {}), gone }
  }

  /**
   * Whether another round would move a file: the far machine lacks one this
   * one would give or say it has nowhere, or this one wants one it did not
   * ask for in the round just made.
   */
  private async unsettled(
    machine: string,
    lacks: readonly { name: string; from: number }[],
    copy: Copy,
    asked: readonly { name: string }[],
  ): Promise<boolean> {
    for (const { name } of lacks) {
      if ((await this.found(name)) !== null || !this.coming(name, machine)) return true
    }
    const before = new Set(asked.map((one) => one.name))
    return (await this.wanting(copy)).some((one) => !before.has(one.name))
  }

  /** Where a file is here: where this record's entries say, beside this record, or in a copy. */
  private async found(name: string): Promise<string | null> {
    const places = [
      this.own.beside.get(name),
      this.beside ? join(this.beside, name) : null,
      ...[...this.copies.values()].map((copy) => join(copy.dir, name)),
    ]
    for (const path of places) if (path && (await sizeOf(path)) !== null) return path
    return null
  }

  /** Whether a copy here other than `except`'s names a file it does not have yet. */
  private coming(name: string, except: string): boolean {
    for (const [id, copy] of this.copies) {
      if (id === except || copy.gone.has(name) || copy.have.has(name)) continue
      if (copy.record.beside.has(name)) return true
    }
    return false
  }

  /** A piece of a file from `from` — from its start where it is shorter — or null, said, where it cannot be read. */
  private async pieceOf(
    path: string,
    name: string,
    from: number,
    bytes: number,
  ): Promise<BesidePiece | null> {
    try {
      const handle = await open(path, 'r')
      try {
        const { size } = await handle.stat()
        const at = from <= size ? from : 0
        const buffer = Buffer.alloc(Math.min(bytes, size - at))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, at)
        return {
          name,
          from: at,
          data: buffer.subarray(0, bytesRead).toString('base64'),
          done: at + bytesRead >= size,
        }
      } finally {
        await handle.close()
      }
    } catch (err) {
      this.warnOnce(
        name,
        `${name} beside the conversation could not be read to send: ${String(err)}`,
      )
      return null
    }
  }

  /** A piece of a file into a copy's folder: appended where it follows, begun again from its start, else dropped. */
  private async takeFile(copy: Copy, piece: BesidePiece): Promise<void> {
    const path = join(copy.dir, piece.name)
    const part = `${path}.part`
    if (piece.from !== 0 && piece.from !== ((await sizeOf(part)) ?? 0)) return
    const data = Buffer.from(piece.data, 'base64')
    // A file whose last piece never comes grows a `.part` for ever: all of it
    // is counted against the room every machine's gifts share here.
    if (!(await this.room.fits(data.length, Date.now()))) {
      this.warnOnce(
        `room ${piece.name}`,
        `${piece.name} from ${copy.name} was not taken: ${this.room.says()}`,
      )
      // Not asked for again while this window runs, or the exchange asks for
      // it every round for ever; the next one to open asks once more.
      copy.gone.add(piece.name)
      await rm(part, { force: true })
      return
    }
    await mkdir(dirname(part), { recursive: true })
    if (piece.from === 0) await writeFile(part, data, { mode: 0o600 })
    else await appendFile(part, data, { mode: 0o600 })
    this.room.spent(data.length)
    if (!piece.done) return
    await rename(part, path)
    copy.have.add(piece.name)
  }

  /** A copy's files beside this record, where the entries taken in from it name them. Never throws. */
  private async place(copy: Copy): Promise<void> {
    if (!this.beside) return
    for (const name of copy.have) {
      if (this.placed.has(name)) continue
      const to = join(this.beside, name)
      try {
        if ((await sizeOf(to)) === null) {
          await mkdir(dirname(to), { recursive: true })
          // A clone where the disk can make one, so the two cost the space once.
          await copyFile(join(copy.dir, name), to, constants.COPYFILE_FICLONE)
        }
        this.placed.add(name)
      } catch (err) {
        this.warnOnce(
          name,
          `${name} from ${copy.name} could not be put beside the conversation: ${String(err)}`,
        )
      }
    }
  }

  private warnOnce(name: string, text: string): void {
    if (this.warned.has(name)) return
    this.warned.add(name)
    this.opts.warn?.(text)
  }

  // ── Settling ──────────────────────────────────────────────────────────────

  /**
   * Make every copy part of this machine's own record: adopt one that holds
   * all of it and more, and merge one that forked from it — the second only
   * where `merging` says the caller holds the lease. Appends through `take`;
   * the harness reading it again is the caller's, between turns.
   */
  settle(merging: boolean): Promise<Settled[]> {
    return this.serially(() => this.settleNow(merging))
  }

  private async settleNow(merging: boolean): Promise<Settled[]> {
    const out: Settled[] = []
    for (const copy of this.copies.values()) {
      await this.own.look()
      this.knownFrom ??= this.own.entries
      await copy.record.look()
      out.push(await this.settleOne(copy, merging))
      await this.place(copy)
      // Who said what this record now holds is its own to say (`whoseAt`).
      await this.own.look()
      for (const at of copy.said.keys())
        if (this.own.placeOf(at) !== undefined) copy.said.delete(at)
    }
    return out
  }

  private async settleOne(copy: Copy, merging: boolean): Promise<Settled> {
    const strange = this.own.unknown ?? copy.record.unknown
    if (strange) {
      return {
        from: copy.name,
        took: 0,
        refused: `a line of a shape Tade does not know is in the conversation (${strange}), so what ${copy.name} said is not taken in: it does not guess at it`,
      }
    }
    const pairing = copy.pairing
    await pairing.look()
    if (pairing.onlyB.size === 0) return { from: copy.name, took: 0 }
    if (pairing.onlyA.size === 0) return this.adopt(copy)
    if (!merging) return { from: copy.name, took: 0 }
    if (pairing.clash !== null) {
      return {
        from: copy.name,
        took: 0,
        refused: clashSays(this.me.name, copy.name, pairing.clash),
      }
    }
    const mine = await this.entriesOf(this.own, pairing.onlyA)
    const theirs = await this.entriesOf(copy.record, pairing.onlyB)
    const merged = mergeOwn(
      this.opts.format,
      { name: this.me.name, own: mine },
      { name: copy.name, own: theirs },
      (id) => this.own.has(id) || copy.record.has(id),
    )
    if (!merged.ok) return { from: copy.name, took: 0, refused: merged.why }
    const appendix = [...theirs.map((entry) => entry.text), ...merged.added]
    const said = this.saidIn(copy, appendix)
    await this.opts.take(appendix, merged.fork.leaf)
    return {
      from: copy.name,
      took: appendix.length,
      merged: {
        trunk: merged.fork.trunk,
        other: merged.fork.other,
        left: merged.fork.left,
      },
      said,
    }
  }

  /**
   * A copy that holds all of this record and more: what it adds, appended in
   * its order, a piece at a time — the first time two machines meet, it is
   * the whole conversation. Stopped partway, what was not taken yet is taken
   * the next time.
   */
  private async adopt(copy: Copy): Promise<Settled> {
    const said = new Map<string, string>()
    const wanted = new Set(copy.pairing.onlyB)
    let took = 0
    while (wanted.size > 0) {
      const { ids, lines } = await copy.record.only(wanted, ADOPT_BYTES)
      if (lines.length === 0) break
      for (const one of this.saidIn(copy, lines)) said.set(one.at, one.on)
      await this.opts.take(lines, lastOnPath(this.opts.format, lines))
      took += lines.length
      for (const id of ids) wanted.delete(id)
    }
    return {
      from: copy.name,
      took,
      merged: null,
      said: [...said].map(([at, on]) => ({ at, on })),
    }
  }

  /** A record's entries of these ids, read back, in its order. */
  private async entriesOf(
    record: ConversationRecord,
    ids: ReadonlySet<string>,
  ): Promise<ConversationEntry[]> {
    const out: ConversationEntry[] = []
    for (const line of (await record.only(ids)).lines) {
      const read = this.opts.format.read(line)
      if (read.kind === 'entry') out.push(read)
    }
    return out
  }

  /**
   * Who said each of the lines about to be taken in from `copy`, written down
   * (`saidOn`) as its machine said it, and the ones another machine said, once
   * each. A line written when one this record holds was is a merge's copy of
   * it, and is whoever's that one is (`whoseAt`); the marker a merge here
   * writes is nobody's.
   */
  private saidIn(copy: Copy, lines: readonly string[]): { at: string; on: string }[] {
    const out = new Map<string, string>()
    for (const line of lines) {
      const at = this.writtenAt(line)
      if (at === '' || this.own.placeOf(at) !== undefined) continue
      if (!this.saidOn.has(at)) this.saidOn.set(at, copy.said.get(at) ?? null)
      const on = this.saidOn.get(at)
      if (on && on !== this.me.name) out.set(at, on)
    }
    return [...out].map(([at, on]) => ({ at, on }))
  }
}

/** Where a copy stands, as a cursor the far side gives from. */
function holdOf(copy: Copy): { after: number; h: string; piece?: number } {
  const after = copy.record.entries
  return {
    after,
    h: copy.record.chainAt(after) ?? CONVERSATION_CHAIN_START,
    ...(copy.piece ? { piece: copy.piece.length } : {}),
  }
}

/** The last entry of these on the main path: where the harness comes back to. */
function lastOnPath(format: ConversationFormat, lines: readonly string[]): string | null {
  for (let n = lines.length - 1; n >= 0; n--) {
    const read = format.read(lines[n] as string)
    if (read.kind === 'entry' && !read.side) return read.id
  }
  return null
}

/** A file's size, or null where there is none. */
async function sizeOf(path: string): Promise<number | null> {
  const found = await stat(path).catch(ifMissing(null))
  return found?.isFile() ? found.size : null
}

/** What a machine calls itself, beside its copy, so a hub that restarts names it. */
async function writeName(home: string, machine: MachineNamed): Promise<void> {
  const path = join(feedDir(home, machine.id), 'conversation.name')
  if ((await readFile(path, 'utf8').catch(ifMissing(null))) === machine.name) return
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, machine.name, { mode: 0o600 })
}
