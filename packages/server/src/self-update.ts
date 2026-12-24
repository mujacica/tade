import { randomBytes } from 'node:crypto'
import { type RunResult, runProgram } from '@tade/core'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import { withoutCredentials } from '@tade/web/screen'
import type { TadeLook } from '@tade/workbench/programs'

// A Tade Server updating itself (asked on 24 Dec, when `tade_updates_run` on
// ipax answered that `tade serve` has no screen to type an update into): the
// desk's Settings › Updates, and its owner's or an admin's orchestrator, run
// the update and start the server again onto it, with nobody at a terminal.
//
// - **Only the one command read off how it was installed** (`lookAtTade`'s
//   `update`, core's `updateWith`): read again at the press, never one a page
//   or a model hands in, so nothing here runs an arbitrary line. On ipax that
//   is `npm install --global --prefix=/opt/tade-server/node tade-sh@latest`,
//   into the prefix the install made the server's own user own
//   (`scripts/server-install.sh`'s `own_node`).
// - **One run at a time**, and no restart while one runs: a restart in the
//   middle of an install leaves half a package on disk.
// - **Owner and admin only**, decided where the press lands (`desk-updates.ts`
//   and the held Tade's door, `server-tade.ts`), never in a page.
// - **What it printed is kept in the journal** (`server_updated`, its tail,
//   every key taken out), so the desk reads the last run after the restart
//   it led to.
// - **A restart says what it interrupts first** (`interrupts`): agents in
//   boxes are on the nodes and keep working, so what a restart ends is what
//   runs in the server's own process — an orchestrator's turn, a tool call a
//   boxed agent waits on, a terminal or an agent the server runs itself. The
//   desk sends back the count it showed, and a different count is refused
//   with the list now, so nothing is ended that nobody saw (as Away's restart
//   bar does, `restarted.ts`).
// - **The restart is said to everyone using the server**, in each person's
//   conversation with their Tade, before it is asked of systemd — and it is
//   the same restart the desk's Setup asks for (`restart.ts`): only under the
//   install's unit, by the process systemd started, from outside the unit.
//   After an update the node is started again first, as the install does: its
//   boxes are scopes of their own and outlive it.

/** How long the install's command may run before it is stopped. */
const RUN_MS = 15 * 60_000
/** How much of what it prints is held while it runs, for the desk to follow. */
const LIVE_TAIL = 16_000
/** How much of it the journal keeps. */
const KEPT_TAIL = 4_000
/** How long after the restart is said it is asked for, so the words and the answers reach people first. */
const RESTART_AFTER_MS = 2_000

/** A variable whose value is a key, by its name: its value is taken out of what an update printed. */
const NAMED_LIKE_A_KEY =
  /(?:secret|token|passw(?:or)?d|pwd|api_?key|access_?key|private_?key|credential|auth|dsn|cookie|session)/i

/** One thing a restart would interrupt, as a person reads it. */
export interface Interrupted {
  kind: 'turn' | 'call' | 'terminal' | 'agent'
  what: string
}

/** One update, as the desk draws it. */
export interface UpdateRun {
  by: string
  command: string
  from: string
  /** When it started and ended, ISO; `ended` null while it runs. */
  at: string
  ended: string | null
  ok: boolean | null
  code: number | null
  /** The version on disk once it ended; null while it runs or where it could not be read. */
  to: string | null
  /** The last of what it printed, with every key taken out. */
  output: string
}

/** What Settings › Updates reads (`GET /v1/updates`). */
export interface UpdatesState {
  /** Which start of the server this is: the desk knows a restart happened by seeing another. */
  boot: string
  version: string
  from: TadeLook['from']
  /** How it was installed, and where, in words; null where it cannot tell. */
  install: string | null
  /** What is newer, in a clause; null when nothing is or nobody asked. */
  newer: string | null
  cannotTell: string | null
  /** When what is current was last asked, ISO; null when never. */
  asked: string | null
  /** The exact command an update runs, or why there is none. */
  command: string | null
  cannot: string | null
  running: UpdateRun | null
  last: UpdateRun | null
  /** Whether this server can start itself again, and why not. */
  restart: { can: boolean; why: string | null }
  interrupts: Interrupted[]
}

/** A press refused, with the status the desk answers and, for a count that moved, the list now. */
export class Refused extends Error {
  readonly status: number
  readonly interrupts: Interrupted[] | undefined
  constructor(status: number, message: string, interrupts?: Interrupted[]) {
    super(message)
    this.status = status
    this.interrupts = interrupts
  }
}

export interface SelfUpdateOptions {
  append(input: EventInput): Promise<TadeEvent>
  /** The newest `server_updated` line, so a restarted server shows the run that led to it. */
  lastLine(): Promise<TadeEvent | null>
  /** Tade here, and with `ask` what is current (`lookAtTade`). */
  look(ask: boolean): Promise<TadeLook>
  /** What starts this server again (`restartSelf`), or null where nothing would. */
  restarter(): Promise<(() => Promise<void>) | null>
  /** The node on this machine started again before the server, after an update; absent, it is left. */
  restartNode?(): Promise<void>
  /** How the server is started again by hand, where it cannot start itself (`restartHow`). */
  restartBy: string
  /** What a restart would interrupt now. */
  interrupts(): Interrupted[]
  /** Words said in a person's conversation with their Tade, or everybody's where nobody is named. */
  tell(words: string, to?: string): Promise<void>
  /** What a person is called, for the words. */
  nameOf(user: string): string
  /** Runs the install's command; `sh -c` with this process's environment unless given. */
  run?(command: string, onOutput: (text: string) => void): Promise<RunResult>
  env?: Readonly<Record<string, string | undefined>>
  clock?: () => number
  /** Waits before the restart is asked for; a test's is at once. */
  wait?: (ms: number) => Promise<void>
  /** Where what went wrong with no press to answer is said. */
  trouble(message: string): void
}

export class SelfUpdate {
  private readonly opts: SelfUpdateOptions
  private readonly clock: () => number
  readonly boot = randomBytes(9).toString('base64url')
  private looked: { look: TadeLook; asked: number | null } | null = null
  private going: UpdateRun | null = null
  private last: UpdateRun | null | undefined = undefined
  private restarting = false

  constructor(opts: SelfUpdateOptions) {
    this.opts = opts
    this.clock = opts.clock ?? Date.now
  }

  /** What Settings › Updates draws now. Reads the machine; asks nobody. */
  async state(): Promise<UpdatesState> {
    const look = this.looked?.asked ? this.looked.look : await this.lookHere(false)
    const restart = await this.opts.restarter()
    return {
      boot: this.boot,
      version: look.version,
      from: look.from,
      install: look.install ? `${look.install.said}, at ${look.install.where}` : null,
      newer: look.newer,
      cannotTell: look.cannotTell,
      asked: this.looked?.asked == null ? null : new Date(this.looked.asked).toISOString(),
      command: 'command' in look.update ? look.update.command : null,
      cannot: 'cannot' in look.update ? look.update.cannot : null,
      running: this.going ? { ...this.going } : null,
      last: await this.lastRun(),
      restart: restart
        ? { can: true, why: null }
        : { can: false, why: `nothing here starts this server again: ${this.opts.restartBy}` },
      interrupts: this.opts.interrupts(),
    }
  }

  /** Ask what is current (the registry, or the checkout's upstream): the network, a few seconds. */
  async check(): Promise<UpdatesState> {
    await this.lookHere(true)
    return this.state()
  }

  /**
   * Run the update, by `by`: refused while one runs, where nothing can be
   * run, or where the desk was shown another count of what a restart would
   * interrupt. Answers once it has started; `done` is what it came to, in a
   * sentence, once it ended — and the restart asked for, where it moved Tade.
   */
  async update(by: string, shown?: number): Promise<{ run: UpdateRun; done: Promise<string> }> {
    if (this.going)
      throw new Refused(
        409,
        `An update is running already: ${this.opts.nameOf(this.going.by)} started it at ${this.going.at.slice(11, 16)} UTC.`,
      )
    if (this.restarting) throw new Refused(409, 'The server is starting again already.')
    this.held(shown)
    // Held before the look, so a second press meanwhile is refused rather than run beside it.
    const run: UpdateRun = {
      by,
      command: '',
      from: '',
      at: new Date(this.clock()).toISOString(),
      ended: null,
      ok: null,
      code: null,
      to: null,
      output: '',
    }
    this.going = run
    let look: TadeLook
    try {
      look = await this.lookHere(false)
    } catch (cause) {
      this.going = null
      throw cause
    }
    if (!('command' in look.update)) {
      this.going = null
      throw new Refused(409, `Nothing can update this server from here: ${look.update.cannot}.`)
    }
    run.command = look.update.command
    run.from = look.version
    const done = this.carry(run).finally(() => {
      this.going = null
    })
    return { run: { ...run }, done }
  }

  /**
   * Start the server again, by `by`, saying first what it interrupts to
   * everyone using it. Refused while an update runs, where nothing here would
   * start it again, or where the desk showed another count.
   */
  async restart(by: string, shown?: number): Promise<string> {
    if (this.going)
      throw new Refused(409, 'An update is running: the server starts again once it ends.')
    if (this.restarting) throw new Refused(409, 'The server is starting again already.')
    this.held(shown)
    return this.restartNow(by, 'asked', null)
  }

  /** The desk's count of what a restart interrupts, against the count now. */
  private held(shown: number | undefined): void {
    if (shown === undefined) return
    const now = this.opts.interrupts()
    if (now.length !== shown)
      throw new Refused(
        409,
        `A restart would interrupt ${counted(now.length)} now, not ${shown}: look again, and press again if it is still what you want.`,
        now,
      )
  }

  private async carry(run: UpdateRun): Promise<string> {
    const known = keysIn(this.opts.env ?? process.env)
    let printed = ''
    const ran = await (this.opts.run ?? runHere)(run.command, (text) => {
      printed = (printed + text).slice(-LIVE_TAIL)
      run.output = withoutCredentials(printed, known)
    }).catch(
      (cause: unknown): RunResult => ({
        code: 1,
        stdout: '',
        stderr: cause instanceof Error ? cause.message : String(cause),
        timedOut: false,
        missing: false,
      }),
    )
    if (printed === '') printed = `${ran.stdout}${ran.stderr}`.slice(-LIVE_TAIL)
    const after = await this.lookHere(false).catch((cause: unknown) => {
      this.opts.trouble(`what the update moved Tade to could not be read: ${wordsOf(cause)}`)
      return null
    })
    run.ended = new Date(this.clock()).toISOString()
    run.code = ran.code
    run.ok = ran.code === 0 && !ran.timedOut
    run.to = after?.version ?? null
    run.output = withoutCredentials(printed, known).slice(-KEPT_TAIL)
    this.last = { ...run }
    await this.opts
      .append({
        type: 'server_updated',
        actor: run.by,
        detail: {
          by: run.by,
          command: run.command,
          from: run.from,
          to: run.to,
          ok: run.ok,
          code: run.code,
          output: run.output,
        },
      })
      .catch((cause: unknown) =>
        this.opts.trouble(`the server's update was not written down: ${wordsOf(cause)}`),
      )
    if (!run.ok) {
      const tail = run.output.trim().split('\n').slice(-3).join(' · ')
      const said = `The server's update failed: \`${run.command}\` ${ran.timedOut ? 'ran out of time' : `exited ${ran.code}`}${tail ? ` — ${tail}` : ''}. Nothing restarted; the whole of what it printed is on the desk, in Settings › Updates.`
      await this.say(said, run.by)
      return said
    }
    if (run.to !== null && run.to === run.from) {
      const said = `The server is on Tade ${run.from} already: the update moved nothing, so nothing restarted.`
      await this.say(said, run.by)
      return said
    }
    const moved = `Updated the server from Tade ${run.from} to ${run.to ?? 'its newest'}.`
    if ((await this.opts.restarter()) === null) {
      const said = `${moved} It runs the one it started on until it starts again, and nothing here starts it: ${this.opts.restartBy}`
      await this.say(said, run.by)
      return said
    }
    return `${moved} ${await this.restartNow(run.by, 'update', run.to)}`
  }

  private async restartNow(
    by: string,
    why: 'update' | 'asked',
    to: string | null,
  ): Promise<string> {
    const restart = await this.opts.restarter()
    if (restart === null)
      throw new Refused(409, `Nothing here starts this server again: ${this.opts.restartBy}`)
    this.restarting = true
    const interrupts = this.opts.interrupts()
    const onto = why === 'update' ? ` onto Tade ${to ?? 'its update'}` : ''
    const cut =
      interrupts.length === 0
        ? ''
        : ` It interrupts ${interrupts.map((one) => one.what).join('; ')}.`
    const said = `The server is starting again${onto}, asked by ${this.opts.nameOf(by)}.${cut} Agents in boxes keep working, and every conversation carries on where it is.`
    await this.opts
      .append({
        type: 'server_restarted',
        actor: by,
        detail: { by, why, interrupts: interrupts.map((one) => one.what) },
      })
      .catch((cause: unknown) =>
        this.opts.trouble(`the server's restart was not written down: ${wordsOf(cause)}`),
      )
    await this.opts
      .tell(said)
      .catch((cause: unknown) =>
        this.opts.trouble(`the server's restart could not be said: ${wordsOf(cause)}`),
      )
    const wait = this.opts.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)))
    void wait(RESTART_AFTER_MS)
      .then(async () => {
        if (why === 'update' && this.opts.restartNode) {
          // Its boxes outlive it; one that would not restart is said, and the server still is.
          await this.opts
            .restartNode()
            .catch((cause: unknown) =>
              this.opts.trouble(
                `the node was not started again onto the update: ${wordsOf(cause)}`,
              ),
            )
        }
        await restart()
      })
      .catch((cause: unknown) => {
        this.restarting = false
        // The `server_restarted` line above was written before it was tried: this one says it was not.
        const kept =
          why === 'update'
            ? ` The update to Tade ${to ?? 'its newest'} is on disk; it runs the one it started on until it starts again.`
            : ''
        const words = `The server could not start itself again: ${wordsOf(cause)}.${kept} To start it by hand: ${this.opts.restartBy}.`
        this.opts.trouble(`the server could not start itself again: ${wordsOf(cause)}`)
        void this.opts
          .append({ type: 'warning', actor: 'system', detail: { message: words } })
          .catch((failed: unknown) =>
            this.opts.trouble(`${words} (and the journal would not take it: ${wordsOf(failed)})`),
          )
        void this.say(words, by)
      })
    return said
  }

  /** Words to a person, or said where trouble goes when they could not be written. */
  private async say(words: string, to: string): Promise<void> {
    await this.opts
      .tell(words, to)
      .catch((cause: unknown) =>
        this.opts.trouble(`${words} (and it could not be said to ${to}: ${wordsOf(cause)})`),
      )
  }

  private async lookHere(ask: boolean): Promise<TadeLook> {
    const look = await this.opts.look(ask)
    // What was asked stays until it is asked again; how it is installed is read now.
    if (ask) this.looked = { look, asked: this.clock() }
    else if (this.looked?.asked)
      this.looked = {
        look: {
          ...this.looked.look,
          version: look.version,
          install: look.install,
          update: look.update,
        },
        asked: this.looked.asked,
      }
    else this.looked = { look, asked: null }
    return this.looked.look
  }

  private async lastRun(): Promise<UpdateRun | null> {
    if (this.last !== undefined) return this.last
    const line = await this.opts.lastLine().catch((cause: unknown) => {
      this.opts.trouble(`the server's last update could not be read back: ${wordsOf(cause)}`)
      return null
    })
    this.last = line === null ? null : runOf(line)
    return this.last
  }
}

/** A `server_updated` line as the desk draws its run. */
export function runOf(line: TadeEvent): UpdateRun {
  const d = line.detail
  const str = (value: unknown) => (typeof value === 'string' ? value : '')
  return {
    by: str(d.by) || (line.actor ?? ''),
    command: str(d.command),
    from: str(d.from),
    at: line.ts,
    ended: line.ts,
    ok: d.ok === true,
    code: typeof d.code === 'number' ? d.code : null,
    to: typeof d.to === 'string' ? d.to : null,
    output: str(d.output),
  }
}

/** How many things, in words. */
function counted(n: number): string {
  return n === 1 ? '1 thing' : `${n} things`
}

function wordsOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/** The values of the variables named like keys: taken out of what an update printed. */
export function keysIn(env: Readonly<Record<string, string | undefined>>): string[] {
  const out = new Set<string>()
  for (const [name, value] of Object.entries(env)) {
    const kept = value?.trim() ?? ''
    if (NAMED_LIKE_A_KEY.test(name) && kept.length >= 8) out.add(kept)
  }
  return [...out]
}

/** The install's command, run by `sh` as this process, with its output as it comes. */
function runHere(command: string, onOutput: (text: string) => void): Promise<RunResult> {
  return runProgram('/bin/sh', ['-c', command], { timeoutMs: RUN_MS, onOutput })
}
