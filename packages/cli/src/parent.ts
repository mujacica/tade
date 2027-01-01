import { fstatSync } from 'node:fs'
import { Socket } from 'node:net'
import { z } from 'zod'

// `tade serve --parent`: Tade started as the child of an app — the Mac app,
// with a Tade of its own inside it — and the two talking over the child's own
// standard input and output, a line of JSON each.
//
// **The app says, and is told, everything here**: that Tade is up and where it
// answers, or why it did not start; what a first run is missing; letting the
// app in as a device; signing in; and stopping. Standard error stays the log
// it always was, for a person to read and no program to parse.
//
// **Why only the app that started it can be let in this way.** Pairing without
// a code is the one thing here that would matter to anybody else, and it is
// kept to the starter by there being nothing to find:
//
// - It is carried by the two pipes the app made and handed to this process
//   alone. They have no name, so there is no path, port or socket another
//   program could open. A standard input that does have one — a terminal, a
//   file, a named pipe — is refused at the start (`unnamed`).
// - It is no route. The away view's listener does not know it exists: the same
//   words sent there are refused as any unknown path, so a web page, which can
//   only ever speak HTTP, has nothing to send to.
// - There is no secret: no token in the environment (`ps -E`), in the
//   arguments (`ps`), in a file or on a line of the log. What is handed over is
//   the app's *public* key, and what comes back is a device's id, which opens
//   nothing without the private half.
// - Nothing Tade starts is given the pipes. Agents, shells and hooks have
//   standard streams of their own, and a reload keeps them by staying this
//   process (`reloading.ts`).
// - Node would open its debugger to any program of this user that sent it
//   SIGUSR1, and a debugger reads and writes everything a process has. The
//   bundled Tade is started with that turned off (`--disable-sigusr1`,
//   `scripts/release/bundle.ts`), and is signed without `get-task-allow`, so
//   no other program may attach to it either.
//
// What this does not claim: a program running as this user could start a Tade
// of its own, or write this home's files. That is every program a person runs,
// and no door of Tade's is what keeps it out. On Linux, where `/proc` opens
// another process's pipes by number, the first point is weaker; the app is not
// there.
//
// **Stopping is a line as well as a signal**, and the input ending is a stop
// too: an app that crashed has closed it. A signal is not something every
// system lets a program act on, so an app should send the line.

/** What this speaks, said in the first line. Moves only when a line's meaning does. */
export const PARENT_PROTOCOL = 1

/** The longest line taken: a key and a label are a few hundred bytes. */
export const LINE_MOST = 64 * 1024

/** Why a Tade started this way is not up, as a word an app can act on. */
export type FailedCode =
  /** Another Tade has this home open: connect to that one (`held`). */
  | 'home_held'
  /** The config file would not load. */
  | 'config'
  /** The home is a Tade Server's. */
  | 'server_home'
  /** Standard input is not a pipe the app made. */
  | 'not_a_child'
  /** Anything else: `said` is all there is. */
  | 'error'

/** The Tade that has the home already. */
export interface Held {
  pid: number
  /** Which Tade it is; null where its journal does not say. */
  version: string | null
  /** Where it answers on this machine by the config; null where it listens nowhere. */
  address: string | null
}

/** What Tade says, a line each. */
export type Said =
  | { type: 'starting'; protocol: number; version: string; pid: number; home: string }
  | ({ type: 'ready' } & Where)
  | { type: 'failed'; code: FailedCode; said: string; held: Held | null }
  /** It has begun to close. `again`: it is reloading, and says `starting` next. */
  | { type: 'stopping'; again: boolean }
  /** Everything is closed; the process ends now. Agents carry on in their agent host. */
  | { type: 'stopped' }
  | { type: 'answer'; id: string | null; ok: true; [what: string]: unknown }
  | { type: 'answer'; id: string | null; ok: false; code: RefusedCode; said: string }

/** Where the app reaches this Tade: an address on this machine, or why there is none yet. */
export interface Where {
  address: string | null
  why: string | null
}

export type RefusedCode =
  /** Not a line this takes: what is wrong with it is in `said`. */
  | 'malformed'
  /** Tade is still starting, or closing. */
  | 'not_ready'
  /** The person took this key off the devices: ask them, then pair with a new one. */
  | 'revoked'
  /** It was tried, and did not work. */
  | 'failed'

const Id = z.string().min(1).max(64)

/** What the app may ask, and nothing else. */
export const Ask = z.discriminatedUnion('do', [
  /** Where Tade answers now: a port can be changed while it runs. */
  z.strictObject({ id: Id, do: z.literal('where') }),
  /** Let this app in, by its public key: SPKI DER, base64url. Asked twice, it is one device. */
  z.strictObject({
    id: Id,
    do: z.literal('pair'),
    key: z.string().min(40).max(200),
    label: z.string().min(1).max(64),
  }),
  /** What this machine still needs before an agent can work (`first-run.ts`). */
  z.strictObject({ id: Id, do: z.literal('needs') }),
  /** The orchestrator's sign-in, started, read and typed into (`@tade/web`'s `signing-in.ts`). */
  z.strictObject({ id: Id, do: z.literal('sign-in'), press: z.unknown() }),
  z.strictObject({ id: Id, do: z.literal('stop') }),
])
export type Ask = z.infer<typeof Ask>

/** A refusal with its word, thrown by whoever answers. */
export class Refused extends Error {
  readonly code: RefusedCode
  constructor(code: RefusedCode, said: string) {
    super(said)
    this.name = 'Refused'
    this.code = code
  }
}

/** What `unnamed` asks of a descriptor: `fs.Stats`, or a stand-in in a test. */
export interface Stream {
  isFIFO(): boolean
  isSocket(): boolean
  nlink: number | bigint
}

/**
 * Whether a stream is a pipe only its two ends have: no name on disk for
 * another program to open. A named pipe is a pipe too, and has one.
 */
export function unnamed(stream: Stream): boolean {
  return stream.isSocket() || (stream.isFIFO() && Number(stream.nlink) === 0)
}

/**
 * A descriptor looked at in bigints, for the sake of every import after it.
 * Node 22's `realpathSync` asks the last plain stat of the whole process
 * whether a path it has walked before is a pipe, and stops there if so. After
 * `fstatSync(0)` on a pipe, a package is loaded from its link under
 * `node_modules` and not from where that leads, and Node strips no types
 * there. A bigint stat is kept apart from the one it asks.
 */
const lookedAt = (fd: number): Stream => fstatSync(fd, { bigint: true })

/**
 * Whether a stream is a pipe, as Windows is asked: Node says no to `isFIFO` and `isSocket` of
 * every descriptor there, but makes a socket of a pipe and of nothing else a stream can be but a
 * terminal. Every pipe has a name there, and one Node or Electron makes for a child takes a single
 * other end, which this process is.
 */
const piped = (stream: unknown): boolean =>
  stream instanceof Socket && (stream as { isTTY?: boolean }).isTTY !== true

/** The machine, and this process's own streams: a test may say others. */
export interface ChildOn {
  platform?: NodeJS.Platform
  streams?: () => readonly [unknown, unknown]
}

/** Why this process may not speak to a parent, or null where it may. */
export function notAChild(
  stat: (fd: number) => Stream = lookedAt,
  {
    platform = process.platform,
    streams = () => [process.stdin, process.stdout] as const,
  }: ChildOn = {},
): string | null {
  for (const [fd, name] of [
    [0, 'standard input'],
    [1, 'standard output'],
  ] as const) {
    let ok = false
    try {
      ok = platform === 'win32' ? piped(streams()[fd]) : unnamed(stat(fd))
    } catch {
      // Closed: nobody is at the other end of it.
    }
    if (!ok)
      return `\`tade serve --parent\` is for an app that starts Tade and talks to it: its ${name} is not a pipe of that app's`
  }
  return null
}

/** What went wrong, in words. */
function wordsOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The process's streams, which a test may stand in for. */
export interface Pipes {
  stdin: Pick<NodeJS.ReadStream, 'on' | 'setEncoding' | 'pause'>
  stdout: Pick<NodeJS.WriteStream, 'on' | 'write'>
  stderr: Pick<NodeJS.WriteStream, 'on'>
}

/** Answers one thing asked; what it answers is the rest of the `answer` line. */
export type Answers = (ask: Exclude<Ask, { do: 'stop' }>) => Promise<Record<string, unknown>>

/** The app at the other end of the pipes. */
export class Parent {
  private readonly pipes: Pipes
  private answers: Answers | null = null
  private stop: (() => void) | null = null
  /** Asked to stop, or the app gone, before anything could act on it. */
  private over = false
  private gone = false
  /** Said to be up: what goes wrong from here on is not a start that failed. */
  private up = false
  /** Said to have failed, which is the last thing said. */
  private ended = false
  /** What came of the last line before its end. */
  private rest = ''
  /** In the middle of a line longer than any this takes. */
  private skipping = false

  constructor(pipes: Pipes = process) {
    this.pipes = pipes
    const gone = () => {
      this.gone = true
      this.ending()
    }
    pipes.stdin.setEncoding('utf8')
    pipes.stdin.on('data', (text: string) => this.heard(text))
    pipes.stdin.on('end', gone)
    pipes.stdin.on('close', gone)
    pipes.stdin.on('error', gone)
    pipes.stdout.on('error', gone)
    // The log's reader going is the app going: a line of it must not be a crash.
    pipes.stderr.on('error', gone)
  }

  /**
   * Run Tade, and say why where it does not come up. What `run` throws is said
   * and thrown on, for the log; what nobody could catch is said as it ends the
   * process, which listening for it here does not change.
   */
  async hearing(
    run: () => Promise<void>,
    proc: Pick<NodeJS.Process, 'on'> = process,
  ): Promise<void> {
    // Not waited for, either time: a line is in the pipe once it is written.
    proc.on('uncaughtExceptionMonitor', (err) => {
      if (!this.up) void this.failed('error', wordsOf(err))
    })
    try {
      await run()
    } catch (err) {
      void this.failed('error', wordsOf(err))
      throw err
    }
  }

  say(said: Said): void {
    if (said.type === 'ready') this.up = true
    if (!this.gone && !this.ended) this.pipes.stdout.write(`${JSON.stringify(said)}\n`)
  }

  /** Say a last line, and wait for it to be out — not for an app that has stopped reading. */
  async last(said: Said, ms = 500): Promise<void> {
    if (this.gone || this.ended) return
    await new Promise<void>((done) => {
      const late = setTimeout(done, ms)
      this.pipes.stdout.write(`${JSON.stringify(said)}\n`, () => {
        clearTimeout(late)
        done()
      })
    })
  }

  /** Why it is not up, and nothing more: the input is let go of, so the process can end. */
  async failed(code: FailedCode, said: string, held: Held | null = null): Promise<void> {
    const out = this.last({ type: 'failed', code, said, held })
    this.ended = true
    await out
    this.pipes.stdin.pause()
  }

  /** What carries an ask out, from when Tade is up until it closes; null for neither. */
  answerWith(answers: Answers | null): void {
    this.answers = answers
  }

  /** What stops Tade, called at once where that was asked already. */
  stopWith(stop: () => void): void {
    this.stop = stop
    if (this.over) stop()
  }

  private ending(): void {
    if (this.over) return
    this.over = true
    this.stop?.()
  }

  private heard(text: string): void {
    const lines = (this.rest + text).split('\n')
    this.rest = lines.pop() ?? ''
    for (const line of lines) {
      if (this.skipping) this.skipping = false
      else if (line.length > LINE_MOST) this.tooLong()
      else if (line.trim() !== '') void this.took(line)
    }
    if (this.rest.length > LINE_MOST) {
      if (!this.skipping) this.tooLong()
      this.skipping = true
      this.rest = ''
    }
  }

  private tooLong(): void {
    this.refuse(null, 'malformed', `a line is at most ${LINE_MOST} characters`)
  }

  private async took(line: string): Promise<void> {
    let read: unknown
    try {
      read = JSON.parse(line)
    } catch {
      return this.refuse(null, 'malformed', 'that line is not JSON')
    }
    const asked = Ask.safeParse(read)
    if (!asked.success) {
      const id = Id.safeParse((read as { id?: unknown } | null)?.id)
      const wrong = asked.error.issues[0]
      const at = wrong?.path.join('.')
      return this.refuse(
        id.success ? id.data : null,
        'malformed',
        `${at ? `${at}: ` : ''}${wrong?.message ?? 'not something that can be asked'}`,
      )
    }
    const ask = asked.data
    if (ask.do === 'stop') {
      this.say({ type: 'answer', id: ask.id, ok: true })
      return this.ending()
    }
    if (this.answers === null)
      return this.refuse(ask.id, 'not_ready', 'Tade is not up: ask after it says it is ready')
    try {
      this.say({ ...(await this.answers(ask)), type: 'answer', id: ask.id, ok: true })
    } catch (err) {
      this.refuse(ask.id, err instanceof Refused ? err.code : 'failed', wordsOf(err))
    }
  }

  private refuse(id: string | null, code: RefusedCode, said: string): void {
    this.say({ type: 'answer', id, ok: false, code, said })
  }
}
