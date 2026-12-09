import { type ChildProcess, spawn } from 'node:child_process'
import { located, stopGroup, stringEnv, turnToStart } from '@tade/core'
import { HERE, type TmuxPlace } from './place.ts'

// One tmux client that stays, for the questions asked many times a second: the
// look that notices a lane has ended, forty a second, and a look at the screen
// of the agent in front, four a second and up to thirty while it prints.
//
// Each was a tmux started for it, and starting a program holds the thread that
// draws: 5 ms each on a busy machine, 47 at the worst, a third of a `tade
// serve`'s thread with three agents. A client in tmux's control mode reads
// commands on its standard input and answers between `%begin` and `%end`, in a
// tenth of a millisecond.
//
// Only for answers in tmux's own words — ids, sizes, flags. What a program
// printed could hold a line that reads as `%end`, so a lane's rows never come
// down this client: the driver has tmux save them to a file (`askKept`).
//
// It is never in the way: `ignore-size` gives it no say in a lane's size,
// `no-output` hands it nothing a lane prints, and `-N` never starts a server.
// It ends with this process, whose end of its standard input is all that holds
// it, and takes no lane with it. Where it cannot be had, `ask` fails and the
// caller starts a tmux to ask, as it would without one.

/** How long to leave it, after one ended, before starting another. */
const AGAIN_MS = 1_000

interface Asked {
  resolve(said: string): void
  reject(why: Error): void
}

export interface ControlOptions {
  socket: string
  /** How tmux is told which server: `-L <socket>` unless said (`-S <path>`). */
  server?: readonly string[]
  /** Where tmux runs: this machine unless said (`place.ts`). */
  place?: TmuxPlace
  session: string
  env: NodeJS.ProcessEnv
  /** How long an answer may take before this client is given up on. */
  answerMs: number
  /** Where to say that none could be had. */
  trouble(problem: Error): void
}

export class Control {
  private readonly opts: ControlOptions
  private child: ChildProcess | null = null
  private connecting: Promise<void> | null = null
  private notBefore = 0
  private closed = false
  /** The client there is has answered: one that ended before it had could not be had at all. */
  private answered = false
  private said = false
  /** Asked and not answered, oldest first: tmux answers in order. */
  private waiting: Asked[] = []
  private rest = ''
  /** The answer being read, or null between two. */
  private block: { id: string; ours: boolean; lines: string[] } | null = null

  constructor(opts: ControlOptions) {
    this.opts = opts
  }

  /** Whether there is one to ask, or it is time to start one. */
  ready(): boolean {
    return !this.closed && (this.child !== null || Date.now() >= this.notBefore)
  }

  /**
   * An ask that failed, for the caller to ask its own way. A client that ended
   * is started again a second later; one that could not be had at all is said,
   * once, because looking costs the thread that draws from then on.
   */
  failed(err: unknown): null {
    if (this.answered || this.closed || this.said) return null
    this.said = true
    const why = err instanceof Error ? err.message : String(err)
    this.opts.trouble(
      new Error(`no tmux client could be kept (${why}), so every look at the lanes starts a tmux`),
    )
    return null
  }

  /** The answer to one tmux command, written as tmux reads it. Throws what tmux said, or why nobody was asked. */
  async ask(command: string): Promise<string> {
    if (!this.child) {
      this.connecting ??= this.connect().finally(() => {
        this.connecting = null
      })
      await this.connecting
    }
    const child = this.child
    if (!child?.stdin?.writable) throw new Error('no tmux client to ask')
    return new Promise((resolve, reject) => {
      const late = setTimeout(
        () => this.lost(child, `tmux did not answer within ${this.opts.answerMs} ms`),
        this.opts.answerMs,
      )
      // Kept, until it is answered: the client and its pipes hold nothing
      // open, so a command run once that waits on a screen read here (`tade
      // setup --check`, `tade attach`) was this timer's or nobody's, and Node
      // ended it with 13 before the answer came.
      this.waiting.push({
        resolve: (said) => {
          clearTimeout(late)
          resolve(said)
        },
        reject: (why) => {
          clearTimeout(late)
          reject(why)
        },
      })
      child.stdin?.write(`${command}\n`)
    })
  }

  /** Let go of it. The lanes are the server's and stay. */
  close(): void {
    this.closed = true
    if (this.child) this.lost(this.child, 'the tmux client was closed')
  }

  private async connect(): Promise<void> {
    if (this.closed || Date.now() < this.notBefore) return
    // However it ends, and one that throws as it starts never reaches `lost`.
    this.notBefore = Date.now() + AGAIN_MS
    await turnToStart()
    if (this.closed) return
    const started = (this.opts.place ?? HERE).start(
      [
        'tmux',
        '-N',
        ...(this.opts.server ?? ['-L', this.opts.socket]),
        '-C',
        'attach-session',
        '-t',
        `=${this.opts.session}`,
        '-f',
        'no-output,ignore-size',
      ],
      stringEnv(this.opts.env),
    )
    const child = spawn(located(started.command, started.env), started.args, {
      env: started.env,
      ...(started.cwd ? { cwd: started.cwd } : {}),
      detached: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    this.child = child
    this.answered = false
    this.rest = ''
    this.block = null
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.read(child, chunk))
    const ended = (why: string) => this.lost(child, why)
    child.on('error', (err) => ended(err.message))
    child.on('exit', () => ended('the tmux client ended'))
    // Written to as it ended: that it ended is what is said.
    child.stdin.on('error', (err) => ended(err.message))
    // It keeps nothing open that would otherwise close.
    child.unref()
    for (const pipe of [child.stdin, child.stdout]) (pipe as { unref?: () => void }).unref?.()
  }

  /** This client is done with: whoever waits on it is told why. */
  private lost(child: ChildProcess, why: string): void {
    if (this.child !== child) return
    this.child = null
    this.notBefore = Date.now() + AGAIN_MS
    if (child.pid && child.exitCode === null && child.signalCode === null) stopGroup(child.pid)
    for (const one of this.waiting.splice(0)) one.reject(new Error(why))
  }

  private read(child: ChildProcess, chunk: string): void {
    if (this.child !== child) return
    const lines = (this.rest + chunk).split('\n')
    this.rest = lines.pop() ?? ''
    for (const line of lines) this.line(line)
  }

  /** One line of what tmux says: the edge of an answer, a line of one, or news nobody asked for. */
  private line(line: string): void {
    const [word, , id = '', flags] = line.split(' ')
    if (!this.block) {
      // The last field is 1 for what came down our input, 0 for the attach itself.
      if (word === '%begin') this.block = { id, ours: flags === '1', lines: [] }
      return
    }
    if ((word !== '%end' && word !== '%error') || id !== this.block.id) {
      this.block.lines.push(line)
      return
    }
    const { ours, lines } = this.block
    this.block = null
    if (ours) this.answered = true
    const one = ours ? this.waiting.shift() : undefined
    if (word === '%end') one?.resolve(lines.join('\n'))
    else one?.reject(new Error(lines.join('\n')))
  }
}
