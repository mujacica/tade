import { companyOfAccount } from './companies.ts'
import type { Config, LinkWhen, ProjectLink } from './config.ts'
import { ENDPOINT } from './endpoint.ts'
import { answeredAt, answersFor, companyOf, groupTitle } from './groups.ts'
import { accountSaid, hasLinks, isOwn, type Linking, mayLink } from './links.ts'
import { TASK_SIZES, type TaskSize } from './task-size.ts'
import type { ThinkingLevel } from './thinking.ts'

// The rows of a project's links (`projects.<name>.links`): one account and one
// of its models, for work of some sizes, in the order they are tried.
//
// **What a project does not link it never uses**, model as well as account. A
// start takes the first row for its size that says it takes work now
// (`workbench/src/link-start.ts`), and every request asks `modelRefused`
// (`durable/src/account-gate.ts`), so one unlinked under an agent stops there.
//
// **When each takes work is said, never worked out** (`when`): the first for a
// size always does, and one after it that says nothing is not tried by itself.
// A start that gets that far says so, with the command that says when.
//
// A row that names no model is every model its account has. One that names a
// line — `opus` — is the newest of it that account has, which only the
// account's own list can say. Pure.

/** The provider a Claude account runs on. */
const CLAUDE = 'claude-code'

/** The provider an account's models are under: Claude's, or a custom endpoint's own. */
export function carriedOn(config: Pick<Config, 'accounts'>, account: string | null): string {
  return account !== null && config.accounts[account]?.kind === 'endpoint' ? ENDPOINT : CLAUDE
}

/** One row, as a start reads it. */
export interface LinkRow {
  /** Its place in the list, from 1. */
  at: number
  /** The account; null for the own sign-in. */
  account: string | null
  /** As it is written, without a provider; absent for every model the account has. */
  model?: string
  for: readonly TaskSize[]
  /** When it takes work, as it says; absent where it says nothing (`whenTaken`). */
  when?: LinkWhen
  thinking?: ThinkingLevel
  /** Who was signed in when it was linked. */
  who?: string
}

/** What each size of work is called where a person reads it, with the word they type for it. */
const WORK: Readonly<Record<TaskSize, string>> = {
  small: 'easy',
  medium: 'normal',
  large: 'heavy',
}

/** The one word for it: `heavy`. */
export function workWord(size: TaskSize): string {
  return WORK[size]
}

export function workSaid(size: TaskSize): string {
  return `${WORK[size]} (${size}) work`
}

/** The size of work nobody gave one. */
export const UNSIZED: TaskSize = 'medium'

/**
 * A model by the one spelling everything here compares: without its provider,
 * its date or how much it holds, and `opus-5.6` as the id it is short for.
 */
export function bareModel(said: string): string {
  const name = said
    .trim()
    .toLowerCase()
    .replace(/^(?:claude-code|anthropic|endpoint)\//, '')
    .replace(/\[1m\]$/, '')
    .replace(/-(?:\d{8}|latest)$/, '')
  if (name.includes('/')) return name
  if (/^claude-[a-z]+$/.test(name)) return name.slice('claude-'.length)
  const id = /^(?:opus|sonnet|haiku|fable)-\d/.test(name) ? `claude-${name}` : name
  return id.startsWith('claude-') ? id.replaceAll('.', '-') : id
}

/** Whether a name is a whole line of models, `opus`, rather than one of them. */
export function isLine(said: string): boolean {
  return /^[a-z]+$/.test(bareModel(said))
}

/** The lines among some models, each once, in the order they come: `opus` for `claude-opus-5-6`. */
export function linesIn(ids: readonly string[]): string[] {
  const lines = ids.map((id) => /^claude-([a-z]+)-\d/.exec(bareModel(id))?.[1])
  return [...new Set(lines.filter((one) => one !== undefined))]
}

/** Whether a name — one model, or a line — covers a model of this id. */
export function nameCovers(said: string, id: string): boolean {
  const name = bareModel(said)
  const bare = bareModel(id)
  return bare === name || (isLine(name) && bare.startsWith(`claude-${name}-`))
}

/**
 * A row's model as a harness is asked for it: its provider in front, so no other can answer.
 * A custom endpoint's ids are its own to spell, a slash included: every one is under `endpoint`.
 */
export function rowModel(model: string, on: string = CLAUDE): { provider: string; id: string } {
  const bare = bareModel(model)
  const slash = bare.indexOf('/')
  return slash > 0 && on !== ENDPOINT
    ? { provider: bare.slice(0, slash), id: bare }
    : { provider: on, id: `${on}/${bare}` }
}

function rowOf(config: Linking, link: ProjectLink, index: number): LinkRow {
  return {
    at: index + 1,
    account: isOwn(config, link.account) ? null : link.account,
    ...(link.model === undefined ? {} : { model: bareModel(link.model) }),
    for: link.for ?? TASK_SIZES,
    ...(link.when ? { when: link.when } : {}),
    ...(link.thinking ? { thinking: link.thinking } : {}),
    ...(link.who ? { who: link.who } : {}),
  }
}

/** A project's rows in the order they are tried; those for one size where it is given. */
export function linkRows(config: Linking, project: string, size?: TaskSize): LinkRow[] {
  if (!hasLinks(config, project)) return []
  return (config.projects[project]?.links ?? [])
    .map((link, index) => rowOf(config, link, index))
    .filter((row) => size === undefined || row.for.includes(size))
}

/** When a row takes work: as it says, `always` for the first, or `unsaid` for one nobody said it of. */
export type Taken = LinkWhen | 'unsaid'

/**
 * The rows for one size of work with when each takes it. Shared evenly (`share`), one that says
 * nothing is a part of the sharing, which is what the person asked for.
 */
export function rowsTaken(
  config: Linking,
  project: string,
  size: TaskSize,
): { row: LinkRow; when: Taken }[] {
  const otherwise: Taken = config.projects[project]?.share === 'evenly' ? 'always' : 'unsaid'
  return linkRows(config, project, size).map((row, at) => ({
    row,
    when: row.when ?? (at === 0 ? 'always' : otherwise),
  }))
}

/** When a row takes work, as a person reads it beside the row. */
export function whenSaid(when: Taken): string {
  if (when === 'always') return 'always'
  if (when === 'full') return 'when the plans before it are full'
  if (when === 'asked') return 'only when asked for'
  return 'never by itself: say when'
}

/** The command that says when a link takes work. */
export function whenCommand(project: string, row: number, when = 'full'): string {
  return `tade links when ${project} ${row} ${when}`
}

/** Whether work of a project may be moved to an account by itself: one it links that takes work by itself. */
export function takesByItself(config: Linking, project: string, account: string | null): boolean {
  return TASK_SIZES.some((size) =>
    rowsTaken(config, project, size).some(
      ({ row, when }) => row.account === account && (when === 'always' || when === 'full'),
    ),
  )
}

/**
 * Why a row's account is none this project may use, or null: the project is a company's, and
 * the account another's or nobody's (`mayLink`). Only a file written by hand has one.
 */
export function rowNotTheirs(
  config: Linking,
  project: string,
  account: string | null,
): string | null {
  const owner = companyOfAccount(config, account)
  const company = companyOf(config, project)
  if (mayLink(config, project, account)) return null
  return owner === null
    ? `it is not ${groupTitle(config, company ?? '')}'s, and ${project} runs only on ${groupTitle(config, company ?? '')}'s accounts`
    : `it is ${groupTitle(config, owner)}'s, and never carries another company's projects`
}

/** A row in a sentence: `bluefin-team · claude-opus-5-6`. `otherwise` is what is said of a row naming no model. */
export function rowSaid(
  config: Linking,
  row: Pick<LinkRow, 'account' | 'model'>,
  otherwise = 'any model it has',
): string {
  return `${accountSaid(config, row.account)} · ${row.model ?? otherwise}`
}

/**
 * What work of one size starts on in a linked project, for a list to choose a
 * size from; null where the project has no links. Which row can run is only
 * known at the start, so it says the order.
 */
export function sizeSaid(
  config: Linking,
  project: string,
  size: TaskSize,
  otherwise?: string,
): string | null {
  if (!hasLinks(config, project)) return null
  const rows = rowsTaken(config, project, size)
    .filter(({ when }) => when === 'always' || when === 'full')
    .map(
      // The first of them has no plan before it to wait for, whatever it says.
      ({ row, when }, at) =>
        `${rowSaid(config, row, otherwise)}${when === 'full' && at > 0 ? ` ${whenSaid(when)}` : ''}`,
    )
  return rows.length === 0 ? 'nothing is linked for it' : rows.join(', then ')
}

/**
 * Whether a project's agents may use a model on an account it links: any row of
 * that account that covers it, whatever size it is for. A line covers all of
 * itself here, so an agent is not stopped because a newer one came out.
 */
export function modelLinked(
  config: Linking,
  project: string,
  account: string | null,
  model: string,
): boolean {
  return linkRows(config, project).some(
    (row) =>
      row.account === account &&
      rowNotTheirs(config, project, account) === null &&
      (row.model === undefined || nameCovers(row.model, model)),
  )
}

/** Why an agent of `project` may not use a model on an account it links, or null where it may. */
export function modelRefused(
  config: Linking,
  project: string,
  account: string | null,
  model: string,
): string | null {
  if (!hasLinks(config, project) || modelLinked(config, project, account, model)) return null
  const has = linkRows(config, project).filter((row) => row.account === account)
  // Not linked to the account at all is `sendRefused`'s to say.
  if (has.length === 0) return null
  const names = [...new Set(has.map((row) => row.model))].join(', ')
  return `${project} links only ${names} on ${accountSaid(config, account)}, and this is ${bareModel(model)}. Switch its model, or link this one with \`${linkCommand(project, account, model)}\`.`
}

/** The command that links a model. */
export function linkCommand(
  project: string,
  account: string | null,
  model?: string,
  size?: TaskSize,
): string {
  return [
    `tade links add ${project} ${account ?? 'default'}`,
    ...(model ? [`--model ${bareModel(model)}`] : []),
    ...(size ? [`--for ${size}`] : []),
  ].join(' ')
}

/** What of a row a person says. */
export type LinkSaid = Pick<ProjectLink, 'account' | 'model' | 'for' | 'thinking' | 'when'> & {
  /** Tried before every other row. */
  first?: boolean
}

const sameAccount = (config: Linking, one: string, other: string): boolean =>
  one === other || (isOwn(config, one) && isOwn(config, other))

const sameModel = (one: string | undefined, other: string | undefined): boolean =>
  (one === undefined ? undefined : bareModel(one)) ===
  (other === undefined ? undefined : bareModel(other))

/**
 * The links of a project with one more: what is written, the list whole. The
 * account alone, where it is linked already, only confirms who is signed in
 * there, or puts its links first. The same account and model again is that row changed in what is
 * said, and a first model named on an account linked whole takes that row's place.
 */
export function linksWith(
  config: Linking,
  project: string,
  said: LinkSaid,
  who: string | null,
): ProjectLink[] {
  const had = config.projects[project]?.links ?? []
  const signedIn = (row: ProjectLink): ProjectLink => {
    if (!sameAccount(config, row.account, said.account)) return row
    const { who: _was, ...rest } = row
    return { ...rest, ...(who ? { who } : {}) }
  }
  const rows = had.map(signedIn)
  const ours = had.filter((row) => sameAccount(config, row.account, said.account))
  // The account alone never adds a link to every model it has: it is those there, tried first if said.
  if (said.model === undefined && !said.for && !said.thinking && !said.when && ours.length > 0) {
    if (!said.first) return rows
    const mine = (row: ProjectLink) => sameAccount(config, row.account, said.account)
    return [...rows.filter(mine), ...rows.filter((row) => !mine(row))]
  }
  const at = had.findIndex(
    (one) =>
      sameAccount(config, one.account, said.account) &&
      (sameModel(one.model, said.model) ||
        (one.model === undefined && !one.for && !one.thinking && !one.when)),
  )
  // What was not said again of a row stays as it was.
  const row = signedIn({
    ...had[at],
    account: said.account,
    ...(said.model === undefined ? {} : { model: bareModel(said.model) }),
    ...(said.for ? { for: said.for } : {}),
    ...(said.thinking ? { thinking: said.thinking } : {}),
    ...(said.when ? { when: said.when } : {}),
  })
  if (said.first) return [row, ...rows.filter((_, index) => index !== at)]
  return at < 0 ? [...rows, row] : rows.map((one, index) => (index === at ? row : one))
}

/** One link as somebody saw it, and what it is to say: all of its model and thinking, and when it takes work. */
export interface LinkEdit {
  /** Its place in the list, from 1. */
  row: number
  account: string
  /** The model it named when they looked; absent for every model the account has. */
  was?: string | undefined
  /** Absent for every model the account has. */
  model?: string | undefined
  /** Absent for what is thought where a link does not say. */
  thinking?: ThinkingLevel | undefined
  /** When it takes work; absent leaves that as it is. */
  when?: LinkWhen | undefined
}

/**
 * The links of a project with one changed where it stands: its model and thinking are
 * what is said, left out as well as named, which `linksWith` reads as unchanged. Its
 * place, sizes and who it was linked as stay. Throws where it is not the link that was
 * looked at any more, or would be a second one for the same model.
 */
export function linksEdited(config: Linking, project: string, said: LinkEdit): ProjectLink[] {
  const had = config.projects[project]?.links ?? []
  const at = said.row - 1
  const one = had[at]
  if (!one || !sameAccount(config, one.account, said.account) || !sameModel(one.model, said.was))
    throw new Error(`${project}’s links have changed since you looked: look again`)
  if (
    sameModel(one.model, said.model) &&
    one.thinking === said.thinking &&
    (said.when === undefined || one.when === said.when)
  )
    throw new Error('that is what it says already')
  if (
    !sameModel(one.model, said.model) &&
    had.some(
      (other, index) =>
        index !== at &&
        sameAccount(config, other.account, one.account) &&
        sameModel(other.model, said.model),
    )
  )
    throw new Error(
      `${project} links ${said.model ? bareModel(said.model) : 'every model'} on ${accountSaid(config, isOwn(config, one.account) ? null : one.account)} already: change that link, or remove it first`,
    )
  const { model: _model, thinking: _thinking, ...rest } = one
  const row: ProjectLink = {
    ...rest,
    ...(said.model ? { model: bareModel(said.model) } : {}),
    ...(said.thinking ? { thinking: said.thinking } : {}),
    ...(said.when ? { when: said.when } : {}),
  }
  return had.map((other, index) => (index === at ? row : other))
}

/** The links of a project with one taking work at another time. Throws where there is no such link. */
export function linksTaken(
  config: Linking,
  project: string,
  row: number,
  when: LinkWhen,
): ProjectLink[] {
  const had = config.projects[project]?.links ?? []
  const one = had[row - 1]
  if (!one)
    throw new Error(
      had.length === 0
        ? `${project} links no account`
        : `${project} has ${had.length} link${had.length === 1 ? '' : 's'}, and ${row} is none of them: \`tade links\` numbers them`,
    )
  if (one.when === when) throw new Error('that is what it says already')
  return had.map((other, index) => (index === row - 1 ? { ...other, when } : other))
}

/** The links of a project without an account, or without one model of it. */
export function linksWithout(
  config: Linking,
  project: string,
  account: string,
  model?: string,
): ProjectLink[] {
  return (config.projects[project]?.links ?? []).filter(
    (one) =>
      !sameAccount(config, one.account, account) ||
      (model !== undefined && !sameModel(one.model, model)),
  )
}

/** The rows that take work for no size they are for, because nobody said when. */
export function unsaidRows(config: Linking, project: string): LinkRow[] {
  const all = TASK_SIZES.flatMap((size) => rowsTaken(config, project, size))
  return linkRows(config, project).filter((row) =>
    all.filter((one) => one.row.at === row.at).every((one) => one.when === 'unsaid'),
  )
}

/** What a config says beside its links that the links decide instead. */
export function linkRowWarnings(config: Config): string[] {
  return Object.entries(config.projects).flatMap(([project, { links }]) => {
    if (links === undefined) return []
    const { accounts, worker } = answersFor(config, project)
    // Its own answer or its group's, named by where it is written.
    const at = (key: string) => answeredAt(config, project, key) ?? `projects.${project}.${key}`
    const said: string[] = []
    if (accounts?.durable !== undefined)
      said.push(
        `${at('accounts.durable').replace(/\.durable$/, '')} does nothing while ${project} has links: its agents start on the first of those that can run`,
      )
    if (worker !== undefined && links.length > 0 && links.every((one) => one.model !== undefined))
      said.push(
        `${at('worker')} does nothing for ${project}: every link of ${project} names its model`,
      )
    for (const row of unsaidRows(config, project))
      said.push(
        `link ${row.at} of ${project} (${rowSaid(config, row)}) does not say when it takes work, so nothing starts on it by itself: \`${whenCommand(project, row.at)}\` has it take over when the plans before it are full`,
      )
    return said
  })
}
