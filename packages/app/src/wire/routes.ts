import {
  accountFor,
  type Config,
  hasLinks,
  modelChosen,
  orchestratorAccount,
  orchestratorAt,
  orchestratorRoute,
  orchestratorSettings,
  orchestratorsOf,
  type PlanSource,
  type PlanWindow,
  planStandings,
  resolveRoute,
  signsInAs,
  sizeAccount,
  TADE,
  TASK_SIZES,
  THINKING_LEVELS,
  type ThinkingLevel,
} from '@tade/core'
import { modelRowAccount } from '@tade/core/settings-models'
import type { HarnessModels } from '@tade/harnesses-core'
import { taskFilePath } from '@tade/workbench'
import { markOf } from '../checkout-look.ts'
import type { Frame } from '../frame.ts'
import { notice, ORCHESTRATOR_TAB, shownName, type TaskSnapshot } from '../model.ts'
import {
  type AgentOffers,
  accountMenuItems,
  agentOffers,
  type MenuPanel,
  menuPanel,
  thinkingMenuItems,
} from '../panels/menu/state.ts'
import {
  type ModelChoice,
  type ModelPanel,
  modelChoices,
  modelPanel,
  type Payer,
  type PayRead,
  payerOf,
  payFactsOf,
  priceSaid,
} from '../panels/models/state.ts'
import type { AccountShown } from '../panels/settings/accounts.ts'
import type { Choice } from '../panels/settings/state.ts'
import { isThere } from '../there.ts'
import { reloaded, writeRecorded } from './config-written.ts'
import {
  type Actions,
  type Menus,
  notify,
  type Pressed,
  type Subject,
  type Submits,
  type Wiring,
  why,
} from './context.ts'
import type { ThereDoor } from './server-agent.ts'

// What an agent runs on, and who pays for it: its harness, the account of that
// harness it runs as, its model, and how hard it thinks.
//
// Four questions with one shape — each is asked of an agent or of the
// orchestrator, and each is answered in a menu beside the thing it is about.
// An agent's answer is that agent's alone: what new agents start on is the
// project's default, a setting on its own row (Settings › Models), and
// choosing for one agent never writes it. That is why they
// are one subject and not four, and why they are not the agent's: making,
// opening and stopping an agent is a different question from what it is
// running on, and the two only meet where an agent's own menu offers both.
//
// A model is always resolved by the harness it is for, never handed across:
// what a route asks for and what a harness answers can differ — a route says
// `anthropic/claude-opus-5` and Claude Code answers `claude-opus-5` — so both
// are said, side by side, rather than one being guessed from the other.
//
// What each harness offers is learned in the background rather than waited on:
// absent means "not known yet", which offers everything, as the window always
// did.
//
// Models are the exception, and deliberately: a picker is only ever a list of
// what one harness runs, asked of that harness. There is no everybody's list
// to fall back to — a model of another harness is no model at all here — so a
// harness that cannot say comes back with its own sentence and the picker
// says that instead.

/**
 * Where a dropdown opens: at the control that was pressed, which the drawing
 * hangs it under or over. Asked for with no control — typed rather than
 * clicked — it takes the middle, as a menu nobody pointed at does, rather than
 * a corner of the window that belongs to no control at all.
 */
function atControl(from: Pressed | undefined): MenuPanel['anchor'] {
  return from ? { row: from.row, col: from.col, control: true } : null
}

/**
 * How long a reading stays fresh enough to be said without its age: past it,
 * the chip says how long ago it was said. Agents write one as each turn ends,
 * so a plan in use is read again within minutes; one older than this has had
 * no turn end on it for a while, and anything outside Tade may be using it.
 */
export const ACCOUNT_FRESH_MS = 15 * 60_000

/**
 * What is left of a sign-in's fullest running window, as its header's chip
 * says it, or null where nothing true can be said — never 100% left for a plan
 * that has not said, or whose every window started over since (`planStandings`).
 * A remembered reading is what was used then, so at most that much is left.
 */
export function leftOf(source: PlanSource, now: number): NonNullable<Frame['account']>['left'] {
  const [standing] = planStandings([source], now)
  if (!standing || standing.at === null) return null
  const fullest = standing.windows.reduce<PlanWindow | null>(
    (most, one) => (most === null || one.used > most.used ? one : most),
    null,
  )
  if (fullest === null) return null
  const ago = Math.max(0, now - standing.at)
  return {
    percent: Math.max(0, Math.min(100, Math.round(100 - fullest.used))),
    window: fullest.label,
    ...(standing.remembered ? { atMost: true } : {}),
    ...(standing.remembered || ago >= ACCOUNT_FRESH_MS ? { ago } : {}),
  }
}

/**
 * An agent's sign-in as its header's rule says it — `@personal · 56% of 7d
 * left` — out of the sign-in it runs as (`signIn`, `signsInAs` of its harness)
 * and the account's name (null: its own). One reading for the window's chip and
 * the away view's (`web-beat.ts`), so the two never say a plan two ways.
 *
 * What is left is read where the strip and tade_limits read it: each harness's
 * last reading, or the journal's newest `plan_said`, which the workbench keeps
 * as agents write it. This asks nobody anything, so it is free on the beat.
 */
export function accountChip(
  signIn: string,
  name: string | null,
  ownName: string | null,
  sources: readonly PlanSource[],
  now: number,
): { label: string; left: NonNullable<Frame['account']>['left'] } {
  const source = sources.find((one) => one.harness === signIn && one.account === name)
  const called = name ?? ownName ?? source?.ownName ?? null
  return {
    // By the account alone: which harness it is on is never the person's to read.
    label: called === null ? 'default' : `@${called}`,
    left: source ? leftOf(source, now) : null,
  }
}

/** What this subject needs from the rest of the window. */
export interface RoutesDeps {
  /** Another machine's agents, as their rows' ids name them (`there.ts`): their header and their acts. */
  there?(): ThereDoor | null
  /** How big the terminal is, for putting a menu where there is room for it. */
  size(): { columns: number; rows: number }
  /** The config was written by somebody else's hand: read it back. */
  useConfig(config: Config): void
  /** Which accounts each harness has, read again after one is chosen. */
  loadAccounts(): Promise<void>
  /** The orchestrator is on the same menus, and answers for its own thinking and model. */
  chooseThinkerThinking(level: string): Promise<void>
  thinkerModel(): string | null
  /** How a provider is paid for, as the machine subject read it. */
  credential(provider: string | null): string | null
  paidBy(provider: string): 'signed-in' | 'api-key' | 'env-key' | undefined
  /** The accounts each harness has, for the menu that chooses one. */
  accounts(): readonly AccountShown[]
  /** Everything read about how providers are paid for, for the model list to say who pays. */
  payRead?(): PayRead
}

/**
 * Said after an agent's own switch, because "and new agents?" is the next
 * question: they keep the default, and where that is changed.
 */
const ALONE = '; new agents keep the default, in Settings › Models'

export class Routes implements Subject {
  private readonly wire: Wiring
  private readonly deps: RoutesDeps
  /**
   * What each agent's harness lets a person ask of it, by task: learned as the
   * tasks refresh, so drawing never waits on it. Absent is "not known yet",
   * which offers everything, as the window always did.
   */
  private readonly offersByTask = new Map<string, AgentOffers>()
  /** Which account each task's agent runs as, learned with its offers: null for its harness's own. */
  private readonly accountByTask = new Map<string, string | null>()
  /** What each task's offers were learned from: see `learnHarness`. */
  private readonly learnedFrom = new Map<string, { from: string; config: Config }>()
  /**
   * What each account of a harness offers to run, as it last answered.
   * Asked of the harness itself and kept apart harness by harness: there is
   * no list of everybody's models, because there is no harness that could run
   * one.
   */
  private readonly offered = new Map<string, HarnessModels>()
  /**
   * What the open picker offers: the models of the one harness it is choosing
   * for, asked when it was opened — with that harness's own words where it
   * had none to offer, and `asking` until it has answered (`openModels`).
   */
  private picker: (HarnessModels & { asking?: boolean }) | null = null
  /** The harnesses a Settings list is asking right now (`learnListed`), so it asks each once. */
  private readonly listing = new Set<string>()

  constructor(wire: Wiring, deps: RoutesDeps) {
    this.wire = wire
    this.deps = deps
  }

  /**
   * What the agent in front of you runs on, what its harness lets you ask of
   * it, and what it says it is actually on. Said as configured and as reported
   * side by side, because a route asking for `anthropic/claude-opus-5` and a
   * harness answering `claude-opus-5` are one agent, not two.
   */
  facts(): Partial<Frame> {
    const state = this.wire.state
    const focused = state.panes.find((pane) => pane.task === state.focused)
    const route = focused
      ? resolveRoute(this.wire.opts.config, { project: focused.project })
      : orchestratorRoute(this.wire.opts.config)
    // Which of a project's links it takes is known once it has started, never off a route.
    const hoped = focused && hasLinks(this.wire.opts.config, focused.project) ? null : route.model
    const model = this.wire.live?.vitals(state.focused)?.model ?? hoped ?? null
    const provider = this.providerOf(model, route.provider ?? null)
    return {
      route: {
        harness: state.focused ? this.harnessShown(state.focused) : route.harness,
        model: hoped ?? null,
        thinking: route.thinking ?? null,
        provider,
        credential: this.deps.credential(provider),
      },
      vitals: this.wire.live?.vitals(state.focused) ?? null,
      offers: state.focused ? this.offersFor(state.focused) : null,
      account: state.focused ? this.accountShown(state.focused) : null,
    }
  }

  /** Which model to start on, and — in Settings — which ones there are. */
  panel(): Frame['panel'] {
    const panel = this.wire.state.panel
    if (panel?.kind === 'settings') {
      this.learnListed(panel.dropdown?.path ?? '')
      return { choices: this.choices(), modelTroubles: this.listTroubles() }
    }
    if (panel?.kind !== 'model') return {}
    const pane = this.wire.state.panes.find((one) => one.task === panel.for)
    return {
      models: this.offeredModels(),
      // Whose models these are, and its own sentence where there are none.
      modelsFrom: this.picker,
      modelTarget:
        panel.for === 'orchestrator' ? 'the orchestrator' : pane ? shownName(pane) : panel.for,
      currentModel:
        panel.for === 'orchestrator'
          ? this.deps.thinkerModel()
          : (this.wire.live?.vitals(panel.for)?.model ?? null),
      ...this.payersFor(panel.for),
    }
  }

  /**
   * What pays for each provider the open picker lists, in words: read off the
   * keys and the sign-ins the machine subject holds, for the account the
   * target runs as. Nothing where that was never read.
   */
  private payersFor(target: string): { payers?: Record<string, Payer> } {
    const read = this.deps.payRead?.()
    if (!read) return {}
    const config = this.wire.opts.config
    const harness = signsInAs(
      target === 'orchestrator' ? this.talkedTo().harness : this.harnessShown(target),
    )
    const account =
      target === 'orchestrator'
        ? this.wire.state.talking === TADE
          ? orchestratorAccount(config)
          : (this.talkedTo().account ?? null)
        : (this.accountByTask.get(target) ?? null)
    const payers: Record<string, Payer> = {}
    for (const model of this.offeredModels()) {
      if (model.provider in payers) continue
      const payer = payerOf(model, payFactsOf(read, model.provider, harness, account))
      if (payer) payers[model.provider] = payer
    }
    return { payers }
  }

  inputs() {
    return {
      choices: this.choices(),
      models: this.wire.state.panel?.kind === 'model' ? this.offeredModels() : this.models(),
    }
  }

  actions(): Actions {
    return {
      // An agent there's model is chosen from what that machine runs, as its own menu's is.
      'model:': (target) => {
        const door = isThere(target) ? this.deps.there?.() : null
        return door ? door.fromTaskMenu(target, 'model') : this.openModels(target)
      },
      'thinking:': (task, from) => this.openThinking(task, from),
      'account:': (task, from) => this.openAccount(task, from),
    }
  }

  menus(): Menus {
    return {
      account: {
        title: () => 'Account',
        items: (subject) =>
          accountMenuItems(this.deps.accounts(), this.harnessShown(subject.task), subject.current),
        choose: (subject, item) => this.chooseAccount(subject.task, item),
      },
      thinking: {
        title: () => 'Thinking',
        items: (subject) => thinkingMenuItems(subject.current, this.levelsFor(subject.task)),
        choose: (subject, item) => this.chooseThinking(subject.task, item),
      },
    }
  }

  submits(): Submits {
    return { model: (panel, choice) => this.chooseModel(panel, choice ?? '') }
  }

  /**
   * How hard an agent thinks, chosen from the control beside it. The
   * orchestrator is not an agent: what it thinks at is its own setting, and
   * its control sits in the strip at the foot of the window.
   */
  private openThinking(task: string, from?: Pressed): void {
    const project = task.split('/')[0]
    const orchestrator = task === ORCHESTRATOR_TAB
    // A server's agent says nothing of how hard it thinks over `tade/1`.
    const current = orchestrator
      ? (this.talkedTo().thinking ?? null)
      : isThere(task)
        ? null
        : (this.wire.live?.vitals(task)?.thinking ??
          resolveRoute(this.wire.opts.config, project ? { project } : {}).thinking ??
          null)
    // At the control it belongs to: under it in the pane's header, over it in
    // the strip at the foot of the window.
    const menu = menuPanel({ kind: 'thinking', task, current }, 'Thinking', atControl(from))
    // The keyboard starts on the level it is at, among the levels offered.
    const index = Math.max(0, (this.levelsFor(task) ?? THINKING_LEVELS).indexOf(current ?? ''))
    this.wire.put({ ...this.wire.state, panel: { ...menu, index } })
    this.wire.draw()
  }

  /** How the orchestrator whose conversation is in front is run. */
  private talkedTo() {
    return orchestratorSettings(this.wire.opts.config, this.wire.state.talking)
  }

  /**
   * How hard this one can be told to think, as its own harness declares it.
   * The orchestrator answers for itself — it is a harness choice like any
   * other, and not every harness has every level. Nothing known yet offers
   * them all, as the window always did.
   */
  private levelsFor(task: string): readonly string[] | undefined {
    if (isThere(task)) return undefined
    return task === ORCHESTRATOR_TAB
      ? this.wire.opts.thinker?.offers?.levels
      : this.offersFor(task)?.levels
  }

  /**
   * Which account an agent runs as, asked of its harness first so the menu
   * marks the one it is on: under the header's account chip where that was
   * pressed, and near the top right from the agent's own menu.
   */
  async openAccount(task: string, from?: Pressed): Promise<void> {
    const known = await this.wire.opts.client.agentHarness(task).catch(() => null)
    await this.deps.loadAccounts()
    this.wire.put({
      ...this.wire.state,
      panel: menuPanel(
        { kind: 'account', task, current: known?.account ?? '' },
        'Account',
        atControl(from) ?? { row: 3, col: Math.max(0, this.deps.size().columns - 40) },
      ),
    })
    this.wire.draw()
  }

  /**
   * Models a setting can be set to, as choices grouped by provider, each
   * marked with the harness that runs it — so a list for one harness's model
   * setting never shows another harness's.
   */
  private choices(): Choice[] {
    return [...this.offered.values()].flatMap((offered) => {
      const account = this.apart(offered)
      return offered.models.map((model) => {
        const price = priceSaid(model)
        return {
          value: model.id,
          label: model.id.split('/').slice(1).join('/') || model.id,
          group: model.provider,
          harness: offered.harness,
          ...(account === undefined ? {} : { account }),
          ...(price ? { note: price } : {}),
        }
      })
    })
  }

  /** The account a list is of, where not the one the machine's new agents run as (`modelRowAccount`). */
  private apart(offered: HarnessModels): string | null | undefined {
    const { account, harness } = offered
    return account === accountFor(this.wire.opts.config, null, harness) ? undefined : account
  }

  /** What is wrong with the lists Settings offers from, each marked as its choices are. */
  private listTroubles(): NonNullable<NonNullable<Frame['panel']>['modelTroubles']> {
    return [...this.offered.values()].flatMap((offered) => {
      const account = this.apart(offered)
      return offered.trouble === undefined
        ? []
        : [
            {
              harness: offered.harness,
              said: offered.trouble,
              ...(account === undefined ? {} : { account }),
            },
          ]
    })
  }

  /** What one account of a harness offered the last time it was asked. */
  private lastSaid(harness: string, account: string | null): HarnessModels | undefined {
    return this.offered.get(`${harness}@${account ?? ''}`)
  }

  /** Keep what an account of a harness offers, under the one that answered, else the one asked. */
  private keep(offered: HarnessModels, asked: string | null): HarnessModels {
    const account = offered.account === undefined ? asked : offered.account
    const kept = { ...offered, account }
    this.offered.set(`${offered.harness}@${account ?? ''}`, kept)
    return kept
  }

  /** The account a picker's target runs as, as far as the window knows. */
  private accountOf(target: string): string | null {
    const { config } = this.wire.opts
    if (target === 'orchestrator')
      return this.wire.state.talking === TADE
        ? orchestratorAccount(config)
        : (this.talkedTo().account ?? null)
    return (
      this.accountByTask.get(target) ??
      (this.accountByTask.has(target) ? null : accountFor(config, null, this.harnessShown(target)))
    )
  }

  /**
   * Which provider a model is reached through: the one configured, or the one
   * the model's own id names, or — for a bare name like `claude-opus-5` — the
   * provider you have credentials for that offers it. The last is a reading of
   * the catalog, which is what the harness itself does with a bare name.
   */
  private providerOf(model: string | null, configured: string | null): string | null {
    if (configured) return configured
    if (!model) return null
    const exact = this.models().find((known) => known.id === model)
    if (exact) return exact.provider
    const named = model.includes('/') ? (model.split('/')[0] ?? null) : null
    if (named && this.deps.paidBy(named)) return named
    const offering = this.models().filter((known) => known.id.endsWith(`/${model}`))
    return (
      offering.find((known) => this.deps.paidBy(known.provider))?.provider ??
      offering[0]?.provider ??
      named
    )
  }

  /**
   * Every model any harness that has been asked offers. For reading a
   * provider off a name and for search — never for offering a choice, which
   * is always one harness's.
   */
  models(): readonly ModelChoice[] {
    return [...this.offered.values()].flatMap((offered) => [...offered.models])
  }

  /** What the open picker offers: the models of the harness it is for, and nothing else. */
  offeredModels(): readonly ModelChoice[] {
    return this.picker?.models ?? []
  }

  /**
   * Supported thinking levels per model id (`provider/id`), from the catalogs
   * already asked of the harnesses, so Settings limits each model's thinking
   * picker to what that model actually supports.
   */
  modelLevels(): Record<string, readonly ThinkingLevel[]> {
    const out: Record<string, readonly ThinkingLevel[]> = {}
    for (const offered of this.offered.values()) {
      for (const model of offered.models) {
        if (model.thinkingLevels) out[model.id] = model.thinkingLevels
      }
    }
    return out
  }

  /** What this agent's harness lets a person ask of it, or nothing when it is not known yet. */
  offersFor(task: string): AgentOffers | null {
    return this.offersByTask.get(task) ?? null
  }

  /**
   * Ask again what the harnesses in play run: the one new agents start in and
   * the one the orchestrator talks through, which are the two Settings offers
   * a model for. Only those — asking a harness costs what asking it costs,
   * and a catalog nobody is choosing from is one nobody needed.
   */
  async refreshModels(): Promise<void> {
    const config = this.wire.opts.config
    const { harness } = resolveRoute(config)
    const asks = new Map<string, () => Promise<HarnessModels>>()
    const ask = (id: string, account: string | null) =>
      asks.set(`${id}@${account ?? ''}`, () => this.learnModels(id, account))
    ask(harness, accountFor(config, null, harness))
    for (const id of orchestratorsOf(config)) {
      const { harness: its, account } = orchestratorSettings(config, id)
      ask(its, id === TADE ? orchestratorAccount(config) : (account ?? null))
    }
    // And each size's own account, whose models its row chooses among.
    for (const size of TASK_SIZES) {
      const own = sizeAccount(config, size, harness)
      if (own !== undefined) ask(harness, own)
    }
    // Side by side: asking one harness may take a while, and two of them one
    // after the other is that wait twice over.
    await Promise.all([...asks.values()].map((one) => one()))
  }

  /**
   * A model row's list opened for a harness nobody has asked yet — a default
   * under a route's `harnesses`, or a route of another harness — asks it then,
   * once, and draws what it says. `refreshModels` asks only the two harnesses
   * in play, because asking one is not free, and a catalog
   * nobody opens is one nobody needed. Never waited on: it is drawn.
   */
  private learnListed(path: string): void {
    const size = /^workers\.sizes\.(?:small|medium|large)\.model$/.exec(path)
    const row = /^workers\.routes\.([a-z0-9-]+)\.(?:harnesses\.([a-z0-9-]+)\.)?model$/.exec(path)
    if (!size && !row?.[1]) return
    const harness = size
      ? resolveRoute(this.wire.opts.config).harness
      : (row?.[2] ?? this.wire.opts.config.workers.routes[row?.[1] ?? '']?.harness ?? 'durable')
    const { config } = this.wire.opts
    const apart = modelRowAccount(config, path)
    const account = apart === undefined ? accountFor(config, null, harness) : apart
    const key = `${harness}@${account ?? ''}`
    if (this.offered.has(key) || this.listing.has(key)) return
    this.listing.add(key)
    void this.learnModels(harness, account).then(() => {
      this.listing.delete(key)
      this.wire.draw()
    })
  }

  /**
   * What one harness runs, asked of it and written down. What comes back is
   * kept under the harness that answered, so the next question about that
   * harness is answered without asking again — and a harness that could not
   * be asked keeps whatever it last said rather than emptying.
   */
  private async learnModels(harness: string, account: string | null): Promise<HarnessModels> {
    const ask =
      this.wire.opts.models ??
      ((id: string, on?: string | null) => this.wire.opts.client.harnessModels(id, on))
    const asked = await ask(harness, account).catch(() => null)
    const offered = asked ??
      this.lastSaid(harness, account) ?? {
        harness,
        models: [],
        why: 'could not be asked which models it runs',
      }
    return this.keep(offered, account)
  }

  /** How hard an agent thinks from its next turn: that agent's, and nobody else's. */
  async chooseThinking(task: string, level: string): Promise<void> {
    if (task === ORCHESTRATOR_TAB) return this.deps.chooseThinkerThinking(level)
    const door = isThere(task) ? this.deps.there?.() : null
    if (door) return door.pressThere(task, 'worker/thinking', { level })
    try {
      const chosen = await this.wire.opts.client.setAgentThinking(task, level)
      notify(this.wire, `${task} thinks at ${chosen.level} from its next turn${ALONE}`)
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  /**
   * The sign-in a task's agent runs as, as its header says it: the account's
   * name, or its harness's own sign-in by the name somebody gave it, and the
   * fullest window of that plan. Nothing until its harness has said which account it is on.
   */
  accountShown(task: string): Frame['account'] {
    if (isThere(task) || !this.accountByTask.has(task)) return null
    const harness = this.harnessShown(task)
    const signIn = signsInAs(harness)
    const name = this.accountByTask.get(task) ?? null
    const row = this.deps.accounts().find((one) => one.harness === signIn && one.name === name)
    return {
      ...accountChip(
        signIn,
        name,
        row?.ownName ?? null,
        this.wire.opts.client.planUsage(),
        this.wire.now(),
      ),
      movable: this.offersByTask.get(task)?.accounts ?? false,
    }
  }

  /** The harness a task's agent is shown as running in: its own, else its route's. */
  harnessShown(task: string): string {
    return (
      this.offersByTask.get(task)?.harness ??
      resolveRoute(this.wire.opts.config, { project: task.split('/')[0] ?? '' }).harness
    )
  }

  /**
   * Learn what each task's harness offers, in the background: which harness
   * it is in and what it can be asked. Redrawn only when something changed.
   */
  async learnHarnesses(tasks: readonly TaskSnapshot[]): Promise<void> {
    let changed = false
    for (const task of tasks) {
      if (await this.learnHarness(task.task)) changed = true
    }
    if (changed) this.wire.draw()
  }

  /**
   * A task's harness is its task file's word, else its project's route in the
   * config, so it is asked again only when one of those has moved: the file's
   * marks, or a config that is not the one it was learned under — every config
   * written is a new one. It was two YAML files read and parsed for every task
   * on every two-second beat, to learn what was already known. The marks are
   * read before the ask, so an edit that lands during it is asked about again.
   */
  private async learnHarness(task: string): Promise<boolean> {
    const worktree = this.wire.live?.worktreeOf(task)
    if (!worktree) return false
    const config = this.wire.opts.config
    const from = `${worktree}\0${await markOf(taskFilePath(this.wire.opts.home, task))}`
    const learned = this.learnedFrom.get(task)
    if (learned?.from === from && learned.config === config) return false
    const known = await this.wire.opts.client.agentHarness(task).catch(() => null)
    if (!known) return false
    this.learnedFrom.set(task, { from, config })
    const was = this.offersByTask.get(task)
    const now = agentOffers(known.harness, known.capabilities)
    const account = known.account ?? null
    const moved = this.accountByTask.get(task) !== account || !this.accountByTask.has(task)
    this.accountByTask.set(task, account)
    if (!moved && was && JSON.stringify(was) === JSON.stringify(now)) return false
    this.offersByTask.set(task, now)
    return true
  }

  /**
   * Run an agent as another account of its harness, its conversation carried
   * along, starting it again there if it is running.
   */
  async chooseAccount(task: string, account: string): Promise<void> {
    const worktree = this.wire.live?.worktreeOf(task)
    if (!worktree) {
      notify(this.wire, `I cannot find where ${task} works`)
      this.wire.draw()
      return
    }
    try {
      const done = await this.wire.opts.client.setAgentAccount({
        task,
        worktree,
        account: account || null,
      })
      const harness = this.harnessShown(task)
      const own = this.deps
        .accounts()
        .find((one) => one.harness === harness && one.name === null)?.ownName
      const as = done.account ?? own ?? 'its own sign-in'
      notify(
        this.wire,
        `${task} runs as ${as}${done.carried ? ', its conversation with it' : ''}${done.restarted ? ', started again there' : ' from its next start'}`,
      )
    } catch (err) {
      notify(this.wire, why(err))
    }
    // Asked again on the next beat, so the header says the account it moved to.
    this.learnedFrom.delete(task)
    await this.deps.loadAccounts()
    this.wire.draw()
  }

  /**
   * What a picker may offer: the models of the one harness it is choosing for,
   * asked of that harness — the orchestrator's own, or the agent's, on the
   * account it runs as.
   *
   * There is no everybody's list behind this and there must not be: a model
   * of another harness is no model at all here, and offering one is offering
   * a choice that fails at the next launch. Where the harness itself cannot
   * be reached, its own words come back instead, from the harness the agent
   * is in either way.
   */
  private async modelsFor(target: string): Promise<HarnessModels> {
    if (target === 'orchestrator') {
      const asked = await this.wire.opts
        .orchestratorModels?.(this.wire.state.talking)
        .catch(() => null)
      if (asked) return this.keep(asked, this.accountOf(target))
      return this.learnModels(this.talkedTo().harness, this.accountOf(target))
    }
    const worktree = this.wire.live?.worktreeOf(target)
    const asked = worktree
      ? await this.wire.opts.client.agentModels(target).catch(() => null)
      : null
    // A project's links are over several accounts, and are nobody's own list to keep.
    if (asked) return asked.linked ? asked : this.keep(asked, this.accountOf(target))
    if (this.linked(target))
      return {
        harness: this.harnessShown(target),
        models: [],
        linked: true,
        why: 'could not be asked which models its project links',
      }
    // Nowhere to ask about this agent in particular: its harness is known all
    // the same, and what that harness runs is the same answer.
    return this.learnModels(this.harnessShown(target), this.accountOf(target))
  }

  /**
   * Choose a model for the orchestrator, or for one agent's session.
   *
   * Opened at once, on what its harness said the last time it was asked, and
   * saying that it is being asked again: asking takes time, and
   * a picker that appears a second after the click is a click that seemed to
   * miss. The answer replaces the list, the keyboard staying on its model.
   */
  async openModels(target: string): Promise<void> {
    const harness = target === 'orchestrator' ? this.talkedTo().harness : this.harnessShown(target)
    const shown = {
      harness,
      // Its project's links alone, which are read as it opens: never the whole of an account's list.
      models: this.linked(target)
        ? []
        : (this.lastSaid(harness, this.accountOf(target))?.models ?? []),
      why: null,
      asking: true,
    }
    this.picker = shown
    const opened = { ...modelPanel(target), index: this.inUse(target, shown.models) }
    this.wire.put({ ...this.wire.state, panel: opened })
    this.wire.draw()
    const offered = await this.modelsFor(target)
    // Closed, or opened again, while it was asked: what it said is kept all the
    // same (`modelsFor`), and nothing on screen is about it any more.
    const panel = this.wire.state.panel
    if (this.picker !== shown || panel?.kind !== 'model' || panel.for !== target) return
    this.picker = offered
    const on = modelChoices(shown.models, panel.query)[panel.index]?.id
    const at = on ? modelChoices(offered.models, panel.query).findIndex((one) => one.id === on) : -1
    const index = at >= 0 ? at : panel.query ? 0 : this.inUse(target, offered.models)
    this.wire.put({ ...this.wire.state, panel: { ...panel, index } })
    this.wire.draw()
  }

  /** Whether a picker's target is an agent of a project whose links say what it may run on. */
  private linked(target: string): boolean {
    return target !== 'orchestrator' && hasLinks(this.wire.opts.config, target.split('/')[0] ?? '')
  }

  /** Where the model in use is in a list: so enter is a no-op and ↑↓ is "the one next to it". */
  private inUse(target: string, models: readonly ModelChoice[]): number {
    const current =
      target === 'orchestrator'
        ? this.deps.thinkerModel()
        : (this.wire.live?.vitals(target)?.model ?? null)
    if (!current) return 0
    return Math.max(
      0,
      models.findIndex(
        (one) => one.link?.here !== false && (one.id === current || one.id.endsWith(`/${current}`)),
      ),
    )
  }

  /**
   * Switch to a model. An agent switches its own session there and then, and
   * nothing else moves: new agents keep the project's default. The
   * orchestrator's is written to the config — so it stays — and it is started
   * again on it, carrying on the same conversation.
   */
  async chooseModel(panel: ModelPanel, id: string): Promise<void> {
    try {
      if (panel.for === 'orchestrator') {
        // The same split the Settings page writes by, because there is one
        // way a model is stored: a bare name used to put itself in `provider`
        // and leave `model` empty here, which is a route that starts on
        // nothing and a provider nobody can pay.
        const chosen = modelChosen(id)
        const whose = this.wire.state.talking
        writeRecorded(this.wire, orchestratorAt(whose, 'provider'), chosen.provider)
        writeRecorded(this.wire, orchestratorAt(whose, 'model'), chosen.model)
        const config = await reloaded(this.wire)
        if (config) this.deps.useConfig(config)
        this.wire.put({ ...this.wire.state, panel: null })
        notify(this.wire, `the orchestrator is moving to ${chosen.model ?? id}`)
        this.wire.draw()
        await this.wire.opts.restartThinker?.(whose)
      } else {
        const chosen = await this.wire.opts.client.setAgentModel(panel.for, id)
        this.wire.put(
          notice(
            { ...this.wire.state, panel: null },
            `${panel.for} is switching to ${chosen.id}${ALONE}`,
            this.wire.now(),
          ),
        )
      }
    } catch (err) {
      this.wire.put({ ...this.wire.state, panel: { ...panel, busy: false, error: why(err) } })
    }
    this.wire.draw()
  }
}
