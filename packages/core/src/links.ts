import { isChatTask } from './chat.ts'
import type { Config, ProjectLink } from './config.ts'
import { answeredAt, answersFor } from './groups.ts'

// Which accounts may carry which projects (`projects.<name>.links`), and the
// one mark that lets an account see them all (`accounts.<name>.every_project`).
//
// **A link closes both sides**: an account any project links carries only the
// projects that link it, and a project with links goes only to the accounts it
// links. Where neither has one, everything is as it was without any of this.
//
// **Two questions, kept apart**, because an orchestrator runs on an account of
// its own and reads about projects that link others:
//
// - `mayRunOn`: may an agent of this project run on this account?
// - `mayBeSent`: may this account be sent this project's content?
//
// Pure, over the config as it is now: the harness asks before every request
// (`harnesses/durable/src/account-gate.ts`), the workbench before a start.

/** What of the config the rules read. */
export type Linking = Pick<Config, 'accounts' | 'projects' | 'workers'>

/**
 * Who a request goes to: an added account by name, null for the own sign-in, or
 * a provider's own sign-in on this machine (ChatGPT's, a key's), which no
 * account here is and so no project can link yet. With `service`, one Tade asks
 * outside the harness, called `provider` as it is (`outside-door.ts`).
 */
export type Carrier = string | null | { provider: string; service?: true }

/** What a conversation has in it: these projects, and with `every` any there is. */
export interface Holds {
  projects: readonly string[]
  every?: boolean
}

/** Who is about to send: what its conversation holds, and whose agent it is, where it is one's. */
export interface Sender extends Holds {
  /** The project it is an agent of. Absent for an orchestrator or a chat, which are nobody's. */
  agentOf?: string
}

/**
 * An account as its requests really leave: an API-key one's go out on the own
 * sign-in (null), because the harness is given no folder for it.
 */
function asSent(config: Linking, account: Carrier): Carrier {
  return typeof account === 'string' && config.accounts[account]?.kind === 'api-key'
    ? null
    : account
}

const isLinked = (config: Linking, project: string, account: Carrier): boolean => {
  const sent = asSent(config, account)
  return (sent === null || typeof sent === 'string') && linkedTo(config, project).includes(sent)
}

function isOwn(config: Linking, name: string): boolean {
  return name === 'default' || Object.values(config.workers.default_names).includes(name)
}

/** What a task's agent sends: its own project, or nothing's for a chat or a thread agent. */
export function senderOfTask(task: string): Sender {
  const project = task.split('/')[0] ?? ''
  return isChatTask(task) ? { projects: [] } : { projects: [project], agentOf: project }
}

/** What work about a project sends, whoever it is done for: a new agent of it, or nothing's for none. */
export function senderAbout(project: string | null | undefined): Sender {
  return project ? { projects: [project], agentOf: project } : { projects: [] }
}

/** Whether a project says which accounts it goes to. An empty list is an answer: none. */
export function hasLinks(config: Linking, project: string): boolean {
  return Object.hasOwn(config.projects, project) && config.projects[project]?.links !== undefined
}

/** Whether any project has links: until one does, nothing here refuses anything. */
export function linksInUse(config: Linking): boolean {
  return Object.keys(config.projects).some((project) => hasLinks(config, project))
}

/**
 * The accounts a project links, in the order they are written, null for the own
 * sign-in. One paid for with an API key is left out: nothing runs on its key
 * yet, so a link to it would be a link to the own sign-in under another name.
 */
export function linkedTo(config: Linking, project: string): (string | null)[] {
  if (!hasLinks(config, project)) return []
  const names = (config.projects[project]?.links ?? []).flatMap(({ account }) => {
    if (isOwn(config, account)) return [null]
    return config.accounts[account]?.kind === 'subscription' ? [account] : []
  })
  return [...new Set(names)]
}

/** The projects that link an account. */
export function linkedBy(config: Linking, account: Carrier): string[] {
  return Object.keys(config.projects).filter((project) => isLinked(config, project, account))
}

/** Whether the person marked an account as allowed to see every project. */
export function seesEveryProject(config: Linking, account: Carrier): boolean {
  const sent = asSent(config, account)
  if (sent === null) return config.workers.own_every_project === true
  return typeof sent === 'string' && config.accounts[sent]?.every_project === true
}

/**
 * May an agent of `project` run on `account`? Where the project has links, only
 * on one of them: neither the mark nor a company stands in for a link here. With
 * none, on any account nobody links. A project Tade does not have open cannot be
 * told about, so it is refused once links are in use.
 */
export function mayRunOn(config: Linking, project: string, account: Carrier): boolean {
  if (!linksInUse(config)) return true
  if (!Object.hasOwn(config.projects, project)) return false
  if (hasLinks(config, project)) return isLinked(config, project, account)
  return linkedBy(config, account).length === 0
}

/**
 * May `account` be sent `project`'s content? The one place that says so, asked
 * by everything that sends: another reason to say yes — both belonging to one
 * company — is a line here, and no caller changes.
 */
export function mayBeSent(config: Linking, project: string, account: Carrier): boolean {
  if (seesEveryProject(config, account)) return true
  return mayRunOn(config, project, account)
}

/** What an account is called where a refusal names it. */
export function accountSaid(config: Linking, account: Carrier): string {
  if (account !== null && typeof account === 'object')
    return account.service ? account.provider : `this machine’s ${account.provider} sign-in`
  return account ?? Object.values(config.workers.default_names)[0] ?? 'your own sign-in'
}

const list = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** An account as `tade links` and `tade accounts` take it. */
const typed = (account: string | null): string => account ?? 'default'

/** How to link an account, or that it is none to link. */
function linkIt(project: string, account: Carrier): string {
  return account !== null && typeof account === 'object'
    ? 'only Claude accounts can be linked so far'
    : `link this one with \`tade links add ${project} ${typed(account)}\``
}

/** The accounts a project links, as a refusal offers them. */
function offered(config: Linking, project: string): string {
  const names = linkedTo(config, project).map((one) => accountSaid(config, one))
  return names.length === 0 ? 'no account that can run it' : list(names)
}

/** Why `account` may not carry one project, and what to do about it. */
function projectRefused(config: Linking, project: string, account: Carrier): string {
  const name = accountSaid(config, account)
  if (!Object.hasOwn(config.projects, project))
    return `${project} is not a project Tade has open, so whether ${name} may carry it cannot be told. Open ${project} again.`
  if (account !== null && typeof account === 'object' && account.service)
    return `${project} is linked to ${offered(config, project)}, and nothing of it may go to ${name}: only Claude accounts can be linked so far.`
  if (hasLinks(config, project))
    return `${project} is linked to ${offered(config, project)}, and this would go to ${name}. Move it to an account ${project} links; ${linkIt(project, account)}.`
  return `${name} carries only the projects linked to it (${list(linkedBy(config, account))}), and ${project} is not one of them. Choose another account for ${project}, or ${linkIt(project, account)}.`
}

/**
 * Why `account` may not be sent what `sender` holds, with what to do, or null
 * where it may. Everything that sends or starts something asks this one.
 */
export function sendRefused(config: Linking, sender: Sender, account: Carrier): string | null {
  if (!linksInUse(config)) return null
  const name = accountSaid(config, account)
  if (sender.agentOf !== undefined && !mayRunOn(config, sender.agentOf, account))
    return projectRefused(config, sender.agentOf, account)
  if (sender.every && !seesEveryProject(config, account)) {
    const mark =
      account !== null && typeof account === 'object'
        ? 'Use a Claude account that is'
        : `Use an account that is, or mark this one yourself with \`tade accounts every-project ${typed(account)} on\``
    return `This conversation may have every project in it, and ${name} is not marked as allowed to see every project. ${mark}.`
  }
  const not = sender.projects.filter((project) => !mayBeSent(config, project, account))
  const [first] = not
  if (first !== undefined) {
    if (sender.projects.length === 1) return projectRefused(config, first, account)
    const carries = linkedBy(config, account)
    return `This conversation has ${list(sender.projects)} in it, and ${name} ${carries.length > 0 ? `is linked only to ${list(carries)}` : `is not linked to ${list(not)}`}. Start a new conversation, or ${linkIt(first, account)}.`
  }
  // A chat about no project: a linked account carries its projects and nothing else.
  if (sender.projects.length === 0 && !sender.every && !seesEveryProject(config, account)) {
    const carries = linkedBy(config, account)
    if (carries.length > 0)
      return `${name} carries only the projects linked to it (${list(carries)}), and this conversation is about none of them. Use an account no project links, or one marked as allowed to see every project.`
  }
  return null
}

/**
 * Why `account` may not be sent one call from outside the harness, or null where
 * it may: `mayBeSent` of every project in it. Nobody's agent and no conversation,
 * so there is no record to go back to, and one that names no project is refused.
 */
export function outsideRefused(config: Linking, holds: Holds, account: Carrier): string | null {
  if (!linksInUse(config)) return null
  if (holds.every)
    return seesEveryProject(config, account)
      ? null
      : `This may have any project in it, and ${accountSaid(config, account)} ${account !== null && typeof account === 'object' ? 'cannot be marked as allowed to see every project: only Claude accounts can so far' : 'is not marked as allowed to see every project'}.`
  if (holds.projects.length === 0)
    return 'Which project this is about was not said, and some projects here go only to accounts linked to them.'
  const not = holds.projects.find((project) => !mayBeSent(config, project, account))
  return not === undefined ? null : projectRefused(config, not, account)
}

/** What two things hold together. */
export function holdsBoth(one: Holds, other: Holds): Holds {
  return {
    projects: [...new Set([...one.projects, ...other.projects])],
    every: one.every === true || other.every === true,
  }
}

/**
 * Whether what somebody who has heard of every project writes — the orchestrator —
 * may go to this conversation on `account`: never an agent of a linked project,
 * and otherwise only where the account may see every project. Elsewhere it is
 * given the person's own words and pointers alone (`host-words.ts`).
 */
export function freelyTold(
  config: Linking,
  sender: Pick<Sender, 'agentOf'>,
  account: Carrier,
): boolean {
  if (!linksInUse(config)) return true
  if (sender.agentOf !== undefined && hasLinks(config, sender.agentOf)) return false
  return seesEveryProject(config, account)
}

/**
 * Why a conversation on `from` may not go on as `to`: what `sendRefused` says,
 * and one that could be told anything where it was goes only where that may.
 */
export function moveRefused(
  config: Linking,
  sender: Sender,
  from: Carrier,
  to: Carrier,
): string | null {
  const every = sender.every === true || (linksInUse(config) && freelyTold(config, sender, from))
  return sendRefused(config, { ...sender, every }, to)
}

/** A request that was not sent, as the conversation says it: nothing typed is lost by it. */
export function notSentSays(why: string): string {
  return `${NOT_SENT}${why} What was said is kept in this conversation: say “go on” once that is done.`
}

/** The links of a project with one more, or without one: what is written, the list whole. */
export function linksWith(
  config: Linking,
  project: string,
  account: string,
  who: string | null,
): ProjectLink[] {
  const row: ProjectLink = { account, ...(who ? { who } : {}) }
  const had = config.projects[project]?.links ?? []
  const same = (one: ProjectLink) =>
    one.account === account || (isOwn(config, one.account) && isOwn(config, account))
  return had.some(same) ? had.map((one) => (same(one) ? row : one)) : [...had, row]
}

export function linksWithout(config: Linking, project: string, account: string): ProjectLink[] {
  return (config.projects[project]?.links ?? []).filter(
    (one) => one.account !== account && !(isOwn(config, one.account) && isOwn(config, account)),
  )
}

/** The start of every refusal of the gate's, so nothing takes its words for a provider's. */
export const NOT_SENT = 'Not sent. '

/** Who was signed in to `account` when a project linked it, by each project that says. */
export function linkedWho(
  config: Linking,
  account: string | null,
): { project: string; who: string }[] {
  return Object.entries(config.projects).flatMap(([project, { links }]) =>
    (links ?? []).flatMap((one) =>
      one.who && (account === null ? isOwn(config, one.account) : one.account === account)
        ? [{ project, who: one.who }]
        : [],
    ),
  )
}

/** What a config says about links that does not do what it reads like. */
export function linkWarnings(config: Config): string[] {
  const said: string[] = []
  for (const [project, { links }] of Object.entries(config.projects)) {
    if (links === undefined) continue
    const { accounts } = answersFor(config, project)
    for (const { account } of links)
      if (config.accounts[account]?.kind === 'api-key')
        said.push(
          `projects.${project}.links names ${account}, which is paid for with an API key: agents do not run on its key yet, so nothing in ${project} runs on it`,
        )
    const chosen = accounts?.durable
    const as = chosen === undefined || isOwn(config, chosen) ? null : chosen
    if (chosen !== undefined && !linkedTo(config, project).includes(as))
      said.push(
        `${answeredAt(config, project, 'accounts.durable')?.replace(/\.durable$/, '')} names ${chosen}, which ${project} does not link, so its new agents run as ${offered(config, project)} instead`,
      )
  }
  for (const [name, account] of Object.entries(config.accounts))
    if (account.every_project && account.kind === 'api-key')
      said.push(
        `accounts.${name}.every_project does nothing: ${name} is paid for with an API key, and what runs as it goes out on your own sign-in`,
      )
  return said
}
