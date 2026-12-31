import { randomUUID } from 'node:crypto'
import type { LaneId } from '@tade/core'
import { LaneClosedError, LaneNotFoundError, type Piece } from '@tade/drivers-core'
import type { TerminalSide } from '@tade/protocol/serve'
import {
  type Drawn,
  type From,
  inTime,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  SHELL_PAGE,
  type ShellCall,
  type ShellCursor,
  type ShellFrame,
  type ShellLines,
  type ShellRaw,
  type ShellRow,
  type ShellWhy,
  screenWithoutCredentials,
  type WebShellActing,
  type WebShells,
  withoutCredentials,
} from '@tade/web'
import type { Workbench } from '@tade/workbench'
import { typeableOf } from './shell-lane.ts'

// This machine's terminals, for the Desk: what they show, and the one act on them.
// An agent's own lane is one too, for following and typing into (its Screen tab),
// and never for closing: stopping an agent is `stop`, which keeps its spec.
//
// **A terminal nobody has open costs nothing**: it is read only while a page
// follows it, when it prints, one read at a time with a deadline, and never
// faster than three times what the last read took. What is read is the screen
// and a little above it; what is further back is read when somebody scrolls to
// it, a page at a time.
//
// **What leaves is the drawn rows with keys and credentials taken out**
// (`screenWithoutCredentials`), read with more rows round them than are sent, so
// a key the edge would cut in two is seen whole, and with what this terminal has
// shown of keys before, so a piece of one is known where nothing beside it says so.
//
// A page is sent what changed since its revision: each line keeps the revision
// it last changed at, so a page that lost the connection is caught up from any.

/** Lines above the screen that are sent with it. */
const ABOVE = 40
/** Lines above the screen a full terminal starts its scrollback with: raw, nothing taken out. */
const RAW_ABOVE = 1_000
/** Lines read round what is sent and never sent: a long private key is 60, of 64 columns each. */
const ROUND = 60
const roundAt = (cols: number) => ROUND * Math.ceil(64 / cols)
/** The most keys remembered of one terminal, and of how many terminals. */
const FOUND = 64
const TERMINALS = 100
/** Lines after a page further back, which the page meets its own by. */
export const OVERLAP = 4
const READ_MS = 1_500
/** The least time between two reads of one terminal, and how long after a read that failed. */
const GAP_MS = 40
const AGAIN_MS = 1_000
/** How long a terminal is kept ready after the last page left it. */
const IDLE_MS = 4_000

const LATE = Symbol('late')

export interface ShellDoors {
  client: Pick<
    Workbench,
    | 'lanes'
    | 'lane'
    | 'openTerminal'
    | 'closeLane'
    | 'setTitle'
    | 'write'
    | 'paste'
    | 'resize'
    | 'piece'
    | 'watch'
  > & { readonly scope?: unknown }
  /** The projects open here. */
  projects(): ReadonlySet<string>
  /** Where a task works, or null for one that is not here. */
  worktreeOf(task: string): string | null
  /** What an agent is called, for its shell's name. */
  nameOf(task: string): string
  acting(): boolean
  /** Whether this Tade opens project terminals; a server's held Tade does not. */
  opens?(): boolean
  known(): readonly string[]
  /** A terminal was opened or closed: the window looks again. */
  moved(): void
  trouble(err: Error): void
  now(): number
}

interface Line {
  text: string
  rev: number
}

interface Looked {
  all: number
  top: number
  lines: Line[]
  cols: number
  rows: number
  cursor: { line: number; column: number }
  own: boolean
  reset: number
}

interface Held {
  id: LaneId
  since: number
  record: string
  rev: number
  /**
   * How many of its oldest lines have gone since it was first read: one that
   * keeps no more drops one for each it prints, and a line's number on a page
   * stays the same line's.
   */
  dropped: number
  /** Null until it was read. */
  look: Looked | null
  gone: boolean
  failed: boolean
  dirty: boolean
  reading: boolean
  took: number
  ended: number
  timer: ReturnType<typeof setTimeout> | null
  idle: ReturnType<typeof setTimeout> | null
  waiting: Set<() => void>
  stop: () => void
  /** The size it had before a page here made it another, and the one it was made. */
  sized: { was: Size; set: Size } | null
}

interface Size {
  cols: number
  rows: number
}

/** What cleaning a terminal's rows takes to be known of it: in memory, and nowhere else. */
interface Seen {
  widths: Set<number>
  found: Set<string>
}

const same = (a: Size, b: Size) => a.cols === b.cols && a.rows === b.rows

export class Shells implements WebShells, WebShellActing {
  private readonly doors: ShellDoors
  private readonly held = new Map<string, Held>()
  /** Kept when the last page leaves: what it shows next is still the same terminal's. */
  private readonly seen = new Map<string, Seen>()
  /**
   * Which devices hold an agent's keyboard, by `id@since`: in memory, and gone
   * when acting is turned off (`actingChanged`), when the agent's lane ends, or
   * when the window closes. Typing into an agent's screen from a device asks it.
   */
  private readonly takes = new Map<string, Set<string>>()
  /** Takes let go of because acting went off, each told once to that device's follow. */
  private readonly letGo = new Map<string, Set<string>>()

  constructor(doors: ShellDoors) {
    this.doors = doors
  }

  /** Declared by the machine, never inferred from the lanes a list happens to hold. */
  opens(): boolean {
    if (this.doors.opens !== undefined) return this.doors.opens()
    // A server's held Tade has a scope and only its agents' lanes; a local Tade and a test double do not.
    return this.doors.client.scope === undefined || this.doors.client.scope === null
  }

  unlocked(): boolean {
    return this.doors.acting()
  }

  /**
   * Which there are, including an agent's own screen marked `agent: true`; `device` is asked
   * whether it holds its keyboard. Away filters agent rows out of Terminals lists and counts.
   */
  list(device?: string): readonly ShellRow[] {
    this.actingChanged()
    const projects = this.doors.projects()
    return this.doors.client.lanes().flatMap((lane) => {
      const place = typeableOf(lane, projects)
      if (place === null) return []
      const name = lane.title || lane.id.split('/').slice(1).join(' ')
      const taken =
        place.agent && device !== undefined
          ? (this.takes.get(`${lane.id}@${lane.startedAt}`)?.has(device) ?? false)
          : false
      return [
        {
          id: lane.id,
          since: lane.startedAt,
          ...place,
          name: withoutCredentials(name, this.doors.known()),
          ...(place.agent ? { taken } : {}),
        },
      ]
    })
  }

  /** Whether `device` holds the keyboard of the agent's lane `id@since`. */
  holds(id: string, since: number, device: string): boolean {
    return this.takes.get(`${id}@${since}`)?.has(device) ?? false
  }

  /**
   * Acting may have been turned off: every take is let go of, and each follow
   * that held one ends `let go`. Called as a setting changes and at every look.
   */
  actingChanged(): void {
    if (this.doors.acting() || this.takes.size === 0) return
    for (const [key, devices] of this.takes) {
      for (const device of devices) {
        const told = this.letGo.get(device) ?? new Set<string>()
        told.add(key)
        this.letGo.set(device, told)
      }
      const held = this.held.get(key)
      if (held !== undefined) this.tell(held)
    }
    this.takes.clear()
  }

  async follow(
    id: string,
    since: number,
    cursor: ShellCursor | null,
    signal: AbortSignal,
    device?: string,
  ): Promise<ShellFrame | { why: ShellWhy }> {
    const key = `${id}@${since}`
    while (!signal.aborted) {
      this.actingChanged()
      if (device !== undefined && this.letGo.get(device)?.delete(key) === true)
        return { why: 'let go' }
      const held = this.holding(id, since)
      if (held === null) return { why: 'gone' }
      const frame = frameOf(held, cursor)
      if (frame !== null) return frame
      if (held.gone) return { why: 'gone' }
      if (held.look === null && held.failed) return { why: 'unread' }
      await this.changed(held, signal)
    }
    return { why: 'gone' }
  }

  /**
   * Its own bytes, for a device at this machine's own door: the screen as it is
   * drawn now — the lines kept above it too, to a VT's scrollback — then every
   * byte it prints after. Listened for before the screen is read, and what
   * came while it was read is dropped rather than drawn twice: a repaint, or
   * ctrl+l, puts right what fell between.
   */
  async raw(
    id: string,
    since: number,
    bytes: (data: Uint8Array) => void,
    ended: (why: ShellWhy) => void,
  ): Promise<ShellRaw | { why: ShellWhy }> {
    const lane = this.shell(id, since)
    if (lane === null) return { why: 'gone' }
    let live = false
    let stopped = false
    let stop = () => {}
    try {
      const watched = await this.doors.client.watch(
        id as LaneId,
        (chunk) => {
          if (live && !stopped) bytes(chunk)
        },
        {
          lines: 1,
          onExit: () => {
            if (!stopped) ended('gone')
          },
        },
      )
      stop = watched.stop
      const rows = lane.spec.rows ?? 24
      const piece = await this.read(id, rows + RAW_ABOVE)
      if (piece === null) {
        stop()
        return { why: 'unread' }
      }
      live = true
      const { screen } = piece
      return {
        rows: piece.rows,
        cols: lane.spec.cols ?? 80,
        height: screen.rows,
        cursor: { line: piece.rows.length - 1 - screen.cursor.back, column: screen.cursor.column },
        stop: () => {
          stopped = true
          stop()
        },
      }
    } catch (err) {
      stop()
      return { why: isGone(err) ? 'gone' : this.said(id, err) }
    }
  }

  async older(id: string, since: number, before: number): Promise<ShellLines> {
    const none = (why: ShellWhy): ShellLines => ({ why, from: before, lines: [] })
    if (this.shell(id, since) === null) return none('gone')
    const dropped = this.held.get(`${id}@${since}`)?.dropped ?? 0
    const end = before - dropped
    // Those lines have gone, so there is nothing further back.
    if (end <= 0) return { why: null, from: before, lines: [] }
    try {
      const to = end + OVERLAP
      const round = roundAt(this.cols(id))
      const piece = await this.read(id, SHELL_PAGE + OVERLAP + 2 * round, to + round)
      if (piece === null) return none('unread')
      const first = Math.max(piece.from, end - SHELL_PAGE)
      const rows = this.clean(id, since, piece)
      const lines = rows.slice(first - piece.from, to - piece.from)
      return { why: null, from: first + dropped, lines }
    } catch (err) {
      return none(isGone(err) ? 'gone' : this.said(id, err))
    }
  }

  /**
   * A lane's own bytes as a `tade/1` channel carries them, for a socket at this
   * machine's own door (`AwayBackend.terminal`): its screen as it is drawn now,
   * written out as a VT would be told it — its lines, then the cursor — then
   * every byte it prints; keys typed on a `take` go to it, and a resize is this
   * device's to make, as the window's own is. Only one of the terminals listed.
   */
  async lane(
    name: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<TerminalSide | string> {
    const lane = this.doors.client.lane(name as LaneId)
    if (lane === null || typeableOf(lane, this.doors.projects()) === null)
      return `there is no terminal ${name} here`
    let early: Uint8Array[] | null = []
    const got = await this.raw(
      name,
      lane.startedAt,
      (chunk) => (early === null ? bytes(chunk) : early.push(chunk)),
      (why) => ended(SHELL_WHYS_SAID[why]),
    )
    if ('why' in got) {
      early = null
      return SHELL_WHYS_SAID[got.why]
    }
    bytes(new TextEncoder().encode(repaintOf(got)))
    for (const chunk of early) bytes(chunk)
    early = null
    const { client } = this.doors
    const at = name as LaneId
    return {
      write: (data) => {
        if (mode === 'take')
          void client.write(at, data).catch((err: unknown) => this.quiet(name, err))
      },
      resize: (cols, rows) => {
        const size = { cols: within(cols, 20, 500), rows: within(rows, 4, 200) }
        void client
          .resize(at, size.cols, size.rows, { used: true })
          .catch((err: unknown) => this.quiet(name, err))
      },
      close: () => got.stop(),
    }
  }

  /** What went wrong writing to a lane, said unless it was only that the lane had gone. */
  private quiet(id: string, err: unknown): void {
    if (!isGone(err)) this.said(id, err)
  }

  async act(call: ShellCall, from: From, here = false): Promise<Outcome> {
    if (call.do === 'open') return this.open(call)
    const lane = this.shell(call.id, call.since)
    if (lane === null) throw new Moved(`${call.id} is not the terminal that page shows`, 'gone')
    const { client } = this.doors
    const on = call.id as LaneId
    const key = `${call.id}@${call.since}`
    const device = from.how === 'remote' ? from.device : 'you'
    if (call.do === 'take' || call.do === 'let go') {
      if (lane.kind !== 'agent') throw new NotOffered('only an agent’s keyboard is taken')
      const devices = this.takes.get(key) ?? new Set<string>()
      if (call.do === 'take') {
        if (devices.has(device)) return { did: false, rev: call.id, said: 'it is yours already' }
        this.takes.set(key, devices.add(device))
        return { did: true, rev: call.id, said: 'taken' }
      }
      if (!devices.delete(device)) return { did: false, rev: call.id, said: 'it was not yours' }
      if (devices.size === 0) this.takes.delete(key)
      return { did: true, rev: call.id, said: 'given back' }
    }
    // An agent's screen is watched until this device takes its keyboard.
    if ((call.do === 'type' || call.do === 'resize') && lane.kind === 'agent' && !here) {
      if (!this.takes.get(key)?.has(device))
        throw new NotOffered('take the agent’s keyboard before typing into its screen')
    }
    if (call.do === 'close' && lane.kind === 'agent') {
      throw new NotOffered('an agent is stopped from its menu, never closed as a terminal')
    }
    if (call.do === 'rename') {
      // As the window's own Rename… on a terminal: the lane's title, nothing else.
      if (lane.kind === 'agent') throw new NotOffered('an agent is renamed from its menu')
      const name = call.name.trim()
      if (lane.title === name)
        return { did: false, rev: call.id, said: 'it is called that already' }
      await client.setTitle(on, name)
      this.doors.moved()
      return { did: true, rev: call.id, said: 'renamed' }
    }
    if (call.do === 'type') {
      if (call.pasted) await client.paste(on, call.data)
      else await client.write(on, call.data)
      return { did: true, rev: call.id, said: 'typed' }
    }
    if (call.do === 'resize') {
      const set = { cols: call.cols, rows: call.rows }
      const was = { cols: lane.spec.cols ?? 80, rows: lane.spec.rows ?? 24 }
      if (same(was, set)) return { did: false, rev: call.id, said: 'it is that size' }
      // Both of them before it is: rows of either may be read while it changes.
      this.seenOf(call.id, call.since).widths.add(was.cols).add(set.cols)
      await client.resize(on, set.cols, set.rows, { used: true })
      const held = this.holding(call.id, call.since)
      if (held !== null) {
        // What to put back once nobody here has it open: only a size that is still ours.
        const ours = held.sized !== null && same(held.sized.set, was)
        held.sized = { was: ours ? (held.sized?.was ?? was) : was, set }
        this.wake(held)
        if (held.waiting.size === 0) this.rest(held)
      }
      return { did: true, rev: call.id, said: 'resized' }
    }
    await client.closeLane(on)
    this.doors.moved()
    return { did: true, rev: call.id, said: 'closed' }
  }

  /** Let go of everything: the listener is closing. */
  stop(): void {
    for (const held of [...this.held.values()]) this.drop(held)
    this.takes.clear()
    this.letGo.clear()
  }

  private async open(call: Extract<ShellCall, { do: 'open' }>): Promise<Outcome> {
    const { client } = this.doors
    const { project, task, cols, rows } = call
    if (!this.doors.projects().has(project)) throw new NotThere(`${project} is not open here`)
    // One door, whichever page asked: a terminal of the project's, which the window has along its
    // bottom and the orchestrator's tools list. Asked for from an agent, it starts where that works.
    let at: { cwd: string; name: string } | null = null
    if (task !== '') {
      if (!task.startsWith(`${project}/`)) throw new NotOffered(`${task} is not in ${project}`)
      const cwd = this.doors.worktreeOf(task)
      if (cwd === null) throw new NotThere(`${task} does not work here`)
      at = { cwd, name: `${this.doors.nameOf(task)} shell` }
    }
    const { id } = await client.openTerminal({ project, cols, rows, ...at })
    this.doors.moved()
    const since = client.lane(id as LaneId)?.startedAt ?? 0
    // Its name and when it started, for the page to follow it by.
    return { did: true, rev: `${id}@${since}`, said: 'opened' }
  }

  private shell(id: string, since: number) {
    const lane = this.doors.client.lane(id as LaneId)
    if (lane === null || lane.startedAt !== since) return null
    return typeableOf(lane, this.doors.projects()) === null ? null : lane
  }

  /** What is held of a terminal, started where nobody had it; null for one that is not there. */
  private holding(id: string, since: number): Held | null {
    const key = `${id}@${since}`
    const found = this.held.get(key)
    if (found !== undefined) return found
    if (this.shell(id, since) === null) return null
    const held: Held = {
      id: id as LaneId,
      since,
      record: randomUUID().slice(0, 8),
      rev: 0,
      dropped: 0,
      look: null,
      gone: false,
      failed: false,
      dirty: true,
      reading: false,
      took: 0,
      ended: 0,
      timer: null,
      idle: null,
      waiting: new Set(),
      stop: () => {},
      sized: null,
    }
    this.held.set(key, held)
    this.doors.client
      .watch(held.id, () => this.wake(held), { lines: 1, onExit: () => this.over(held) })
      .then(({ stop }) => {
        // Let go while it was being watched.
        if (this.held.get(key) !== held) return stop()
        held.stop = stop
        // A watch hears nothing until its first capture is back, which a starting
        // emulator thread answers seconds late: what was printed meanwhile woke no read.
        this.wake(held)
      })
      .catch((err: unknown) => (isGone(err) ? this.over(held) : this.said(id, err)))
    this.wake(held)
    return held
  }

  /** Until it is looked at again, or nobody waits any more. */
  private changed(held: Held, signal: AbortSignal): Promise<void> {
    if (held.idle !== null) clearTimeout(held.idle)
    held.idle = null
    return new Promise((resolve) => {
      const done = () => {
        held.waiting.delete(done)
        signal.removeEventListener('abort', done)
        if (held.waiting.size === 0) this.rest(held)
        resolve()
      }
      held.waiting.add(done)
      signal.addEventListener('abort', done)
    })
  }

  private rest(held: Held): void {
    if (held.idle !== null) clearTimeout(held.idle)
    held.idle = setTimeout(() => {
      if (held.waiting.size === 0) this.drop(held)
    }, IDLE_MS)
    held.idle.unref?.()
  }

  private drop(held: Held): void {
    this.held.delete(`${held.id}@${held.since}`)
    if (held.timer !== null) clearTimeout(held.timer)
    if (held.idle !== null) clearTimeout(held.idle)
    held.stop()
    held.gone = true
    this.tell(held)
    this.sizeBack(held)
  }

  /** The size it had before a page here changed it, unless somebody changed it since. */
  private sizeBack(held: Held): void {
    const { sized } = held
    if (sized === null) return
    const lane = this.shell(held.id, held.since)
    if (lane === null) return
    const now = { cols: lane.spec.cols ?? 80, rows: lane.spec.rows ?? 24 }
    if (!same(now, sized.set)) return
    this.doors.client
      .resize(held.id, sized.was.cols, sized.was.rows)
      .catch((err: unknown) => (isGone(err) ? undefined : this.said(held.id, err)))
  }

  private over(held: Held): void {
    held.gone = true
    this.seen.delete(`${held.id}@${held.since}`)
    // A lane that ended takes nobody's keyboard with it to the next of its name.
    this.takes.delete(`${held.id}@${held.since}`)
    this.tell(held)
  }

  private tell(held: Held): void {
    for (const one of [...held.waiting]) one()
  }

  /** It printed, or somebody came: read it once the last read is far enough behind. */
  private wake(held: Held): void {
    held.dirty = true
    if (held.reading || held.timer !== null || held.gone) return
    const gap = Math.max(GAP_MS, held.took * 3)
    const left = held.ended === 0 ? 0 : held.ended + gap - this.doors.now()
    this.due(held, Math.max(0, left))
  }

  private due(held: Held, ms: number): void {
    held.timer = setTimeout(() => {
      held.timer = null
      void this.look(held)
    }, ms)
    held.timer.unref?.()
  }

  private async look(held: Held): Promise<void> {
    held.reading = true
    held.dirty = false
    const began = this.doors.now()
    let failed = false
    try {
      const rows = this.shell(held.id, held.since)?.spec.rows ?? 24
      const piece = await this.read(held.id, rows + ABOVE + roundAt(this.cols(held.id)))
      if (piece === null) failed = true
      else this.took(held, piece)
    } catch (err) {
      if (isGone(err)) held.gone = true
      else {
        failed = true
        if (!held.failed) this.said(held.id, err)
      }
    }
    held.reading = false
    held.failed = failed
    held.ended = this.doors.now()
    held.took = held.ended - began
    this.tell(held)
    if (held.gone || this.held.get(`${held.id}@${held.since}`) !== held) return
    if (failed) this.due(held, AGAIN_MS)
    else if (held.dirty) this.wake(held)
  }

  private took(held: Held, piece: Piece): void {
    const { screen } = piece
    const lane = this.doors.client.lane(held.id)
    const clean = this.clean(held.id, held.since, piece)
    const real = Math.max(piece.from, screen.lines - screen.rows - ABOVE)
    const texts = clean.slice(real - piece.from)
    const was = held.look
    held.dropped += was === null ? 0 : shifted(was, texts, real + held.dropped)
    const top = real + held.dropped
    const all = screen.lines + held.dropped
    const next = held.rev + 1
    const cols = lane?.spec.cols ?? 80
    const own = screen.scrolling !== 'window'
    // What was above the screen is written already: another word there is another reading of it.
    const settled = was === null ? 0 : was.all - was.rows
    let reset =
      was === null || cols !== was.cols || own !== was.own || all < settled ? next : was.reset
    let moved = reset === next
    const lines = texts.map((text, n): Line => {
      const at = top + n
      const before = was === null ? undefined : was.lines[at - was.top]
      if (before !== undefined && before.text === text) return before
      if (before !== undefined && at < settled) reset = next
      moved = true
      return { text, rev: next }
    })
    const look = {
      all,
      top,
      lines,
      cols,
      rows: screen.rows,
      cursor: { line: all - 1 - screen.cursor.back, column: screen.cursor.column },
      own,
      reset,
    }
    moved ||=
      was === null ||
      was.all !== look.all ||
      was.top !== look.top ||
      was.rows !== look.rows ||
      was.cursor.line !== look.cursor.line ||
      was.cursor.column !== look.cursor.column
    held.look = look
    if (moved) held.rev = next
  }

  private cols(id: string): number {
    return this.doors.client.lane(id as LaneId)?.spec.cols ?? 80
  }

  private seenOf(id: string, since: number): Seen {
    const key = `${id}@${since}`
    const was = this.seen.get(key)
    // The one read last is last, so what goes is what was read longest ago.
    this.seen.delete(key)
    const seen = was ?? { widths: new Set(), found: new Set() }
    this.seen.set(key, seen)
    for (const old of [...this.seen.keys()].slice(0, -TERMINALS)) this.seen.delete(old)
    return seen
  }

  /** Its rows as they may be sent, read with what it has shown before. */
  private clean(id: string, since: number, piece: Piece): string[] {
    const seen = this.seenOf(id, since)
    seen.widths.add(this.cols(id))
    const { lines, cursor } = piece.screen
    const open = lines - 1 - cursor.back - piece.from
    const out = cleaned(piece.rows, this.doors.known(), { ...seen, widths: [...seen.widths], open })
    seen.found = new Set(wholeOf(seen.found))
    return out
  }

  /** A stretch of it, or null where the driver did not answer in time. */
  private async read(id: string, lines: number, before?: number): Promise<Piece | null> {
    const asked = { lines, styled: true, ...(before === undefined ? {} : { before }) }
    const piece = await inTime<Piece | typeof LATE>(
      this.doors.client.piece(id as LaneId, asked),
      READ_MS,
      LATE,
    )
    return piece === LATE ? null : piece
  }

  private said(id: string, err: unknown): 'unread' {
    const why = err instanceof Error ? err.message : String(err)
    this.doors.trouble(new Error(`the away view could not read ${id}: ${why}`))
    return 'unread'
  }
}

const within = (n: number, least: number, most: number) => Math.max(least, Math.min(most, n))

/** The words for a `why`, as a channel's end says them. */
const SHELL_WHYS_SAID: Record<ShellWhy, string> = {
  off: 'this Tade does not show its terminals here',
  gone: 'this terminal is closed',
  unread: 'this terminal could not be read',
  'let go': 'the keyboard was given back',
}

/**
 * A screen as a VT is told it from nothing: cleared, its lines — those above
 * the screen go into the VT's own scrollback as they scroll off — and the
 * cursor put where typing appears. Rows carry their SGR colour and nothing else.
 */
export function repaintOf(screen: Pick<ShellRaw, 'rows' | 'height' | 'cursor'>): string {
  const { rows, height, cursor } = screen
  const top = Math.max(0, rows.length - height)
  const row = Math.max(1, cursor.line - top + 1)
  return `\x1b[0m\x1b[2J\x1b[3J\x1b[H${rows.join('\x1b[0m\r\n')}\x1b[0m\x1b[${row};${cursor.column + 1}H`
}

const isGone = (err: unknown) => err instanceof LaneNotFoundError || err instanceof LaneClosedError

/** What a page that holds `cursor` is sent, or null where it holds all of it. */
function frameOf(held: Held, cursor: ShellCursor | null): ShellFrame | null {
  const { look, record, rev } = held
  if (look === null) return null
  const mine = cursor !== null && cursor.record === record && cursor.rev <= rev ? cursor.rev : null
  if (mine === rev) return null
  return {
    why: null,
    record,
    rev,
    all: look.all,
    top: look.top,
    reset: mine === null || look.reset > mine,
    cols: look.cols,
    rows: look.rows,
    cursor: look.cursor,
    own: look.own,
    lines: look.lines.flatMap((line, n): [number, string][] =>
      mine === null || line.rev > mine ? [[look.top + n, line.text]] : [],
    ),
  }
}

/** The fewest lines with words that say a reading is the same one, moved. */
const SURE = 3

/** How many lines its start has moved on by, where what was written is the same lines further up. */
function shifted(was: Looked, texts: readonly string[], top: number): number {
  const settled = was.all - was.rows
  for (let by = 0; by < ABOVE; by++) {
    let said = 0
    const same = texts.every((text, n) => {
      const at = top + n + by
      if (at < was.top || at >= settled) return true
      if (was.lines[at - was.top]?.text !== text) return false
      if (text.trim() !== '') said += 1
      return true
    })
    // Where nothing moved nothing has to be sure, and neither does what cannot be told.
    if (same && (by === 0 || said >= SURE)) return by
  }
  return 0
}

/** Rows with keys and credentials taken out, and as many of them as there were. */
export function cleaned(
  rows: readonly string[],
  known: readonly string[],
  drawn?: Drawn,
): string[] {
  if (rows.length === 0) return []
  return screenWithoutCredentials(rows.join('\n'), known, drawn).split('\n')
}

/** The newest keys, and none that is the start of another: one is found again at each key typed. */
function wholeOf(found: ReadonlySet<string>): string[] {
  const whole: string[] = []
  for (const key of [...found].reverse()) {
    if (whole.length === FOUND) break
    if (!whole.some((one) => one.startsWith(key))) whole.push(key)
  }
  return whole.reverse()
}
