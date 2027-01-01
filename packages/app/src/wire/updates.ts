import { randomBytes } from 'node:crypto'
import {
  type Arm,
  type LaneId,
  LINES_LOOKED_BACK,
  RELOAD_REACH,
  type ReloadJob,
  reloadingStopsJobs,
  reloadNamedBy,
  UPDATE_REACH,
  updateCheckEvery,
  updateNamedBy,
} from '@tade/core'
import {
  installedNow,
  lastUpdates,
  lookAtUpdates,
  rememberUpdates,
  type UpdateLook,
} from '@tade/workbench/programs'
import type { Frame } from '../frame.ts'
import { withTranscript } from '../model.ts'
import { updateActions } from '../panels/settings/state.ts'
import type { ReloadPanel } from '../panels/small/state.ts'
import { tadeDid } from '../transcript.ts'
import {
  behindIn,
  endedIn,
  failureLines,
  heldBack,
  mayOffer,
  type Outcome,
  outcomeSays,
  type Step,
  stepsNamed,
  typedFor,
} from '../updates.ts'
import { type Actions, notify, type Subject, saidLately, type Wiring, why } from './context.ts'
import { type GoneNode, nodeGoneSays } from './own-node.ts'
import type { UpdatesShown } from './web-plain-updates.ts'
import { NO_WINDOW } from './web-restart.ts'

// Keeping what Tade runs current, from the window: what the Updates page reads,
// the check the window makes on a clock, the strip's chip, and the one way an
// update is run — the chip, the page's buttons and the orchestrator all come
// through `run`.
//
// Reading the machine is free and asking the world is not. What is installed
// is read when somebody opens the page; what is *current* is asked when the
// button is pressed, and on a clock (`surfaces.window.check_updates`) only
// where the window was handed a way to ask (`AppOptions.updates`), which a
// test suite is not. The answer is kept in Tade's home, so a window that opens
// knows what the last one found without asking again.
//
// Nothing installs anything behind anybody's back: running an update types its
// exact command — the one the page draws before it is pressed — into the
// `updates` terminal, put in front first, and reads how it ended out of what
// that terminal printed (`typedFor`, `endedIn`).

/** The terminal every update runs in, so a second run finds the first's output above it. */
export const UPDATES_TERMINAL = 'updates'

/** How long after the window opens a check on the clock may start: never on the way up. */
const FIRST_LOOK_MS = 60_000
/** A check that failed is not tried again on every beat. */
const RETRY_MS = 60 * 60_000
/** How long one step may run before Tade stops waiting and says where it is. */
const STEP_MS = 30 * 60_000
/** How long the orchestrator's tool waits for a run before saying it is still going. */
const TOOL_WAIT_MS = 60_000
/** A reload asked for by the orchestrator waits this long, so its answer reaches it first. */
const ANSWERED_MS = 500
/** How much of what a step printed is kept to find its ending in. */
const TAIL = 4_096

/** What this subject needs from the rest of the window. */
export interface UpdatesDeps {
  /** Start Tade again, the way every reload goes: asking first where it would stop something. */
  reload(): void
  /** How many terminals a reload would close (`reloadStopsOf`): never an agent. */
  reloadStops(): number
  /** The background jobs a reload stops, named in its answer and confirmation. */
  background?(): readonly ReloadJob[]
  /**
   * How far the orchestrator's turn in flight reaches (`Orchestrator.arm`):
   * a reload asked from the person's own phone is pressed there, never on a
   * panel at a screen it cannot reach. Absent, every turn is the keyboard's.
   */
  arm?(): Arm
  /** The terminal of that name, opened if it is not there and put in front; null with no project. */
  terminal(name: string): Promise<string | null>
  /** Tell the orchestrator, with the next thing somebody says. */
  news(said: string): void
  /**
   * The files of Tade's own code that changed in its checkout since it started
   * (`own-code.ts`), and the commit it started on: a reload owed as surely as
   * one an update made. Nothing, for an installed Tade.
   */
  ownCode?: () => { changed: readonly string[]; startedOn: string | null }
  /**
   * The Node this Tade started on, once it is gone from disk (`own-node.ts`):
   * an upgrade under the running window, which owes a reload too.
   */
  ownNode?: () => GoneNode | null
  /**
   * The reload once nothing is left to ask, every linked machine and then
   * this window (`Window.reloadNow`): what a reload asked from the person's
   * own phone presses. Absent, the window's own reload alone.
   */
  reloadNow?: () => Promise<void>
  /**
   * No screen (`tade serve`): nothing is put in front of anybody, so running
   * an update is refused (`RUN_NEEDS_A_SCREEN`), a reload that would stop
   * lanes goes only on the person's own words from their own phone, and one
   * with nothing to start Tade again is refused (`NO_WINDOW`). Absent, a window.
   */
  faceless?: true
  /**
   * A Tade Server's held Tade: the server it runs in updates and restarts
   * itself (`ServerUpdating`), so `tade_updates_run` and `tade_reload` go
   * there rather than being refused for want of a screen. Null elsewhere.
   */
  server?: () => ServerUpdating | null
}

/**
 * How a Tade Server's held Tade updates the server it runs in
 * (`@tade/server`'s `self-update.ts`, handed over by `server-tade.ts`). Each
 * throws a refusal in words — one run at a time, owner and admin only, the
 * one command read off the install — which the server decides, not this.
 */
export interface ServerUpdating {
  /** What the desk's Settings › Updates says, for `tade_updates`. */
  state(): Promise<unknown>
  /** Run the install's own command, then start the server again onto it: what was started, in words. */
  update(): Promise<string>
  /** Start the server again, said to everyone using it first: in words. */
  restart(): Promise<string>
}

/** What `tade_reload` answers as the reload starts, and what carries on. */
export const RELOADING_SAID =
  'Reloading in a moment. Agents keep working, and this conversation carries on where it is.'

/** Why `tade_updates_run` is refused with no screen: an update is typed where somebody watches it. */
/**
 * The `updates` lane with no screen: the one of that name in the first project,
 * or one opened there — the size a phone's Shells draws well. Null with no
 * project, and so no folder to open a shell in.
 */
export async function laneForUpdates(wire: Wiring, name: string): Promise<string | null> {
  const client = wire.opts.client
  const project = Object.keys(wire.opts.config.projects)[0] ?? null
  if (project === null) return null
  const open = client.terminals(project).find((one) => one.name === name)
  if (open !== undefined) return open.id
  return (await client.openTerminal({ project, name, cols: 100, rows: 30 })).id
}

export const RUN_NEEDS_A_SCREEN =
  'Running an update is not done by `tade serve`, which has no screen: each one is typed into a terminal put in front of somebody, and nothing is in front of anybody here. `tade update` run on this machine does it, or `tade app` does it from the orchestrator.'

/** What the orchestrator's update tools do, answered from this window. */
export interface UpdateTools {
  read(check: boolean): Promise<string>
  run(req: { which: readonly string[]; said: string }): Promise<string>
  reload(req: { said: string }): Promise<string>
}

export class Updates implements Subject {
  private readonly wire: Wiring
  private readonly deps: UpdatesDeps
  /** The server this Tade runs in, where it updates itself; null elsewhere. */
  private serverHere(): ServerUpdating | null {
    return this.deps.server?.() ?? null
  }
  /**
   * What was last read: which of the programs Tade runs are here, and — once
   * somebody or the clock asked — what is current. Null until something has
   * been read or kept, because none of it is worth reading before.
   */
  private look: UpdateLook | null = null
  /** A look is going. Asking what is current is the only one that touches the network. */
  private busy = false
  /** When a check on the clock last started, so one that failed waits before the next. */
  private triedAt = 0
  /**
   * This window has read the machine itself, rather than only holding what the
   * last one kept: how each program is installed is never taken from a kept
   * answer (`installedNow`).
   */
  private readHere = false
  /** The run going now: its steps, and how many have ended. */
  private going: { steps: readonly Step[]; done: number } | null = null
  /** Why the last run typed nothing, in words, or null where it typed something. */
  private ranNothing: string | null = null
  /** The last run, as it was said: what `tade_updates` answers with. */
  private ran: { at: number; said: string } | null = null
  /**
   * What Tade moved to in this window, while the window still runs the one it
   * opened on. The strip's chip turns into the reload for as long as it is set.
   */
  private moved: string | null = null

  constructor(wire: Wiring, deps: UpdatesDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** What the Updates page says, when Settings is open on it. */
  panel(): Frame['panel'] {
    if (this.wire.state.panel?.kind !== 'settings') return {}
    return { updates: this.look, updatesBusy: this.busy }
  }

  inputs() {
    return { updateActions: updateActions(this.look, this.busy) }
  }

  /**
   * The strip's chip: how many could move forward, the run going, or the
   * reload a run of Tade itself is owed. Nothing at all while there is
   * nothing to say — an up-to-date machine is not news.
   */
  facts(): Partial<Frame> {
    const behind = behindIn(this.look).length
    const going = this.going
    const reload = this.reloadOwed() !== null
    if (!going && !reload && behind === 0) return {}
    return {
      updates: {
        behind,
        running: going ? { done: going.done, of: going.steps.length } : null,
        reload,
      },
    }
  }

  /**
   * Why this window is owed a reload, or null: what an update moved Tade to,
   * the Node it runs on gone from disk, or which of its own files changed in
   * its checkout since it started.
   */
  private reloadOwed(): string | null {
    if (this.moved !== null) return this.moved
    const owed: string[] = []
    const node = this.deps.ownNode?.()
    if (node) owed.push(nodeGoneSays(node))
    const own = this.deps.ownCode?.()
    if (own && own.changed.length > 0) {
      const [first, ...rest] = own.changed
      const more =
        rest.length === 0 ? '' : ` and ${rest.length} more file${rest.length === 1 ? '' : 's'}`
      const since = own.startedOn ? ` since it started on ${own.startedOn.slice(0, 8)}` : ''
      owed.push(
        `Tade's own code changed in its checkout${since}: ${first}${more}. This window runs the code it opened on until it reloads.`,
      )
    }
    return owed.length === 0 ? null : owed.join(' ')
  }

  actions(): Actions {
    return {
      // Not awaited: the chip says `updating` at once, and the run is minutes.
      'updates-run': () => {
        void this.run(behindIn(this.look))
      },
      'updates-show': async () => {
        await this.deps.terminal(UPDATES_TERMINAL)
      },
      'updates-reload': () => this.deps.reload(),
    }
  }

  /** What the last window kept, read once as this one opens. Nothing is asked of anybody. */
  async recall(): Promise<void> {
    const kept = await lastUpdates(this.wire.opts.home)
    if (kept && !this.look) {
      this.look = kept
      this.wire.draw()
    }
  }

  /**
   * On the window's beat: ask what is current when the last answer is older
   * than the setting says it may be. Never in the first minute of a window,
   * never while anything else is looking or running, and never where the
   * window was not handed a way to ask.
   */
  beat(): void {
    if (!this.wire.opts.updates || this.busy || this.going) return
    const every = updateCheckEvery(this.wire.opts.config.surfaces.window.check_updates)
    if (every === null) return
    const now = this.wire.now()
    if (now - this.wire.openedAt < FIRST_LOOK_MS) return
    const asked = this.look?.asked ? this.look.at : 0
    if (now - asked < every || now - this.triedAt < RETRY_MS) return
    this.triedAt = now
    void this.ask()
  }

  /**
   * What is installed on this machine, for the Updates page. Never on a timer
   * and never on the draw path — it runs a `--version` per program, which
   * belongs to somebody opening the page — and never over an answer that
   * already asked what is current.
   */
  async lookAtWhatIsInstalled(): Promise<void> {
    if (this.readHere || this.busy) return
    this.busy = true
    this.wire.draw()
    try {
      // Over a kept answer, what was asked stays and how each is installed is read again.
      const here = await this.read(false)
      this.look = this.look ? installedNow(this.look, here) : here
    } catch (err) {
      this.wire.note(err)
    } finally {
      this.busy = false
      this.wire.draw()
    }
  }

  /**
   * A button on the Updates page: ask what is current, run one update, or
   * reload. Running one goes the way the chip's does, so a button pressed on
   * the page says how it ended just as the chip does.
   */
  async action(id: string): Promise<void> {
    if (id === 'updates:check') {
      if (this.busy) return
      this.onPage('Asking what is current…')
      if (!(await this.ask()) || !this.look) return
      const behind = this.look.programs.filter((one) => one.behind).length
      const newer = this.look.tade.newer ? 1 : 0
      this.onPage(
        behind + newer === 0
          ? 'Everything Tade could ask about is current.'
          : `${behind + newer} could move forward.`,
      )
      return
    }
    if (id === 'updates:reload') {
      this.wire.put({ ...this.wire.state, panel: null })
      this.deps.reload()
      return
    }
    const action = updateActions(this.look, this.busy).find((one) => one.id === id)
    if (!action?.command || !action.about) return
    void this.run(stepsNamed(this.look, [action.about]))
  }

  /** What a page away from here draws of them (`web-plain-updates.ts`). */
  shown(): UpdatesShown {
    const going = this.going
    return {
      look: this.look,
      busy: this.busy,
      running: going ? { done: going.done, of: going.steps.length } : null,
      // With no screen too: the lane is the workbench's, and a phone follows it
      // on the Desk's Shells (`laneForUpdates`). Only the orchestrator's own
      // turn is refused one there (`RUN_NEEDS_A_SCREEN`): nobody asked in front.
      runs: true,
    }
  }

  /** Ask what is current, for a page: what it came to, in a sentence. */
  async askNow(): Promise<string> {
    if (this.busy) return 'It is being asked already.'
    if (!(await this.ask())) return 'What is current could not be asked.'
    const behind = behindIn(this.look).length
    return behind === 0 ? 'Everything that could be asked is current.' : `${behind} can be updated.`
  }

  /** Type an update into the `updates` terminal here: one program by name, or `all`. Not waited for. */
  runNamed(what: string): string {
    if (this.going) return 'An update is running already.'
    const steps = what === 'all' ? behindIn(this.look) : stepsNamed(this.look, [what])
    if (steps.length === 0) return 'There is nothing to update there.'
    void this.run(steps)
    return this.deps.faceless
      ? `Updating ${steps.map((one) => one.title).join(', ')} in the ${UPDATES_TERMINAL} terminal: Shells shows it, and takes keys.`
      : `Updating ${steps.map((one) => one.title).join(', ')} in a terminal at the machine.`
  }

  /**
   * Ask what is current, keep the answer, and draw what it says. Said on the
   * Updates page where it is open and the asking failed; a check on the clock
   * that failed is said nowhere else, because nobody asked for it and it is
   * tried again in an hour. Whether it got an answer.
   */
  private async ask(): Promise<boolean> {
    if (this.busy) return false
    this.busy = true
    this.wire.draw()
    try {
      this.look = await this.read(true)
      // Kept for the next window; one that could not be written is asked again then.
      await rememberUpdates(this.wire.opts.home, this.look).catch(() => {})
      return true
    } catch (err) {
      this.onPage(null, why(err))
      return false
    } finally {
      this.busy = false
      this.wire.draw()
    }
  }

  /** The one reading there is: the window's own where it was handed one, the workbench's otherwise. */
  private async read(ask: boolean): Promise<UpdateLook> {
    const { config, home } = this.wire.opts
    const look = await (this.wire.opts.updates
      ? this.wire.opts.updates(config, home, ask)
      : lookAtUpdates(config, home, { ask }))
    this.readHere = true
    return look
  }

  /**
   * The steps asked for, each with its command derived again from how the
   * program is installed at this moment — never the one a kept answer carries,
   * which an older window or older code may have got wrong. One that has no
   * command now is left out and said; whether any is behind stays the last
   * check's answer.
   */
  private async commandsNow(asked: readonly Step[]): Promise<readonly Step[]> {
    const here = await this.read(false)
    const look = this.look ? installedNow(this.look, here) : here
    this.look = look
    const steps = stepsNamed(
      look,
      asked.map((one) => one.about),
    )
    const gone = asked.filter((one) => !steps.some((step) => step.about === one.about))
    if (gone.length > 0) {
      const why = (about: string) => {
        const update = look.programs.find((one) => one.need.command === about)?.update
        return update && 'cannot' in update ? update.cannot : 'there is no command for it now'
      }
      this.ranNothing = gone
        .map((one) => `${one.title} was not updated: ${why(one.about)}.`)
        .join(' ')
      notify(this.wire, this.ranNothing)
    }
    return steps
  }

  /**
   * Run updates, one after another, in the `updates` terminal — the one way
   * there is: the chip, the page and the orchestrator all come here.
   *
   * Each step's exact command is typed into a terminal put in front first, and
   * how it ended is read off what it printed. Then what is current is asked
   * again, so the chip and the page say what is true now, and what came of it
   * is said in the conversation and told to the orchestrator. Where Tade itself
   * moved, the window runs the old one until it reloads, so the reload is
   * offered — on a panel where nothing else is open, and on the chip until it
   * is taken. Null where nothing ran.
   */
  async run(asked: readonly Step[]): Promise<Outcome[] | null> {
    if (this.going || asked.length === 0) return null
    this.going = { steps: asked, done: 0 }
    this.wire.draw()
    const before = this.look?.tade ?? null
    const outcomes: Outcome[] = []
    this.ranNothing = null
    try {
      const steps = await this.commandsNow(asked)
      if (steps.length === 0) return null
      this.going = { steps, done: 0 }
      this.wire.draw()
      const id = await this.deps.terminal(UPDATES_TERMINAL)
      if (!id) {
        // No project, no folder to open a shell in. The commands are the answer.
        this.ranNothing = 'Nothing ran: there is no project to open a terminal in.'
        notify(this.wire, `Run it yourself: ${steps.map((step) => step.command).join(' && ')}`)
        return null
      }
      for (const step of steps) {
        const outcome = await this.step(id, step)
        outcomes.push(outcome)
        this.going = { steps, done: outcomes.length }
        this.wire.draw()
        // A closed terminal took the rest with it, and one still running is in the way.
        if (outcome.ended === 'closed' || outcome.ended === 'waited') break
      }
    } catch (err) {
      this.wire.note(err)
    } finally {
      this.going = null
      this.wire.draw()
    }
    if (outcomes.length === 0) return null
    await this.ask()
    const tade = outcomes.find((one) => one.step.about === 'tade' && one.ended === 'ok')
    const after = this.look?.tade ?? null
    // Moved is what is on disk now differing from what was before: a pull that
    // found nothing to pull succeeded and moved nothing, and owes no reload.
    if (
      tade &&
      (!before || !after || before.version !== after.version || before.commit !== after.commit)
    ) {
      this.moved = after ? (after.commit ?? after.version) : 'a newer Tade'
    }
    let said = outcomeSays(outcomes, `the ${UPDATES_TERMINAL} terminal`)
    if (this.moved !== null && tade) {
      said += ' Tade itself moved: this window runs the one it opened on until it reloads.'
    }
    this.ran = { at: this.wire.now(), said }
    notify(this.wire, said)
    this.deps.news(said)
    if (this.moved !== null && tade && mayOffer(this.wire.state, this.wire.now())) {
      this.offerReload()
    }
    this.wire.draw()
    return outcomes
  }

  /** One step: its line typed, and how it ended read off what the terminal printed. */
  private async step(id: string, step: Step): Promise<Outcome> {
    const client = this.wire.opts.client
    const nonce = randomBytes(4).toString('hex')
    let printed = ''
    let settle: (ended: Outcome['ended']) => void = () => {}
    const ending = new Promise<Outcome['ended']>((resolve) => {
      settle = resolve
    })
    // Watched before a key is typed, so an ending printed at once is not missed.
    const watching = await client.watch(
      id as LaneId,
      (chunk) => {
        printed = (printed + Buffer.from(chunk).toString('utf8')).slice(-TAIL)
        const ended = endedIn(printed, nonce)
        if (ended) settle(ended)
      },
      { lines: 1, onExit: () => settle('closed') },
    )
    try {
      await client.runInTerminal(id, typedFor(step.command, nonce, process.platform))
      const ended = (await within(ending, STEP_MS)) ?? 'waited'
      const lines =
        ended === 'failed'
          ? failureLines(
              await client.readTerminal(id, 200).catch(() => ''),
              nonce,
              4,
              process.platform,
            )
          : []
      return { step, ended, lines }
    } finally {
      watching.stop()
    }
  }

  /** The reload panel, saying what Tade moved to and what reloading costs here. */
  private offerReload(): void {
    // On Later: it arrives on its own, minutes after the press, and an enter
    // meant for something else must never be the one that reloads.
    const panel: ReloadPanel = {
      kind: 'reload',
      field: 'cancel',
      busy: false,
      updated: {
        to: this.moved ?? 'a newer Tade',
        survives: this.wire.opts.client.driver.capabilities.detach,
      },
    }
    this.wire.put({ ...this.wire.state, panel })
  }

  /** What the orchestrator's update tools do, answered from this window. */
  tools(): UpdateTools {
    return {
      read: async (check) => {
        if (check) await this.ask()
        else if (!this.look) this.look = await this.read(false)
        const server = this.serverHere()
        return JSON.stringify(
          {
            ...this.look,
            // The server this Tade runs in, which updates itself: its version, newest, command and last run.
            ...(server ? { server: await server.state().catch((err: unknown) => why(err)) } : {}),
            updating: this.going
              ? {
                  steps: this.going.steps.map((step) => step.title),
                  done: this.going.done,
                }
              : null,
            lastRun: this.ran,
            reloadOwed: this.reloadOwed(),
          },
          null,
          2,
        )
      },
      run: async (req) => {
        const server = this.serverHere()
        if (server) {
          await this.asked(req.said, updateNamedBy, UPDATE_REACH.because, 'an update')
          // A server updates Tade itself, by the one command its install says; nothing else here.
          const other = req.which.filter((one) => one.toLowerCase() !== 'tade')
          if (other.length > 0)
            throw new Error(
              `A Tade Server updates only Tade itself, by the command its install says: ${other.join(', ')} ${other.length === 1 ? 'is' : 'are'} not updated from here.`,
            )
          return server.update()
        }
        if (this.deps.faceless) throw new Error(RUN_NEEDS_A_SCREEN)
        await this.asked(req.said, updateNamedBy, UPDATE_REACH.because, 'an update')
        if (this.going) {
          throw new Error(
            `Already updating: ${this.going.done} of ${this.going.steps.length} done, in the ${UPDATES_TERMINAL} terminal. What it comes to reaches you with the next thing they say, or ask tade_updates.`,
          )
        }
        if (!this.look?.asked) await this.ask()
        const steps = stepsNamed(this.look, req.which)
        const held = req.which.length === 0 ? heldBack(this.look) : ''
        if (steps.length === 0) {
          return req.which.length > 0
            ? `Nothing called ${req.which.join(', ')} has a command Tade can run: tade_updates lists what does.`
            : held || 'Nothing is behind as of the last check, so there is nothing to update.'
        }
        // Boxed, because a run that never started is an answer and not a wait.
        const done = await within(
          this.run(steps).then((outcomes) => ({ outcomes })),
          TOOL_WAIT_MS,
        )
        if (done?.outcomes === null) {
          throw new Error(this.ranNothing ?? 'Nothing ran.')
        }
        if (done === null) {
          return `Updating ${steps.map((step) => step.title).join(', ')} in the ${UPDATES_TERMINAL} terminal, in front of them. It is still going: what it comes to is said in the conversation when it ends, and reaches you with the next thing they say — or ask tade_updates.${held && ` ${held}`}`
        }
        return `${this.ran?.said ?? 'Nothing ran.'}${held && ` ${held}`}`
      },
      reload: async (req) => {
        await this.asked(req.said, reloadNamedBy, RELOAD_REACH.because, 'a reload')
        // On a server, a reload is the server starting itself again, said to everyone first.
        const server = this.serverHere()
        if (server) return server.restart()
        const stops = this.deps.reloadStops()
        const jobs = this.deps.background?.() ?? []
        const cost = reloadCost(stops, jobs)
        const restartJobs =
          jobs.length > 0
            ? ` Start ${jobs.length === 1 ? 'it' : 'them'} again after Tade is back.`
            : ''
        const arm = this.deps.arm?.()
        const reload = this.wire.opts.reloadWindow
        const theirs = arm?.how === 'owner' && arm.theirs === true
        // With no screen there is no panel to ask at, and maybe nothing to
        // start Tade again: said, never answered as though it were reloading.
        if (this.deps.faceless) {
          if (!reload) throw new Error(NO_WINDOW)
          if (cost !== '' && !theirs) {
            throw new Error(
              `${cost}, and with no screen there is no panel to ask at: a restart that stops what is named is theirs to ask for from their own phone, or to press on its restart bar. Agents keep working either way.`,
            )
          }
        }
        // **Asked from the person's own phone, their words are the press**:
        // the panel this window would put up is at a screen they are not at,
        // so the count is said where the phone shows it — the conversation —
        // and the window starts again as the restart bar's second press does.
        if ((stops > 0 || jobs.length > 0) && reload && theirs) {
          const said = stopsAndComeBack(stops, jobs)
          this.wire.put(
            withTranscript(
              this.wire.state,
              tadeDid(this.wire.state.transcript, said, this.wire.now()),
            ),
          )
          this.wire.draw()
          setTimeout(() => {
            ;(this.deps.reloadNow ?? reload)().catch((err: unknown) =>
              this.wire.note(new Error(`A reload asked from away failed: ${why(err)}`)),
            )
          }, ANSWERED_MS)
          return said
        }
        // After the answer is on its way: a reload ends this window, and with it
        // the turn the answer would have gone to.
        setTimeout(() => this.deps.reload(), ANSWERED_MS)
        return cost !== ''
          ? `Asked them: ${cost}, so the reload panel is theirs to press. Agents keep working either way.${restartJobs}`
          : RELOADING_SAID
      },
    }
  }

  /** Refuses unless a line the person said asks for this. The check is here, never in the tool. */
  private async asked(
    said: string,
    namedBy: (lines: readonly string[]) => string | null,
    because: string,
    what: string,
  ): Promise<void> {
    if (said.trim() === '') {
      throw new Error(
        `${what.charAt(0).toUpperCase()}${what.slice(1)} is only done when somebody asks for it: pass what they said, word for word.`,
      )
    }
    if (!namedBy(await saidLately(this.wire, LINES_LOOKED_BACK))) {
      throw new Error(`Nothing they have said asks for ${what}, so I will not: ${because}.`)
    }
  }

  /** Say on the Settings page what just happened, where it is still open. */
  private onPage(saved: string | null, error: string | null = null): void {
    const panel = this.wire.state.panel
    if (panel?.kind === 'settings') {
      this.wire.put({ ...this.wire.state, panel: { ...panel, saved, error } })
    }
    this.wire.draw()
  }
}

/** How many terminals a reload would close, said as a sentence's start. */
function terminalsWould(stops: number): string {
  return stops === 1
    ? '1 terminal is open here and would'
    : `${stops} terminals are open here and would`
}

/** Everything a reload would stop, as clauses joined for an answer. */
export function reloadCost(stops: number, jobs: readonly ReloadJob[]): string {
  return [stops > 0 ? `${terminalsWould(stops)} close` : '', reloadingStopsJobs(jobs)]
    .filter(Boolean)
    .join('. ')
}

/** What a reload asked from the person's own phone says it stops, and that agents carry on. */
export function stopsAndComeBack(stops: number, jobs: readonly ReloadJob[] = []): string {
  const jobCost = reloadingStopsJobs(jobs)
  if (jobCost === '') {
    const terminals = `${stops} terminal${stops === 1 ? '' : 's'}`
    return `Restarting Tade in a moment, as asked from your phone: ${terminals} open here ${stops === 1 ? 'closes' : 'close'} now. Agents keep working, and Tade opens again where it was.`
  }
  const terminals =
    stops > 0
      ? `${stops} terminal${stops === 1 ? '' : 's'} open here ${stops === 1 ? 'closes' : 'close'} now. `
      : ''
  const again = ` Start ${jobs.length === 1 ? 'it' : 'them'} again after Tade is back.`
  return `Restarting Tade in a moment, as asked from your phone: ${terminals}${jobCost}. Agents keep working, and Tade opens again where it was.${again}`
}

/** The answer, or null when it did not come in time. */
async function within<T>(work: Promise<T>, limit: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      work,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), limit)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
