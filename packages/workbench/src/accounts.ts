import {
  type AccountKind,
  type AccountModels,
  type AccountsTold,
  accountDir,
  type Config,
  carriesSaid,
  companyOfAccount,
  groupTitle,
  type InstallCommand,
  type InstallersHere,
  installWith,
  onOwnSignIn,
  orchestratorAccount,
  ownSignInLabel,
  ownSignInOn,
  type PlanChoice,
  type PlanSaid,
  type PlanSource,
  type PlanWindow,
  planStandings,
  providerOf,
  secretCommand,
  seesEveryProject,
  signInUse,
  signsInAs,
  type TadeEvent,
  windowLabel,
} from '@tade/core'
import {
  type AccountStatus,
  type HarnessAccount,
  identityOf,
  type PlanLimits,
  type WorkerAdapter,
} from '@tade/harnesses-core'
import { accountKey, HARNESS_ADAPTERS } from './harnesses.ts'
import { harnessProgram, installersHere, programHere } from './installers.ts'

export { identityOf }

// The accounts agents can run as: each harness's own sign-in, and the ones a
// person added beside it. Read by the window and by `tade accounts`, which
// must answer while a window is open — so none of this needs the workbench.

/** One account a harness's agents can run as, as the Accounts page shows it. */
export interface AccountView {
  harness: string
  /** Null for the harness's own sign-in. */
  name: string | null
  /**
   * What the harness's own sign-in is called (`workers.default_names`), on its
   * row and null on every other or where nobody named it: a label it is shown
   * and chosen by, never a folder.
   */
  ownName: string | null
  kind: AccountKind
  /** Whose account it is, as the harness names the provider (`providerOf`): `anthropic` where it says none. */
  whose: string
  /** Where a custom endpoint is, as the config says it; null for every other account. */
  endpoint: string | null
  /** What a custom endpoint runs where nothing names one; null where it has one alone, and for every other account. */
  model: string | null
  /** Whether the person marked it as allowed to see every project. */
  everyProject: boolean
  /** The company it is, by its title; null where it is none's. */
  company: string | null
  /** Which projects it may carry, in words worked out from the rules (`carriesSaid`). */
  carries: string
  /** The person's own folder it is, as they wrote it; null for one Tade made and for the own sign-in. */
  folder: string | null
  /** Whether this harness can have accounts beside its own. */
  canAdd: boolean
  /** Why not, in its words, when it cannot. */
  why: string | null
  status: AccountStatus
  limits: PlanLimits | null
  /** The models it last said it has; absent where its harness keeps no list per account. */
  models?: AccountModels
  /** Agents running as it now. */
  agents: number
  /** The one this harness's new agents run as, in every project that does not say otherwise. */
  forNewAgents: boolean
  /** The projects whose own answer it is (`accountFor`), by name. */
  projects: string[]
  /**
   * Whether the orchestrator runs as it (`orchestratorAccount`): null where
   * the orchestrator talks through another harness, so none of its sign-ins
   * is one it could move to.
   */
  forOrchestrator: boolean | null
  /** Whether it has a sign-in of its own to run. */
  canSignIn: boolean
  /**
   * The provider this harness's own sign-in pays for, as the harness declares
   * it (`WorkerAdapter.provider`). Null where a harness reaches many and names
   * none, which is Pi Durable: its providers are its own `auth.json`'s to say,
   * one per model.
   *
   * Here because being signed in to a harness *is* having a credential for
   * the provider it talks to, and the window had no way to know that: it read
   * one harness's credentials and drew everything else as "not signed in",
   * so an orchestrator on a live Claude subscription said it had no account.
   */
  provider: string | null
  /**
   * What would put its harness on this machine, where its program is not
   * here — on the harness's own row, and null everywhere else. The line setup
   * offers, out of the harness's own declaration and this machine's
   * installers, so "Claude Code is not installed" comes with what to run, and
   * says plainly where nothing here can.
   */
  install: InstallCommand | null
}

/**
 * A harness's windows as the ones a plan is drawn with, each labelled by how
 * long it is (`windowLabel`), in the order the harness gave them.
 *
 * The one place a window's length becomes a word somebody reads, so nothing
 * downstream has to know any harness. They were labelled by slot — `5h` for
 * the short one whatever it covered — and a Codex plan with one window of
 * thirty days read `5h` everywhere a plan is drawn.
 */
export function planWindows(limits: {
  windows: readonly { minutes: number; used: number; resetsAt: number }[]
}): PlanWindow[] {
  return limits.windows.map((one) => ({
    label: windowLabel(one.minutes),
    used: one.used,
    resetsAt: one.resetsAt,
  }))
}

/**
 * Every sign-in agents could run as: each harness's own, and the accounts a
 * person added beside it, in the order the harnesses are registered.
 *
 * One list, read by the Accounts page and by what each of them says about its
 * plan, so neither can know about a sign-in the other does not.
 */
export function signIns(config: Config): { harness: string; name: string | null }[] {
  const out: { harness: string; name: string | null }[] = []
  for (const harness of Object.keys(HARNESS_ADAPTERS)) {
    // One that runs on another harness's sign-ins has none of its own to list (`signsInAs`).
    if (signsInAs(harness) !== harness) continue
    // Turned off, it is no account: not listed, its plan not read, nothing swapped onto it.
    if (ownSignInOn(config)) out.push({ harness, name: null })
    for (const [name, account] of Object.entries(config.accounts)) {
      if (account.harness === harness) out.push({ harness, name })
    }
  }
  return out
}

/**
 * How much of each sign-in's plan is used, as its harness last said, beside
 * what that harness is able to say at all.
 *
 * **Every** sign-in there is, not only the ones something has already run as.
 * An account nobody has used yet used to be absent, on the argument that
 * absence said the same thing as "has said nothing" — and for a bar drawing one
 * account it did. It stops being true the moment somebody asks what else there
 * is when a plan is nearly gone: an account that exists and has said nothing is
 * somewhere to go, and an absent row is one nobody can suggest.
 *
 * Never asks anybody anything: a harness that is told its own limits keeps the
 * last answer it was given, and this reads it. Anything reaching out here would
 * be a network call on the window's beat, which is the thing that must not
 * happen. Making an adapter is the whole of what this costs, it happens once
 * per sign-in, and it is the very adapter that would answer that account's runs.
 *
 * "None used" and "cannot know" are different answers, only one of them is good
 * news, and which it is is `planStandings`' to decide from the harness's own
 * declaration rather than from an empty figure.
 */
export function planSources(
  config: Config,
  opts: {
    adapterFor: (harness: string, name: string | null) => WorkerAdapter
    only?: PlanChoice | undefined
    /** Whose subscription each sign-in is, as it last said (`identityOf`), where it has been asked. */
    identity?: (harness: string, name: string | null) => string | null
    /**
     * The last reading of each sign-in's plan the journal holds
     * (`plansSaidFrom`), for when its harness holds nothing as new: between
     * conversations and after a restart, which is when a harness that hears
     * its plan only while working (`while-working`) has nothing at all.
     */
    remembered?: (harness: string, name: string | null) => PlanSaid | null
    /**
     * The adapters already made for a harness that runs on this sign-in
     * without being its own (`borrowersOf`) — Pi Durable on a Claude Code
     * account — whose live reading is this sign-in's plan too. Only ones
     * already made: making one here would start a harness on the window's beat.
     */
    borrowing?: (harness: string, name: string | null) => readonly WorkerAdapter[]
    /**
     * What kind of sign-in each one said it is when it was last asked
     * (`signInKindOf`): read only for the own sign-in, which has no `kind` in
     * the config to go by.
     */
    kind?: (harness: string, name: string | null) => SignInKind | null
  },
): PlanSource[] {
  const all = signIns(config)
  const only = opts.only
  const chosen = only
    ? all.filter(({ harness, name }) => harness === only.harness && name === only.account)
    : all
  return chosen.map(({ harness, name }) => {
    const adapter = opts.adapterFor(harness, name)
    const can = adapter.capabilities.spend.limits
    const said =
      can === 'none'
        ? null
        : newestSaid(
            [adapter, ...(opts.borrowing?.(harness, name) ?? [])],
            opts.remembered?.(harness, name),
          )
    const ownName = name === null ? ownSignInLabel(config, harness) : null
    const identity = opts.identity?.(harness, name) ?? null
    return {
      harness,
      account: name,
      ...(identity ? { identity } : {}),
      ...(ownName ? { ownName } : {}),
      can,
      pays: paysFor(config, name, adapter, said, opts.kind?.(harness, name) ?? null),
      why: adapter.capabilities.why.limits ?? null,
      said,
      uses: signInUse(config, harness, name),
    }
  })
}

/**
 * The harnesses that run on this harness's sign-ins rather than their own
 * (`signsInAs`): Pi Durable on Claude Code's.
 */
export function borrowersOf(harness: string): string[] {
  return Object.keys(HARNESS_ADAPTERS).filter(
    (one) => one !== harness && signsInAs(one) === harness,
  )
}

/**
 * What a sign-in last said about its plan: the newest reading any adapter
 * running on it holds — its harness's own first, so a tie is that one's —
 * unless the journal remembers a newer one. A tie with the journal is the
 * harness's: the same reading, and one it still holds is not one that had to
 * be remembered.
 *
 * A borrowing harness's reading is read live, as its own is: the journal's
 * `plan_said` is read back only as the window opens (`rememberPlans`), so a
 * durable agent's plan was otherwise on the bar only after a restart.
 */
function newestSaid(
  adapters: readonly WorkerAdapter[],
  remembered: PlanSaid | null | undefined,
): PlanSaid | null {
  let held: PlanLimits | null = null
  for (const adapter of adapters) {
    const one = adapter.limits()
    if (one && (!held || one.at > held.at)) held = one
  }
  if (remembered && (!held || remembered.at > held.at)) return remembered
  return held ? { at: held.at, windows: planWindows(held) } : null
}

/**
 * Every sign-in's plan, after asking each one that can be asked without running
 * anything (`anytime`) and has nothing true to say yet, or only what the journal
 * remembers — all at once, each
 * within `timeoutMs` — or only `only`, where a start names the one it would
 * spend.
 *
 * The one place a plan is asked rather than read, and only when somebody is
 * about to decide on it: before an unknown plan lets a start through to find
 * out (`planTooTight`), which reads only the sign-in that start would spend, so
 * asking any other would be a wait that changes nothing. A sign-in that could
 * not answer says what it said before, which is nothing — asking never makes a
 * figure up.
 */
export async function askPlans(
  config: Config,
  opts: Parameters<typeof planSources>[1],
  timeoutMs: number,
  only?: PlanChoice,
): Promise<PlanSource[]> {
  const before = planSources(config, opts)
  const standings = planStandings(before, Date.now())
  await Promise.all(
    before.map(async (source, at) => {
      if (source.can !== 'anytime' || source.pays !== 'plan') return
      if (only && (source.harness !== only.harness || source.account !== only.account)) return
      // A remembered reading is worth asking past: this harness can say now.
      const standing = standings[at]
      if (standing?.cannotTell === null && !standing.remembered) return
      // Never throws, by the port's word; what it could not hear it has said.
      await opts.adapterFor(source.harness, source.account).askLimits(timeoutMs)
    }),
  )
  return planSources(config, opts)
}

/**
 * What pays for a sign-in's turns, which is what says whether it has a window
 * to be used up at all.
 *
 * An added account answers with the kind a person wrote down for it: an API key
 * is money per token, whatever its harness can say about prices — never read
 * off `spend.usd`, since a harness that declares it prices nothing on any
 * account says nothing about who is billed.
 *
 * A harness's own sign-in has only its own declaration to go on, and that is
 * the right answer there: `none` is a harness that cannot be charged per turn,
 * which is a plan, and pi pricing every turn is not one. So is one that can be
 * asked about its plan whenever (`limits: 'anytime'`): a router whose sign-in
 * reaches plans and keys alike prices the turns a key pays for and
 * says turn by turn which a plan paid for, so its money is no answer here, and
 * what it can be asked is a plan's window or nothing.
 *
 * But a harness's declaration is about the harness, and the own sign-in is one
 * sign-in of it. Pi Durable prices the turns a key pays for, and its own
 * sign-in is still a Claude Code sign-in that is, as often as not, a
 * subscription — read as `per-token`, it was never somewhere a swap could go
 * (2026-12-29: `@personal` at 91% of its week moved nothing, because the own
 * sign-in, a fresh Max plan, was filtered out of `swapsDue`'s candidates). So
 * the own sign-in is judged as an added account is, by what it is: what it
 * said it is when it was last asked (`signInKindOf`), and failing that a plan
 * window it reported — only a subscription has one to report. The harness's
 * declaration is the answer only where the sign-in itself has said nothing.
 */
function paysFor(
  config: Config,
  name: string | null,
  adapter: WorkerAdapter,
  said: PlanSaid | null,
  kind: SignInKind | null,
): 'plan' | 'per-token' {
  if (name) return config.accounts[name]?.kind === 'subscription' ? 'plan' : 'per-token'
  if (kind === 'api-key') return 'per-token'
  if (kind === 'subscription') return 'plan'
  if (said && said.windows.length > 0) return 'plan'
  const { usd, limits } = adapter.capabilities.spend
  return usd === 'none' || limits === 'anytime' ? 'plan' : 'per-token'
}

/** What a sign-in said it is: a subscription, or one paid for with an API key. */
export type SignInKind = 'subscription' | 'api-key'

/**
 * What kind of sign-in a harness's answer about it says it is, or null where
 * it does not say: signed in with a plan named is a subscription, signed in by
 * an API key is money per token. Signed out says nothing about either.
 */
export function signInKindOf(status: AccountStatus): SignInKind | null {
  if (!status.signedIn) return null
  if (status.method === 'api-key' || status.method === 'api_key') return 'api-key'
  if (status.plan !== null && status.plan.trim() !== '') return 'subscription'
  return null
}

/**
 * Whether a task's agent was ever told anything in this harness, off the
 * journal's `run_started` and `turn_started`, oldest first: what makes a
 * conversation that cannot be found one that has gone, or never got as far as
 * being written, rather than one an agent opened with nothing to say has yet to
 * have. A turn is the harness's whose run came before it, since a conversation
 * does not move between harnesses.
 */
export function wasTold(events: readonly TadeEvent[], harness: string): boolean {
  let on: unknown = null
  for (const event of events) {
    if (event.type === 'run_started') on = event.detail.adapter
    if (on !== harness) continue
    if (event.type === 'turn_started' || event.detail.told === true) return true
  }
  return false
}

/**
 * Whether a task's agent was ever told anything, in any harness: a start that
 * carried a prompt, or a turn. `run_started` and `turn_started` events.
 */
export function toldAnything(events: readonly TadeEvent[]): boolean {
  return events.some((event) => event.type === 'turn_started' || event.detail.told === true)
}

/** What opening an agent says when its harness keeps no conversation for it on any sign-in. */
export function noConversationSays(task: string, harness: string): string {
  return `${task}'s agent was told what to do, and ${harness} keeps no record of its conversation on any account here, so there is nothing to open: nothing was started. Starting it with a prompt begins a new conversation, which will not remember the old one.`
}

/** What opening an agent says when its conversation could not come to the account it runs as. */
export function carryRefused(
  task: string,
  from: string | undefined,
  to: string | undefined,
): string {
  return `${task}'s conversation is on ${from ?? 'the own sign-in'} and could not be carried to ${to ?? 'the own sign-in'}, so nothing was started`
}

/**
 * An account as its harness is given it: its folder — the person's, or one under Tade's home — and
 * for one paid for with an API key, the command that reads that key from
 * where Tade keeps it — never the key.
 */
export function harnessAccount(
  config: { accounts: AccountsTold },
  home: string,
  name: string,
): HarnessAccount {
  const account = config.accounts[name]
  if (!account) throw new Error(`no account called ${name}`)
  return {
    name,
    dir: accountDir(home, name, account),
    ...(account.folder ? { theirs: true as const } : {}),
    kind: account.kind,
    ...(account.kind === 'api-key' ? { key: secretCommand(home, accountKey(name)) } : {}),
    ...(account.kind === 'endpoint' ? { home } : {}),
  }
}

/** An API-key account while the own sign-in, which its agents run on, is off. */
const RUNS_ON_OWN: AccountStatus = {
  signedIn: false,
  who: null,
  plan: null,
  method: 'api-key',
  problem: 'its key runs on your own sign-in, which is turned off',
}

/**
 * Every account there is, as each harness says it stands: who it is signed in
 * as — asked now — how much of its plan is used, and how many agents run as
 * it. Never throws: a harness that cannot answer says so in `status.problem`.
 */
export async function listAccounts(
  config: Config,
  opts: {
    adapterFor: (harness: string, name: string | null) => WorkerAdapter
    agentsOn?: (adapter: WorkerAdapter) => number
    /** Where each harness's program is looked for: this process's unless a test says. */
    env?: NodeJS.ProcessEnv
    /** What this machine installs with: looked at here unless a test says. */
    machine?: InstallersHere
  },
): Promise<AccountView[]> {
  const env = opts.env ?? process.env
  const machine = opts.machine ?? installersHere(env)
  const views: AccountView[] = []
  for (const { harness, name } of signIns(config)) {
    const uses = signInUse(config, harness, name)
    const adapter = opts.adapterFor(harness, name)
    const off = !ownSignInOn(config) && onOwnSignIn(config, name)
    const status: AccountStatus = off
      ? RUNS_ON_OWN
      : await adapter.account().catch((err: unknown) => ({
          signedIn: false,
          who: null,
          plan: null,
          method: null,
          problem: (err as Error).message,
        }))
    // A PATH lookup, and only on the harness's first row: every other account
    // is the same program, said once.
    const first = !views.some((one) => one.harness === harness)
    const program = first ? harnessProgram(adapter, harness) : undefined
    const models = adapter.modelList?.() ?? null
    views.push({
      harness,
      name,
      ownName: name === null ? ownSignInLabel(config, harness) : null,
      kind: name ? (config.accounts[name]?.kind ?? 'subscription') : 'subscription',
      whose: providerOf(name ? (config.accounts[name] ?? {}) : {}),
      endpoint: (name ? config.accounts[name]?.endpoint : undefined) ?? null,
      model: (name ? config.accounts[name]?.model : undefined) ?? null,
      everyProject: seesEveryProject(config, name),
      company: companyTitle(config, name),
      carries: carriesSaid(config, name),
      folder: (name ? config.accounts[name]?.folder : undefined) ?? null,
      canAdd: adapter.capabilities.accounts,
      why: adapter.capabilities.accounts ? null : (adapter.capabilities.why.accounts ?? null),
      status,
      limits: adapter.limits(),
      ...(models ? { models } : {}),
      agents: opts.agentsOn?.(adapter) ?? 0,
      forNewAgents: uses.newAgents,
      projects: uses.projects,
      forOrchestrator:
        config.orchestrator.harness === harness ? orchestratorAccount(config) === name : null,
      canSignIn: adapter.signIn() !== null,
      provider: adapter.provider,
      install: program && !programHere(program, env) ? installWith(program.install, machine) : null,
    })
  }
  return views
}

/** How soon a list whose last ask failed is asked again because somebody looked. */
const LOOKED_MS = 60_000

/** Whether a signed-in account's list is another person's, or failed a while ago: asked again as somebody looks. */
export function signInMoved(view: AccountView, now: number): boolean {
  const list = view.models
  if (!list) return false
  const who = identityOf(view.harness, view.status)
  if (list.triedAt === null || (who !== null && who !== list.who)) return true
  return list.problem !== null && now - list.triedAt >= LOOKED_MS
}

/** The company an account is, by its title; null where it is none's. */
function companyTitle(config: Config, name: string | null): string | null {
  const company = companyOfAccount(config, name)
  return company === null ? null : groupTitle(config, company)
}
