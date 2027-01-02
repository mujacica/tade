import {
  accountSaid,
  type Config,
  carriedOn,
  duration,
  folderTrouble,
  isLine,
  type LinkRow,
  linkCommand,
  linkRows,
  modelLinked,
  nameCovers,
  onOwnSignIn,
  ownSignInOn,
  type PlanStanding,
  rowModel,
  rowNotTheirs,
  rowSaid,
  rowsTaken,
  sendRefused,
  TASK_SIZES,
  type Taken,
  type TaskSize,
  type ThinkingLevel,
  UNSIZED,
  whenCommand,
  workSaid,
  workWord,
} from '@tade/core'
import {
  type AccountStatus,
  type HarnessModel,
  type HarnessModels,
  identityOf,
  modelsOffered,
  type WorkerAdapter,
  type WorkerModel,
} from '@tade/harnesses-core'

// Which of a project's links a new agent starts on (`core/src/link-rows.ts`),
// and what a list of its models offers.
//
// **In order, for the size of the work, and each only when it says** (`when`):
// the first row that takes the work now and can run it. One that does not is
// passed over with why, and where none does nothing starts and every row says
// why. Never another account or model in their place, and never a row further
// down because one above it could not run: only a full plan hands work on, and
// only to a row that says so.
//
// **A model or an account somebody named reaches every row that covers it**,
// those for the size of the work first: naming one is the choice a size stands
// in for. Never a row that is not there. A model alone chooses the first row
// that has it, and the rest still say when they take over.
//
// Whether a row can run is asked of the harness and of what the plans last
// said. A plan nobody has read is not a full one. What else can stop a row — a
// cap of its own, a balance that ran out — is another line in `whyNot`.

const HARNESS = 'durable'

/** What choosing needs of the workbench. */
export interface RowHost {
  readonly config: Config
  readonly home: string
  now(): number
  adapter(account: string | null): WorkerAdapter
  /** Every sign-in's plan as it stands now. */
  standings(): readonly PlanStanding[]
  /** What the project's route runs, for a row that names no model. */
  onRoute(adapter: WorkerAdapter): Promise<{ model?: WorkerModel; thinking?: ThinkingLevel }>
}

export interface RowAsk {
  project: string
  size?: TaskSize | undefined
  /** An account somebody named: null for the own sign-in. */
  account?: string | null | undefined
  /** A model somebody named. */
  model?: WorkerModel | undefined
}

/** The row a start takes, and what it passed over to get there. */
export interface RowPicked {
  row: LinkRow
  model?: WorkerModel
  thinking?: ThinkingLevel
  /** The rows before it that could not run, each with why. */
  skipped: readonly string[]
}

/**
 * No linked row can run this now, so nothing was started. Not a failed start:
 * queued work waits, and is tried again (`Workbench.linkWait`).
 */
export class NoLinkRuns extends Error {
  /** The same trouble reads the same here, whatever its clocks and figures say now. */
  readonly key: string
  /** When the first full plan has room again, in ms; null where none says. */
  readonly roomAt: number | null
  constructor(said: string, roomAt: number | null = null) {
    super(said)
    this.name = 'NoLinkRuns'
    this.roomAt = roomAt
    this.key = said.replace(/\d+%|\b\d+[smhd]\b/g, '#').replace(/#(?: #)+/g, '#')
  }
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Whether a model somebody named is one a row covers, by any of its spellings. */
function covers(row: LinkRow, names: readonly string[]): boolean {
  const { model } = row
  return (
    model === undefined ||
    names.some((name) => nameCovers(model, name) || (isLine(name) && nameCovers(name, model)))
  )
}

export async function pickRow(on: RowHost, ask: RowAsk): Promise<RowPicked> {
  const { config } = on
  const { project } = ask
  const size = ask.size ?? UNSIZED
  const signedIn = new Map<string | null, Promise<AccountStatus>>()
  const forSize = linkRows(config, project, size)
  const rows =
    ask.model === undefined && ask.account === undefined
      ? forSize
      : [...forSize, ...linkRows(config, project).filter((row) => !row.for.includes(size))]
  const skipped: string[] = []
  const onlyAsked: string[] = []
  const resets: number[] = []
  const ready: { row: LinkRow; model?: WorkerModel; thinking?: ThinkingLevel; used: number }[] = []
  const evenly = config.projects[project]?.share === 'evenly'
  const taken = new Map(
    TASK_SIZES.flatMap((one) =>
      rowsTaken(config, project, one).map(({ row, when }) => [`${one} ${row.at}`, when] as const),
    ),
  )
  // Whether everything so far that takes work by itself was passed over for a full plan alone.
  let allFull = true
  let before = 0

  for (const row of rows) {
    if (ask.account !== undefined && row.account !== ask.account) continue
    const [first] = ready
    // Shared evenly among the rows with the first one's model, and no others.
    if (first && row.model !== first.row.model) continue
    const adapter = on.adapter(row.account)
    // Every name it goes by: as it was said, and as this account has it.
    const wanted = ask.model ? await adapter.settleModel?.(ask.model) : undefined
    const names = ask.model
      ? [ask.model.id, ...(wanted?.ok && wanted.model ? [wanted.model.id] : [])]
      : []
    if (ask.model && !covers(row, names)) continue
    const when =
      taken.get(`${row.for.includes(size) ? size : (row.for[0] ?? size)} ${row.at}`) ?? 'unsaid'
    const not = notNow(row, when)
    if (not !== null) {
      // One nobody asked for is not news, unless nothing else could run.
      if (when === 'asked') onlyAsked.push(`${rowSaid(config, row, ask.model?.id)}: ${not}`)
      else skipped.push(`${rowSaid(config, row, ask.model?.id)}: ${not}`)
      continue
    }
    const trouble = await whyNot(row, adapter)
    before += 1
    if (trouble.why !== null) {
      allFull &&= trouble.full === true
      skipped.push(`${rowSaid(config, row, ask.model?.id)}: ${trouble.why}`)
      continue
    }
    ready.push({ row, used: trouble.used, ...trouble.runs })
    if (!evenly) break
  }
  const [picked] = ready.sort((a, b) => a.used - b.used || a.row.at - b.row.at)
  if (!picked)
    throw new NoLinkRuns(
      noneSaid(config, ask, size, [...skipped, ...onlyAsked]),
      resets.length > 0 ? Math.min(...resets) : null,
    )
  const { used: _used, ...runs } = picked
  return { ...runs, skipped }

  /** Why a row does not take this work now, by when it says it does; null where it does. */
  function notNow(row: LinkRow, when: Taken): string | null {
    // Named, by its account or as the first with the model somebody named: that is the asking.
    if (ask.account !== undefined || (ask.model !== undefined && before === 0)) return null
    if (when === 'always') return null
    if (when === 'asked') return 'only when somebody asks for it by name'
    if (when === 'unsaid')
      return `its link does not say when it takes work: \`${whenCommand(project, row.at)}\` has it take over when the plans before it are full`
    return allFull
      ? null
      : 'only when the plans of the links before it are full, and that is not why they cannot run'
  }

  /** Why a row cannot run now, or what it runs and how full its plan is. */
  async function whyNot(
    row: LinkRow,
    adapter: WorkerAdapter,
  ): Promise<
    | { why: string; full?: true }
    | { why: null; used: number; runs: { model?: WorkerModel; thinking?: ThinkingLevel } }
  > {
    const { account } = row
    const notTheirs = rowNotTheirs(config, project, account)
    if (notTheirs) return { why: notTheirs }
    if (account !== null && config.accounts[account]?.kind === 'api-key')
      return { why: 'paid for with an API key, which agents do not run on yet' }
    if (!ownSignInOn(config) && onOwnSignIn(config, account))
      return { why: 'your own sign-in is turned off: `tade accounts own on` turns it on' }
    const folder = account ? folderTrouble(config, on.home, account) : null
    if (folder) return { why: folder }
    const plan = on
      .standings()
      .find((one) => one.harness === HARNESS && one.account === account && one.pays === 'plan')
    const full = (plan?.windows ?? []).filter((one) => one.used >= config.workers.swap.at)
    const [worst] = full.toSorted((a, b) => b.resetsAt - a.resetsAt)
    if (worst) {
      if (worst.resetsAt > 0) resets.push(worst.resetsAt)
      const back = worst.resetsAt > 0 ? `, back in ${duration(worst.resetsAt - on.now())}` : ''
      return { why: `${worst.label} plan ${Math.round(worst.used)}% used${back}`, full: true }
    }
    let status: AccountStatus
    try {
      const asked = signedIn.get(account) ?? adapter.account()
      signedIn.set(account, asked)
      status = await asked
    } catch (err) {
      return { why: `whether it is signed in could not be told: ${reasonOf(err)}` }
    }
    if (!status.signedIn) {
      const said = status.problem ?? 'not signed in'
      return {
        why: /^not signed in/.test(said)
          ? `not signed in: \`tade accounts sign-in ${account ?? 'default'}\``
          : said,
      }
    }
    if (row.who !== undefined && identityOf(HARNESS, status) !== row.who)
      return {
        why: `signed in as somebody else than when it was linked; \`${linkCommand(project, account)}\` confirms who it is now`,
      }
    const provider = carriedOn(config, account)
    const route = row.model === undefined ? await on.onRoute(adapter) : {}
    // One model of a line that is linked whole, or of an account that is; else the row's own.
    const named =
      ask.model && (row.model === undefined || (isLine(row.model) && !isLine(ask.model.id)))
    const found = await adapter.settleModel?.(
      named ? ask.model : row.model === undefined ? route.model : rowModel(row.model, provider),
    )
    if (found && !found.ok) return { why: found.reason }
    const model = found ? found.model : named ? ask.model : route.model
    const elsewhere = adapter.carriedElsewhere?.(model)
    if (elsewhere)
      return {
        why: `${model?.id ?? 'its model'} runs on ${accountSaid(config, elsewhere)}, which cannot be linked yet${row.model === undefined ? '; name a model for this link instead' : ''}`,
      }
    const thinking = row.thinking ?? route.thinking
    return {
      why: null,
      // A plan nobody has read is not an empty one: it comes after every plan that said.
      used: plan?.windows.length ? Math.max(...plan.windows.map((one) => one.used)) : 101,
      runs: { ...(model ? { model } : {}), ...(thinking ? { thinking } : {}) },
    }
  }
}

/** What is said where no row can run: every row and why, and what the person can do. */
function noneSaid(config: Config, ask: RowAsk, size: TaskSize, skipped: readonly string[]): string {
  const { project } = ask
  if (skipped.length > 0)
    return `${project}, ${workSaid(size)}: no linked account can run this now, so nothing was started. ${skipped.join('. ')}. Try again once one can, choose another size, or link another with \`tade links add\`.`
  // A company's project that links nobody has no rows: whose it is, and which it could link.
  if (linkRows(config, project).length === 0) {
    const none = sendRefused(config, { projects: [project], agentOf: project }, ask.account ?? null)
    if (none) return `Nothing was started. ${none}`
  }
  const account = ask.account === undefined ? '<account>' : (ask.account ?? 'default')
  const has = linkRows(config, project).map((row) => rowSaid(config, row))
  const what = ask.model
    ? `${project} does not link ${ask.model.id}${ask.account === undefined ? '' : ` on ${accountSaid(config, ask.account)}`}`
    : `${project} links nothing for ${workSaid(size)}${ask.account === undefined ? '' : ` on ${accountSaid(config, ask.account)}`}`
  const link = linkCommand(
    project,
    account,
    ask.model?.id ?? '<model>',
    ask.model ? undefined : size,
  )
  return `${what}, so nothing was started. It links ${has.length > 0 ? [...new Set(has)].join(', ') : 'no account'}. Choose one of those, or link it with \`${link}\`.`
}

/** What a start that passed rows over says beside where it went; null where it took the first. */
export function pickedSaid(config: Config, picked: RowPicked): string | null {
  if (picked.skipped.length === 0) return null
  return `on ${rowSaid(config, picked.row, picked.model?.id)}, as ${picked.skipped.join('; ')}`
}

/** A model somebody said for a project's work, among what it links. Throws what it does link. */
export async function linkedModelSaid(
  on: Pick<RowHost, 'config' | 'adapter'>,
  project: string,
  said: string,
  /** Only on this account, for an agent that runs there. */
  only?: string | null,
): Promise<{ provider: string; id: string }> {
  let why: string | null = null
  for (const row of linkRows(on.config, project)) {
    if (only !== undefined && row.account !== only) continue
    const adapter = on.adapter(row.account)
    const found = await adapter.resolveModel(said)
    if (found.ok && !adapter.carriedElsewhere?.(found)) {
      if (modelLinked(on.config, project, row.account, found.id))
        return { provider: found.provider, id: found.id }
    } else if (!found.ok) why ??= found.reason
    // `opus`, where the one Opus it links is not the newest.
    if (row.model !== undefined && isLine(said) && nameCovers(said, row.model)) {
      const settled = await adapter.settleModel?.(
        rowModel(row.model, carriedOn(on.config, row.account)),
      )
      if (settled?.ok && settled.model?.provider)
        return { provider: settled.model.provider, id: settled.model.id }
    }
  }
  const has = linkRows(on.config, project)
    .filter((row) => only === undefined || row.account === only)
    .map((row) => rowSaid(on.config, row))
  throw new Error(
    `${project} does not link ${said}: it links ${[...new Set(has)].join(', ') || 'no account'}${why ? ` (${why})` : ''}. Choose one of those, or link it with \`tade links add\``,
  )
}

/**
 * What an agent of a linked project may be put on: its rows and nothing else,
 * by account. One on another account than it runs on says so, because a model
 * is switched where the agent is.
 */
export async function linkedModels(
  on: Pick<RowHost, 'config' | 'adapter'>,
  project: string,
  harness: string,
  /** The account the agent runs as. */
  at: string | null,
): Promise<HarnessModels> {
  const { config } = on
  const asked = new Map<string | null, Promise<HarnessModels>>()
  const byAccount = new Map<string | null, Map<string, HarnessModel>>()
  const troubles = new Set<string>()
  for (const row of linkRows(config, project)) {
    if (rowNotTheirs(config, project, row.account)) continue
    const adapter = on.adapter(row.account)
    const asking = asked.get(row.account) ?? modelsOffered(adapter)
    asked.set(row.account, asking)
    const offered = await asking
    if (offered.trouble) troubles.add(offered.trouble)
    const own = offered.models.filter((one) => !adapter.carriedElsewhere?.(one))
    const has: HarnessModel[] = []
    let gone: string | undefined
    if (row.model === undefined) {
      has.push(...own.filter((one) => one.provider !== 'family'))
    } else {
      const wanted = rowModel(row.model, carriedOn(config, row.account))
      const found = await adapter.settleModel?.(wanted)
      const id = found?.ok ? (found.model?.id ?? wanted.id) : wanted.id
      if (found && !found.ok) gone = found.reason
      const listed = own.find((one) => one.provider !== 'family' && nameCovers(id, one.id))
      has.push(
        listed ?? {
          id: rowModel(id, wanted.provider).id,
          provider: wanted.provider,
          name: row.model,
        },
      )
    }
    const models = byAccount.get(row.account) ?? new Map<string, HarnessModel>()
    byAccount.set(row.account, models)
    const here = row.account === at
    const off = here ? gone : 'on another account than it runs on: move it there with Account first'
    for (const one of has) {
      const was = models.get(one.id)?.link?.use.split(', ') ?? []
      models.set(one.id, {
        ...one,
        link: {
          account: accountSaid(config, row.account),
          use: [...new Set([...was, ...row.for.map(workWord)])].join(', '),
          here,
          ...(off ? { off } : {}),
        },
      })
    }
  }
  const models = [...byAccount.values()].flatMap((one) => [...one.values()])
  return {
    harness,
    models,
    linked: true,
    why: models.length === 0 ? `has no model ${project} links` : null,
    ...(troubles.size > 0 ? { trouble: [...troubles].join('; ') } : {}),
  }
}
