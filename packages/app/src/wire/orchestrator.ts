import {
  type Arm,
  AWAY_MS,
  answersAnything,
  bothAreOpen,
  type Config,
  cameFromAway,
  composeBrief,
  couldMeanEither,
  expandHome,
  heardOf,
  type LaneId,
  type LastWords,
  mayHearTask,
  namesUnheard,
  orchestratorAccount,
  orchestratorAt,
  orchestratorFor,
  orchestratorName,
  orchestratorSettings,
  orchestratorUnset,
  ownSignInName,
  PICKED_BY_HARNESS,
  parseUtterance,
  pointsUnheard,
  signsInAs,
  TADE,
  THINKING_LEVELS,
  type ThinkingLevel,
  toolSaid,
  wordsHeading,
} from '@tade/core'
import type { SkillSaid, SkillsHere } from '@tade/harnesses-core'
import { doingWords } from '@tade/web/queue-figures'
import type { Frame } from '../frame.ts'
import { handedToModel } from '../images.ts'
import {
  addEnded,
  addNews,
  type Ended,
  machinesSaid,
  machinesTold,
  NEWS_MAX,
  type News,
  TADE_WORDS,
  THEIR_WORDS,
  taskNews,
  unended,
  whereYouAre,
  withNews,
} from '../inbox.ts'
import { type Machines, selectAgent } from '../machines.ts'
import {
  type AppState,
  notice,
  setQuestion,
  shownName,
  type TaskSnapshot,
  withTranscript,
} from '../model.ts'
import { type NoticeFacts, type NoticeText, standingOf } from '../notices.ts'
import { ownTalkInFront } from '../talk-tab.ts'
import {
  type AskedLine,
  deviceSaid,
  deviceTurn,
  fromThinker,
  fromTurn,
  interrupted,
  lastWords,
  problem,
  said,
  suggest,
  type ThinkerEvent,
  tadeDid,
  thinking,
  threadAsked,
  toolOpened,
  youSaid,
} from '../transcript.ts'
import { reloaded, writeRecorded } from './config-written.ts'
import {
  type Actions,
  clockOf,
  notify,
  type Subject,
  type Thinker,
  type Wiring,
  why,
} from './context.ts'
import { Keeping } from './keeping.ts'
import { Notices } from './notices.ts'
import { armOfThinker, cannotTalk, stopTurn, whoseTurn } from './orchestrator-away.ts'
import { describeLive } from './orchestrator-status.ts'
import { sayingTo } from './talk-wire.ts'

// The thing you talk to, seen from the window.
//
// It is a model in another process, so it is settable rather than given: the
// window opens without waiting for it, because an empty terminal while
// something else starts is the worst first second Tade could have. Everything
// except free text works meanwhile, and when it does arrive that is said out
// loud rather than silently — knowing when it changed is the difference
// between waiting and retyping.
//
// Tade tells it; it never talks over it. What happened waits in `news` and
// goes with the next thing you say; what needs it now goes after its current
// turn (`tell`). A conversation that goes quiet is the worst failure this has,
// because it looks like thinking — so a refusal, a throw and a turn that
// ended with nothing said all reach the transcript in words.
//
// It is the heart's (`heart.ts`): told things and deciding with no screen at
// all under `tade serve`. What it did with the screen — a form on a borrowed
// terminal, the conversation kept where you were reading it — is the face's
// (`screens.ts`), reached through `anchored`.

/** What this subject needs from the rest of the window. */
export interface OrchestratorDeps {
  /** Which orchestrator it is (`core/src/orchestrators.ts`): Tade's unless said. */
  id?: string
  /** Have it running (`AppOptions.needThinker`): a company's starts the first time it is needed. Absent, it is started for this. */
  need?(): Promise<void>
  /** The conversation grown, kept where somebody scrolled back to (`Screens.anchored`). */
  anchored(next: AppState): AppState
  /** What answers a sentence addressed to Tade before the model does (`grammar.ts`). */
  said: {
    ready(): boolean
    awaiting(): AppState['question']
    handle(said: string, files: readonly string[]): Promise<string>
  }
  /** What you said is kept, verbatim, for up and ctrl+r. */
  /** `at` is when they were typed, where that is earlier than now. */
  remember(said: string, at?: number, whose?: { with?: string }): void
  /** The config was written by this subject's own hand: read it back. */
  useConfig(config: Config): void
  /**
   * What is wrong with how the provider paying for it is paid, or null where
   * nothing is — which is the usual answer, and the strip draws nothing for it.
   * `runsAs` is the sign-in it runs as, which is what pays for a provider a
   * subscription pays for.
   */
  credentialProblem(
    provider: string | null,
    runsAs?: { harness: string; account: string | null },
  ): string | null
  /** Other machines this window links to, as each last said: said with every message (`machinesTold`). */
  machines?: () => Machines | undefined
  /** The conversation just moved: what a page drawing it as it is written is told by. */
  moved?: () => void
  /** "Nobody is here", said above Tade's own words on a turn it starts (`nobodyHere`), or null. */
  nobodyHere?: () => string | null
  /** The link to a task here, or null (`Links.here`): ended on news about it (`withNews`). */
  linkOf?: (task: string) => string | null
  /**
   * The person's line has gone to Tade, from this keyboard (`device` null) or
   * their own device: what Inbox items handed over with it are written down
   * as handed by (`Decisions.sent`).
   */
  sent?: (
    said: string,
    device: string | null,
    keys?: readonly string[],
  ) => string | boolean | { already: string } | null | undefined
  /**
   * The orchestrator moved (`over: false`: it is working on a turn) or a turn
   * ended (`over: true`), however: what was handed and the turn left unsettled
   * comes back (`Decisions.turned`).
   */
  turned?: (over: boolean) => void
  /** Its conversation was summarised: what waits on it is told again (`Undecided.compacted`). */
  compacted?: () => void
}

/** How long a thread's words wait for an orchestrator that is still starting. */
const START_WAIT_MS = 60_000

export class Orchestrator implements Subject {
  private readonly wire: Wiring
  private readonly deps: OrchestratorDeps
  /** Which orchestrator it is. */
  readonly id: string
  /** The other machines' block as last told, and when: the same block is not told twice running. */
  private machinesLast: { told: string; at: number } | null = null
  /**
   * Where free text goes, once there is something to send it to.
   *
   * Settable, because the orchestrator is a model in another process and can
   * take a few seconds to come up. The window opens without waiting for it:
   * an empty terminal while something else starts is the worst first second
   * Tade could have, and everything except free text works meanwhile.
   */
  private thinker: Thinker | null = null
  /** A move after a swap is under way (`followSwap`). */
  private following = false
  /**
   * Stops hearing the thinker this one replaced. One stopped to start it again,
   * on another account or model, ends after its successor is up — Claude Code
   * with 143, from the TERM it was sent — and heard, that read as the new one
   * stopping, under `orchestrator ready`.
   */
  private unheard: (() => void) | null = null
  /**
   * The files attached to what the orchestrator is answering, for the agents it
   * starts while it does. Only until it has answered: a picture belongs to the
   * message it came with, not to whatever is started next.
   */
  private answering: readonly string[] = []
  /** Those came with a device's words, whose turn ends at an `idle` rather than an answer. */
  private answeringDevice = false
  /** When its words last arrived: a line keeps when it began, and a command can begin to wait in between. */
  private spokeAt = 0
  /**
   * When the person's own words last came from a device of theirs (`askRemote`
   * with `theirs`): somebody is here though no key was pressed at this window,
   * which on a Tade Server nobody ever presses (`nobodyHere`).
   */
  private theirsAt: number | null = null
  /** What happened that the orchestrator has not heard yet: it goes with the next thing said to it. */
  private newsWaiting: News[] = []
  /** The news that went with what it is being told now, until that is known to have reached it. */
  private carried: News[] = []
  /** What is told it now rather than with the next thing said, held until it can be read (`notices.ts`). */
  private readonly notices: Notices
  /** Whoever waits for it to be there (`arrives`): told null once it is, or why it is not. */
  private arriving: ((failed: string | null) => void)[] = []
  /** The tasks as last seen, so what changed between two looks is news. */
  private seenTasks: readonly TaskSnapshot[] | null = null
  /** Its conversation, kept short and told what it is told now (`keeping.ts`). */
  private readonly keeping: Keeping

  constructor(wire: Wiring, deps: OrchestratorDeps) {
    this.wire = wire
    this.deps = deps
    this.id = deps.id ?? TADE
    this.keeping = new Keeping(wire, this.id)
    this.notices = new Notices(wire, {
      id: this.id,
      may: (text) => this.mayBeTold(text),
      says: (text, alone) => this.toldAs(text, alone),
      sent: (sent) => this.carriedOver(sent),
    })
    // Where the window was opened with one, it is taken up here and nothing is
    // said about it: it was there before you looked. `attach` is the other
    // path — one that arrived while you waited — and that one says so.
    if (wire.opts.thinker && this.id === TADE) this.use(wire.opts.thinker)
  }

  /** Who you are talking to: what it runs on, how hard it thinks, and who pays for it. */
  facts(): Partial<Frame> {
    return {
      orchestratorModel: this.model(),
      orchestratorThinking: this.settings().thinking ?? null,
      orchestratorAccount: this.account(),
      orchestratorOffers: this.offers(),
    }
  }

  /** How it is run: its own account, model and thinking (`orchestratorSettings`). */
  private settings() {
    return orchestratorSettings(this.wire.opts.config, this.id)
  }

  /** What it is called in a sentence: `the orchestrator` where it is the only one. */
  private called(): string {
    return this.id === TADE
      ? 'the orchestrator'
      : `${orchestratorName(this.wire.opts.config, this.id)}'s orchestrator`
  }

  /**
   * Whether words of Tade's own may be put in its conversation. The last check of what is
   * routed to it: one that names what it may not hear of is said on screen instead.
   */
  private mayBeTold(text: string): boolean {
    const { config, client } = this.wire.opts
    // A company's is told what is about its own projects alone, so only what points at another
    // beyond doubt is kept back; Tade is told what nobody could place, by any name in it.
    const names = this.id === TADE && namesUnheard(config, this.id, text)
    if (!names && !pointsUnheard(config, this.id, text, client.owners)) return true
    this.wire.put(
      withTranscript(
        this.wire.state,
        tadeDid(
          this.wire.state.transcript,
          `not told to ${this.called()}, which may not hear of all of it: ${text}`,
          this.wire.now(),
        ),
      ),
    )
    this.wire.draw()
    return false
  }

  /** Have it running, where it is started only when it is needed. Throws why it cannot be. */
  private async needed(): Promise<void> {
    if (!this.thinker && this.deps.need) await this.deps.need()
  }

  /** Its conversation is another one now (`Orchestrating`): no news that waited for the one before goes to it. */
  apart(): void {
    this.newsWaiting = []
    this.seenTasks = null
    this.machinesLast = null
    this.stopped()
  }

  /** It was stopped, there being no more of it: what comes for it waits. */
  stopped(): void {
    this.unheard?.()
    this.unheard = null
    this.thinker = null
    this.notices.attached(null)
  }

  actions(): Actions {
    return {
      'ask:': (text) => this.say(text),
      brief: async () => {
        await this.brief()
      },
      'transcript-end': () => {
        this.wire.put({ ...this.wire.state, transcriptScroll: 0 })
        this.wire.draw()
      },
      // Every line's time in the conversation, or only each stretch's (`talk-times.ts`).
      'transcript-times': () => {
        this.wire.put({ ...this.wire.state, everyTime: !this.wire.state.everyTime })
        this.wire.draw()
      },
      // A tool line's table, or the whole of its error, opened or closed again.
      'transcript-tool:': (id) => {
        this.wire.put(
          this.deps.anchored(
            withTranscript(this.wire.state, toolOpened(this.wire.state.transcript, id)),
          ),
        )
        this.wire.draw()
      },
    }
  }

  /**
   * A call to a lent tool, with what its lender calls it: a brokered server's
   * tool by its server and its own `title` (`toolSaid`). Read off the specs
   * the window already holds, by the call's name; nothing is asked.
   */
  private named(event: ThinkerEvent): ThinkerEvent {
    if (event.type !== 'tool' && event.type !== 'writing') return event
    const { tool } = event
    if (tool === null) return event
    const spec = this.wire.opts.extensions?.specs('orchestrator').find((one) => one.name === tool)
    if (!spec?.title && !spec?.server) return event
    return {
      ...event,
      named: toolSaid(tool, { server: spec.server ?? null, title: spec.title ?? null }),
    }
  }

  /**
   * Whether there is an orchestrator to ask yet: it is started after the window opens, and a
   * company's when it is first asked, where it is set up to run.
   */
  get started(): boolean {
    return (
      this.thinker !== null ||
      (this.deps.need !== undefined && orchestratorUnset(this.wire.opts.config, this.id) === null)
    )
  }

  offers(): Thinker['offers'] | null {
    return this.thinker?.offers ?? null
  }

  /** The pictures the orchestrator is answering about, for the agents it starts meanwhile. */
  attached(): readonly string[] {
    return this.answering
  }

  /** The link to a task that is one here, for the news about it; null for anything else. */
  private readonly linkOf = (task: string): string | null =>
    this.wire.state.panes.some((pane) => pane.task === task)
      ? (this.deps.linkOf?.(task) ?? null)
      : null

  /** Something happened it has not heard yet: it goes with the next thing you say. */
  note(text: string, facts: NoticeFacts = {}): void {
    if (!this.mayBeTold(text)) return
    const about = facts.theirs ? undefined : facts.about
    this.newsWaiting = addNews(this.newsWaiting, text, facts.at ?? this.wire.now(), about)
  }

  /** What waited and may still be said: nothing settled since, nothing it may not hear of. */
  private newsNow(): News[] {
    const lines = this.newsWaiting.some((one) => one.about?.length) ? this.notices.lines() : []
    return this.newsWaiting.filter((one) => {
      const { gone, settled } = standingOf(one, lines)
      if (gone) this.notices.dropped(one, settled)
      return !gone && this.mayBeTold(one.text)
    })
  }

  /** What changed between two looks at the tasks is news, and the first look is not. */
  noteTasks(all: readonly TaskSnapshot[]): void {
    const { config, client } = this.wire.opts
    const tasks = all.filter((task) => mayHearTask(config, this.id, task.task, client.owners))
    if (this.seenTasks) {
      for (const text of taskNews(this.seenTasks, tasks)) this.note(text)
    }
    this.seenTasks = tasks
    void this.keeping.beat()
    this.notices.beat()
  }

  /**
   * An agent is gone, however it went: told rather than discovered by the
   * orchestrator steering something that is not there any more.
   */
  noteEnded(ended: Ended): void {
    const { config, client } = this.wire.opts
    if (!mayHearTask(config, this.id, ended.task, client.owners)) return
    this.newsWaiting = addEnded(this.newsWaiting, ended, this.wire.now())
  }

  /** It is running again, so what was said about it ending is no longer true. */
  noteStarted(task: string): void {
    this.newsWaiting = unended(this.newsWaiting, task)
  }

  /**
   * Hand the window the orchestrator, once it has started.
   *
   * Said out loud in the strip rather than silently: until this happens, a
   * sentence Tade's own grammar does not recognise has nowhere to go, and
   * knowing when that changed is the difference between waiting and retyping.
   */
  attach(thinker: Thinker): void {
    this.use(thinker)
    notify(this.wire, this.id === TADE ? 'orchestrator ready' : `${this.called()} is ready`)
    this.wire.draw()
  }

  /** Take free text to this thinker, and show what it does as it does it. */
  private use(thinker: Thinker): void {
    this.unheard?.()
    this.thinker = thinker
    for (const hears of [...this.arriving]) hears(null)
    this.keeping.attached(thinker)
    this.notices.attached(thinker)
    this.unheard =
      thinker.onEvent?.((event) => {
        // Answered: what came with a device's words goes to no agent started after.
        if (event.type === 'idle' && this.answeringDevice) {
          this.answering = []
          this.answeringDevice = false
        }
        if (event.type === 'compacted') {
          this.deps.compacted?.()
          return
        }
        this.deps.turned?.(
          event.type === 'idle' || event.type === 'failed' || event.type === 'exited',
        )
        if ((event.type === 'delta' || event.type === 'message') && event.text) {
          this.spokeAt = this.wire.now()
        }
        this.wire.put(
          this.deps.anchored(
            withTranscript(
              this.wire.state,
              fromThinker(this.wire.state.transcript, this.named(event), this.wire.now()),
            ),
          ),
        )
        this.deps.moved?.()
        this.wire.draw()
      }) ?? null
  }
  /**
   * Write down the model the orchestrator ended up on when none was chosen,
   * so it stays on it. Otherwise the harness's default decides every start,
   * and that default is whatever an agent last switched to.
   *
   * Written down as the harness's pick, never the person's, so a choice made
   * on another machine still wins the carry (`settle`) — and never a model the
   * harness could not name, which is a placeholder rather than a model.
   */
  keepModel(model: { provider?: string; id: string }): void {
    if (this.settings().model) return
    if (!namesAModel(model)) return
    this.saveModel(model, PICKED_BY_HARNESS)
  }

  /**
   * The orchestrator switched its own model, because it was asked to: kept for
   * the next start and shown on its tab, without restarting what it is doing.
   * What they said is written down beside it, as `tade_setting_change` writes
   * theirs, so whoever finds the change finds why.
   */
  movedTo(model: { provider: string; id: string }, said = ''): void {
    this.saveModel(model, 'orchestrator', said)
    notify(this.wire, `${this.called()} is now on ${model.provider}/${model.id}`)
    this.wire.draw()
  }

  private saveModel(model: { provider?: string; id: string }, by = 'window', said = ''): void {
    try {
      const at = (key: string) => orchestratorAt(this.id, key)
      writeRecorded(this.wire, at('provider'), model.provider, by, said)
      writeRecorded(this.wire, at('model'), model.id, by, said)
      const { config } = this.wire.opts
      const on = { model: model.id, ...(model.provider ? { provider: model.provider } : {}) }
      const group = config.groups[this.id]
      this.deps.useConfig(
        this.id === TADE || !group
          ? { ...config, orchestrator: { ...config.orchestrator, ...on } }
          : {
              ...config,
              groups: {
                ...config.groups,
                [this.id]: { ...group, orchestrator: { ...group.orchestrator, ...on } },
              },
            },
      )
    } catch {
      // Not writable: it still runs, only without the promise to stay put.
    }
  }

  /**
   * Start it again on the account the config now names (`orchestrator.account`):
   * its conversation is carried there as it starts (`Orchestrator.start`), so it
   * goes on rather than being introduced again.
   *
   * At once for a person's press — a plan that has run out is a conversation
   * that cannot answer, so there is nothing to wait for. Where it changed its
   * own account (`afterTurn`), once that turn is over: started again under it,
   * the turn that asked would end with its answer unsaid.
   */
  moveAccount(afterTurn: boolean, settled: () => void = () => {}): void {
    const restart = this.wire.opts.restartThinker
    if (!restart) {
      settled()
      return
    }
    const go = () => {
      const config = this.wire.opts.config
      // Where a swap sent it, if one did (`orchestratorSignIn`): what it starts as.
      const as =
        this.wire.opts.client.orchestratorSignIn(this.id) ??
        ownSignInName(config, this.settings().harness) ??
        'its own sign-in'
      notify(this.wire, `${this.called()} is starting again as ${as}`)
      this.wire.draw()
      void restart(this.id)
        .catch((err: unknown) => this.failed(why(err)))
        .finally(settled)
    }
    const thinker = this.thinker
    if (!afterTurn || !thinker?.busy?.()) {
      go()
      return
    }
    const off = thinker.onEvent?.((event) => {
      if (event.type !== 'idle' && event.type !== 'failed' && event.type !== 'exited') return
      off?.()
      go()
    })
    if (!off) go()
  }

  /**
   * After a pass of `workers.swap`: where the sign-in it runs as is not the
   * one it should (a plan that ran low moved that sign-in's work, or the swap
   * ended), started again there once its turn is over, its conversation
   * carried — as an agent is moved. One move at a time: a pass every few
   * seconds during a long turn would otherwise queue a restart each.
   */
  followSwap(): void {
    if (this.following) return
    const runs = this.thinker?.signIn?.()
    if (runs === undefined) return
    if (this.wire.opts.client.orchestratorSignIn(this.id) === runs) return
    this.following = true
    this.moveAccount(true, () => {
      this.following = false
    })
  }

  /**
   * The orchestrator could not be started, said where you would have waited for it — not
   * swallowed, which left a window that never answered anything and gave no reason.
   */
  failed(reason: string): void {
    for (const hears of [...this.arriving]) hears(`it did not start: ${reason}`)
    this.wire.put(
      withTranscript(
        this.wire.state,
        problem(
          this.wire.state.transcript,
          `The orchestrator did not start: ${reason}`,
          this.wire.now(),
        ),
      ),
    )
    notify(this.wire, null)
    this.wire.draw()
  }
  /**
   * How hard the orchestrator thinks, from its next reply on. Written to the
   * config, like the model it is on, so it stays — but unlike the model it
   * needs no restart: the level is asked of the process it is already in, and
   * the conversation carries on.
   */
  async chooseThinking(level: string): Promise<void> {
    const chosen = THINKING_LEVELS.find((one) => one === level.trim().toLowerCase())
    if (!chosen) {
      notify(this.wire, `${level} is not a thinking level`)
      this.wire.draw()
      return
    }
    try {
      writeRecorded(this.wire, orchestratorAt(this.id, 'thinking'), chosen)
      const config = await reloaded(this.wire)
      if (config) this.deps.useConfig(config)
    } catch (err) {
      notify(this.wire, why(err))
      this.wire.draw()
      return
    }
    const trouble = await this.tellThinking(chosen)
    notify(
      this.wire,
      trouble
        ? `the orchestrator will think at ${chosen} when it next starts: ${trouble}`
        : `the orchestrator thinks at ${chosen} from its next reply, and starts there`,
    )
    this.wire.draw()
  }

  /**
   * Ask the orchestrator to think at a level now. Answers why it could not be
   * told — it is still starting, or stopped — rather than throwing: the level
   * is in the config either way, so the next start has it.
   */
  async tellThinking(level: ThinkingLevel): Promise<string | null> {
    const move = this.thinker?.setThinking
    if (!this.thinker || !move) return 'it is not running yet'
    try {
      await move.call(this.thinker, level)
      return null
    } catch (err) {
      return why(err)
    }
  }
  /**
   * Stop the turn the orchestrator is on, and nothing else.
   *
   * What it already said stays, its session does not change and the next
   * thing you say carries on the same conversation — it is never introduced
   * again, so interrupting it must never be a way of restarting it. What is
   * typed on the line is not touched: escape is the key you press to stop
   * something, not to lose a sentence.
   *
   * A harness that cannot do this mid-turn says so in its own words rather
   * than swallowing the key, which would look exactly like a stop that did
   * not work.
   */
  async interrupt(): Promise<void> {
    const offers = this.thinker?.offers
    if (!this.thinker?.interrupt || !offers?.interrupt.shown) {
      const why = offers?.interrupt.note ?? 'cannot be stopped once it has started'
      notify(this.wire, `${offers?.harness ?? 'the orchestrator'} ${why}`)
      this.wire.draw()
      return
    }
    try {
      await this.thinker.interrupt()
      // Said in the conversation rather than on a line that goes: scrolled
      // back to next week, it is the reason the turn above it stops mid-way.
      this.wire.put(
        notice(
          withTranscript(this.wire.state, interrupted(this.wire.state.transcript)),
          'stopped the orchestrator',
          this.wire.now(),
        ),
      )
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }
  /**
   * The other machines, for this turn: their whole projection the first time
   * and whenever any of it moved (`machinesTold`), and otherwise the one line
   * and a word that the rest is as it was told — a block it was already given
   * is a block it would read again for nothing. Null where there is none.
   */
  private machinesNow(): string | null {
    // The person's other machines are Tade's to know of, and may have a project's name in them.
    if (this.id !== TADE) return null
    const told = machinesTold(this.deps.machines?.(), clockOf)
    if (told !== null && namesUnheard(this.wire.opts.config, this.id, told)) return null
    if (told === null || told !== this.machinesLast?.told) {
      this.machinesLast = told === null ? null : { told, at: this.wire.now() }
      return told
    }
    const head = machinesSaid(this.deps.machines?.(), clockOf)
    const unchanged = `The rest of what each machine said is as you were told at ${clockOf(this.machinesLast.at)}.`
    return head === null ? unchanged : `${head} ${unchanged}`
  }

  /**
   * Free text, which only the orchestrator can answer; `about` is Tade's, above
   * their words, and `files` came with them — handed along rather than kept here,
   * where the next message sent would take their place.
   */
  async ask(
    text: string,
    about: string | null = null,
    files: readonly string[] = [],
    /** The skill the words call (`slash-skills.ts`), which goes to the model under them. */
    skill?: SkillSaid,
  ): Promise<string> {
    if (!this.thinker && !this.deps.need) return 'The orchestrator is still starting.'
    this.wire.put(
      withTranscript(this.wire.state, thinking(this.wire.state.transcript, this.wire.now())),
    )
    this.wire.draw()
    try {
      await this.needed()
      if (!this.thinker) throw new Error(`${this.called()} is not running`)
    } catch (err) {
      const said = `${why(err)} Nothing was sent.`
      this.wire.put(
        withTranscript(this.wire.state, problem(this.wire.state.transcript, said, this.wire.now())),
      )
      this.wire.draw()
      return ''
    }
    const { words, images } = handedToModel(text, files)
    const { message } = this.framed(words, about)
    try {
      return await this.thinker.ask(message, images, skill ? { skill } : undefined)
    } catch (err) {
      this.wire.put(
        withTranscript(
          this.wire.state,
          problem(this.wire.state.transcript, why(err), this.wire.now()),
        ),
      )
      return ''
    }
  }

  /**
   * Their words as they go to it: under what Tade says of now — where they are, the other
   * machines, `about` — and with the news it has not heard. `unsaid` puts that news back where
   * the words never reached it.
   */
  private framed(text: string, about: string | null): { message: string; unsaid: () => void } {
    // What happened since it last heard goes with what you said, so what
    // answers you knows it — and is shown, since it is part of what was asked.
    this.newsWaiting = this.newsNow()
    if (this.newsWaiting.length > 0) {
      const told = this.newsWaiting.map((one) => one.text).join('; ')
      this.wire.put(
        withTranscript(
          this.wire.state,
          tadeDid(this.wire.state.transcript, `told the orchestrator: ${told}`, this.wire.now()),
        ),
      )
    }
    // Where they are, derived on this turn and never stored: with several projects open, "start
    // an agent on the flaky test" is unanswerable without it, and a remembered one is stale.
    const here = this.hereNow()
    const there = this.machinesNow()
    const above = [here, there, about].filter(Boolean).join('\n\n') || null
    const message = withNews(text, this.newsWaiting, clockOf, THEIR_WORDS, above, this.linkOf)
    const news = this.newsWaiting
    this.newsWaiting = []
    return {
      message,
      unsaid: () => {
        this.newsWaiting = [...news, ...this.newsWaiting].slice(-NEWS_MAX)
      },
    }
  }

  /**
   * What a thread asks, as a turn of its own (`Thinker.askAlone`): waited for however long it
   * takes, `began` told as the turn begins. Throws, in words, where nothing was answered: the
   * thread says why, where the question is.
   */
  async askAlone(
    text: string,
    about: () => string | Promise<string>,
    files: readonly string[] = [],
    skill?: SkillSaid,
    began: () => void = () => {},
    /** The question as this conversation draws it, asked for as its turn begins. */
    asked?: () => Pick<AskedLine, 'text' | 'from' | 'in'>,
  ): Promise<string> {
    await this.needed()
    if (!this.thinker) await this.arrives()
    const thinker = this.thinker
    if (!thinker) throw new Error(`${this.called()} is not running`)
    const handed = handedToModel(text, files)
    const { images } = handed
    let unsaid = () => {}
    let begun = false
    const begins = () => {
      begun = true
      if (files.length > 0) {
        this.answering = files
        this.answeringDevice = true
      }
      const now = this.wire.now()
      const { transcript } = this.wire.state
      const heard = asked ? threadAsked(transcript, asked(), now, files) : transcript
      this.wire.put(withTranscript(this.wire.state, thinking(heard, now)))
      this.wire.draw()
      began()
    }
    const words = async () => {
      const framed = this.framed(handed.words, await about())
      unsaid = framed.unsaid
      return framed.message
    }
    try {
      if (thinker.askAlone) return await thinker.askAlone(words, images, { skill, began: begins })
      const message = await words()
      begins()
      return await thinker.ask(message, images, skill ? { skill } : undefined)
    } catch (err) {
      if (!begun) unsaid()
      throw err
    }
  }

  /** Settled once it is there to ask, or could not be started: a thread's words wait for a start. */
  private arrives(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => done(() => reject(new Error(`${this.called()} is not running`))),
        START_WAIT_MS,
      )
      timer.unref?.()
      const done = (how: () => void) => {
        clearTimeout(timer)
        this.arriving = this.arriving.filter((one) => one !== hears)
        how()
      }
      const hears = (failed: string | null) =>
        done(() => (failed === null ? resolve() : reject(new Error(failed))))
      this.arriving.push(hears)
    })
  }

  /**
   * A line the person typed in a thread (`thread-talk.ts`), handed on by whom
   * it names. **The words are not put here**: a question this orchestrator is
   * asked is, as its turn begins (`askAlone`), and a line that asks it nothing
   * is the thread's alone. What went to an agent, or was not answered, is said
   * with `↳` and where. The `said` line is the thread's (`ThreadWords.say`).
   */
  sayInThread(
    thread: string,
    said: string,
    typed: (thread: string, line: string) => Promise<{ to: string; answer?: string }>,
  ): void {
    this.wire.put(ownTalkInFront(this.wire.state))
    this.wire.draw()
    void typed(thread, said)
      .then(({ to, answer }) => {
        if (to === 'nobody') return
        if (to !== 'tade') this.didInThread(`told ${to}, from ${thread}`)
        else if (!answer?.trim()) this.didInThread(`nothing was answered in ${thread}`)
      })
      .catch((err: unknown) => {
        this.wire.put(
          withTranscript(
            this.wire.state,
            problem(this.wire.state.transcript, why(err), this.wire.now()),
          ),
        )
        this.wire.draw()
      })
  }

  /**
   * Something the orchestrator did in a thread (`tade_thread`, `thread-talk.ts`),
   * said in the main conversation too: nothing it does in a thread is silent.
   */
  didInThread(text: string): void {
    this.wire.put(
      withTranscript(
        this.wire.state,
        tadeDid(this.wire.state.transcript, `↳ ${text}`, this.wire.now()),
      ),
    )
    this.wire.draw()
  }

  /** Where they are standing, for the turn they are standing there in. */
  private hereNow(): string | null {
    const { config, client } = this.wire.opts
    const { project, focused, elsewhere, known } = this.wire.state
    const hears = (one: string) => mayHearTask(config, this.id, one, client.owners)
    const pane = this.wire.state.panes.find((one) => one.task === focused && hears(one.task))
    return whereYouAre({
      project: project !== null && hears(project) ? project : null,
      agent: pane ? shownName(pane) : null,
      projects: known.filter(hears),
      elsewhere: this.id === TADE ? elsewhere : null,
    })
  }

  /** How far the turn in flight reaches: what the `ToolHost` asks at every call. */
  arm(): Arm {
    return armOfThinker(this.thinker)
  }

  /** Whether a turn is in flight, as its harness folds the signals. */
  busy(): boolean {
    return this.thinker?.busy?.() ?? false
  }

  /** What it is doing in the turn in flight, in the agent rows' words; null where no call is open. */
  doing(): string | null {
    if (!this.busy()) return null
    const open = this.wire.state.transcript.entries.findLast(
      (one) => one.kind === 'tool' && one.state === 'running',
    )
    if (open?.kind !== 'tool') return null
    return doingWords({ tool: open.tool, about: open.detail }) || null
  }

  /** Whether the turn in flight is on the person's own words (`Thinker.forPerson`). */
  forPerson(): boolean {
    return this.thinker?.forPerson?.() ?? false
  }

  /** Whose turn is in flight, as `byOf` writes it. Empty for none. */
  whose(): string {
    return whoseTurn(this.thinker)
  }

  /** Stop the turn in flight, if its harness can. False where it cannot. */
  stopTurn(): Promise<boolean> {
    return stopTurn(this.thinker, () => this.interrupt())
  }

  /**
   * Something a paired device said, into the same conversation.
   *
   * **A paired phone is the person's own** (an owner arm that is `theirs`):
   * what they type there is theirs, so it is a `said` line like what they
   * type here (`theirSaid`) — and it is answered on any harness, because
   * nothing about its turn is narrowed.
   *
   * **For any other turn from away** — a machine link's words it did not say
   * were typed, or a narrowed arm — three things this is not, each of which
   * would be the hole Phase 3 was written around:
   *
   * - it is **not** `say`, so `deps.remember` is never called and no `said`
   *   line is written. That is necessary and nowhere near sufficient — an old
   *   `said` line of the person's is still in the journal and `namedBy` reads
   *   forty of them — which is why the real refusals are the two tables the
   *   arm is checked against at every tool call.
   * - it is **not** `said.handle`, so the grammar never sees it. That
   *   grammar parks, steers and starts things directly, by-passing every gate
   *   the away view has; a sentence from a phone reaching it would be the
   *   verbs without the scope checks.
   * - it does **not** take the news that is waiting. News is what Tade tells
   *   *the person's* conversation, and a question from a phone must not
   *   consume it — the next thing they say still carries it.
   */
  async askRemote(
    text: string,
    arm: Arm,
    files: readonly string[] = [],
    skill?: SkillSaid,
    /** Tade's material for this turn, kept under Tade's heading, not the person's. */
    material: string | null = null,
  ): Promise<void> {
    try {
      await this.needed()
    } catch (err) {
      // Said in the conversation, which is what whoever sent it is looking at.
      const { transcript } = this.wire.state
      this.wire.put(
        withTranscript(
          this.wire.state,
          problem(transcript, `${why(err)} Nothing was sent.`, this.wire.now()),
        ),
      )
      this.deps.moved?.()
      this.wire.draw()
      return
    }
    const thinker = this.thinker
    const askFrom = thinker?.askFrom
    const cannot = cannotTalk(thinker, arm)
    if (!thinker || !askFrom || cannot) {
      throw new Error(cannot ?? 'this Tade cannot answer a paired device')
    }
    if (arm.how === 'owner' && arm.theirs === true) this.theirsAt = this.wire.now()
    // Shown before the words are handed over, so a turn Tade is already on is
    // never a spinner with nothing above it.
    this.wire.put(
      withTranscript(this.wire.state, thinking(this.wire.state.transcript, this.wire.now())),
    )
    this.wire.draw()
    const { words, images } = handedToModel(text, files)
    const began = () => {
      // For an agent this turn starts, as files attached at the keyboard are. Only
      // as the turn begins: words waiting behind another turn would have their
      // files handed to that one's agents.
      if (files.length > 0) {
        this.answering = files
        this.answeringDevice = true
      }
      if (arm.how === 'local') return
      const now = this.wire.now()
      const begun = deviceTurn(this.wire.state.transcript, text, now, arm.device)
      this.wire.put(withTranscript(this.wire.state, thinking(begun, now)))
      this.deps.moved?.()
      this.wire.draw()
    }
    await askFrom.call(thinker, words, arm, images, began, {
      ...(skill ? { skill } : {}),
      ...(material === null
        ? {}
        : {
            message: () =>
              [
                cameFromAway(arm),
                '',
                withNews(
                  words,
                  [{ at: this.wire.now(), text: material }],
                  clockOf,
                  wordsHeading(arm),
                  null,
                  this.linkOf,
                ),
              ].join('\n'),
          }),
    })
  }

  /**
   * The skills a person may invoke by name here: those of the projects it may hear of, which
   * are the ones this conversation holds, of its account, and Tade's. `taken` are the commands.
   *
   * Before it is running too, and that starts nothing (`skillsBefore`): a company's starts the
   * first time it is said something, and what may be said to it is asked before that.
   */
  async skills(taken: Iterable<string>): Promise<SkillsHere> {
    const { config, client, skillsBefore } = this.wire.opts
    const none = (why: string): SkillsHere => ({ skills: [], why })
    // The account's folder there is the server's own, which is nobody's to list.
    if (client.scope !== null) return none('skills cannot be called by name here yet')
    const roots = Object.fromEntries(
      heardOf(config, this.id).map((name) => [name, expandHome(config.projects[name]?.root ?? '')]),
    )
    if (this.thinker)
      return this.thinker.skills?.(roots, taken) ?? none('skills cannot be called by name here yet')
    if (skillsBefore) return skillsBefore(this.id, roots, taken)
    return none(`${this.called()} is not running`)
  }

  /**
   * A device's words, in the conversation, marked as theirs.
   *
   * Said here rather than left to whatever answers, for the reason the local
   * path shows what you typed the moment it is sent: a turn whose question is
   * invisible is a turn the person at the machine cannot make sense of. And it
   * carries the device's id, because a line from a phone that read as
   * something they typed is the `said` confusion in the one place somebody
   * actually reads the words.
   */
  remoteSaid(
    text: string,
    device: string,
    sent: { key?: string; images?: readonly string[] } = {},
  ): void {
    this.wire.put(
      withTranscript(
        ownTalkInFront(this.wire.state),
        deviceSaid(this.wire.state.transcript, text, this.wire.now(), device, sent),
      ),
    )
    this.deps.moved?.()
    this.wire.draw()
  }

  /**
   * The person's own words from their own device, kept as what they type here
   * is: a `said` line, which `namedBy` reads, and a line for up and ctrl+r.
   */
  theirSaid(text: string, at?: number): void {
    this.deps.remember(text, at)
  }

  /** Inbox items a device handed over with the person's words, as those words go (`sent`). */
  handed(
    said: string,
    device: string,
    keys: readonly string[],
  ): string | boolean | { already: string } | null | undefined {
    return this.deps.sent?.(said, device, keys)
  }

  /** What it last said, as far as a yes is concerned (`either.ts`). */
  spoke(): LastWords | null {
    const words = lastWords(this.wire.state.transcript, this.wire.now())
    return words && { ...words, at: Math.max(words.at, this.spokeAt) }
  }

  /**
   * A device's bare yes or no while a command waits and the orchestrator has
   * spoken too: answered here with how to answer each, and handed to nobody —
   * the model could approve the command with it. Null for anything else, which
   * goes on as it always did. The line is kept as theirs either way.
   */
  async heldBack(
    text: string,
    device: string,
    sent: { key?: string; images?: readonly string[] } = {},
  ): Promise<string | null> {
    if (!answersAnything(parseUtterance(text, { tasks: [], projects: [] }))) return null
    const spoke = this.spoke()
    const waiting = await this.wire.opts.client.pendingApprovals()
    if (!couldMeanEither(waiting, spoke)) return null
    const reply = bothAreOpen(waiting, 'away')
    this.remoteSaid(text, device, sent)
    this.theirSaid(text)
    const at = this.wire.now()
    const begun = deviceTurn(this.wire.state.transcript, text, at, device)
    const turn = { utterance: text, intent: 'either' as const, reply, at }
    this.wire.put(withTranscript(this.wire.state, fromTurn(begun, turn)))
    this.deps.moved?.()
    this.wire.draw()
    return reply
  }

  /** Everything addressed to Tade arrives here, however it was said. */
  say(said: string): void {
    if (said === '' || !this.deps.said.ready()) return
    this.deps.remember(said)
    this.deps.sent?.(said, null)
    // Shown the moment it is sent, not once something has answered it. The
    // pictures waiting go with it, and only with it.
    const attached = [...this.wire.state.attached]
    this.answering = attached
    this.answeringDevice = false
    this.wire.put(
      withTranscript(
        { ...this.wire.state, attached: [] },
        youSaid(this.wire.state.transcript, said, this.wire.now(), this.wire.state.attached),
      ),
    )
    this.wire.draw()
    void sayingTo(this.id, () => this.deps.said.handle(said, attached))
      .then(() => {
        this.wire.put(setQuestion(this.wire.state, this.deps.said.awaiting()))
        this.wire.draw()
      })
      .catch((err: unknown) => {
        this.wire.put(
          withTranscript(
            this.wire.state,
            problem(this.wire.state.transcript, why(err), this.wire.now()),
          ),
        )
        this.wire.draw()
      })
      .finally(() => {
        // Answered: what came with it goes to no agent started after.
        if (this.answering === attached) this.answering = []
      })
  }
  /**
   * A line that calls one of its skills (`slash-skills.ts`): shown at once as theirs, and handed
   * to it with the skill, past the grammar — a slash word is a verb, and this one is the skill's.
   * Already remembered as theirs, by the line it was typed on (`Keyboard.submit`).
   */
  sayWithSkill(said: string, skill: SkillSaid): void {
    if (said === '') return
    this.deps.sent?.(said, null)
    const attached = [...this.wire.state.attached]
    this.answering = attached
    this.answeringDevice = false
    this.wire.put(
      withTranscript(
        { ...this.wire.state, attached: [] },
        youSaid(this.wire.state.transcript, said, this.wire.now(), attached),
      ),
    )
    this.wire.draw()
    void this.ask(said, null, attached, skill)
      .then((reply) => {
        // Settled as the grammar settles a free line: a turn that said nothing says so.
        const turn = { utterance: said, intent: 'free' as const, reply, at: this.wire.now() }
        this.wire.put(
          withTranscript(this.wire.state, fromTurn(this.wire.state.transcript, turn, this.busy())),
        )
        this.wire.draw()
      })
      .finally(() => {
        if (this.answering === attached) this.answering = []
      })
  }

  /**
   * An Inbox hand-over, sent as the person's own line without going through
   * the grammar and without touching the line or files they have not sent.
   * DECISIONS writes `inbox_handed` before calling this door; this method only
   * carries the words and the turn, so a second press cannot write a second
   * line or start a second turn.
   */
  hand(said: string): void {
    if (said === '') return
    this.deps.remember(said)
    const attached: readonly string[] = []
    this.answering = attached
    this.answeringDevice = false
    this.wire.put(
      withTranscript(
        ownTalkInFront(this.wire.state),
        youSaid(this.wire.state.transcript, said, this.wire.now(), attached),
      ),
    )
    this.wire.draw()
    void this.ask(said, null, attached)
      .then((reply) => {
        const turn = { utterance: said, intent: 'free' as const, reply, at: this.wire.now() }
        this.wire.put(
          withTranscript(this.wire.state, fromTurn(this.wire.state.transcript, turn, this.busy())),
        )
        this.wire.draw()
      })
      .finally(() => {
        if (this.answering === attached) this.answering = []
      })
  }

  account(): NonNullable<Frame['orchestratorAccount']> {
    const config = this.wire.opts.config
    const { provider, model, harness, account } = this.settings()
    const paying = provider ?? (model?.includes('/') ? (model.split('/')[0] ?? null) : null)
    return {
      provider: paying,
      problem: this.deps.credentialProblem(paying, {
        harness: signsInAs(harness),
        account: this.id === TADE ? orchestratorAccount(config) : (account ?? null),
      }),
    }
  }

  /** The orchestrator's model as the config has it: `provider/id`, or the id alone. */
  model(): string | null {
    const { provider, model } = this.settings()
    return model ? (provider ? `${provider}/${model}` : model) : null
  }
  /**
   * The brief, on demand: what is stopped, what is moving, and what the
   * extensions found — with what to ask about each offered to click. Returned
   * as it would be said, for a surface that speaks it.
   */
  async brief(): Promise<string> {
    const tasks = (this.wire.live?.tasks ?? []).map((task) => ({
      task: task.task,
      state: task.state,
      waiting: task.approval?.summary ?? null,
      reason: '',
    }))
    const found = (await this.wire.opts.extensions?.brief().catch(() => null)) ?? {
      items: [],
      problems: [],
    }
    const composed = composeBrief(tasks, {
      localHour: new Date(this.wire.now()).getHours(),
      extras: found.items.map((item) => item.said),
    })
    const at = this.wire.now()
    let transcript = said(this.wire.state.transcript, composed.spoken, at)
    for (const item of found.items) {
      if (item.ask) transcript = suggest(transcript, item.said, item.ask, at)
    }
    this.wire.put(withTranscript(ownTalkInFront(this.wire.state), transcript))
    if (found.problems.length > 0) notify(this.wire, found.problems.join(' · '))
    this.wire.draw()
    return composed.spoken
  }

  async show(task: string): Promise<string> {
    const known = this.wire.state.panes.some((pane) => pane.task === task)
    if (!known) return `I don't have a pane for ${task}.`
    this.wire.put(selectAgent(this.wire.state, task))
    this.wire.draw()

    const lane = `${task}/agent` as LaneId
    if (!this.wire.opts.client.driver.capabilities.focus) return `Showing ${task}.`
    try {
      await this.wire.opts.client.focusLane(lane)
      return `Showing ${task}.`
    } catch {
      // The lane may not exist, or the terminal may have moved on. The pane
      // moved either way, which is the part this window can promise.
      return `Showing ${task}.`
    }
  }

  /**
   * Tell the orchestrator something now rather than with the next thing you
   * say: once it is on no turn, never across one, and only if it still holds
   * by then (`Notices`). Settles once it is sent or held for it. With nobody
   * there it fails: only whoever called can keep what it was telling.
   */
  async tell(text: NoticeText, facts?: NoticeFacts): Promise<void> {
    if (!this.thinker && !this.deps.need) throw new Error('no orchestrator is running')
    if (typeof text === 'string' && !this.mayBeTold(text)) return
    await this.needed()
    if (!this.thinker) throw new Error('no orchestrator is running')
    await this.notices.tell(this.thinker, text, facts)
  }

  /** What it is told, as the message it goes as: with the news that waited, unless it is the person's own. */
  private toldAs(text: string, alone: boolean): string {
    // Whether anybody is here goes above Tade's words as where they stand goes
    // above theirs: a fact of this turn, derived now and never remembered. Their
    // own words from a device of theirs, lately, are somebody here too.
    const lately = this.theirsAt !== null && this.wire.now() - this.theirsAt < AWAY_MS
    const above = lately ? null : (this.deps.nobodyHere?.() ?? null)
    this.carried = alone ? [] : this.newsNow()
    if (!alone) this.newsWaiting = []
    return withNews(text, this.carried, clockOf, TADE_WORDS, above, this.linkOf)
  }

  /** What went with it was heard, or still waits. */
  private carriedOver(sent: boolean): void {
    if (!sent) this.newsWaiting = [...this.carried, ...this.newsWaiting].slice(-NEWS_MAX)
    this.carried = []
  }

  /** What `status` answers: one agent's work, or the shape of everything (`orchestrator-status.ts`). */
  describe(scope: string | null): string {
    return describeLive(this.wire, scope)
  }
}

/**
 * Whether what a harness says it started on is a model: not empty, and not
 * the `unknown` a harness with no sign-in reports for its provider and model.
 * Kept, a placeholder reads as chosen and is carried to every linked machine.
 */
export function namesAModel(model: { provider?: string; id: string }): boolean {
  const said = (text: string | undefined) => text?.trim().toLowerCase() ?? ''
  if (said(model.id) === '' || said(model.id) === 'unknown') return false
  return said(model.provider) !== 'unknown'
}
