import { write as writeTo } from 'node:fs'
import { type IPty, spawn } from '@lydell/node-pty'
import { type LaneId, resolveCommand, stringEnv, type Unsubscribe } from '@tade/core'
import {
  type AdoptHint,
  type AttachOptions,
  type Availability,
  bracketedAfter,
  type CaptureOptions,
  focusAfter,
  focusBytes,
  fullScreenAfter,
  LaneClosedError,
  type LaneExitListener,
  type LaneHandle,
  LaneNotFoundError,
  type LaneOutputListener,
  type LanePointing,
  type LaneScreen,
  type LaneSpec,
  type Piece,
  type PieceOptions,
  type PointerReport,
  pasteBytes,
  pointerBytes,
  UnsupportedCapabilityError,
  type WheelEncoding,
  type WheelTurn,
  type WorkspaceCapabilities,
  type WorkspaceDriver,
  wheelBytes,
} from '@tade/drivers-core'
import { codeOf, leakIn, mastersOpen } from './held.ts'
import { helperAt, helperProblem } from './helper.ts'
import { leftIn } from './left.ts'
import { type Frame, type Order, type Report, WATCH_MS } from './protocol.ts'
import { spawnClosingSpare } from './spare.ts'
import { EMULATORS, EmulatorThread } from './thread.ts'

// The default driver: Tade owns the PTYs and your terminal is just a
// viewer. Imposes nothing on the user's terminal setup.
//
// A headless xterm keeps a real screen buffer per lane, so `capture()` returns
// rendered state instead of a soup of escape sequences — on a thread of its
// own (`emulator.ts`), so parsing what every agent prints is never the thread
// that draws the window. The processes stay here (`thread.ts` says why).

export { mastersHeld } from './held.ts'

/**
 * The ptys every driver in this process has spawned and not yet given back: a
 * lane's from its spawn until its end has been read or it was closed. What a
 * count of the masters this process holds is compared with (`held.ts`), across
 * drivers because the count is the process's.
 */
const HOLDING = new Set<IPty>()

/**
 * What node-pty's terminals have and its types do not say: the master's
 * descriptor (on Unix), `destroy`, which starts closing it, `close`, said
 * when the terminal stops reading, and the stream that owns the master.
 */
type Pty = IPty & {
  fd?: number
  destroy(): void
  on(event: 'close', listener: () => void): void
  _socket?: NodeJS.EventEmitter
}

export interface PtyDriverOptions {
  /** Lines of scrollback kept per lane. */
  scrollback?: number
  /** Bytes of raw output kept for replaying to a new subscriber. */
  replayBytes?: number
  /** How a human is told to view a lane. */
  attachCommand?: (lane: LaneId, options?: AttachOptions) => string
  env?: NodeJS.ProcessEnv
  /**
   * Where something that went wrong and was carried on through is said: the
   * emulators stopping, which is every screen redrawn from what its lane last
   * printed, or every screen frozen where it was. Not said is not the same as
   * not happening.
   */
  trouble?: (problem: Error) => void
  /** The file the emulators' thread runs: the real one, unless a test needs one that dies. */
  emulators?: URL
}

/** A frame as it arrived, numbered, so a capture can wait past one it has. */
type Pushed = Frame & { n: number }

interface Asked {
  lines: number
  styled: boolean
}

interface Waiting {
  ready: () => boolean
  done: () => void
}

interface Lane {
  handle: LaneHandle
  pty: IPty
  /**
   * Which screen in the emulators is this lane's. Never used twice, so a lane
   * opened again under the same id is never shown, or answered with, the
   * screen of the one before it.
   */
  key: number
  outputs: Set<LaneOutputListener>
  exits: Set<LaneExitListener>
  replay: Buffer[]
  replayBytes: number
  closed: boolean
  /**
   * How the program in it asked to be told about the pointer.
   *
   * The emulator says whether it asked at all (`mouseTrackingMode`) but not
   * in which of the two encodings it wants the answer, so that one mode is
   * read off the stream on its way past. Reading it here rather than through
   * the emulator's insides is the difference between a fact and a guess that
   * survives until the emulator is upgraded.
   */
  encoding: WheelEncoding
  /**
   * Whether the program has bracketed paste on (DECSET 2004), read off the
   * stream on its way past for the same reason as `encoding`: a paste goes in
   * the call that sends it, and the markers round it reach a program that
   * never asked as keys.
   */
  bracketed: boolean
  /**
   * Whether the program is on the alternate screen (DECSET 1049, 1047, 47),
   * read off the stream as `bracketed` is, so the window's question about a
   * key is answered here and now rather than by the emulators' thread, which
   * may be a frame behind what the program last said.
   */
  fullScreen: boolean
  /** Whether the program asked to be told when it has the keyboard (DECSET 1004), read as `bracketed` is. */
  focus: boolean
  /** Whether the window last said it has the keyboard: told again the moment the program asks. */
  keyboard: boolean | null
  /**
   * What the kernel calls the program the lane started, read when it first
   * printed — before it can have started anything of its own. Not the spec's
   * command: `/bin/sh` is `bash` on macOS, and a login shell's name has a dash.
   * Null until then, or where the pty could not say.
   */
  own: string | null
  /**
   * The tail of the last chunk, so a sequence cut in half by where the read
   * happened to end is still read. Missing one is not a scroll that goes
   * nowhere: it is a report in the wrong encoding, which is characters typed
   * into the program.
   */
  tail: string
  /** The newest order that changed this screen: what a frame must have reached to be current. */
  sent: number
  /** The newest frame the emulators pushed, for the question last asked. */
  frame: Pushed | null
  pushes: number
  /** The newest numbers beside the screen, from a frame or from being asked. */
  view: { seq: number; screen: LaneScreen } | null
  /**
   * The last capture of a lane that draws its own screen that was a whole
   * frame, so a capture that caught one half drawn has something whole to give
   * back.
   *
   * Null once it has been given back: held for one capture and no more. Two
   * frames of a lane nobody can catch settled is a pane that has stopped, and
   * a pane that has stopped is worse than a torn one — that is the bug
   * `frame.probe.test.ts` exists about.
   */
  whole: Pushed | null
  /** What the emulators were last told somebody is looking at, and when. */
  watching: (Asked & { at: number }) | null
  waiting: Set<Waiting>
  /** What was typed into the lane and not yet all written: settled, never rejected (`put`). */
  writing: Promise<void>
  /** node-pty stopped reading: no further writes can go to the master. */
  letGo: boolean
  /** Settled when the stream that owns the descriptor has closed. */
  masterClosed: Promise<void>
  closing: Promise<void> | null
}

const WINDOWS = process.platform === 'win32'

const DEFAULTS = {
  // What `drivers.pty.scrollback` defaults to as well: a driver made without a config keeps the same.
  scrollback: 10_000,
  replayBytes: 256 * 1024,
  cols: 120,
  rows: 40,
}

/**
 * How long the emulators are waited on for a frame or an answer, at most.
 *
 * Past every wait they make themselves — fifty milliseconds for a frame being
 * drawn, sixteen between two frames pushed — and well short of a pane that
 * looks stuck. Run out, the answer is the last one known, which is what a
 * screen nobody could read again is: not an empty one.
 */
const ANSWER_MS = 150

/**
 * How long a thread still being started is waited on: it loads xterm before
 * it can say anything, which is some fifty milliseconds here and many times
 * that on a machine with agents running. Only ever the first answer of a
 * thread — the lanes Tade opens as the window opens.
 */
const STARTING_MS = 2_000

export class PtyDriver implements WorkspaceDriver {
  readonly id = 'pty'
  readonly capabilities: WorkspaceCapabilities = {
    // Lanes are Tade's own children: close Tade and they go with it. That
    // is the whole trade this driver makes — nothing to install, nothing left
    // running. Agents outlive the window anyway: a lane only views one, and
    // the agent itself lives in its agent host.
    detach: false,
    // Nothing here is reachable from another machine; a lane exists only
    // inside the process that opened it.
    remoteAttach: false,
    nativeTabs: false,
    focus: false,
    setTitle: true,
    adopt: false,
    // Lanes are real terminals of our own, so a program in one can be told
    // what the pointer did exactly as the terminal it thinks it is in would.
    pointer: true,
  }

  private readonly lanes = new Map<string, Lane>()
  private stopping: Promise<void> | null = null
  /** Whether a leak has been said and not yet seen to end, so it is said once. */
  private leakSaid = false
  /** The lanes that still have a screen, by the key the emulators know them by. */
  private readonly keyed = new Map<number, Lane>()
  private keys = 0
  private readonly asks = new Map<number, (report: Report | null) => void>()
  private asked = 0
  private readonly thread: EmulatorThread
  private readonly opts: Required<Omit<PtyDriverOptions, 'env' | 'trouble' | 'emulators'>> & {
    env: NodeJS.ProcessEnv
    trouble: ((problem: Error) => void) | undefined
  }

  constructor(opts: PtyDriverOptions = {}) {
    this.opts = {
      scrollback: opts.scrollback ?? DEFAULTS.scrollback,
      replayBytes: opts.replayBytes ?? DEFAULTS.replayBytes,
      attachCommand: opts.attachCommand ?? ((lane) => `tade attach ${lane}`),
      env: opts.env ?? process.env,
      trouble: opts.trouble,
    }
    // Started on the first lane, never here: a driver is made just to ask it
    // what it needs of the machine, and that is not a reason for a thread.
    this.thread = new EmulatorThread({
      entry: opts.emulators ?? EMULATORS,
      heard: (report) => this.heard(report),
      died: (problem, again) => this.died(problem, again),
      reopen: () => this.reopen(),
    })
  }

  /**
   * Node and a pseudo-terminal, which is to say: always, as long as node-pty's
   * helper can actually be run. It is the one thing about this driver a
   * machine can get wrong, and it is worth saying before a lane is opened
   * rather than as five words out of the native layer afterwards.
   */
  async available(): Promise<Availability> {
    const problem = helperProblem(helperAt())
    return problem === null ? { ok: true } : { ok: false, reason: problem }
  }

  async open(spec: LaneSpec): Promise<LaneHandle> {
    if (this.stopping) throw new Error('the PTY driver is shutting down or already shut down')
    // An id is taken while something runs under it, and free again once that
    // ended or was closed: an agent started again is the same lane.
    const previous = this.lanes.get(spec.id)
    if (previous?.handle.alive && !previous.closed) {
      throw new Error(`lane already exists: ${spec.id}`)
    }
    // node-pty hands the environment straight to posix_spawnp, which fails on
    // any non-string value (test runners inject them).
    const env = stringEnv({ ...this.opts.env, ...spec.env })
    // Resolve up front: node-pty reports a failed exec as a child that exits
    // moments later, which would leave a phantom lane behind.
    const command = resolveCommand(spec.command, env)
    if (!command) throw new Error(`command not found: ${spec.command}`)

    const cols = spec.cols ?? DEFAULTS.cols
    const rows = spec.rows ?? DEFAULTS.rows
    let pty: IPty
    try {
      pty = spawnClosingSpare(
        () =>
          spawn(command, spec.args, {
            name: env.TERM ?? 'xterm-256color',
            cwd: spec.cwd,
            cols,
            rows,
            env,
          }),
        (made) => (made as Pty).fd,
        (problem) => safely(() => this.opts.trouble?.(problem)),
      )
    } catch (error) {
      // `available()` says this too, and nothing is obliged to have asked it.
      const problem = helperProblem(helperAt())
      if (problem === null) throw error
      throw new Error(problem, { cause: error })
    }
    const { fd, _socket: socket } = pty as Pty
    HOLDING.add(pty)
    const masterClosed = new Promise<void>((resolve) => {
      const giveBack = () => {
        HOLDING.delete(pty)
        resolve()
      }
      if (socket) socket.once('close', giveBack)
      else (pty as Pty).on('close', giveBack)
    })
    const lane: Lane = {
      handle: {
        id: spec.id,
        spec: { ...spec, cols, rows },
        pid: pty.pid,
        startedAt: Date.now(),
        title: spec.title ?? spec.id,
        cols,
        rows,
        alive: true,
        exitCode: null,
        lastOutputAt: null,
      },
      pty,
      key: ++this.keys,
      outputs: new Set(),
      exits: new Set(),
      replay: [],
      replayBytes: 0,
      closed: false,
      encoding: 'legacy',
      bracketed: false,
      fullScreen: false,
      focus: false,
      keyboard: null,
      own: null,
      tail: '',
      sent: 0,
      frame: null,
      pushes: 0,
      view: null,
      whole: null,
      watching: null,
      waiting: new Set(),
      writing: Promise.resolve(),
      letGo: false,
      masterClosed,
      closing: null,
    }
    // Only once the new one is running: a launch that fails leaves the old
    // screen where it was, to be read.
    if (previous && !previous.closed) {
      previous.closed = true
      this.release(previous)
    }
    this.lanes.set(spec.id, lane)
    this.keyed.set(lane.key, lane)
    this.thread.tell({
      do: 'open',
      key: lane.key,
      cols,
      rows,
      scrollback: this.opts.scrollback,
      seq: 0,
      seed: '',
    })

    const took = (data: string) => {
      if (lane.closed) return
      const at = Date.now()
      if (lane.handle.lastOutputAt === null) lane.own = foreground(lane)
      lane.handle.lastOutputAt = at
      lane.encoding = encodingAfter(lane.tail + data, lane.encoding)
      lane.bracketed = bracketedAfter(lane.tail + data, lane.bracketed)
      lane.fullScreen = fullScreenAfter(lane.tail + data, lane.fullScreen)
      const asked = !lane.focus
      lane.focus = focusAfter(lane.tail + data, lane.focus)
      // Asked after it was told: what the window last said is said again, as a terminal would.
      if (asked && lane.focus && lane.keyboard !== null)
        void this.write(spec.id, focusBytes(lane.keyboard)).catch((err: unknown) => {
          // A lane that closed meanwhile has nobody left to tell.
          if (!lane.closed) this.opts.trouble?.(err instanceof Error ? err : new Error(String(err)))
        })
      lane.tail = data.slice(-TAIL)
      // To the emulators first, and as the string node-pty handed over: a
      // `Buffer` made from it comes out of Node's shared pool, and posting one
      // copies the pool rather than the chunk.
      this.thread.tell({ do: 'data', key: lane.key, seq: ++lane.sent, at, data })
      const buf = Buffer.from(data, 'utf8')
      lane.replay.push(buf)
      lane.replayBytes += buf.byteLength
      while (lane.replayBytes > this.opts.replayBytes && lane.replay.length > 1) {
        lane.replayBytes -= lane.replay.shift()!.byteLength
      }
      for (const listener of lane.outputs) safely(() => listener(buf))
    }
    pty.onData(took)
    // On Linux a program that prints and ends at once can lose what it printed
    // last, so the rest is read here, ahead of node-pty letting the master go
    // at the end (`left.ts` says why).
    if (fd !== undefined) {
      socket?.prependListener('end', () => {
        if (lane.closed || lane.letGo) return
        const rest = leftIn(fd, spec.id, (trouble) => safely(() => this.opts.trouble?.(trouble)))
        if (rest) took(rest)
      })
    }
    ;(pty as Pty).on('close', () => {
      lane.letGo = true
    })
    pty.onExit(({ exitCode, signal }) => {
      lane.handle.alive = false
      lane.handle.exitCode = exitCode
      const event = { code: exitCode, signal: signal ?? null }
      for (const listener of lane.exits) safely(() => listener(event))
      // Kept until now rather than let go of with the screen: a lane closed
      // ends here, after `close()` has returned, and whoever waits on its exit
      // — the run of an agent stopped by closing its lane — is told it ended.
      lane.exits.clear()
    })
    safely(() => this.lookForLeak())
    if (WINDOWS && socket) {
      await started(pty, socket)
      lane.handle.pid = pty.pid || null
    }
    return { ...lane.handle }
  }

  async write(id: LaneId, data: Uint8Array): Promise<void> {
    const lane = this.live(id)
    // A program that has ended takes nothing more, and its master is gone.
    if (!lane.handle.alive || lane.letGo) return
    const bytes = Buffer.from(data)
    lane.writing = lane.writing.then(() => this.put(lane, bytes))
  }

  /**
   * Hand what was typed to the lane's master until it has taken all of it, or
   * the lane was closed or ended, or node-pty let the master go (`letGo`).
   *
   * Written here rather than by node-pty, whose queue writes on after
   * `destroy()` has closed the descriptor: a write still queued when a lane
   * was closed failed with EBADF ("Unhandled pty write error"), or went to
   * whatever was opened next under the same number. So `close()` waits for the
   * write in flight, which is one system call because the master does not
   * block, and the rest are dropped.
   */
  private async put(lane: Lane, bytes: Buffer): Promise<void> {
    const fd = (lane.pty as Pty).fd
    let at = 0
    try {
      if (fd === undefined) return lane.pty.write(bytes.toString('utf8'))
      while (at < bytes.byteLength && !lane.closed && lane.handle.alive && !lane.letGo) {
        try {
          at += await writeSome(fd, bytes, at)
        } catch (error) {
          // Full, as a program that is not reading leaves it: tried next turn.
          if (codeOf(error) !== 'EAGAIN') throw error
          await turn()
        }
      }
    } catch (error) {
      // Nothing in the lane held its terminal any more, and node-pty had not
      // said so yet: there is nobody left to type to.
      const code = codeOf(error)
      if (code === 'EIO' || code === 'EBADF') return
      const why = error instanceof Error ? error.message : String(error)
      const left = bytes.byteLength - at
      safely(() =>
        this.opts.trouble?.(
          new Error(`${left} bytes typed into ${lane.handle.id} could not be written: ${why}`, {
            cause: error,
          }),
        ),
      )
    }
  }

  /**
   * A capture is a whole frame, and where the newest one is half drawn it is
   * the one before it — a frame one beat old reads as smooth where two frames
   * mixed read as broken. The choice is made here because whether the shutter
   * caught a whole frame is known (`Frame.whole`) and cannot be read off the
   * rows.
   *
   * Answered from the frame the emulators pushed, without asking them, when it
   * already holds everything the lane printed before this was asked and at
   * least the lines asked for (`covers`); otherwise from the next one they
   * push, which they do once it has settled. Either way a capture taken just
   * after a keystroke was echoed shows the echo.
   */
  async capture(id: LaneId, opts: CaptureOptions): Promise<string> {
    const lane = this.live(id)
    const asked: Asked = { lines: opts.lines, styled: opts.styled ?? false }
    const want = lane.sent
    // A frame the wait ran out on is waited past, as a capture always waited
    // for its own try at a whole one.
    const past = lane.frame?.whole === false ? lane.frame.n : 0
    const fresh = () =>
      lane.frame !== null &&
      covers(lane.frame, asked) &&
      lane.frame.seq >= want &&
      lane.frame.n > past
    this.watch(lane, asked, fresh())
    await this.wait(lane, fresh)
    if (lane.closed) throw new LaneClosedError(id)
    // Fresh or not, the newest there is, made to answer what was asked.
    const frame = shaped(lane.frame, asked)
    if (!frame) throw cannotTell(id)
    if (!frame.whole && lane.whole && covers(lane.whole, asked)) {
      const held = shaped(lane.whole, asked)?.rows ?? ''
      lane.whole = null
      return held
    }
    // Kept only for a lane that draws its own screen: the only one whose rows
    // can be two frames mixed.
    lane.whole = frame.whole && frame.alternate ? frame : null
    return frame.rows
  }

  /**
   * How deep the screen is, where typing lands, whose the scrolling and the
   * pointer are — from the newest frame where nothing has been printed since,
   * and otherwise asked, and parsed, and never waited on for a whole frame
   * (`Emulators.look` says why).
   */
  async screen(id: LaneId): Promise<LaneScreen> {
    const lane = this.live(id)
    // Never answered on the spot, for the reason `wait` gives.
    if (lane.view && lane.view.seq >= lane.sent) await turn()
    else await this.ask((ask) => ({ do: 'look', key: lane.key, ask }))
    if (lane.closed) throw new LaneClosedError(id)
    // What the emulators did not answer in time is what they said last: the
    // last reading that could, never none.
    const known = lane.view?.screen
    if (!known) throw cannotTell(id)
    return withBusy(lane, known)
  }

  async piece(id: LaneId, opts: PieceOptions): Promise<Piece> {
    const lane = this.live(id)
    const report = await this.ask((ask) => ({
      do: 'piece',
      key: lane.key,
      ask,
      lines: opts.lines,
      before: opts.before ?? null,
      styled: opts.styled ?? false,
    }))
    if (lane.closed) throw new LaneClosedError(id)
    const piece = report?.is === 'piece' ? report.piece : null
    if (!piece) throw cannotTell(id)
    return { ...piece, screen: withBusy(lane, piece.screen) }
  }

  async wheel(id: LaneId, turn: WheelTurn): Promise<void> {
    const lane = this.live(id)
    // Nothing at all to a program that never asked for the mouse: what it
    // cannot read as a pointer it reads as somebody typing.
    if (pointingOf(lane) === 'nobody') return
    const bytes = wheelBytes(turn, lane.encoding)
    if (bytes.length > 0) await this.write(id, bytes)
  }

  async point(id: LaneId, report: PointerReport): Promise<void> {
    const lane = this.live(id)
    // As the wheel does, and for the same reason: only ever as much as the
    // program asked for. `pointerBytes` is where that is decided, so a lane
    // that wants presses and no movement is answered the same way by every
    // driver rather than by whichever one remembered to check.
    const bytes = pointerBytes(report, lane.encoding, pointingOf(lane))
    if (bytes.length > 0) await this.write(id, bytes)
  }

  async paste(id: LaneId, text: string): Promise<void> {
    const lane = this.live(id)
    const bytes = pasteBytes(text, lane.bracketed)
    if (bytes.length > 0) await this.write(id, bytes)
  }

  async fullScreen(id: LaneId): Promise<boolean> {
    return this.live(id).fullScreen
  }

  async keyboard(id: LaneId, has: boolean): Promise<void> {
    const lane = this.live(id)
    lane.keyboard = has
    if (lane.focus) await this.write(id, focusBytes(has))
  }

  async resize(id: LaneId, cols: number, rows: number): Promise<void> {
    const lane = this.live(id)
    lane.pty.resize(cols, rows)
    this.thread.tell({ do: 'resize', key: lane.key, seq: ++lane.sent, cols, rows })
    lane.handle.cols = cols
    lane.handle.rows = rows
  }

  async focus(id: LaneId): Promise<void> {
    this.live(id)
    throw new UnsupportedCapabilityError(this.id, 'focus')
  }

  async setTitle(id: LaneId, title: string): Promise<void> {
    this.live(id).handle.title = title
  }

  attachCommand(id: LaneId, options?: AttachOptions): string {
    // The lane is this window's own child: what reaches it from another
    // terminal is `tade attach`, which is the same for a pane as for a person.
    return this.opts.attachCommand(id, options)
  }

  async list(): Promise<LaneHandle[]> {
    return [...this.lanes.values()].filter((l) => !l.closed).map((l) => ({ ...l.handle }))
  }

  async get(id: LaneId): Promise<LaneHandle | null> {
    const lane = this.lanes.get(id)
    return lane && !lane.closed ? { ...lane.handle } : null
  }

  async adopt(_hint: AdoptHint): Promise<LaneHandle[]> {
    // This driver owns every PTY it knows about; there is nothing to adopt.
    return []
  }

  async close(id: LaneId): Promise<void> {
    const lane = this.lanes.get(id)
    if (lane) await this.closeLane(lane)
  }

  private closeLane(lane: Lane): Promise<void> {
    lane.closing ??= this.giveBack(lane)
    return lane.closing
  }

  private async giveBack(lane: Lane): Promise<void> {
    lane.closed = true
    lane.handle.alive = false
    // Not under a write still in flight (`put`). Closing the stream, rather
    // than just signalling the child, gives back the master even when the
    // child ignores the hangup. Wait for the stream's close, not the child's exit.
    await lane.writing
    if (HOLDING.has(lane.pty)) (lane.pty as Pty).destroy()
    // Windows has no master to run out of, and node-pty holds its stream open a second longer for
    // what was printed last, which is more than the whole of closing Tade is given.
    if (!WINDOWS) await lane.masterClosed
    this.release(lane)
  }

  /** Report unmatched descriptors, never use a process-wide scan to close any. */
  private lookForLeak(): void {
    let open: Set<number> | null
    try {
      open = mastersOpen()
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      this.opts.trouble?.(
        new Error(`How many pseudo-terminals this window holds could not be counted: ${why}`, {
          cause: error,
        }),
      )
      return
    }
    if (open === null) return
    const held = open.size
    for (const pty of HOLDING) {
      const { fd } = pty as Pty
      if (fd !== undefined) open.delete(fd)
    }
    const said = leakIn(held, held - open.size)
    if (said === null) {
      this.leakSaid = false
      return
    }
    if (this.leakSaid) return
    this.leakSaid = true
    this.opts.trouble?.(new Error(said))
  }

  onOutput(id: LaneId, listener: LaneOutputListener, opts: { replay?: boolean } = {}): Unsubscribe {
    const lane = this.live(id)
    if (opts.replay && lane.replay.length > 0) {
      safely(() => listener(Buffer.concat(lane.replay)))
    }
    lane.outputs.add(listener)
    return () => lane.outputs.delete(listener)
  }

  onExit(id: LaneId, listener: LaneExitListener): Unsubscribe {
    const lane = this.live(id)
    if (!lane.handle.alive) {
      safely(() => listener({ code: lane.handle.exitCode, signal: null }))
      return () => {}
    }
    lane.exits.add(listener)
    return () => lane.exits.delete(listener)
  }

  /**
   * Let go, which here means end them.
   *
   * `detach: false` and `adopt: false` together say there is nothing to let
   * go into: these lanes are this process's children, nothing else can reach
   * them, and they die when it exits anyway. Leaving them running unwatched
   * in the meantime would mean processes nobody can see, drive or stop — so
   * the honest reading of "release everything" is the same as shutdown.
   */
  async detach(): Promise<void> {
    await this.shutdown()
  }

  shutdown(): Promise<void> {
    this.stopping ??= this.closeAll()
    return this.stopping
  }

  private async closeAll(): Promise<void> {
    // By instance, not id: a close in flight may already have a replacement
    // under its id. Each owns its own stream, and all must finish before exec.
    const closed = await Promise.allSettled(
      [...this.keyed.values()].map((lane) => this.closeLane(lane)),
    )
    this.lanes.clear()
    this.thread.end()
    const failed = closed.find((one) => one.status === 'rejected')
    if (failed) throw failed.reason
  }

  /**
   * Bytes of typed arrays the emulators hold — which is where a screen buffer
   * lives, and none of it in this thread's heap — or null with no thread to
   * ask. Collected first only where the process allows it, which nothing but
   * a test measuring what a closed lane gives back does.
   */
  async held(): Promise<number | null> {
    if (!this.thread.running) return null
    const report = await this.ask((ask) => ({ do: 'held', ask }))
    return report?.is === 'held' ? report.bytes : null
  }

  /**
   * The lane under an id, still open.
   *
   * A closed lane is kept — its id stays taken until something opens it
   * again, and asking about one is `LaneClosedError` rather than a lane that
   * was never there — but it has let go of everything heavy.
   */
  private live(id: LaneId): Lane {
    const lane = this.lanes.get(id)
    if (!lane) throw new LaneNotFoundError(id)
    if (lane.closed) throw new LaneClosedError(id)
    return lane
  }

  /**
   * Tell the emulators what is being looked at, so they push its frames.
   *
   * Said again only when it changed, or before it would run out — a lane on
   * screen is captured several times a second and nothing about it is news.
   * A watch that already covers what is asked is not a change: the window
   * scrolled back asks for more lines than it does at the newest one, and
   * telling the smaller one the moment it came back down was a frame made for
   * a screen whose newest rows had just been sent.
   */
  private watch(lane: Lane, asked: Asked, have: boolean): void {
    const now = Date.now()
    const was = lane.watching
    if (have && was && covers(was, asked) && now - was.at < WATCH_MS / 2) return
    lane.watching = { ...asked, at: now }
    this.thread.tell({ do: 'watch', key: lane.key, ...asked })
  }

  /**
   * Until a frame is pushed that makes `ready` true, the lane goes, or the
   * emulators do — bounded.
   *
   * Never answered on the spot, even when it already is: a capture that
   * resolves without ever reaching the event loop is one a loop of captures
   * can call for ever while the output it is waiting to see sits unread
   * behind it. A capture always let the lane's output in before; this keeps it.
   */
  private wait(lane: Lane, ready: () => boolean): Promise<void> {
    if (ready() || lane.closed || this.thread.gone) return turn()
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined
      const waiting: Waiting = {
        ready,
        done: () => {
          clearTimeout(timer)
          lane.waiting.delete(waiting)
          resolve()
        },
      }
      timer = setTimeout(() => {
        this.thread.late()
        waiting.done()
      }, this.bound())
      lane.waiting.add(waiting)
    })
  }

  /** Ask the emulators something, bounded: null when they did not answer. */
  private ask(order: (ask: number) => Order): Promise<Report | null> {
    if (this.thread.gone) return Promise.resolve(null)
    const ask = ++this.asked
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined
      const answer = (report: Report | null) => {
        clearTimeout(timer)
        this.asks.delete(ask)
        resolve(report)
      }
      timer = setTimeout(() => {
        this.thread.late()
        answer(null)
      }, this.bound())
      this.asks.set(ask, answer)
      this.thread.tell(order(ask))
    })
  }

  private bound(): number {
    return this.thread.answering ? ANSWER_MS : STARTING_MS
  }

  private heard(report: Report): void {
    if (report.is === 'held' || report.is === 'piece') {
      this.asks.get(report.ask)?.(report)
      return
    }
    const lane = this.keyed.get(report.key)
    if (report.is === 'reply') {
      // The terminal's answer to what its program asked, in the order asked,
      // behind anything typed before it: a program waiting on one — gh's
      // hidden prompt asks where the cursor is — takes no keys until it has it.
      if (lane && !lane.closed)
        void this.write(
          lane.handle.id,
          Buffer.from(report.data, report.binary ? 'latin1' : 'utf8'),
        ).catch((err: unknown) => {
          // A lane that closed meanwhile has nobody left to answer.
          if (!lane.closed) this.opts.trouble?.(err instanceof Error ? err : new Error(String(err)))
        })
      return
    }
    if (report.is === 'view') {
      if (lane && report.view) saw(lane, report.seq, report.view)
      this.asks.get(report.ask)?.(report)
      return
    }
    if (!lane) return
    lane.frame = { ...report, n: ++lane.pushes }
    saw(lane, report.seq, report.view)
    for (const waiting of lane.waiting) if (waiting.ready()) waiting.done()
  }

  /**
   * The emulators died. Everything waiting on them is answered with what was
   * known before — which is what a screen nobody can read any more is — and
   * what happened is said, because a pane redrawn from its replay or frozen
   * where it was looks like nothing at all went wrong.
   */
  private died(problem: Error, again: boolean): void {
    for (const lane of this.keyed.values()) {
      lane.watching = null
      for (const waiting of lane.waiting) waiting.done()
    }
    for (const answer of [...this.asks.values()]) answer(null)
    const kb = Math.round(this.opts.replayBytes / 1024)
    const said = new Error(
      again
        ? `the terminal emulators failed (${problem.message}) and were started again: ` +
            `every terminal was drawn afresh from the last ${kb}KB it printed, and anything before that is gone from it`
        : `the terminal emulators failed (${problem.message}) and were not started again: ` +
            'every terminal shows what it last showed, until Tade is opened again',
      { cause: problem },
    )
    // Said from inside a thread's exit, where a throw would be one nobody
    // catches: whoever listens may fail to hear it, and nothing more.
    safely(() => this.opts.trouble?.(said))
  }

  /** Every lane with a screen, told to emulators started in place of dead ones. */
  private reopen(): Order[] {
    return [...this.keyed.values()].map((lane) => ({
      do: 'open',
      key: lane.key,
      cols: lane.handle.cols,
      rows: lane.handle.rows,
      scrollback: this.opts.scrollback,
      seq: lane.sent,
      seed: Buffer.concat(lane.replay).toString('utf8'),
    }))
  }

  /**
   * Everything a closed lane can never be asked for again.
   *
   * The record itself stays, so the id reads as closed rather than as missing,
   * and so `open` can tell a lane it is replacing from one that was never
   * there. What goes is what costs: the screen — in the emulators, whose
   * `release` is careful about what keeps one alive — and the bytes kept to
   * replay to a subscriber that will never arrive now.
   */
  private release(lane: Lane): void {
    // Told only to a thread that is there: one started just to be told to
    // forget a screen it never had would be a thread for nothing.
    if (this.thread.running) this.thread.tell({ do: 'release', key: lane.key })
    this.keyed.delete(lane.key)
    lane.frame = null
    lane.view = null
    lane.whole = null
    lane.watching = null
    lane.replay = []
    lane.replayBytes = 0
    lane.outputs.clear()
    for (const waiting of lane.waiting) waiting.done()
  }
}

/** Write what `bytes` holds from `at` on to `fd`, as much as it takes: how much. */
function writeSome(fd: number, bytes: Buffer, at: number): Promise<number> {
  return new Promise((resolve, reject) =>
    writeTo(fd, bytes, at, bytes.byteLength - at, null, (error, written) =>
      error ? reject(error) : resolve(written),
    ),
  )
}

/** Once round the event loop, after whatever I/O is waiting. */
function turn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/**
 * How much of the pointer the program in a lane has asked for, as the newest
 * numbers beside its screen say — decided on the spot, never waited for.
 *
 * A notch or a press goes to the pty in the call that sends it, as a
 * keystroke does, because the window sends everything one turn of input held
 * in the order it came (`app/src/wire/outbox.ts`): a press that waited on the
 * emulators for its answer would reach the program after the typing that
 * followed it. What it costs is the last few milliseconds of output not yet
 * reflected — which is what reading the emulator directly always cost, since
 * output not yet parsed was never in it either. A lane nothing has been read
 * of yet is taken to want nothing: a notch that goes nowhere is a notch, and
 * one a program cannot read is something typed into it.
 */
function pointingOf(lane: Lane): LanePointing {
  return lane.view?.screen.pointing ?? 'nobody'
}

function answers(frame: Asked, asked: Asked): boolean {
  return frame.lines === asked.lines && frame.styled === asked.styled
}

/**
 * Whether a frame answers what was asked without being made again: painted as
 * asked, and of at least as many lines. A frame is cut from the bottom up, so
 * the newest rows of a bigger one are exactly the smaller one.
 *
 * Matched only on the exact count, a window scrolling up the first screenful
 * of a lane asked the emulators for a frame on every notch, each a line
 * further back than the last — and waited for every one of them.
 */
function covers(frame: Asked, asked: Asked): boolean {
  return frame.styled === asked.styled && frame.lines >= asked.lines
}

/**
 * A screen as the emulators measured it, and whether a command is running in
 * it: the shell's word where it marks its commands, and otherwise whether
 * something other than what the lane started has the foreground.
 */
function withBusy(lane: Lane, known: LaneScreen): LaneScreen {
  const busy = known.busy ?? foregroundBusy(lane)
  return {
    ...known,
    cursor: { ...known.cursor },
    ...(known.cursorStyle ? { cursorStyle: { ...known.cursorStyle } } : {}),
    ...(busy === undefined ? {} : { busy }),
  }
}

/**
 * Whether a program other than the one the lane started has its terminal's
 * foreground — a shell running a command — or undefined where the pty cannot
 * say. Asked of the kernel (`tcgetpgrp`, which node-pty reads as `process`),
 * never guessed from output: a command that prints nothing is still running.
 */
function foregroundBusy(lane: Lane): boolean | undefined {
  if (!lane.handle.alive) return false
  const now = foreground(lane)
  if (now === null) return undefined
  // Either name is the lane's own program: what the kernel called it when it
  // first printed, and what it was started as. Both, because each misses one
  // case — `/bin/sh` is `bash` on macOS, and a login shell whose profile
  // prints from a command of its own first printed under that command's name.
  return now !== lane.own && now !== programName(lane.handle.spec.command)
}

/** A program's name as the process table has it: no folder, and no login shell's dash. */
function programName(command: string): string {
  return (command.split('/').pop() ?? command).replace(/^-/, '')
}

/**
 * The name of the program in the foreground of a lane's terminal, or null where
 * the pty cannot say. node-pty answers from the kernel, and with the file it
 * started where the kernel would not say, so this does not throw. On Windows it
 * answers with the terminal's own name whatever runs, which is no answer.
 */
function foreground(lane: Lane): string | null {
  return WINDOWS ? null : lane.pty.process || null
}

/**
 * A lane's program started, or over before it did. On Windows node-pty starts it once its output is
 * being read, a moment after `spawn` has returned, and until then its pid is 0.
 */
async function started(pty: IPty, socket: NodeJS.EventEmitter): Promise<void> {
  if (pty.pid > 0) return
  await new Promise<void>((resolve) => {
    // node-pty's own word that it has a pid, after its own listener has taken it.
    socket.once('ready_datapipe', resolve)
    // What could not be started is an exit, and its stream closed.
    socket.once('close', resolve)
  })
}

function saw(lane: Lane, seq: number, screen: LaneScreen): void {
  if (!lane.view || seq >= lane.view.seq) lane.view = { seq, screen }
}

/**
 * A frame made to answer what was asked: the rows asked for, without paint
 * where none was wanted.
 *
 * Which is the whole answer from one that `covers` it, and the best there is
 * from the newest known when the emulators could not say anything newer in
 * time: a pane drawn from what was last known is a pane a beat behind; one
 * drawn from nothing is a pane that says the lane is empty, which it is not.
 */
function shaped(frame: Pushed | null, asked: Asked): Pushed | null {
  if (!frame || answers(frame, asked)) return frame
  const rows = frame.rows.split('\n').slice(-asked.lines)
  return {
    ...frame,
    ...asked,
    rows: (frame.styled && !asked.styled ? rows.map((row) => row.replace(PAINT, '')) : rows).join(
      '\n',
    ),
  }
}

function cannotTell(id: LaneId): Error {
  return new Error(`cannot tell what ${id} shows: its terminal emulator has not answered`)
}

/**
 * Which encoding the program is asking for after this much output, given what
 * it was asking for before.
 *
 * Only the encoding: whether it wants the pointer at all is the emulator's to
 * say, and it says it. `1006` is the one anything written this decade turns
 * on, and the one thing here worth reading; a program that turns it off
 * again is back to the encoding every terminal has always understood.
 */
function encodingAfter(data: string, was: WheelEncoding): WheelEncoding {
  let now = was
  for (const [, params, set] of data.matchAll(PRIVATE_MODE)) {
    if ((params ?? '').split(';').includes('1006')) now = set === 'h' ? 'sgr' : 'legacy'
  }
  return now
}

/** How much of a chunk is kept, to read a sequence cut across two of them. */
const TAIL = 64

/**
 * A private mode being turned on or off, as a program says it.
 *
 * Built from a character code, as everywhere else here: an escape written
 * into a regular expression is usually somebody's mistake, and lint says so.
 */
const PRIVATE_MODE = new RegExp(`${String.fromCharCode(27)}\\[\\?([0-9;]+)([hl])`, 'g')

/** Paint, as a styled frame carries it: the only sequence one has in it. */
const PAINT = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

function safely(fn: () => void): void {
  try {
    fn()
  } catch {
    // A broken subscriber must never take down a lane.
  }
}
