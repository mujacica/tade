import { randomBytes } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readSync, rmSync } from 'node:fs'
import { open as openFile } from 'node:fs/promises'
import {
  type LaneId,
  type RequiredProgram,
  runProgram,
  stringEnv,
  type Unsubscribe,
} from '@tade/core'
import {
  type AdoptHint,
  type AttachOptions,
  type Availability,
  type CaptureOptions,
  focusAfter,
  focusBytes,
  LaneClosedError,
  type LaneExitListener,
  type LaneHandle,
  LaneNotFoundError,
  type LaneOutputListener,
  type LaneScreen,
  type LaneSpec,
  type Piece,
  type PieceOptions,
  type PointerReport,
  pastedText,
  pointerBytes,
  type ResizeOptions,
  type WheelTurn,
  type WorkspaceCapabilities,
  type WorkspaceDriver,
  wheelBytes,
} from '@tade/drivers-core'
import { attachArgv, availableAs, OLDEST, windowName } from './attach.ts'
import { Control } from './control.ts'
import { exitStatus, lookAgain, serverPid, signalNumber } from './ended.ts'
import { HangUps } from './hangup.ts'
import { drawn, PANE_FORMAT, type Pane, pointingOf, readPane, scrollingOf } from './pane.ts'
import { caughtUp, literal, OutputFolder, piping, quote, shellArg, written } from './pipe.ts'
import { HERE, type TmuxPlace } from './place.ts'

export { quote } from './pipe.ts'
export { HERE, type Started, type TmuxPlace } from './place.ts'

import { Screens, type Size, sameSize, VIEWER_FORMAT, type Viewer, viewerFrom } from './screens.ts'
import { partsOf } from './send.ts'
import { makeSession, sessionExists, sessionGone } from './session.ts'

// tmux is invoked with an argument array and no shell. The one place a shell
// is involved is inside tmux, which runs a lane's command and the pipe-pane
// redirect through sh — both are shell-quoted below.

// Lanes that live in tmux rather than inside Tade.
//
// The reason to want this is that they outlive it: close Tade, open it again,
// and the agents are still running. It also means you can attach to one from
// any terminal, over SSH, with no Tade running at all.
//
// It runs on its own tmux server (`-L tade`), so nothing here disturbs the
// sessions you are using yourself, and one window per lane with the lane id
// stored on the window, so lanes can be recovered exactly rather than guessed
// at from window names.

export interface TmuxDriverOptions {
  /** Server socket name. Its own, so your sessions are never touched. */
  socket?: string
  /**
   * The server's socket by its path (`-S`) rather than its name (`-L`): one
   * that is somewhere else's, in a folder of its own. tmux falls back to
   * `/tmp` for a `TMUX_TMPDIR` it cannot use, where a name could find this
   * machine's own lanes; a path can only fail.
   */
  socketPath?: string
  /** Where tmux and the lanes run (`place.ts`): this machine unless said. */
  place?: TmuxPlace
  /** The session holding one window per lane. */
  session?: string
  /** Lines of scrollback tmux keeps per lane. */
  scrollback?: number
  /** Bytes of output kept for replaying to a new subscriber. */
  replayBytes?: number
  /** How often output and dead panes are checked. */
  pollMs?: number
  attachCommand?: (lane: LaneId, options?: AttachOptions) => string
  env?: NodeJS.ProcessEnv
  /** Where this process's cgroup is read from (`scope.ts`): for tests. */
  cgroup?: string
  /** Where to say what went wrong and was carried on through. */
  trouble?: (problem: Error) => void
}

interface Lane {
  handle: LaneHandle
  /** tmux's own window id, like `@3`: stable across renames. */
  window: string
  /** Where `pipe-pane` is writing this lane's output. */
  pipe: string
  /** Bytes already handed to subscribers. */
  offset: number
  outputs: Set<LaneOutputListener>
  exits: Set<LaneExitListener>
  /** Writes are queued so they reach tmux in the order they were made. */
  queue: Promise<void>
  closed: boolean
  exited: boolean
  /** The signal it ended on, for whoever subscribes after it already has. */
  signal: number | null
  /** When its pane was first seen dead, while tmux had yet to say how. */
  deadAt: number | null
  /** Every screen it is on, and which sets its size. */
  screens: Screens
  /** The size it was told, and from which, until it is seen to be it: never told twice for nothing. */
  told: string | null
  /**
   * Whether its program asked to be told when it has the keyboard (DECSET 1004), read off the
   * output on its way past: tmux has no format for it, and passes `ESC [ I` to a pane that never
   * asked as keys. A lane adopted from before is read as not having asked until it says so again,
   * which a lane Tade draws does every time it reconnects to Tade (`LaneTerminal.framed`).
   */
  focus: boolean
  /** Whether the window last said it has the keyboard: told again the moment the program asks. */
  keyboard: boolean | null
  /** The end of the last chunk read, so a mode cut in half by a read is still seen. */
  tail: string
}

const DEFAULTS = {
  socket: 'tade',
  session: 'tade',
  scrollback: 10_000,
  replayBytes: 256 * 1024,
  pollMs: 25,
  cols: 120,
  rows: 40,
}

/**
 * How long a dead pane is given to say how it ended before the lane is
 * reported exited with nothing known about the code. Only a child tmux never
 * reaps takes this long; the answer normally arrives within a poll or two.
 */
const STATUS_GRACE_MS = 2_000

/** How far back a dead pane's file is read for the last line it drew: far more than a row is. */
const CAUGHT_UP_BYTES = 64 * 1024

/** A tmux command answers in milliseconds; one that has not in this long is a server that is stuck. */
const TMUX_MS = 10_000

/** Where the lane id is kept, on the window itself. */
const LANE_OPTION = '@tade-lane'
const SPEC_OPTION = '@tade-spec'

/**
 * How the fields of a `list-panes -F` row are separated.
 *
 * Printable, and deliberately not a tab: tmux sanitises control characters
 * out of format output, and not the same way twice — 3.3a turns a tab into
 * `_`, 3.4 into a literal `\037`, and only a newer tmux leaves it alone. A
 * row that never split read as a window with no lane on it, so a reopened
 * window adopted nothing and a finished agent was never reaped, on every
 * machine but the one with the newest tmux on it.
 *
 * Nothing is parsed out of the middle of a value either: the fields before
 * the spec are a window id, a pid and a flag, none of which can hold this,
 * and the spec is whatever is left of the row.
 */
const FIELD = '|'

export class TmuxDriver implements WorkspaceDriver {
  readonly id: string = 'tmux'
  readonly capabilities: WorkspaceCapabilities = {
    // The point of this driver: lanes are the tmux server's children rather
    // than Tade's, so closing Tade leaves every agent running.
    detach: true,
    remoteAttach: true,
    nativeTabs: true,
    focus: true,
    setTitle: true,
    // The lane id is stored on the window, so they come back exactly.
    adopt: true,
    // tmux tracks what each pane's program asked of its mouse, and `send-keys`
    // puts bytes on that pane's input: between them, a pointer report.
    pointer: true,
  }
  readonly programs: readonly RequiredProgram[] = [
    {
      command: 'tmux',
      title: 'tmux',
      why: 'holding every lane, so agents go on working after Tade closes',
      versionArgs: ['-V'],
      oldest: OLDEST,
      install: { brew: 'tmux', apt: 'tmux', dnf: 'tmux' },
    },
  ]

  private readonly lanes = new Map<string, Lane>()
  private readonly opts: Required<Omit<TmuxDriverOptions, 'env' | 'socketPath' | 'place'>> & {
    env: NodeJS.ProcessEnv
  }
  /** Where tmux runs, and the lanes with it. */
  protected readonly place: TmuxPlace
  /** How every tmux here is told which server: `-L <socket>`, or `-S <path>`. */
  private readonly server: string[]
  private readonly outputs: OutputFolder
  /** The tmux client the poll asks through (`control.ts`), while there are lanes to ask about. */
  private control: Control | null = null
  private timer: NodeJS.Timeout | null = null
  private started = false
  private making: Promise<void> | null = null
  /**
   * Which server the lanes are on, counted: a look or an open that failed on
   * one that has since been found gone, and another made, says nothing about
   * the lanes on the new one (`serverEnded`).
   */
  private era = 0
  /** Names each paste's buffer, so two pastes at once never share one. */
  private pastes = 0
  /** And each read's, as the pastes' (`askKept`). */
  private reads = 0
  private polling = false
  /** Terminals that went without tmux being told, hung up as the kernel would have (`hangup.ts`). */
  private readonly hangUps = new HangUps()

  constructor(opts: TmuxDriverOptions = {}) {
    const place = opts.place ?? HERE
    this.place = place
    this.server = opts.socketPath ? ['-S', opts.socketPath] : ['-L', opts.socket ?? DEFAULTS.socket]
    this.outputs = new OutputFolder(() => place.folder())
    this.opts = {
      socket: opts.socket ?? DEFAULTS.socket,
      session: opts.session ?? DEFAULTS.session,
      scrollback: opts.scrollback ?? DEFAULTS.scrollback,
      replayBytes: opts.replayBytes ?? DEFAULTS.replayBytes,
      pollMs: opts.pollMs ?? DEFAULTS.pollMs,
      attachCommand:
        opts.attachCommand ??
        // By the window's id, which a retitled lane keeps and its name does not.
        ((lane, how) => place.line(attachArgv(this.server, this.live(lane).window, how))),
      env: opts.env ?? process.env,
      cgroup: opts.cgroup ?? '/proc/self/cgroup',
      trouble: opts.trouble ?? (() => {}),
    }
  }

  async available(): Promise<Availability> {
    // Installed, and new enough: what it says its version is (`attach.ts`).
    return availableAs(await this.tmux(['-V']).catch(() => null))
  }

  async open(spec: LaneSpec): Promise<LaneHandle> {
    // An id is taken while something runs under it, and free again once that
    // ended or was closed: an agent started again is the same lane.
    const previous = this.lanes.get(spec.id)
    if (previous && !previous.closed && !previous.exited) {
      throw new Error(`lane already exists: ${spec.id}`)
    }
    const env = stringEnv({ ...this.opts.env, ...spec.env })
    // Resolved up front: tmux would happily open a window on a command that
    // does not exist and leave a dead pane behind pretending to be a lane.
    const command = await this.place.find(spec.command, env)
    if (!command) throw new Error(`command not found: ${spec.command}`)
    // A dead pane stays open to be read; the one taking its place ends it, or a
    // later window would adopt two lanes under one id.
    if (previous) await this.close(spec.id)

    const cols = spec.cols ?? DEFAULTS.cols
    const rows = spec.rows ?? DEFAULTS.rows
    const era = this.era
    await this.ensureSession(cols, rows)

    const pipe = this.outputs.next()
    const window = await this.newWindow(spec, command, pipe).catch(async (err: unknown) => {
      // The server ended since the session was made, with nothing running for
      // the poll to notice it by: the session is made again, once.
      if (!sessionGone(err)) throw err
      this.serverEnded(era)
      await this.ensureSession(cols, rows)
      return this.newWindow(spec, command, pipe)
    })

    const handle: LaneHandle = {
      id: spec.id,
      spec: { ...spec, cols, rows },
      pid: null,
      startedAt: Date.now(),
      title: spec.title ?? spec.id,
      cols,
      rows,
      alive: true,
      exitCode: null,
      lastOutputAt: null,
    }
    const lane: Lane = {
      handle,
      window,
      pipe,
      offset: 0,
      outputs: new Set(),
      exits: new Set(),
      queue: Promise.resolve(),
      closed: false,
      exited: false,
      signal: null,
      deadAt: null,
      screens: new Screens(),
      told: null,
      focus: false,
      keyboard: null,
      tail: '',
    }
    this.lanes.set(spec.id, lane)

    // Remembered on the window itself, so a later window can pick it back up.
    // The name is for whoever is looking at the tmux server by hand — `adopt`
    // reads the spec below, which carries the same id and everything else a
    // relaunch needs.
    await this.tmux(['set-option', '-w', '-t', window, LANE_OPTION, literal(spec.id)]).catch(
      () => {},
    )
    await this.tmux([
      'set-option',
      '-w',
      '-t',
      window,
      SPEC_OPTION,
      JSON.stringify(handle.spec),
    ]).catch(() => {})
    // This is also what pins the window to its own size: `resize-window` sets
    // the window's `window-size` to manual, so a lane no longer follows the
    // session. Setting that option globally instead would be the obvious way
    // and is the wrong one — it crashes the tmux server outright on 3.3a and
    // 3.4, which is what Ubuntu ships, and only works on the newer tmux a
    // laptop happens to have.
    await this.tmux(['resize-window', '-t', window, '-x', String(cols), '-y', String(rows)]).catch(
      () => {},
    )
    handle.pid = await this.panePid(window)
    return { ...handle }
  }

  /**
   * A lane's window, opened with its output piped to `pipe`; its id is returned.
   *
   * The pipe is attached in the same invocation as the window, because tmux
   * runs one invocation's commands back to back before it next reads any
   * pane: attached by a call of its own, it came after a quick command had
   * printed — every `printf` lane, and a node one in six under load, handed
   * over no bytes at all. It is also what makes tmux 3.4 read a dead pane to
   * the end, which it checks only for a pane with a pipe. The window is found
   * by a name nobody else's has, since its id is not known until this returns.
   */
  private async newWindow(spec: LaneSpec, command: string, pipe: string): Promise<string> {
    const name = `tade-opening-${randomBytes(6).toString('hex')}`
    const opening = `=${this.opts.session}:=${name}`
    return (
      await this.tmux([
        'new-window',
        '-d',
        '-P',
        '-F',
        '#{window_id}',
        '-t',
        `${this.opts.session}:`,
        // What the lane was given goes in `literal`, as a `;` ending it ends the
        // command; every other word here is Tade's own, or shell-quoted.
        '-c',
        literal(spec.cwd),
        '-n',
        name,
        ...Object.entries(spec.env ?? {}).flatMap(([k, v]) => ['-e', literal(`${k}=${v}`)]),
        quote([command, ...spec.args]),
        ';',
        ...piping(opening, pipe),
        ';',
        'rename-window',
        '-t',
        opening,
        windowName(spec.id),
      ]).catch(async (err: unknown) => {
        // The window may be open with what follows it refused, and a lane
        // nothing pipes is one whose output never arrives.
        await this.tmux(['kill-window', '-t', opening]).catch(() => {})
        throw err
      })
    ).trim()
  }

  async write(id: LaneId, data: Uint8Array): Promise<void> {
    const lane = this.live(id)
    return this.inTurn(lane, () => this.send(lane, data))
  }

  /**
   * Queued synchronously, so writes and pastes made in order arrive in order
   * however long each one takes: every one here is a separate process. The
   * caller has the failure; the queue only waits for it to be over.
   */
  private inTurn(lane: Lane, run: () => Promise<void>): Promise<void> {
    const done = lane.queue.then(run)
    lane.queue = done.catch(() => {})
    return done
  }

  async capture(id: LaneId, opts: CaptureOptions): Promise<string> {
    const lane = this.live(id)
    // Both questions in one look, answered in order, because whether the pane
    // took the screen decides where this reading ends, and a capture runs
    // several times a second in front of you (`look`).
    const out = await this.look([
      ['display-message', '-p', '-t', lane.window, '#{alternate_on}'],
      [
        'capture-pane',
        '-p',
        ...(opts.styled ? ['-e'] : []),
        '-t',
        lane.window,
        '-S',
        `-${this.opts.scrollback}`,
      ],
    ])
    const all = out.split('\n')
    // `#{alternate_on}` is `0` or `1` and nothing else, so anything else is not
    // an answer to that question: it stays where it is and the pane is read as
    // the normal screen. Taken off regardless, a surprise from tmux — a
    // warning, a format it stopped understanding — would cost the top row of
    // every capture, and quietly, which is worse than reading it the old way.
    const said = all[0]?.trim()
    if (said === '0' || said === '1') all.shift()
    const own = said === '1'
    // tmux ends its output with a newline; that is not a row of anything.
    if (all.at(-1) === '') all.pop()
    const rows = drawn(all, own)
    return rows.slice(Math.max(0, rows.length - opts.lines)).join('\n')
  }

  async screen(id: LaneId): Promise<LaneScreen> {
    const lane = this.live(id)
    // Two questions in one look, as `capture` asks its two: how much there is
    // to read, and what the pane is like — where the cursor is on the screen at
    // the bottom of it, and what its program has done to its mouse. The cursor
    // is reported against the last line a capture would end on, so it has to be
    // counted against the same trimming capture does.
    const out = await this.look([
      ['display-message', '-p', '-t', lane.window, PANE_FORMAT],
      ['capture-pane', '-p', '-t', lane.window, '-S', `-${this.opts.scrollback}`],
    ])
    const all = out.split('\n')
    const pane = readPane(all.shift() ?? '')
    // tmux ends its output with a newline; that is not a row of anything.
    if (all.at(-1) === '') all.pop()
    const captured = all.length
    return screenOf(pane, drawn(all, pane.own).length, captured, lane.handle.rows)
  }

  /**
   * Only the rows asked for, and the screen: tmux counts from the top of the
   * screen, and the lines above it are the numbers below nought. A stretch
   * further back takes two asks, because which rows it is depends on how much
   * there is. What was printed between the two moves the answer, and is in it.
   */
  async piece(id: LaneId, opts: PieceOptions): Promise<Piece> {
    const lane = this.live(id)
    const styled = opts.styled ?? false
    if (opts.before === undefined) return this.newest(lane, opts.lines, styled)
    const now = await this.stretch(lane, styled, null)
    const to = Math.max(0, Math.min(opts.before, now.screen.lines))
    const from = Math.max(0, to - opts.lines)
    if (from === to) return { from, rows: [], screen: now.screen }
    const at = { top: from - now.kept, end: to - 1 - now.kept }
    const read = await this.stretch(lane, styled, at)
    return { from: Math.max(0, read.kept + at.top), rows: read.rows, screen: read.screen }
  }

  /** The newest lines, read to their end in one ask, as a capture is. */
  private async newest(lane: Lane, lines: number, styled: boolean): Promise<Piece> {
    const out = await this.look([askPane(lane), askRows(lane, styled, String(-lines), '-')])
    const all = out.split('\n')
    const { pane, kept } = paneWith(all.shift() ?? '')
    if (all.at(-1) === '') all.pop()
    // tmux gives what there is where the first row asked for is above it all.
    const first = Math.max(0, kept - lines)
    const rows = drawn(all, pane.own)
    const depth = first + rows.length
    const from = Math.max(first, depth - lines)
    const screen = screenOf(pane, depth, first + all.length, lane.handle.rows)
    return { from, rows: rows.slice(from - first), screen }
  }

  /** The screen with the numbers beside it, and the rows of a stretch where one is named. */
  private async stretch(
    lane: Lane,
    styled: boolean,
    at: { top: number; end: number } | null,
  ): Promise<{ kept: number; screen: LaneScreen; rows: string[] }> {
    const out = await this.look([
      askPane(lane),
      askRows(lane, false, '0', '-'),
      ...(at ? [askRows(lane, styled, String(at.top), String(at.end))] : []),
    ])
    const all = out.split('\n')
    const { pane, kept } = paneWith(all.shift() ?? '')
    if (all.at(-1) === '') all.pop()
    // The screen is as many rows as it is tall, blank ones too: the rest is the stretch.
    const foot = all.splice(0, Number.isFinite(pane.height) ? pane.height : lane.handle.rows)
    const lines = kept + drawn(foot, pane.own).length
    return {
      kept,
      screen: screenOf(pane, lines, kept + foot.length, lane.handle.rows),
      rows: all,
    }
  }

  async wheel(id: LaneId, turn: WheelTurn): Promise<void> {
    const pane = await this.paneNow(id)
    if (!pane.mouse) return
    const bytes = wheelBytes(turn, pane.encoding)
    if (bytes.length > 0) await this.write(id, bytes)
  }

  async point(id: LaneId, report: PointerReport): Promise<void> {
    const pane = await this.paneNow(id)
    const bytes = pointerBytes(report, pane.encoding, pointingOf(pane))
    if (bytes.length > 0) await this.write(id, bytes)
  }

  /**
   * Through a buffer and `paste-buffer -p`, because tmux knows whether the
   * program turned bracketed paste on and wraps the paste exactly then: no
   * format says so before tmux 3.7 (`#{bracket_paste_flag}` is empty on 3.6,
   * which read as off and typed every paste). tmux turns each LF into Enter
   * on the way, wrapped or not, as a terminal sends a pasted line break.
   * Queued with the writes, so a paste and the key after it arrive in order.
   */
  async paste(id: LaneId, text: string): Promise<void> {
    const lane = this.live(id)
    const clean = pastedText(text)
    if (clean === '') return
    const buffer = `tade-paste-${++this.pastes}`
    return this.inTurn(lane, () =>
      this.tmux([
        'set-buffer',
        '-b',
        buffer,
        '--',
        literal(clean),
        ';',
        'paste-buffer',
        '-p',
        '-d',
        '-b',
        buffer,
        '-t',
        lane.window,
      ]).then(() => {}),
    )
  }

  /**
   * tmux's `#{alternate_on}`, asked in the lane's turn so a key written just
   * before the question has reached the pane before it is answered.
   */
  async keyboard(id: LaneId, has: boolean): Promise<void> {
    const lane = this.live(id)
    lane.keyboard = has
    if (lane.focus) await this.write(id, focusBytes(has))
  }

  async fullScreen(id: LaneId): Promise<boolean> {
    const lane = this.live(id)
    let own = false
    await this.inTurn(lane, async () => {
      own = (await this.paneNow(id)).own
    })
    return own
  }

  /**
   * What the pane is like right now, for the calls that answer the pointer.
   * Asked again rather than remembered from the last look: a program
   * that has just let go of the mouse would otherwise be typed at, and what
   * it wants is one short answer from tmux away.
   */
  private async paneNow(id: LaneId): Promise<Pane> {
    const lane = this.live(id)
    return readPane(await this.tmux(['display-message', '-p', '-t', lane.window, PANE_FORMAT]))
  }

  async resize(id: LaneId, cols: number, rows: number, options: ResizeOptions = {}): Promise<void> {
    const lane = this.live(id)
    const size = { cols, rows }
    // Whoever else is looking is asked for now rather than taken from the last
    // poll: the first size a lane is told, after a Tade started again, comes
    // before any poll has.
    const out = await this.tmux([
      'display-message',
      '-p',
      '-t',
      lane.window,
      ['size', '#{window_width}', '#{window_height}'].join(FIELD),
      ';',
      'list-clients',
      '-F',
      VIEWER_FORMAT,
    ])
    const [said = '', ...clients] = out.split('\n')
    const [, width, height] = said.split(FIELD)
    const actual = { cols: Number(width), rows: Number(height) }
    lane.screens.drawnAt(size, options.used === true, Date.now())
    const viewers = viewersIn(clients).filter((one) => one.window === lane.window)
    const want = lane.screens.look(viewers, actual, Date.now())
    await this.make(lane, want ?? size)
  }

  /** Make a lane's window this size. */
  private async make(lane: Lane, size: Size): Promise<void> {
    const { cols, rows } = size
    await this.tmux(['resize-window', '-t', lane.window, '-x', String(cols), '-y', String(rows)])
    lane.handle.cols = cols
    lane.handle.rows = rows
  }

  /**
   * The lane as a look found it, made the size the screens on it say. Told once
   * for each size it is found at, so one that will not be made it is not asked
   * forty times a second.
   */
  private async sized(lane: Lane, viewers: readonly Viewer[], actual: Size): Promise<void> {
    const want = lane.screens.look(viewers, actual, Date.now())
    if (want === null || sameSize(want, actual)) {
      lane.told = null
      lane.handle.cols = actual.cols
      lane.handle.rows = actual.rows
      return
    }
    const told = `${want.cols}x${want.rows} from ${actual.cols}x${actual.rows}`
    if (lane.told === told) return
    lane.told = told
    await this.make(lane, want)
  }

  async focus(id: LaneId): Promise<void> {
    const lane = this.live(id)
    // In Tade's own session, by name. Told only the window, tmux picks any
    // session that has it — and every attached terminal's does, so the terminal
    // somebody was reading one agent in was moved to another.
    await this.tmux(['select-window', '-t', `=${this.opts.session}:${lane.window}`])
  }

  async setTitle(id: LaneId, title: string): Promise<void> {
    const lane = this.live(id)
    // Kept here as well as in tmux: tmux sanitises window names, and what was
    // asked for is what `list` and `get` have to report.
    lane.handle.title = title
    await this.tmux(['rename-window', '-t', lane.window, windowName(title)]).catch(() => {})
  }

  attachCommand(id: LaneId, options?: AttachOptions): string {
    return this.opts.attachCommand(id, options)
  }

  async list(): Promise<LaneHandle[]> {
    return [...this.lanes.values()].filter((l) => !l.closed).map((l) => ({ ...l.handle }))
  }

  async get(id: LaneId): Promise<LaneHandle | null> {
    const lane = this.lanes.get(id)
    return lane && !lane.closed ? { ...lane.handle } : null
  }

  /** Pick up lanes already running, after a restart or from another window. */
  async adopt(hint: AdoptHint): Promise<LaneHandle[]> {
    if (!(await sessionExists((args) => this.tmux(args), this.opts.session))) return []
    this.start()
    const rows = await this.tmux([
      'list-panes',
      '-s',
      '-t',
      this.opts.session,
      '-F',
      [`#{window_id}`, `#{pane_pid}`, `#{pane_dead}`, `#{${SPEC_OPTION}}`].join(FIELD),
    ]).catch(() => '')

    const found: LaneHandle[] = []
    for (const row of rows.split('\n')) {
      const fields = row.split(FIELD)
      const [window, pid, dead] = fields
      // The spec is JSON and may hold the separator, so it is the rest of the
      // row rather than one field. Its own `id` is the lane's: two records of
      // one name is two things to disagree, and the spec is the one a
      // relaunch has to use anyway.
      const specJson = fields.slice(3).join(FIELD)
      if (!window || !specJson) continue
      const spec = parseSpec(specJson)
      if (!spec) continue
      const id = spec.id
      if (this.lanes.has(id)) continue
      if (hint.cwd && !under(spec.cwd, hint.cwd)) continue
      if (hint.titlePattern && !new RegExp(hint.titlePattern).test(spec.title ?? id)) continue

      const pipe = this.outputs.next()
      const handle: LaneHandle = {
        id: id as LaneId,
        spec,
        pid: pid && this.place.ownProcesses ? Number(pid) : null,
        startedAt: Date.now(),
        title: spec.title ?? id,
        cols: spec.cols ?? DEFAULTS.cols,
        rows: spec.rows ?? DEFAULTS.rows,
        alive: dead !== '1',
        exitCode: null,
        lastOutputAt: null,
      }
      this.lanes.set(id, {
        handle,
        window,
        pipe,
        offset: 0,
        outputs: new Set(),
        exits: new Set(),
        queue: Promise.resolve(),
        closed: false,
        exited: dead === '1',
        signal: null,
        deadAt: null,
        screens: new Screens(),
        told: null,
        focus: false,
        keyboard: null,
        tail: '',
      })
      await this.tmux(piping(window, pipe)).catch(() => {})
      found.push({ ...handle })
    }
    return found
  }

  async close(id: LaneId): Promise<void> {
    const lane = this.lanes.get(id)
    if (!lane || lane.closed) return
    lane.closed = true
    lane.handle.alive = false
    await this.tmux(['kill-window', '-t', lane.window]).catch(() => {
      // Already gone, which is the state we wanted.
    })
    // A killed window leaves no dead pane for `reap` to read a code from, so
    // whoever waits on this lane's exit is told here that it ended, and how
    // is not known — unless `reap` saw it end first and has told them already.
    if (!lane.exited) {
      const event = { code: null, signal: null }
      for (const listener of lane.exits) safely(() => listener(event))
    }
    lane.outputs.clear()
    lane.exits.clear()
    rmSync(lane.pipe, { force: true })
  }

  onOutput(id: LaneId, listener: LaneOutputListener, opts: { replay?: boolean } = {}): Unsubscribe {
    const lane = this.live(id)
    if (opts.replay) {
      // Only what has already been delivered live, so nothing arrives twice.
      const buffered = this.read(
        lane,
        Math.max(0, lane.offset - this.opts.replayBytes),
        lane.offset,
      )
      if (buffered && buffered.length > 0) safely(() => listener(buffered))
    }
    lane.outputs.add(listener)
    return () => lane.outputs.delete(listener)
  }

  onExit(id: LaneId, listener: LaneExitListener): Unsubscribe {
    const lane = this.live(id)
    if (!lane.handle.alive) {
      safely(() => listener({ code: lane.handle.exitCode, signal: lane.signal }))
      return () => {}
    }
    lane.exits.add(listener)
    return () => lane.exits.delete(listener)
  }

  /**
   * Let go of the session without ending it. This is the whole reason to run
   * lanes in tmux: Tade closes, the windows stay, and opening it again
   * adopts them back. Output piping is left in place — the pipe files are
   * this instance's, but tmux keeps writing until the window dies, and the
   * next instance sets up its own.
   */
  async detach(): Promise<void> {
    this.stopLooking()
    // Closing is this window going: a lane it was setting the size of is the
    // terminal's that is left.
    for (const lane of this.lanes.values()) {
      const left = lane.closed || lane.exited ? null : lane.screens.left()
      if (left)
        await this.make(lane, left).catch((err: unknown) => {
          // Closing goes on: the lane keeps the size it was.
          this.opts.trouble(err instanceof Error ? err : new Error(String(err)))
        })
    }
    for (const lane of this.lanes.values()) {
      lane.outputs.clear()
      lane.exits.clear()
    }
    this.lanes.clear()
    this.started = false
    // Retried, where `shutdown` below need not be: tmux is still running and
    // still writing to these files, which is the point of detaching, so the
    // removal races it — and `ENOTEMPTY` thrown here is a window that won't shut.
    this.outputs.remove(true)
  }

  async shutdown(): Promise<void> {
    this.stopLooking()
    for (const id of [...this.lanes.keys()]) await this.close(id as LaneId)
    this.lanes.clear()
    if (this.started) {
      await this.tmux(['kill-session', '-t', this.opts.session]).catch(() => {})
    }
    this.started = false
    this.outputs.remove(false)
  }

  private async send(lane: Lane, data: Uint8Array): Promise<void> {
    // Hex, so every byte survives exactly: control characters, UTF-8 and all.
    // In parts, one tmux call each and in order (`send.ts`).
    for (const part of partsOf(data)) {
      const hex = [...part].map((b) => b.toString(16).padStart(2, '0'))
      await this.tmux(['send-keys', '-t', lane.window, '-H', ...hex])
    }
  }

  /** Made once, and every lane opened while it is being made waits for it (`session.ts`). */
  private ensureSession(cols: number, rows: number): Promise<void> {
    if (this.started) return Promise.resolve()
    const where = { ...this.opts, server: this.server, place: this.place }
    this.making ??= makeSession(where, (args) => this.tmux(args), cols, rows)
      .then(() => this.start())
      .finally(() => {
        this.making = null
      })
    return this.making
  }

  /**
   * The server is gone, and every lane on it went with it: each is ended, how
   * not known, and the next lane opened makes the session again. Only for the
   * server the caller was asking (`era`), so a look that failed on the old one
   * ends nothing on the one made since.
   *
   * The lanes' specs stay, as any ended lane's does, so the work can be put
   * back; nothing here relaunches anything.
   */
  private serverEnded(era: number): void {
    if (era !== this.era) return
    this.era += 1
    this.started = false
    this.stopLooking()
    let ended = 0
    for (const lane of this.lanes.values()) {
      if (lane.closed || lane.exited) continue
      this.drain(lane)
      lane.exited = true
      lane.handle.alive = false
      lane.handle.exitCode = null
      lane.signal = null
      ended += 1
      for (const listener of lane.exits) safely(() => listener({ code: null, signal: null }))
    }
    this.opts.trouble(
      new Error(
        `the tmux server (${this.server.join(' ')}) ended, and ${ended} lane${ended === 1 ? '' : 's'} with it`,
      ),
    )
  }

  private start(): void {
    this.started = true
    if (this.timer) return
    const { socket, session, env, trouble } = this.opts
    const { server, place } = this
    this.control ??= new Control({
      socket,
      server,
      place,
      session,
      env,
      trouble,
      answerMs: TMUX_MS,
    })
    this.timer = setInterval(() => void this.poll(), this.opts.pollMs)
    this.timer.unref?.()
  }

  /** No more looks, and the client they were asked through let go of. */
  private stopLooking(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.control?.close()
    this.control = null
  }

  /**
   * The pid of a lane's program, where it is a process of this machine's. A
   * place whose processes are not (a box) has none to give: the number tmux
   * names there is somebody else's process here, and whatever reads a pid —
   * a look at whether it is running, a signal — would be reading theirs.
   */
  private async panePid(window: string): Promise<number | null> {
    if (!this.place.ownProcesses) return null
    const out = await this.tmux(['display-message', '-p', '-t', window, '#{pane_pid}']).catch(
      () => '',
    )
    const pid = Number(out.trim())
    return Number.isFinite(pid) && pid > 0 ? pid : null
  }

  /** One pass: hand out new output, then notice anything that has died, or is the wrong size. */
  private async poll(): Promise<void> {
    if (this.polling) return
    this.polling = true
    try {
      for (const lane of this.lanes.values()) {
        if (lane.closed) continue
        this.drain(lane)
      }
      await this.reap()
    } catch {
      // The poller must never die: it is the only thing watching.
    } finally {
      this.polling = false
    }
  }

  /**
   * The terminals looking at the lanes, less any whose terminal went without
   * tmux being told, which are hung up as the kernel would have (`hangup.ts`).
   */
  private withoutHungUp(viewers: Viewer[], live: readonly Lane[]): Promise<Viewer[]> {
    // A place whose processes are not this machine's names ids that are
    // somebody else's here: nothing is read of them, and nobody is signalled.
    if (!this.place.ownProcesses) return Promise.resolve(viewers)
    return this.hangUps.without(viewers, new Set(live.map((lane) => lane.window)))
  }

  /**
   * Whether a dead pane whose pipe tmux keeps open has had everything it drew
   * written down (`caughtUp`). Its rows from twice its height back, since the
   * line tmux draws on a dead pane scrolls a short one into history. A look
   * that failed throws out of this poll (`poll`), and the next looks again,
   * until the grace says the exit is reported regardless.
   */
  private async caughtUp(lane: Lane): Promise<boolean> {
    const rows = await this.look([
      ['capture-pane', '-p', '-t', lane.window, '-S', `-${lane.handle.rows * 2}`],
    ])
    const tail = this.read(lane, Math.max(0, lane.offset - CAUGHT_UP_BYTES))
    return caughtUp(rows.split('\n'), tail?.toString('utf8') ?? '')
  }

  private drain(lane: Lane): void {
    const chunk = this.read(lane, lane.offset)
    if (!chunk || chunk.length === 0) return
    lane.offset += chunk.length
    lane.handle.lastOutputAt = Date.now()
    const text = chunk.toString('utf8')
    const asked = !lane.focus
    lane.focus = focusAfter(lane.tail + text, lane.focus)
    lane.tail = text.slice(-16)
    // Asked after it was told: what the window last said is said again, as a terminal would.
    if (asked && lane.focus && lane.keyboard !== null)
      void this.write(lane.handle.id, focusBytes(lane.keyboard)).catch((err: unknown) => {
        // A lane that closed meanwhile has nobody left to tell.
        if (!lane.closed) this.opts.trouble(err instanceof Error ? err : new Error(String(err)))
      })
    for (const listener of lane.outputs) safely(() => listener(chunk))
  }

  /**
   * Notice anything that has ended, and how.
   *
   * A dead pane is not a reaped one. `pane_dead` is tmux's own end of the pty
   * being closed; what the command ended with is a second thing, known only
   * once its child has been waited on, and until then tmux answers
   * `pane_dead_status` and `pane_dead_signal` with nothing at all. Which of
   * the two comes first is not ours to depend on: tmux 3.4 — Ubuntu's, and
   * the runner's — closes the pty first and left a clean exit reading as an
   * exit code nobody knows, where 3.7 and macOS never showed a gap at all.
   * So the pane says *that* it ended, the status says *what with*, and a lane
   * is not reported exited on the first of those alone.
   *
   * And sometimes there is no second thing coming, because tmux never waited
   * on the child at all: on that same 3.4, under load, the command is left a
   * zombie of tmux's own and nothing ever looks at it again — eleven runs in
   * sixty, measured, and no amount of waiting changed one of them. A pane
   * that has died and said nothing is therefore *told to look again*
   * (`lookAgain`), which in every one of those eleven produced the status on
   * the next poll. tmux still does the waiting and tmux still says what it
   * found; all this does is say there is something to wait on. The grace
   * below stays the last word, for an end that is genuinely unanswerable.
   */
  private async reap(): Promise<void> {
    const live = [...this.lanes.values()].filter((l) => !l.closed && !l.exited)
    if (live.length === 0) return
    const era = this.era
    const rows = await this.look([
      [
        'list-panes',
        '-s',
        '-t',
        this.opts.session,
        '-F',
        // The server's own pid rides along on every row, so telling it to look
        // again costs nothing: it never changes, and asking for it apart would
        // be another question forty times a second.
        [
          '#{window_id}',
          '#{pane_dead}',
          '#{pane_dead_status}',
          '#{pane_dead_signal}',
          '#{pane_pipe}',
          '#{pid}',
          '#{window_width}',
          '#{window_height}',
        ].join(FIELD),
      ],
      // And who is looking, in the same look.
      ['list-clients', '-F', VIEWER_FORMAT],
    ]).catch((err: unknown) => {
      // A look that failed found nothing out, and the next one asks again —
      // unless what it found out is that the server is gone, and every lane
      // on it with it. Read as nothing changed, that was every agent reported
      // alive, and running, for as long as the window stayed open.
      if (sessionGone(err)) this.serverEnded(era)
      return ''
    })
    const listed = rows.split('\n')
    const viewers = await this.withoutHungUp(viewersIn(listed), live)
    const sizes = new Map<string, Size>()

    const dead = new Map<
      string,
      { told: boolean; code: number | null; signal: number | null; piped: boolean }
    >()
    let server: number | null = null
    for (const row of listed) {
      const fields = row.split(FIELD)
      const [window, isDead, status = '', signal = '', piped = '', pid = ''] = fields
      if (!window?.startsWith('@')) continue
      server ??= serverPid(pid)
      sizes.set(window, { cols: Number(fields[6]), rows: Number(fields[7]) })
      if (isDead !== '1') continue
      // One of the two is how tmux says it: a command that exited has a
      // status and no signal, one that was killed has a signal and no status,
      // and one that has not been waited on yet has neither.
      dead.set(window, {
        told: status !== '' || signal !== '',
        code: exitStatus(status),
        signal: signalNumber(signal),
        piped: piped === '1',
      })
    }

    const now = Date.now()
    /** Something ended and tmux has not said how: it may not have looked. */
    let unsaid = false
    for (const lane of live) {
      const end = dead.get(lane.window)
      if (!end) continue
      lane.deadAt ??= now
      // Waiting for ever is its own way of being wrong: only a child tmux
      // never reaps — something that outlived its own terminal — leaves this
      // unanswered, and a lane that says it is still running for the rest of
      // the window is worse than one that says it ended without saying how,
      // which is what a null code has always meant here.
      if (!end.told && now - lane.deadAt < STATUS_GRACE_MS) {
        unsaid = true
        continue
      }
      // Whatever it printed on the way out still counts, and is all there only
      // once `cat` has written it down — which tmux calling the pane dead is
      // not: that is the last of it handed to the pipe. With `cat` held back a
      // fifth of a second, every lane said it exited before a byte it printed
      // came. A tmux that closes the pipe as the pane dies (3.8) lets `cat` say
      // when it has (`written`); an older one keeps a dead pane's pipe open and
      // refuses to close it, so `cat` never says, and the file is waited on
      // until it holds the last line the dead pane drew (`caughtUp`). Bounded
      // like the status.
      if (now - lane.deadAt < STATUS_GRACE_MS) {
        if (!end.piped && !written(lane.pipe)) continue
        if (end.piped && !(await this.caughtUp(lane))) continue
      }
      // Closed while that look was on its way, which told whoever waits (`close`).
      if (lane.closed || lane.exited) continue
      this.drain(lane)
      lane.exited = true
      lane.handle.alive = false
      lane.handle.exitCode = end.code
      lane.signal = end.signal
      const event = { code: end.code, signal: end.signal }
      for (const listener of lane.exits) safely(() => listener(event))
    }
    if (unsaid && server !== null && this.place.ownProcesses) lookAgain(server)

    for (const lane of live) {
      const actual = sizes.get(lane.window)
      if (!actual || lane.closed || lane.exited) continue
      // Let go of while this look was on its way: its size is settled (`detach`).
      if (this.timer === null) return
      const looking = viewers.filter((one) => one.window === lane.window)
      // One closed as it was told is no trouble, and no lane stops the rest.
      await this.sized(lane, looking, actual).catch((err: unknown) => {
        if (!lane.closed) this.opts.trouble(err instanceof Error ? err : new Error(String(err)))
      })
    }
  }

  /**
   * What the poll asks, and what a look at a lane's screen asks: of the client
   * kept for it, or of a tmux started for it where there is none. Either way
   * the answer is what one tmux asked them all would have printed.
   *
   * A look at the agent in front was two tmux started four times a second, and
   * up to thirty while it printed — what the window's thread was held by.
   */
  private async look(commands: string[][]): Promise<string> {
    const { control } = this
    if (control?.ready()) {
      const asked = commands.map((words) => this.askKept(control, words))
      const said = await Promise.all(asked).catch((err: unknown) => control.failed(err))
      if (said) return said.join('')
    }
    return this.tmux(commands.flatMap((words, n) => (n === 0 ? words : [';', ...words])))
  }

  /**
   * One command, of the kept client. A lane's rows never come down it: a
   * program can print a line that reads as the end of an answer (`control.ts`).
   * So a `capture-pane` puts them in a buffer of its own, tmux saves that to a
   * file of this driver's and deletes it, and the client hears only that it did.
   */
  private async askKept(control: Control, words: string[]): Promise<string> {
    const ask = (command: string[]) => control.ask(command.map(shellArg).join(' '))
    if (words[0] !== 'capture-pane') return `${await ask(words)}\n`
    const buffer = `tade-read-${++this.reads}`
    const file = this.outputs.next('read')
    try {
      await Promise.all([
        ask([...words.filter((word) => word !== '-p'), '-b', buffer]),
        ask(['save-buffer', '-b', buffer, file]),
        ask(['delete-buffer', '-b', buffer]),
      ])
      // The file tmux wrote, never a link somebody put in its place (`OutputFolder`).
      const handle = await openFile(file, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        return await handle.readFile('utf8')
      } finally {
        await handle.close()
      }
    } finally {
      // As a closed lane's pipe file goes (`close`): nothing awaited here
      // stands in for what the read threw.
      rmSync(file, { force: true })
    }
  }

  /** Read a lane's output file between two offsets. Missing is not an error. */
  private read(lane: Lane, from: number, to?: number): Buffer | null {
    try {
      // The file `cat` writes, never a link somebody put in its place (`OutputFolder`).
      const fd = openSync(lane.pipe, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const end = to ?? fstatSync(fd).size
        if (end <= from) return null
        const buffer = Buffer.alloc(end - from)
        const read = readSync(fd, buffer, 0, buffer.length, from)
        return read === buffer.length ? buffer : buffer.subarray(0, read)
      } finally {
        closeSync(fd)
      }
    } catch {
      // Nothing has been written yet.
      return null
    }
  }

  /**
   * A tmux command, run as every program Tade waits for is (`runProgram`): in
   * its own process group, since lanes are read by polling this and every look
   * would otherwise retitle the terminal `tmux`. Throws what tmux said.
   */
  private async tmux(args: string[]): Promise<string> {
    const started = this.place.start(['tmux', ...this.server, ...args], stringEnv(this.opts.env))
    const ran = await runProgram(started.command, started.args, {
      env: started.env,
      ...(started.cwd ? { cwd: started.cwd } : {}),
      maxBuffer: 32 * 1024 * 1024,
      timeoutMs: TMUX_MS,
    })
    if (ran.code !== 0) throw new Error(ran.stderr.trim() || `tmux exited ${ran.code}`)
    return ran.stdout
  }

  private live(id: LaneId): Lane {
    const lane = this.lanes.get(id)
    if (!lane) throw new LaneNotFoundError(id)
    if (lane.closed) throw new LaneClosedError(id)
    return lane
  }
}

/** The terminals among the rows tmux printed. */
function viewersIn(rows: readonly string[]): Viewer[] {
  return rows.flatMap((row) => viewerFrom(row) ?? [])
}

/** tmux window names cannot hold everything a lane id can. */
function parseSpec(json: string): LaneSpec | null {
  try {
    const spec = JSON.parse(json) as LaneSpec
    return spec &&
      typeof spec.id === 'string' &&
      spec.id !== '' &&
      typeof spec.cwd === 'string' &&
      typeof spec.command === 'string'
      ? spec
      : null
  } catch {
    // Someone else's window, or a spec from a version that wrote it differently.
    return null
  }
}

function under(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`)
}

function safely(fn: () => void): void {
  try {
    fn()
  } catch {
    // A broken subscriber must never take down a lane.
  }
}

/** Ask what a pane is like, and how many lines are kept above its screen (`paneWith`). */
const askPane = (lane: Lane): string[] => [
  'display-message',
  '-p',
  '-t',
  lane.window,
  `${PANE_FORMAT} #{history_size}`,
]

/** Ask for rows of a pane, from one to another. */
const askRows = (lane: Lane, styled: boolean, top: string, end: string): string[] => [
  'capture-pane',
  '-p',
  ...(styled ? ['-e'] : []),
  '-t',
  lane.window,
  '-S',
  top,
  '-E',
  end,
]

/** `PANE_FORMAT` with how many lines of history are kept after it. */
function paneWith(said: string): { pane: Pane; kept: number } {
  const kept = Number(said.trim().split(/\s+/).at(-1))
  return { pane: readPane(said), kept: Number.isFinite(kept) ? kept : 0 }
}

/** The numbers beside a pane's rows: `lines` of them drawn, out of `captured` down to its foot. */
function screenOf(pane: Pane, lines: number, captured: number, rows: number): LaneScreen {
  const scrolling = scrollingOf(pane)
  const pointing = pointingOf(pane)
  const { x, y, height } = pane
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(height) || height <= 0) {
    return { lines, rows, cursor: { back: 0, column: 0 }, scrolling, pointing }
  }
  // Where the visible screen starts in what was captured: everything above
  // it is scrollback, and the cursor's row is counted from there.
  const top = captured - height
  return {
    lines,
    rows: height,
    cursor: { back: lines - 1 - (top + y), column: x },
    scrolling,
    pointing,
  }
}
