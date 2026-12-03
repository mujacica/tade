import { randomUUID } from 'node:crypto'
import type { LaneId } from '@tade/core'
import { LaneClosedError, LaneNotFoundError, type Piece } from '@tade/drivers-core'
import {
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
  type ShellRow,
  type ShellWhy,
  type WebShellActing,
  type WebShells,
  withoutCredentials,
} from '@tade/web'
import type { Workbench } from '@tade/workbench'
import { shellBeside, shellOf } from './shell-lane.ts'

// This machine's terminals, for the Desk: what they show, and the one act on them.
//
// **A terminal nobody has open costs nothing**: it is read only while a page
// follows it, when it prints, one read at a time with a deadline, and never
// faster than three times what the last read took. What is read is the screen
// and a little above it; what is further back is read when somebody scrolls to
// it, a page at a time.
//
// **What leaves is the drawn rows with keys and credentials taken out**
// (`withoutCredentials`), read with more rows round them than are sent, so a
// key the edge would cut in two is seen whole.
//
// A page is sent what changed since its revision: each line keeps the revision
// it last changed at, so a page that lost the connection is caught up from any.

/** Lines above the screen that are sent with it. */
const ABOVE = 40
/** Lines read round what is sent and never sent: a long private key is 60. */
const ROUND = 60
/** Lines after a page further back, which the page meets its own by. */
export const OVERLAP = 4
const READ_MS = 1_500
/** The least time between two reads of one terminal, and how long after a read that failed. */
const GAP_MS = 40
const AGAIN_MS = 1_000
/** How long a terminal is kept ready after the last page left it. */
const IDLE_MS = 4_000

const LATE = Symbol('late')
const HIDDEN = '…'
// biome-ignore lint/suspicious/noControlCharactersInRegex: the colours of a drawn row
const COLOUR = /\x1b\[[0-9;:]*m/g

export interface ShellDoors {
  client: Pick<
    Workbench,
    | 'lanes'
    | 'lane'
    | 'spawn'
    | 'openTerminal'
    | 'closeLane'
    | 'write'
    | 'paste'
    | 'resize'
    | 'piece'
    | 'watch'
  >
  /** The projects open here. */
  projects(): ReadonlySet<string>
  /** Where a task works, or null for one that is not here. */
  worktreeOf(task: string): string | null
  /** What an agent is called, for its shell's name. */
  nameOf(task: string): string
  acting(): boolean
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

const same = (a: Size, b: Size) => a.cols === b.cols && a.rows === b.rows

export class Shells implements WebShells, WebShellActing {
  private readonly doors: ShellDoors
  private readonly held = new Map<string, Held>()

  constructor(doors: ShellDoors) {
    this.doors = doors
  }

  unlocked(): boolean {
    return this.doors.acting()
  }

  list(): readonly ShellRow[] {
    const projects = this.doors.projects()
    return this.doors.client.lanes().flatMap((lane) => {
      const place = shellOf(lane, projects)
      if (place === null) return []
      const name = lane.title || lane.id.split('/').slice(1).join(' ')
      return [
        {
          id: lane.id,
          since: lane.startedAt,
          ...place,
          name: withoutCredentials(name, this.doors.known()),
        },
      ]
    })
  }

  async follow(
    id: string,
    since: number,
    cursor: ShellCursor | null,
    signal: AbortSignal,
  ): Promise<ShellFrame | { why: ShellWhy }> {
    while (!signal.aborted) {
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

  async older(id: string, since: number, before: number): Promise<ShellLines> {
    const none = (why: ShellWhy): ShellLines => ({ why, from: before, lines: [] })
    if (this.shell(id, since) === null) return none('gone')
    const dropped = this.held.get(`${id}@${since}`)?.dropped ?? 0
    const end = before - dropped
    // Those lines have gone, so there is nothing further back.
    if (end <= 0) return { why: null, from: before, lines: [] }
    try {
      const to = end + OVERLAP
      const piece = await this.read(id, SHELL_PAGE + OVERLAP + 2 * ROUND, to + ROUND)
      if (piece === null) return none('unread')
      const first = Math.max(piece.from, end - SHELL_PAGE)
      const rows = cleaned(piece.rows, this.doors.known())
      const lines = rows.slice(first - piece.from, to - piece.from)
      return { why: null, from: first + dropped, lines }
    } catch (err) {
      return none(isGone(err) ? 'gone' : this.said(id, err))
    }
  }

  async act(call: ShellCall, _from: From): Promise<Outcome> {
    if (call.do === 'open') return this.open(call)
    const lane = this.shell(call.id, call.since)
    if (lane === null) throw new Moved(`${call.id} is not the terminal that page shows`, 'gone')
    const { client } = this.doors
    const on = call.id as LaneId
    if (call.do === 'type') {
      if (call.pasted) await client.paste(on, call.data)
      else await client.write(on, call.data)
      return { did: true, rev: call.id, said: 'typed' }
    }
    if (call.do === 'resize') {
      const set = { cols: call.cols, rows: call.rows }
      const was = { cols: lane.spec.cols ?? 80, rows: lane.spec.rows ?? 24 }
      if (same(was, set)) return { did: false, rev: call.id, said: 'it is that size' }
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
  }

  private async open(call: Extract<ShellCall, { do: 'open' }>): Promise<Outcome> {
    const { client } = this.doors
    const { project, task, cols, rows } = call
    if (!this.doors.projects().has(project)) throw new NotThere(`${project} is not open here`)
    let id: string
    if (task === '') {
      id = (await client.openTerminal({ project, cols, rows })).id
    } else {
      if (!task.startsWith(`${project}/`)) throw new NotOffered(`${task} is not in ${project}`)
      const cwd = this.doors.worktreeOf(task)
      if (cwd === null) throw new NotThere(`${task} does not work here`)
      const taken = client.lanes(task).flatMap((lane) => (lane.alive ? [lane.id] : []))
      const title = `${this.doors.nameOf(task)} shell`
      id = await shellBeside(client, { task, taken, cwd, title, cols, rows })
    }
    this.doors.moved()
    const since = client.lane(id as LaneId)?.startedAt ?? 0
    // Its name and when it started, for the page to follow it by.
    return { did: true, rev: `${id}@${since}`, said: 'opened' }
  }

  private shell(id: string, since: number) {
    const lane = this.doors.client.lane(id as LaneId)
    if (lane === null || lane.startedAt !== since) return null
    return shellOf(lane, this.doors.projects()) === null ? null : lane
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
        if (this.held.get(key) === held) held.stop = stop
        else stop()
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
      const piece = await this.read(held.id, rows + ABOVE + ROUND)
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
    const clean = cleaned(piece.rows, this.doors.known())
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

/**
 * Rows with keys and credentials taken out, and as many of them as there were:
 * a key with a line end in it goes as one mark, so the rows between the ones
 * that still stand where they did are all hidden.
 */
export function cleaned(rows: readonly string[], known: readonly string[]): string[] {
  if (rows.length === 0) return []
  const out = withoutCredentials(rows.join('\n'), known).split('\n')
  let same: string[] = out
  if (out.length !== rows.length) {
    let head = 0
    while (head < out.length && out[head] === rows[head]) head += 1
    let foot = 0
    while (foot < out.length - head && out.at(-1 - foot) === rows.at(-1 - foot)) foot += 1
    same = rows.map((row, n) => (n < head || n >= rows.length - foot ? row : HIDDEN))
  }
  return unwrapped(same, known)
}

/** The least a terminal is wide, below which no row is read as one it wrapped. */
const NARROW = 20

/**
 * And what is shaped like a credential and runs over the end of a row, which a
 * phone's narrow terminal wraps all the time: the rows that fill it are read
 * as one with the next. A row that only happens to be full is read so too, and
 * then more is hidden than had to be, never less.
 */
function unwrapped(rows: readonly string[], known: readonly string[]): string[] {
  const plain = rows.map((row) => row.replace(COLOUR, ''))
  const wide = Math.max(...plain.map((row) => row.length))
  const out = [...rows]
  for (let at = 0; wide >= NARROW && at < rows.length; at++) {
    const from = at
    while (at + 1 < rows.length && plain[at]?.length === wide) at += 1
    if (at === from) continue
    const part = plain.slice(from, at + 1)
    const shown = shownOf(part.join(''), withoutCredentials(part.join(''), known))
    if (shown === null) continue
    let start = 0
    for (const [n, row] of part.entries()) {
      const mine = shown.slice(start, start + row.length)
      start += row.length
      // Only a row with something taken out of it is drawn again, without its colours.
      if (mine.every(Boolean)) continue
      out[from + n] = [...row]
        .map((each, k) => (mine[k] ? each : mine[k - 1] || k === 0 ? HIDDEN : ''))
        .join('')
    }
  }
  return out
}

/** Which characters of a line its cleaned self still shows, or null where that is all of them. */
function shownOf(line: string, clean: string): boolean[] | null {
  if (line === clean) return null
  const shown = new Array<boolean>(line.length).fill(false)
  const parts = clean.split(HIDDEN)
  let at = 0
  for (const [n, part] of parts.entries()) {
    const last = n === parts.length - 1
    const found = last ? line.length - part.length : line.indexOf(part, at)
    if (found < at) break
    // What is shown is only ever what the cleaned line has.
    shown.fill(true, found, found + part.length)
    at = found + part.length
  }
  return shown
}
