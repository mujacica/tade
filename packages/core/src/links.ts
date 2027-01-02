import { isChatTask } from './chat.ts'
import { accountsOfCompany, companiesInUse, companiesOf, companyOfAccount } from './companies.ts'
import type { Config } from './config.ts'
import { companyOf, groupTitle, membersOf } from './groups.ts'

// Which accounts may carry which projects (`projects.<name>.links`), and the
// one mark that lets an account see them all (`accounts.<name>.every_project`).
//
// **A link closes both sides**: an account any project links carries only the
// projects that link it, and a project with links goes only to the accounts it
// links. Where neither has one, everything is as it was without any of this.
//
// **A company closes them further** (`companies.ts`): its projects go only to accounts
// they link, so one that links none goes nowhere, and its accounts carry its projects, and
// one of no company only where that links them (`mayLink`): never another company's.
//
// **Two questions, kept apart**, because an orchestrator runs on an account of
// its own and reads about projects that link others:
//
// - `mayRunOn`: may an agent of this project run on this account?
// - `mayBeSent`: may this account be sent this project's content? Also yes where both are
//   one company's: its orchestrator may run on an account none of its projects links.
//
// Pure, over the config as it is now: the harness asks before every request
// (`harnesses/durable/src/account-gate.ts`), the workbench before a start.

/** What of the config the rules read. */
export type Linking = Pick<Config, 'accounts' | 'groups' | 'projects' | 'workers'>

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
  /**
   * The company it is one's conversation of, where it is about no project: a thread in a
   * channel of that company's (`thread-owners.ts`). It goes to that company's accounts and
   * to no other, whatever an account is marked as allowed to see.
   */
  of?: string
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

/** Whether a name an account is written by is the own sign-in's. */
export function isOwn(config: Linking, name: string): boolean {
  return name === 'default' || Object.values(config.workers.default_names).includes(name)
}

/**
 * What a task's agent sends: its own project, or nothing's for a chat or a thread agent. `of`
 * is the company a thread agent's channel belongs to (`ownerCompany`), and says nothing of any other.
 */
export function senderOfTask(task: string, of?: string): Sender {
  const project = task.split('/')[0] ?? ''
  if (!isChatTask(task)) return { projects: [project], agentOf: project }
  return of ? { projects: [], of } : { projects: [] }
}

/** What work about a project sends, whoever it is done for: a new agent of it, or nothing's for none. */
export function senderAbout(project: string | null | undefined): Sender {
  return project ? { projects: [project], agentOf: project } : { projects: [] }
}

/** Whose an account is as its requests really leave, null for no company's. A provider's own sign-in is nobody's. */
export function companyOfCarrier(config: Linking, account: Carrier): string | null {
  const sent = asSent(config, account)
  return sent === null || typeof sent === 'string' ? companyOfAccount(config, sent) : null
}

/**
 * Whether a project goes only to the accounts it links: one that says which — an empty
 * list is an answer, none — and every one of a company's.
 */
export function hasLinks(config: Linking, project: string): boolean {
  return (
    Object.hasOwn(config.projects, project) &&
    (config.projects[project]?.links !== undefined || companyOf(config, project) !== null)
  )
}

/** Whether any project has links or anything is a company's: until then, nothing here refuses anything. */
export function linksInUse(config: Linking): boolean {
  if (companiesInUse(config)) return true
  return Object.keys(config.projects).some((project) => hasLinks(config, project))
}

/**
 * Whether a project's links may name an account: its company's own, and for a project of no
 * company one of any, since the person's own work may go where they say. A company's project
 * never reaches an account that is not its own.
 */
export function mayLink(config: Linking, project: string, account: string | null): boolean {
  const owner = companyOfAccount(config, account)
  const company = companyOf(config, project)
  return owner === company || (company === null && companiesOf(config).includes(owner ?? ''))
}

/**
 * The accounts a project links, in the order they are written, null for the own
 * sign-in. One paid for with an API key is left out: nothing runs on its key
 * yet, so a link to it would be a link to the own sign-in under another name.
 * So is one it may not link (`mayLink`).
 */
export function linkedTo(config: Linking, project: string): (string | null)[] {
  if (!hasLinks(config, project)) return []
  const names = (config.projects[project]?.links ?? []).flatMap(
    ({ account }): (string | null)[] => {
      if (isOwn(config, account)) return [null]
      const kind = config.accounts[account]?.kind
      return kind === 'subscription' || kind === 'endpoint' ? [account] : []
    },
  )
  return [...new Set(names)].filter((name) => mayLink(config, project, name))
}

/** The projects that link an account. */
export function linkedBy(config: Linking, account: Carrier): string[] {
  return Object.keys(config.projects).filter((project) => isLinked(config, project, account))
}

/** Whether the person marked an account as allowed to see every project. Never a company's own. */
export function seesEveryProject(config: Linking, account: Carrier): boolean {
  if (companyOfCarrier(config, account) !== null) return false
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
  return companyOfCarrier(config, account) === null && linkedBy(config, account).length === 0
}

/**
 * May `account` be sent `project`'s content? The one place that says so, asked
 * by everything that sends. Beside a link, the mark says yes, and so do both
 * belonging to one company.
 */
export function mayBeSent(config: Linking, project: string, account: Carrier): boolean {
  if (seesEveryProject(config, account)) return true
  const company = companyOfCarrier(config, account)
  if (company !== null && company === companyOf(config, project)) return true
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
function linkIt(config: Linking, project: string, account: Carrier): string {
  const owner = companyOfCarrier(config, account)
  const company = companyOf(config, project)
  if (owner !== null && company !== null && owner !== company)
    return `this one is ${groupTitle(config, owner)}'s, and never carries another company's projects`
  if (company !== null && owner === null)
    return `this one is not ${groupTitle(config, company)}'s: give it to them first, with \`tade companies add ${company} ${typeof account === 'string' ? account : 'default'}\``
  return account !== null && typeof account === 'object'
    ? 'only Claude accounts and custom endpoints can be linked so far'
    : `link this one with \`tade links add ${project} ${typed(account)}\``
}

/** The accounts a project links, as a refusal offers them. */
function offered(config: Linking, project: string): string {
  const names = linkedTo(config, project).map((one) => accountSaid(config, one))
  return names.length === 0 ? 'no account that can run it' : list(names)
}

/** What an account carries, as a refusal says it. */
function carriesSaid(config: Linking, account: Carrier): string {
  const owner = companyOfCarrier(config, account)
  return owner === null
    ? `the projects linked to it (${list(linkedBy(config, account))})`
    : `${groupTitle(config, owner)}'s projects${sharedSaid(config, account)}`
}

/** The projects of no company that link a company's account, as what it carries is said; empty for none. */
function sharedSaid(config: Linking, account: Carrier): string {
  const shared = linkedBy(config, account).filter((one) => companyOf(config, one) === null)
  return shared.length === 0 ? '' : ` and what links it (${list(shared)})`
}

/** Why `account` may not carry one project, and what to do about it. */
function projectRefused(config: Linking, project: string, account: Carrier): string {
  const name = accountSaid(config, account)
  if (!Object.hasOwn(config.projects, project))
    return `${project} is not a project Tade has open, so whether ${name} may carry it cannot be told. Open ${project} again.`
  const company = companyOf(config, project)
  if (account !== null && typeof account === 'object' && account.service)
    return company !== null && linkedTo(config, project).length === 0
      ? `${project} is ${groupTitle(config, company)}'s, and nothing of it may go to ${name}: only a company's own accounts carry its projects, and this is none of them.`
      : `${project} is linked to ${offered(config, project)}, and nothing of it may go to ${name}: only Claude accounts and custom endpoints can be linked so far.`
  if (company !== null && linkedTo(config, project).length === 0) {
    const own = accountsOfCompany(config, company).map((one) => accountSaid(config, one))
    return `${project} is ${groupTitle(config, company)}'s and links no account yet, so nothing of it runs. Link one of ${groupTitle(config, company)}'s (${list(own) || 'none yet: `tade companies add`'}) with \`tade links add ${project} <account>\`.`
  }
  if (hasLinks(config, project))
    return `${project} is linked to ${offered(config, project)}, and this would go to ${name}. Move it to an account ${project} links; ${linkIt(config, project, account)}.`
  return `${name} carries only ${carriesSaid(config, account)}, and ${project} is not one of them. Choose another account for ${project}; ${linkIt(config, project, account)}.`
}

/**
 * Why a conversation of a company's may not go to `account`: it is not that company's own, or
 * the group is no company any more, whose conversations go nowhere until that is put right.
 */
function companyRefused(config: Linking, company: string, account: Carrier): string | null {
  const whose = groupTitle(config, company)
  if (!companiesOf(config).includes(company))
    return `This thread's channel belongs to ${whose}, which is not a company here any more, so nothing of it may be sent. Say whose the channel is now.`
  if (companyOfCarrier(config, account) === company) return null
  const own = accountsOfCompany(config, company).map((one) => accountSaid(config, one))
  return `This thread is ${whose}'s, and ${accountSaid(config, account)} is not. ${
    own.length === 0
      ? `Give ${whose} an account with \`tade companies add ${company} <account>\`.`
      : `Run it on ${list(own)}.`
  }`
}

/**
 * Why `account` may not be sent what `sender` holds, with what to do, or null
 * where it may. Everything that sends or starts something asks this one.
 */
export function sendRefused(config: Linking, sender: Sender, account: Carrier): string | null {
  if (sender.of !== undefined) {
    const not = companyRefused(config, sender.of, account)
    if (not !== null) return not
  }
  if (!linksInUse(config)) return null
  const name = accountSaid(config, account)
  if (sender.agentOf !== undefined && !mayRunOn(config, sender.agentOf, account))
    return projectRefused(config, sender.agentOf, account)
  if (sender.every && !seesEveryProject(config, account)) {
    const mark =
      companyOfCarrier(config, account) !== null
        ? 'It is a company’s, which never is: use an account of no company that you marked'
        : account !== null && typeof account === 'object'
          ? 'Use a Claude account that is'
          : `Use an account that is, or mark this one yourself with \`tade accounts every-project ${typed(account)} on\``
    return `This conversation may have every project in it, and ${name} is not marked as allowed to see every project. ${mark}.`
  }
  const not = sender.projects.filter((project) => !mayBeSent(config, project, account))
  const [first] = not
  if (first !== undefined) {
    if (sender.projects.length === 1) return projectRefused(config, first, account)
    const carries = linkedBy(config, account)
    const owner = companyOfCarrier(config, account)
    const only =
      owner !== null
        ? `carries only ${carriesSaid(config, account)}`
        : carries.length > 0
          ? `is linked only to ${list(carries)}`
          : `is not linked to ${list(not)}`
    return `This conversation has ${list(sender.projects)} in it, and ${name} ${only}. Start a new conversation, or ${owner === null ? linkIt(config, first, account) : `run it on an account that may be sent ${list(not)}`}.`
  }
  // A chat about no project: a linked account carries its projects and nothing else.
  // One of a company's was asked of that company's accounts above.
  if (
    sender.projects.length === 0 &&
    !sender.every &&
    sender.of === undefined &&
    !seesEveryProject(config, account)
  ) {
    if (companyOfCarrier(config, account) !== null || linkedBy(config, account).length > 0)
      return `${name} carries only ${carriesSaid(config, account)}, and this conversation is about none of them. Use an account that is no company’s and no project links, or one marked as allowed to see every project.`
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
      : `This may have any project in it, and ${accountSaid(config, account)} ${account !== null && typeof account === 'object' ? 'cannot be marked as allowed to see every project: only an account can' : 'is not marked as allowed to see every project'}.`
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

/** A request that was not sent, as the conversation says it: nothing typed is lost by it. */
export function notSentSays(why: string): string {
  return `${NOT_SENT}${why} What was said is kept in this conversation: say “go on” once that is done.`
}

/** The start of every refusal of the gate's, so nothing takes its words for a provider's. */
export const NOT_SENT = 'Not sent. '

/**
 * Who was signed in to `account` when a project linked it, by each project that says, and
 * when it was given to its company, by each project of that: with how to confirm it.
 */
export function linkedWho(
  config: Linking,
  account: string | null,
): { project: string; who: string; when: string; confirm: string }[] {
  const typed = account ?? 'default'
  const company = companyOfAccount(config, account)
  const given = account === null ? config.workers.own_who : config.accounts[account]?.who
  const owned =
    company !== null && given !== undefined
      ? membersOf(config, company).map((project) => ({
          project,
          who: given,
          when: `it was given to ${groupTitle(config, company)}`,
          confirm: `tade companies add ${company} ${typed}`,
        }))
      : []
  const linked = Object.entries(config.projects).flatMap(([project, { links }]) =>
    (links ?? []).flatMap((one) =>
      one.who && (account === null ? isOwn(config, one.account) : one.account === account)
        ? [
            {
              project,
              who: one.who,
              when: `${project} was linked to it`,
              confirm: `tade links add ${project} ${typed}`,
            },
          ]
        : [],
    ),
  )
  return [...owned, ...linked]
}

/** What a config says about links that does not do what it reads like. */
export function linkWarnings(config: Config): string[] {
  const said: string[] = []
  for (const [project, { links }] of Object.entries(config.projects)) {
    if (links === undefined) continue
    const company = companyOf(config, project)
    for (const { account } of links) {
      const name = isOwn(config, account) ? null : account
      const owner = companyOfAccount(config, name)
      if (!mayLink(config, project, name))
        said.push(
          `projects.${project}.links names ${account}, which is ${owner === null ? 'no company’s' : `${groupTitle(config, owner)}'s`}, and ${project} is ${company === null ? 'in none' : `${groupTitle(config, company)}'s`}, so nothing in ${project} runs on it`,
        )
    }
    for (const { account } of links)
      if (config.accounts[account]?.kind === 'api-key')
        said.push(
          `projects.${project}.links names ${account}, which is paid for with an API key: agents do not run on its key yet, so nothing in ${project} runs on it`,
        )
  }
  for (const [name, account] of Object.entries(config.accounts))
    if (account.every_project && account.kind === 'api-key')
      said.push(
        `accounts.${name}.every_project does nothing: ${name} is paid for with an API key, and what runs as it goes out on your own sign-in`,
      )
  return said
}
