import { randomUUID } from 'node:crypto'
import type { EventInput } from '@tade/core/event-input'
import type { Outcome } from '@tade/protocol/frames'
import type { ReadAsk, Readed } from '@tade/protocol/place'
import type { Ended, TerminalSide } from '@tade/protocol/serve'
import {
  SHELL_PAGE_MOST,
  SHELL_WHY_SAID,
  ShellActBody,
  type ShellLinesSaid,
  type ShellLook,
  type ShellRow,
  type ShellsSaid,
  type ShellWhyName,
} from '@tade/protocol/shells'
import { keysTyped, type Receipts, screenWithoutCredentials } from '@tade/web'
import { vtOf } from '../../web/src/assets/full-vt.js'

// A Tade Server's agent screens as cleaned rows (`shells`, `@tade/protocol/shells`):
// the one way a phone, a browser or an app reaches one by its explicit Screen lookup,
// because every device on a server is remote — decided 30 Dec, "for remote
// connections it should be cleaned shells over tade/1".
//
// **The public `shells` read lists only terminals a person opened.** Its boxes hold
// agents' lanes, not project terminals, so that read is empty here; an agent's own
// Screen remains reachable by id, never as a Terminals row. A node hands a lane over
// as bytes and draws nothing (`node/src/lanes.ts`), so the screen is drawn here: a VT
// of Tade's own (`full-vt.js`, the one a laptop's page draws a full terminal with) per
// lane somebody follows, fed the node's bytes, read into rows, and every row cleaned
// of keys and credentials (`screenWithoutCredentials`) before it leaves — with what
// this terminal showed of keys before, so a piece of one is known where nothing beside
// it says so. No bytes leave, ever.
//
// **What a device may do is what it may to an agent's lane**: follow it, read
// further back, take its keyboard and give it back, type once it holds it, and
// make it its size. A server opens no new terminal from a device — a node has no
// verb for a shell in a box — so `open`, `rename` and `close` are refused in
// words. Each act is kept once per key in the server's own receipts and is a
// `web_did` line counting keys, never what was typed, as a laptop's page writes.
//
// **Who may**: a lane is followed and read only in a project the person
// may read now (`sees`), and acted on only where they may act there now
// (`refuses`, `actRefusal`), both asked at every look and every act; a take is
// let go of, and the follow holding it ended `let go`, once they may not.

/** Lines above the screen that are sent with it; further back is read a page at a time. */
const ABOVE = 40
/** Lines read round what is sent and never sent: a long private key is 60, of 64 columns each. */
const ROUND = 60
/** How long a lane is held after the last follow of it ended: a page coming back finds it drawn. */
const IDLE_MS = 4_000
/** The least time between two looks at one lane: a lane streaming flat out is drawn a few times a second. */
const GAP_MS = 60
/** How long a node may take to hand a lane over. */
const OPEN_MS = 10_000
/** The keys remembered of one lane, for a piece of one seen later. */
const FOUND = 64
/** The size an agent's lane is drawn at before anybody says otherwise (`AgentStart`). */
const COLS = 120
const ROWS = 40

/** Why a server opens no terminal from a device. */
export const NO_NEW_SHELLS = 'a Tade Server opens no project terminal from a device'

/** Why typing into an agent's screen is refused until its keyboard is taken. */
const NOT_TAKEN = 'take the agent’s keyboard before typing into its screen'

/** A box's lanes as its node says them: what is listed, and whose task each is. */
export interface BoxLanes {
  task: string
  lanes: readonly { lane: string; alive: boolean }[]
}

/** What the server's shells read, write and ask: its nodes, its people and its journal. */
export interface ShellsDoors {
  /** Every box the nodes hold now, and its lanes; a string where none could be listed. */
  boxes(): Promise<readonly BoxLanes[] | string>
  /** A lane's bytes and its keyboard, from the node that holds it (`Nodes.open`). */
  open(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: Ended,
  ): Promise<TerminalSide | string>
  /** Whether `user` may read `project` now. */
  sees(user: string, project: string): boolean
  /** Why `user` may not act on `task` now, or null where they may (`actRefusal`). */
  refuses(user: string, task: string): string | null
  /** Every key the server knows of, which no row may carry (`Server.knownKeys`). */
  known(): readonly string[]
  append(input: EventInput): Promise<unknown>
  receipts: Receipts
  now(): number
  trouble(message: string): void
}

interface Asking {
  user: string
  device: string
  /**
   * What kind of device it is: a person's own Tade window linked here (`local`)
   * is sent a lane's raw bytes already (`ServerBackend.terminalFor`), so it is
   * told `full` and types into an agent's screen as its own keyboard, as a
   * laptop's page at its own door does. Every other is remote.
   */
  kind?: string
}

/** Whether this device is a person's own Tade window, which holds the lane's raw bytes already. */
const ownWindow = (asker: Asking) => asker.kind === 'local'

/** One followed lane, drawn here. */
interface Held {
  lane: string
  task: string
  since: number
  record: string
  vt: ReturnType<typeof vtOf>
  /** What each line said and the revision it last changed at, by line number. */
  /** What is sent of it: from `look.top`, cleaned, each with the revision it last changed at. */
  lines: { text: string; rev: number }[]
  /** Every line the VT holds, as it drew them: never sent, only cleaned first. */
  raw: string[]
  /** Lines the VT let go of at its scrollback's end since it was opened. */
  dropped: number
  rev: number
  reset: number
  look: Omit<ShellLook, 'lines' | 'record' | 'rev' | 'reset'> | null
  side: TerminalSide | null
  opening: Promise<string | null> | null
  gone: boolean
  waiting: Set<() => void>
  idle: ReturnType<typeof setTimeout> | null
  due: ReturnType<typeof setTimeout> | null
  readAt: number
  found: Set<string>
  widths: Set<number>
}

const projectOf = (task: string) => task.slice(0, Math.max(0, task.indexOf('/')))
const agentOf = (task: string) => `${task}/agent`

export class ServerShells {
  private readonly doors: ShellsDoors
  private readonly held = new Map<string, Held>()
  /** Which devices hold an agent's keyboard, by `lane@since`, and as whom. */
  private readonly takes = new Map<string, Map<string, string>>()
  /** Takes let go of because the person may no longer act, each told once to that device's follow. */
  private readonly letGo = new Map<string, Set<string>>()
  /** When each lane was first seen here: the `since` a device names it by. */
  private readonly sinceOf = new Map<string, number>()

  constructor(doors: ShellsDoors) {
    this.doors = doors
  }

  /**
   * The person-opened terminals this person may read. A server's boxes hold agents' lanes, not
   * project terminals, so the public read is empty here; `includeAgents` is only for looking up
   * an agent's own Screen by id, never for the Terminals list or a device's `shells` read.
   */
  async list(asker: Asking, includeAgents = false): Promise<ShellsSaid> {
    this.checkTakes()
    const boxes = await this.doors.boxes()
    if (typeof boxes === 'string') {
      this.doors.trouble(`the terminals could not be listed: ${boxes}`)
      return { shells: [], why: 'unread', acts: false, opens: false, mode: 'cleaned' }
    }
    const shells: ShellRow[] = []
    for (const box of boxes) {
      if (!this.doors.sees(asker.user, projectOf(box.task))) continue
      const lane = box.lanes.find((one) => one.lane === agentOf(box.task) && one.alive)
      if (lane === undefined || !includeAgents) continue
      const since = this.since(lane.lane)
      shells.push({
        id: lane.lane,
        since,
        project: projectOf(box.task),
        task: box.task,
        name: box.task.split('/').slice(1).join('/') || box.task,
        agent: true,
        taken: this.takes.get(`${lane.lane}@${since}`)?.has(asker.device) ?? false,
      })
    }
    for (const gone of [...this.sinceOf.keys()])
      if (!boxes.some((box) => box.lanes.some((one) => one.lane === gone && one.alive)))
        this.sinceOf.delete(gone)
    const acts = shells.some((one) => this.doors.refuses(asker.user, one.task) === null)
    return {
      shells: shells.slice(0, 500),
      why: null,
      acts,
      opens: false,
      mode: ownWindow(asker) ? 'full' : 'cleaned',
    }
  }

  /** The `shells` and `shell lines` reads, as `tade/1` asks them. */
  async read(asker: Asking, ask: ReadAsk): Promise<Readed> {
    if (ask.name === 'shells')
      return { body: JSON.stringify(await this.list(asker)), refused: null }
    const query = new URLSearchParams(ask.query)
    const id = query.get('id') ?? ''
    const since = Number(query.get('since') ?? '')
    const before = Number(query.get('before') ?? '')
    if (id === '' || !Number.isSafeInteger(since) || !Number.isSafeInteger(before) || before < 0)
      return {
        body: null,
        refused: 'a shell lines read names its terminal by id, since and before',
      }
    return { body: JSON.stringify(this.older(asker, id, since, before)), refused: null }
  }

  /** Lines further back than `before`, a page at a time, cleaned as the screen is. */
  private older(asker: Asking, id: string, since: number, before: number): ShellLinesSaid {
    const none = (why: ShellWhyName): ShellLinesSaid => ({ why, from: before, lines: [] })
    const held = this.held.get(`${id}@${since}`)
    if (held === undefined || !this.doors.sees(asker.user, projectOf(held.task)))
      return none('gone')
    const end = Math.min(before - held.dropped, held.raw.length)
    // Those lines have gone, so there is nothing further back.
    if (end <= 0) return { why: null, from: before, lines: [] }
    const first = Math.max(0, end - SHELL_PAGE_MOST)
    const from = Math.max(0, first - ROUND)
    const to = Math.min(held.raw.length, end + ROUND)
    const rows = this.clean(held, held.raw.slice(from, to), -1)
    return { why: null, from: first + held.dropped, lines: rows.slice(first - from, end - from) }
  }

  /**
   * One lane followed for a device: a whole look first, then what changed, each
   * look waited on before the next is made, until `over` once.
   */
  follow(
    asker: Asking,
    shell: { id: string; since: number; from: string | null },
    look: (look: ShellLook) => Promise<void>,
    over: (why: ShellWhyName) => void,
  ): { close(): void } | string {
    const task = shell.id.endsWith('/agent') ? shell.id.slice(0, -'/agent'.length) : ''
    if (task === '' || !this.doors.sees(asker.user, projectOf(task)))
      return `there is no terminal ${shell.id} you may read here`
    const key = `${shell.id}@${shell.since}`
    let stopped = false
    let wake = () => {}
    void (async () => {
      const held = await this.holding(shell.id, task, shell.since)
      if (typeof held === 'string')
        return stopped ? undefined : over(held === 'gone' ? 'gone' : 'unread')
      let cursor = cursorFrom(shell.from, held.record)
      while (!stopped) {
        this.checkTakes()
        if (this.letGo.get(asker.device)?.delete(key) === true) return over('let go')
        if (!this.doors.sees(asker.user, projectOf(task))) return over('gone')
        const frame = this.frameFor(held, cursor)
        if (frame !== null) {
          cursor = frame.rev
          await look(frame)
          continue
        }
        if (held.gone) return over('gone')
        await new Promise<void>((resolve) => {
          wake = resolve
          held.waiting.add(resolve)
        })
        held.waiting.delete(wake)
        if (held.waiting.size === 0) this.rest(held)
      }
    })().catch((cause: unknown) => {
      this.doors.trouble(`a terminal could not be followed: ${String(cause).slice(0, 160)}`)
      if (!stopped) over('unread')
    })
    return {
      close: () => {
        stopped = true
        wake()
      },
    }
  }

  /** One `shell` act, from a device: kept once per key, and a `web_did` line counting keys. */
  async act(
    asker: Asking,
    body: unknown,
  ): Promise<{ outcome: Outcome | null; again: boolean; refused: string | null }> {
    const parsed = ShellActBody.safeParse(body)
    if (!parsed.success) return { outcome: null, again: false, refused: 'malformed' }
    const { key, act } = parsed.data
    const tool = `shell ${act.do}`
    if (act.do === 'open' || act.do === 'rename' || act.do === 'close')
      return { outcome: null, again: false, refused: NO_NEW_SHELLS }
    const task = act.id.endsWith('/agent') ? act.id.slice(0, -'/agent'.length) : ''
    if (task === '' || !this.doors.sees(asker.user, projectOf(task)))
      return {
        outcome: null,
        again: false,
        refused: `there is no terminal ${act.id} you may read here`,
      }
    const refused = this.doors.refuses(asker.user, task)
    if (refused !== null) return { outcome: null, again: false, refused }
    // An agent's screen is watched until this device takes its keyboard: typing or sizing it
    // before then is refused in words, as a laptop refuses it off its own door.
    if (
      (act.do === 'type' || act.do === 'resize') &&
      !ownWindow(asker) &&
      !this.takes.get(`${act.id}@${act.since}`)?.has(asker.device)
    )
      return { outcome: null, again: false, refused: NOT_TAKEN }
    const bound = [asker.device, 'shell', JSON.stringify(act)].join('\n')
    const claimed = await this.doors.receipts.claim({
      key,
      bound,
      device: asker.device,
      verb: tool,
      task,
      now: this.doors.now(),
    })
    if (claimed.kind === 'again') return { outcome: claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'running')
      return { outcome: await claimed.outcome, again: true, refused: null }
    if (claimed.kind === 'reused')
      return { outcome: null, again: false, refused: 'that key was used for a different act' }
    if (claimed.kind === 'unsure')
      return {
        outcome: null,
        again: false,
        refused:
          'that act began before the server stopped, and nothing says how it ended; look before asking again',
      }
    const outcome = await this.doors.receipts.while(key, () =>
      this.carry(asker, task, act).catch((cause: unknown) => ({
        did: false,
        rev: 'gone',
        said: String(cause instanceof Error ? cause.message : cause).slice(0, 300),
      })),
    )
    await this.doors.receipts.came(key, bound, outcome, this.doors.now())
    await this.doors
      .append({
        type: 'web_did',
        actor: asker.user,
        for: asker.user,
        task,
        lane: act.id,
        detail: {
          device: asker.device,
          tool,
          about: act.id,
          ...(act.do === 'type' ? { keys: keysTyped(act.data), pasted: act.pasted } : {}),
          state: outcome.said,
          why: outcome.did ? 'done' : 'nothing to do',
        },
      })
      .catch((cause: unknown) =>
        this.doors.trouble(`the journal would not take a ${tool} line: ${String(cause)}`),
      )
    return { outcome, again: false, refused: null }
  }

  /** Let go of everything: the server is closing. */
  stop(): void {
    for (const held of [...this.held.values()]) this.drop(held)
    this.takes.clear()
    this.letGo.clear()
  }

  private async carry(
    asker: Asking,
    task: string,
    act: Extract<ShellActBody['act'], { id: string }>,
  ): Promise<Outcome> {
    const lane = act.id
    const key = `${lane}@${act.since}`
    if (this.since(lane, false) !== act.since)
      return { did: false, rev: 'gone', said: `${lane} is not the terminal that page shows` }
    const devices = this.takes.get(key) ?? new Map<string, string>()
    if (act.do === 'take') {
      if (devices.has(asker.device)) return { did: false, rev: lane, said: 'it is yours already' }
      this.takes.set(key, devices.set(asker.device, asker.user))
      return { did: true, rev: lane, said: 'taken' }
    }
    if (act.do === 'let go') {
      if (!devices.delete(asker.device)) return { did: false, rev: lane, said: 'it was not yours' }
      if (devices.size === 0) this.takes.delete(key)
      return { did: true, rev: lane, said: 'given back' }
    }
    // Taken before it was asked for, and let go of since: as the act's own check says.
    if (!ownWindow(asker) && !devices.has(asker.device))
      return { did: false, rev: lane, said: NOT_TAKEN }
    const held = await this.holding(lane, task, act.since)
    if (typeof held === 'string') return { did: false, rev: 'gone', said: SHELL_WHY_SAID[held] }
    const side = held.side
    if (side === null) return { did: false, rev: 'gone', said: SHELL_WHY_SAID.gone }
    if (act.do === 'type') {
      // Pasted text goes as a bracketed paste, as a terminal sends one.
      const data = act.pasted ? `\x1b[200~${act.data}\x1b[201~` : act.data
      side.write(new TextEncoder().encode(data))
      return { did: true, rev: lane, said: 'typed' }
    }
    // Rename and close are refused before an act is carried (`NO_NEW_SHELLS`).
    if (act.do !== 'resize') return { did: false, rev: lane, said: NO_NEW_SHELLS }
    const size = held.vt.size()
    if (size.cols === act.cols && size.rows === act.rows)
      return { did: false, rev: lane, said: 'it is that size' }
    side.resize(act.cols, act.rows)
    held.vt.resize(act.cols, act.rows)
    this.changed(held)
    return { did: true, rev: lane, said: 'resized' }
  }

  /** When a lane was first seen here, which a device names it by; `make` false asks without minting one. */
  private since(lane: string, make = true): number {
    const was = this.sinceOf.get(lane)
    if (was !== undefined || !make) return was ?? -1
    const now = this.doors.now()
    this.sinceOf.set(lane, now)
    return now
  }

  /** A lane drawn here, opened on its node where nobody had it; why not in a word. */
  private async holding(
    lane: string,
    task: string,
    since: number,
  ): Promise<Held | 'gone' | 'unread'> {
    if (this.since(lane, false) !== since) {
      // A lane not listed since this server started is listed once, to be named.
      // A list that broke is said, and the lane reads as gone rather than as a crash.
      await this.list({ user: '', device: '' }, true).catch((cause: unknown) =>
        this.doors.trouble(`the terminals could not be listed: ${String(cause).slice(0, 160)}`),
      )
      if (this.since(lane, false) !== since) return 'gone'
    }
    const key = `${lane}@${since}`
    let held = this.held.get(key)
    if (held === undefined) {
      held = {
        lane,
        task,
        since,
        record: randomUUID().slice(0, 8),
        vt: vtOf({ cols: COLS, rows: ROWS }),
        lines: [],
        raw: [],
        dropped: 0,
        rev: 0,
        reset: 0,
        look: null,
        side: null,
        opening: null,
        gone: false,
        waiting: new Set(),
        idle: null,
        due: null,
        readAt: 0,
        found: new Set(),
        widths: new Set([COLS]),
      }
      this.held.set(key, held)
    }
    if (held.idle !== null) clearTimeout(held.idle)
    held.idle = null
    if (held.side === null && !held.gone) {
      const one = held
      one.opening ??= this.opened(one)
      const why = await one.opening
      one.opening = null
      if (why !== null) {
        this.drop(one)
        return 'unread'
      }
    }
    return held.gone && held.lines.length === 0 ? 'gone' : held
  }

  /** The node's bytes into the VT, read into rows as they settle. Null, or why it could not. */
  private async opened(held: Held): Promise<string | null> {
    const late = new Promise<string>((resolve) => {
      setTimeout(() => resolve('the node did not hand the lane over in time'), OPEN_MS).unref?.()
    })
    const side = await Promise.race([
      // `take`, so keys typed by a device that took the keyboard reach it; nothing is typed unasked.
      this.doors.open(
        held.lane,
        'take',
        (data) => {
          held.vt.print(new TextDecoder().decode(data, { stream: true }))
          this.changed(held)
        },
        () => {
          held.gone = true
          this.takes.delete(`${held.lane}@${held.since}`)
          this.changed(held)
        },
      ),
      late,
    ])
    if (typeof side === 'string') {
      this.doors.trouble(`${held.lane} could not be drawn for a device: ${side}`)
      return side
    }
    if (!this.held.has(`${held.lane}@${held.since}`)) {
      side.close()
      return null
    }
    held.side = side
    this.changed(held)
    return null
  }

  /** It printed, or was resized: read once the last read is far enough behind. */
  private changed(held: Held): void {
    if (held.due !== null) return
    const wait = Math.max(0, held.readAt + GAP_MS - this.doors.now())
    held.due = setTimeout(() => {
      held.due = null
      held.readAt = this.doors.now()
      this.took(held)
      for (const one of [...held.waiting]) one()
    }, wait)
    held.due.unref?.()
  }

  /**
   * The VT's frame read into cleaned lines, each numbered from the first line
   * this lane showed here — lines the VT let go of at its scrollback's end are
   * counted (`dropped`), so a line keeps its number — and each keeping the
   * revision it last changed at. What leaves is the screen and `ABOVE` lines
   * over it, cleaned with `ROUND` more read round them so a key the edge would
   * cut in two is seen whole.
   */
  private took(held: Held): void {
    const frame = held.vt.frame()
    const raw = frame.lines.map(([, text]) => text)
    held.dropped += shifted(held.raw, raw, frame.rows)
    held.raw = raw
    const start = Math.max(0, raw.length - (ABOVE + frame.rows))
    const from = Math.max(0, start - ROUND)
    const texts = this.clean(held, raw.slice(from), frame.cursor.line - from).slice(start - from)
    const top = held.dropped + start
    const all = held.dropped + raw.length
    const next = held.rev + 1
    const was = held.look
    // What was above the screen is written already: another word there is another reading of it.
    const settled = was === null ? 0 : was.all - was.rows
    let reset = was === null || frame.cols !== was.cols || frame.own !== was.own || all < settled
    let changed = reset
    const lines = texts.map((text, n) => {
      const at = top + n
      const before = was === null ? undefined : held.lines[at - was.top]
      if (!reset && before !== undefined && before.text === text) return before
      if (before !== undefined && at < settled) reset = true
      changed = true
      return { text, rev: next }
    })
    const look = {
      all,
      top,
      cols: frame.cols,
      rows: frame.rows,
      cursor: { line: held.dropped + frame.cursor.line, column: frame.cursor.column },
      own: frame.own,
    }
    changed ||=
      was === null ||
      was.all !== look.all ||
      was.top !== look.top ||
      was.rows !== look.rows ||
      was.cursor.line !== look.cursor.line ||
      was.cursor.column !== look.cursor.column
    held.lines = reset ? lines.map((line) => ({ text: line.text, rev: next })) : lines
    held.look = look
    if (reset) held.reset = next
    if (changed) held.rev = next
  }

  /** Rows as they may leave: every key and credential taken out, with what this lane showed before. */
  private clean(held: Held, rows: readonly string[], open: number): string[] {
    if (rows.length === 0) return []
    held.widths.add(held.vt.size().cols)
    const out = screenWithoutCredentials(rows.join('\n'), this.doors.known(), {
      widths: [...held.widths],
      open,
      found: held.found,
    }).split('\n')
    if (held.found.size > FOUND) held.found = new Set([...held.found].slice(-FOUND))
    return out
  }

  /** What a device holding revision `rev` of this record is sent, or null where it holds all of it. */
  private frameFor(held: Held, rev: number | null): ShellLook | null {
    const look = held.look
    if (look === null) return null
    const mine = rev !== null && rev <= held.rev ? rev : null
    if (mine === held.rev) return null
    const reset = mine === null || held.reset > mine
    return {
      record: held.record,
      rev: held.rev,
      reset,
      ...look,
      lines: held.lines.flatMap((line, n): [number, string][] =>
        reset || line.rev > (mine ?? -1) ? [[look.top + n, line.text]] : [],
      ),
    }
  }

  /** Nobody follows it any more: held a while for one coming back, then let go. */
  private rest(held: Held): void {
    if (held.idle !== null) clearTimeout(held.idle)
    held.idle = setTimeout(() => {
      if (held.waiting.size === 0) this.drop(held)
    }, IDLE_MS)
    held.idle.unref?.()
  }

  private drop(held: Held): void {
    const key = `${held.lane}@${held.since}`
    if (this.held.get(key) === held) this.held.delete(key)
    if (held.idle !== null) clearTimeout(held.idle)
    if (held.due !== null) clearTimeout(held.due)
    held.side?.close()
    held.side = null
    held.gone = true
    for (const one of [...held.waiting]) one()
  }

  /**
   * A take held by somebody who may no longer act on that task is let go of,
   * and each follow of theirs on it is told `let go` once. Asked at every look
   * and every list, as a grant is asked at every line.
   */
  checkTakes(): void {
    for (const [key, devices] of this.takes) {
      const task = key.slice(0, key.lastIndexOf('@')).replace(/\/agent$/, '')
      for (const [device, user] of devices) {
        if (this.doors.refuses(user, task) === null) continue
        devices.delete(device)
        const told = this.letGo.get(device) ?? new Set<string>()
        this.letGo.set(device, told.add(key))
        const held = this.held.get(key)
        if (held !== undefined) for (const one of [...held.waiting]) one()
      }
      if (devices.size === 0) this.takes.delete(key)
    }
  }
}

/** The fewest lines with words that say a reading is the same one, moved. */
const SURE = 3

/**
 * How many of its oldest lines the VT let go of between two readings: none
 * until it holds all it keeps, then as many as the newest lines moved up by,
 * where enough lines with words in them say it is the same text moved.
 */
function shifted(was: readonly string[], now: readonly string[], rows: number): number {
  if (was.length === 0 || now.length !== was.length) return 0
  const settled = now.length - rows
  for (let by = 0; by <= Math.min(settled, rows * 4); by++) {
    let said = 0
    let same = true
    for (let at = 0; at + by < settled && same; at++) {
      if (now[at] !== was[at + by]) same = false
      else if ((now[at] ?? '').trim() !== '') said += 1
      if (said >= SURE * 4) break
    }
    if (same && (by === 0 || said >= SURE)) return by
  }
  return 0
}

/** The revision a device holds of this record, from its `record:rev`; null for none of this one. */
function cursorFrom(from: string | null, record: string): number | null {
  const [was = '', rev = ''] = (from ?? '').split(':')
  return was === record && /^\d{1,16}$/.test(rev) ? Number(rev) : null
}
