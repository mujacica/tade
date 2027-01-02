import { topicOfAgent } from './chat.ts'
import { accountsOfCompany, companiesOf, companyOfAccount } from './companies.ts'
import type { Config } from './config.ts'
import type { TadeEvent } from './events.ts'
import { companyOf, groupOf, groupTitle } from './groups.ts'
import {
  accountSaid,
  type Carrier,
  type Holds,
  hasLinks,
  linkedTo,
  linksInUse,
  mayBeSent,
  mayLink,
  type Sender,
  seesEveryProject,
  sendRefused,
} from './links.ts'
import { type Note, scopesOf } from './memory.ts'
import { ownSignInOn } from './own-sign-in.ts'
import { placeKey, projectOfPlace } from './places.ts'
import { isOwnSignIn, orchestratorAccount } from './project.ts'
import { TADE } from './tade-id.ts'
import type { OwnerTold, Whose } from './thread-owners.ts'

// Which orchestrators there are, and what each may hear of.
//
// **One for every project, or one per company** (`orchestrator.per_company`), and only the
// person says which. With one per company, each company (`companies.ts`) has its own
// conversation, account and model, and hears of its own projects alone. The person's own,
// called Tade, is for the whole system: Tade itself, projects of no company, and the
// companies they said it may also reach (`groups.<name>.tade_reaches`).
//
// **What an orchestrator may hear of is worked out here and nowhere else** (`mayHear`), out
// of the config as it is now. Everything told to one asks: its prompt and briefing, each
// message of Tade's, every tool's answer. What nobody can place is told to none.
//
// Pure, over the config.

export { TADE }

/** What the person calls it. */
export const TADE_NAME = 'Tade'
const OWN_NAME = TADE_NAME.toLowerCase()

/** As much of a config as says which orchestrators there are. */
export type Orchestrated = Pick<
  Config,
  'accounts' | 'groups' | 'orchestrator' | 'projects' | 'workers'
>

/** Whether each company has an orchestrator of its own. */
export function perCompany(config: Pick<Config, 'orchestrator'>): boolean {
  return config.orchestrator.per_company === true
}

/** Every orchestrator there is, Tade first: Tade alone, or with one for each company. */
export function orchestratorsOf(config: Orchestrated): string[] {
  return perCompany(config) ? [TADE, ...companiesOf(config)] : [TADE]
}

/** What an orchestrator is called on screen. */
export function orchestratorName(config: Pick<Config, 'groups'>, id: string): string {
  return id === TADE ? TADE_NAME : groupTitle(config, id)
}

/** Whose a project is: its company's, or Tade's. Null is about no project, which is Tade's. */
export function orchestratorFor(config: Orchestrated, project: string | null): string {
  if (!perCompany(config)) return TADE
  return companyOf(config, project) ?? TADE
}

/**
 * The orchestrator a channel's owner is, by id: Tade where there is one orchestrator, or where
 * nobody else was named. A group that is no company any more keeps its own id, which no
 * orchestrator has: what was said in its channels was said to it, never to Tade.
 */
export function ownerId(config: Orchestrated, owner: OwnerTold): string {
  if (!perCompany(config) || owner === null) return TADE
  if (!owner.startsWith('project:')) return owner
  const project = owner.slice('project:'.length)
  return Object.hasOwn(config.projects, project) ? orchestratorFor(config, project) : owner
}

/** Whether an orchestrator may hear of a project. One Tade does not have open is nobody's to hear of. */
export function mayHear(config: Orchestrated, id: string, project: string): boolean {
  if (!perCompany(config)) return id === TADE
  if (!Object.hasOwn(config.projects, project)) return false
  const company = companyOf(config, project)
  if (id !== TADE) return company === id
  return company === null || config.groups[company]?.tade_reaches === true
}

/** The projects an orchestrator may hear of, in the order they are written. */
export function heardOf(config: Orchestrated, id: string): string[] {
  return Object.keys(config.projects).filter((project) => mayHear(config, id, project))
}

/** What an orchestrator's conversation may have in it, as the gate reads it. */
export function holdsOf(config: Orchestrated, id: string): Holds {
  return perCompany(config)
    ? { projects: heardOf(config, id) }
    : { projects: [], every: id === TADE }
}

/** Whether an orchestrator hears of everything there is, so nothing has to be kept from it. */
export function hearsAll(config: Orchestrated, id: string): boolean {
  if (!perCompany(config)) return id === TADE
  // A company with no project yet is still one it may not be told of.
  return (
    id === TADE &&
    companiesOf(config).every((company) => config.groups[company]?.tade_reaches === true)
  )
}

/**
 * Whether what an orchestrator writes may go to an agent, or a chat, on `account` as it is
 * written. **A company's own writes freely to its agents**: it has heard of nothing else.
 * One that hears of more never does to an agent of a project that links accounts, and to
 * any other only where that account may be sent all it has heard of. Elsewhere it gives
 * the person's own words and pointers alone (`host-words.ts`).
 */
export function writesFreely(
  config: Orchestrated,
  id: string,
  agent: Pick<Sender, 'agentOf' | 'of'>,
  account: Carrier,
): boolean {
  if (!linksInUse(config)) return true
  const { agentOf, of } = agent
  // A thread's agent is its channel's owner's, and nobody else writes to it.
  if (of !== undefined)
    return of === id && sendRefused(config, { projects: [], of }, account) === null
  if (id !== TADE) return agentOf !== undefined && mayHear(config, id, agentOf)
  if (agentOf !== undefined && hasLinks(config, agentOf)) return false
  return perCompany(config)
    ? sendRefused(config, holdsOf(config, id), account) === null
    : seesEveryProject(config, account)
}

/**
 * What an agent, or a chat, may have been told of besides its own project by the
 * orchestrator that writes to it freely, or null where none does.
 */
export function mayHaveHeard(config: Orchestrated, sender: Sender, account: Carrier): Holds | null {
  if (!linksInUse(config)) return null
  const id = sender.of ?? orchestratorFor(config, sender.agentOf ?? null)
  return writesFreely(config, id, sender, account) ? holdsOf(config, id) : null
}

/**
 * Why a conversation on `from` may not go on as `to`: what `sendRefused` says of all it
 * may have in it, with what it could be told where it was.
 */
export function moveRefused(
  config: Orchestrated,
  sender: Sender,
  from: Carrier,
  to: Carrier,
): string | null {
  const heard = mayHaveHeard(config, sender, from)
  return sendRefused(
    config,
    {
      ...sender,
      projects: [...new Set([...sender.projects, ...(heard?.projects ?? [])])],
      every: sender.every === true || heard?.every === true,
    },
    to,
  )
}

/**
 * Why an orchestrator's conversation may not go on, by what is in it: a project it may not
 * hear of any more, since the person took it from it or it changed hands. Null where it may.
 */
export function heardTooMuch(config: Orchestrated, id: string, holds: Holds): string | null {
  if (!perCompany(config)) return null
  const name = orchestratorName(config, id)
  if (holds.every)
    return `This conversation may have every project in it, and ${name} may not hear of every one.`
  // One that is closed is the gate's to judge: nothing here says whose it was.
  const not = holds.projects.filter(
    (one) => Object.hasOwn(config.projects, one) && !mayHear(config, id, one),
  )
  return not.length === 0
    ? null
    : `This conversation has ${not.join(', ')} in it, which ${name} may not hear of any more.`
}

/** The folder under Tade's home an orchestrator's conversations are kept in. */
export function orchestratorFolder(config: Pick<Config, 'orchestrator'>, id: string): string {
  if (!perCompany(config)) return 'orchestrator'
  return id === TADE ? 'orchestrator-own' : `orchestrator-for-${id}`
}

/**
 * The folders an orchestrator's conversation is read back out of, newest first. Tade's goes on
 * into the one it had for every project, to read on screen: nothing hands it to a model.
 */
export function orchestratorFolders(config: Pick<Config, 'orchestrator'>, id: string): string[] {
  const own = orchestratorFolder(config, id)
  return id === TADE && perCompany(config) ? [own, 'orchestrator'] : [own]
}

/** Where a setting of an orchestrator's own is written: `model` at `groups.acme.orchestrator.model`. */
export function orchestratorAt(id: string, key: string): string {
  return id === TADE ? `orchestrator.${key}` : `groups.${id}.orchestrator.${key}`
}

/** What turning one per company on or off does, a line each, said before it is saved. */
export function switchSays(config: Orchestrated, on: boolean): string[] {
  if (!on)
    return [
      'One orchestrator sees and controls every project again, in the conversation it had before.',
      'Each company’s conversation is kept, and picked up if you turn this on again.',
      ...(linksInUse(config)
        ? [
            'It runs only on an account you marked as allowed to see every project, and gives agents of a company your own words and pointers.',
          ]
        : []),
    ]
  const apart = { ...config, orchestrator: { ...config.orchestrator, per_company: true } }
  const companies = companiesOf(config)
  const unset = companies.filter((one) => orchestratorUnset(apart, one) !== null)
  const named = (all: readonly string[]) => all.map((one) => groupTitle(config, one)).join(', ')
  return [
    companies.length === 0
      ? 'No project group is a company yet, so only Tade is there until you mark one.'
      : `${named(companies)} each get a conversation of their own, which starts empty and hears of that company’s projects alone.`,
    'Tade starts an empty conversation for itself and projects of no company. The one you have now is kept: scroll back past the start of Tade’s to read it. No company’s orchestrator is told any of it.',
    'Turn this off again and that conversation goes on where it was.',
    ...(hearsAll(apart, TADE)
      ? []
      : [
          'While a company is kept from Tade, Tade has no shell and reads files of its own projects alone.',
        ]),
    ...(unset.length > 0 ? [`Still to choose: which account ${named(unset)} runs on.`] : []),
  ]
}

/** What letting Tade reach a company, or taking that away, does: said before it is saved. */
export function reachSays(config: Orchestrated, company: string, on: boolean): string[] {
  const name = groupTitle(config, company)
  if (!on)
    return [
      `Tade is told nothing of ${name} any more. Its conversation has ${name} in it, so it starts an empty one; the one before is kept.`,
    ]
  const account = accountSaid(config, tadeAccount(config))
  return [
    `Everything of ${name}’s that Tade hears of is sent to ${account}, the account Tade runs on.`,
    `Tade can start and steer ${name}’s agents, with your own words and pointers alone.`,
    ...(seesEveryProject(config, tadeAccount(config))
      ? []
      : [
          `${account} must be marked as allowed to see it first: \`tade accounts every-project ${tadeAccount(config) ?? 'default'} on\`.`,
        ]),
  ]
}

/** The account Tade is set to run on, null for the own sign-in. */
function tadeAccount(config: Orchestrated): string | null {
  return orchestratorAccount(config as Config)
}

/**
 * Why Tade cannot answer as it is set up, in words that say what to do, or null: the account
 * it runs on may not be sent something its conversation may have in it. The gate refuses at
 * the send (`sendRefused`), which is in the middle of a conversation; this is the same rule
 * asked of the config, before anything is said.
 */
export function tadeHeld(config: Orchestrated): string | null {
  const account = tadeAccount(config)
  const holds = holdsOf(config, TADE)
  const carries = (one: string | null) => sendRefused(config, holds, one) === null
  if (carries(account)) return null
  const name = accountSaid(config, account)
  const others = [
    ...(ownSignInOn(config as Config) ? [null] : []),
    ...Object.keys(config.accounts).filter(
      (one) =>
        config.accounts[one]?.harness === config.orchestrator.harness &&
        config.accounts[one]?.kind !== 'api-key',
    ),
  ].filter(carries)
  const move =
    others.length === 0
      ? ''
      : `have Tade run on ${others.map((one) => accountSaid(config, one)).join(' or ')} (Settings › Talking to Tade)`
  const fix = (also: string) => {
    const ways = [move, also].filter((one) => one !== '').join(', or ')
    return ways === '' ? '' : ` ${ways[0]?.toUpperCase()}${ways.slice(1)}.`
  }
  // A company's account may carry nothing of another's, marked or not.
  const mark =
    companyOfAccount(config, account) === null
      ? `mark ${name} with \`tade accounts every-project ${account ?? 'default'} on\``
      : ''
  if (holds.every)
    return `Tade runs on ${name}, which may not see every project, so Tade cannot answer.${fix(
      mark,
    )}`
  const not = holds.projects.filter((project) => !mayBeSent(config, project, account))
  if (not.length === 0)
    return `Tade runs on ${name}, which carries only the projects linked to it, and none of them is Tade’s, so Tade cannot answer.${fix('')}`
  const link = not.filter((project) => mayLink(config, project, account))
  return `Tade runs on ${name}, which may not be sent ${not.join(', ')}, so Tade cannot answer once ${not.length === 1 ? 'it is' : 'one of them is'} in the conversation.${fix(
    link.length === not.length
      ? link.map((one) => `\`tade links add ${one} ${account ?? 'default'}\``).join(' and ')
      : mark,
  )}`
}

/**
 * Why a config may not be saved after `before`: Tade would reach a company from an account
 * not marked for it, a company's orchestrator run on an account that is not its own, or Tade
 * be moved off an account it can answer on to one it cannot. A link that leaves Tade held is
 * no refusal: it says so and asks first (`linking.ts`).
 */
export function orchestratorsRefused(before: Orchestrated, after: Orchestrated): string | null {
  for (const company of companiesOf(after)) {
    const now = after.groups[company]
    if (
      now?.tade_reaches === true &&
      before.groups[company]?.tade_reaches !== true &&
      !seesEveryProject(after, tadeAccount(after))
    )
      return `${reachSays(after, company, true)[2] ?? ''} Nothing was saved.`
    const account = now?.orchestrator?.account
    if (account !== undefined && account !== before.groups[company]?.orchestrator?.account) {
      const why = orchestratorUnset(
        { ...after, orchestrator: { ...after.orchestrator, per_company: true } },
        company,
      )
      if (why !== null) return why
    }
  }
  if (tadeAccount(after) !== tadeAccount(before) && tadeHeld(before) === null) {
    const held = tadeHeld(after)
    if (held !== null) return `${held} Nothing was saved.`
  }
  return null
}

/** How an orchestrator is run: what the person chose for it, the own one's settings for the rest. */
export function orchestratorSettings(config: Orchestrated, id: string): Config['orchestrator'] {
  if (id === TADE) return config.orchestrator
  const {
    account: _a,
    model: _m,
    provider: _p,
    thinking: _t,
    when_full: _w,
    ...shared
  } = config.orchestrator
  const { account, ...chosen } = config.groups[id]?.orchestrator ?? {}
  return {
    ...shared,
    harness: 'durable',
    ...chosen,
    // The own sign-in is what an unset account means to whoever reads this.
    ...(account === undefined || isOwnSignIn(config as Config, 'durable', account)
      ? {}
      : { account }),
  }
}

/**
 * Why an orchestrator cannot run as it is set up, in words that say what to do, or null.
 * A company's runs on one account, chosen for it and its company's own.
 */
export function orchestratorUnset(config: Orchestrated, id: string): string | null {
  if (id === TADE) return null
  const name = orchestratorName(config, id)
  if (!companiesOf(config).includes(id))
    return `${name} is not a company any more, so it has no orchestrator.`
  const own = accountsOfCompany(config, id)
  const said = config.groups[id]?.orchestrator?.account
  const choose = `Choose one in Settings › Project groups › ${name}, or with \`tade companies orchestrator ${id} <account>\``
  if (said === undefined)
    return own.length === 0
      ? `${name}'s orchestrator has no account to run on: ${name} has none yet. Give it one with \`tade companies add ${id} <account>\`.`
      : `${name}'s orchestrator has no account to run on yet. ${choose}: ${own.map((one) => accountSaid(config, one)).join(', ')}.`
  const account = isOwnSignIn(config as Config, 'durable', said) ? null : said
  return companyOfAccount(config, account) === id
    ? null
    : `${name}'s orchestrator is set to run on ${said}, which is not ${name}'s. ${choose}.`
}

/**
 * The config as an orchestrator is told of it and run by it: its own projects, the groups
 * they are in, the accounts it may know of, and its own account and model as `orchestrator`.
 * The whole config where nothing is kept from it.
 */
export function configFor<T extends Config>(config: T, id: string): T {
  if (hearsAll(config, id)) return config
  const heard = new Set(heardOf(config, id))
  const kept = <V>(of: Record<string, V>, is: (name: string) => boolean): Record<string, V> =>
    Object.fromEntries(Object.entries(of).filter(([name]) => is(name)))
  const groups = new Set([...heard].flatMap((project) => groupOf(config, project) ?? []))
  const knows = (company: string | null) =>
    id === TADE ? company === null || config.groups[company]?.tade_reaches === true : company === id
  // A company's account its projects link is one of the person's to it, and whose it is stays unsaid.
  const linked = accountsLinked(config, id)
  const own = knows(companyOfAccount(config, null)) || linked.has(null)
  return {
    ...config,
    projects: kept(config.projects, (name) => heard.has(name)),
    groups: kept(config.groups, (name) => name === id || groups.has(name)),
    accounts: Object.fromEntries(
      Object.entries(config.accounts).flatMap(([name, account]) => {
        if (knows(account.company ?? null)) return [[name, account]]
        const { company: _company, who: _who, ...rest } = account
        return linked.has(name) ? [[name, rest]] : []
      }),
    ),
    workers: own ? config.workers : { ...config.workers, default_names: {} },
    orchestrator: orchestratorSettings(config, id),
  }
}

/** The accounts linked by the projects an orchestrator hears of, null for the own sign-in. */
export function accountsLinked(config: Orchestrated, id: string): ReadonlySet<string | null> {
  return new Set(heardOf(config, id).flatMap((project) => linkedTo(config, project)))
}

/** The project a task or a scope is of. */
const projectOf = (task: string): string => task.split('/')[0] ?? ''

/** Tasks that are no project's: a chat, and what runs here for nobody. They are Tade's. */
const NO_PROJECT: ReadonlySet<string> = new Set(['chats', 'here'])

/**
 * Whether an orchestrator may hear of a task. **A thread's agent (`here/<topic>`) is its
 * channel's owner's and nobody else's** (`whose`, as of a journal line where one is given),
 * even Tade's where it may reach that company: its projects are what Tade reaches. Where
 * whose it is was not handed in, nobody hears of it.
 */
export function mayHearTask(
  config: Orchestrated,
  id: string,
  task: string,
  whose?: Whose,
  seq?: number,
): boolean {
  if (!perCompany(config)) return id === TADE
  if (task.startsWith('channel:')) return mayHearPlace(config, id, task, whose, seq)
  const project = projectOf(task)
  const topic = Object.hasOwn(config.projects, project) ? null : topicOfAgent(task)
  if (topic !== null) {
    const owner = whose?.topic(topic, seq)
    return owner !== undefined && ownerId(config, owner) === id
  }
  if (NO_PROJECT.has(project) && !Object.hasOwn(config.projects, project)) return id === TADE
  return mayHear(config, id, project)
}

/**
 * Every name an orchestrator may not hear: projects, what they are shown as, their companies,
 * and those companies' accounts but the ones its own projects link.
 */
export function unheardNames(config: Orchestrated, id: string): string[] {
  if (hearsAll(config, id)) return []
  const companies = companiesOf(config).filter((company) =>
    id === TADE ? config.groups[company]?.tade_reaches !== true : company !== id,
  )
  const linked = accountsLinked(config, id)
  const projects = Object.entries(config.projects).flatMap(([name, { title }]) =>
    mayHear(config, id, name) ? [] : [name, ...(title ? [title] : [])],
  )
  return [
    ...projects,
    ...companies.flatMap((one) => [one, groupTitle(config, one)]),
    ...Object.keys(config.accounts).filter(
      (one) => companies.includes(companyOfAccount(config, one) ?? '') && !linked.has(one),
    ),
  ]
}

/**
 * Whether a text names something an orchestrator may not hear of, by name or by a
 * project's folder. A name may be an ordinary word, so this keeps back more than it must
 * and never less: it is asked of what Tade writes, never of the person's own words.
 */
export function namesUnheard(config: Orchestrated, id: string, text: string): boolean {
  if (text === '' || hearsAll(config, id)) return false
  const words = text.toLowerCase()
  const inWord = (one: string | undefined) => one !== undefined && /[\p{L}\p{N}_-]/u.test(one)
  const has = (name: string): boolean => {
    const want = name.toLowerCase()
    for (let at = words.indexOf(want); want && at >= 0; at = words.indexOf(want, at + 1))
      if (!inWord(words[at - 1]) && !inWord(words[at + want.length])) return true
    return false
  }
  return (
    // Every sentence of Tade's may say its own name, and a project may be called that too.
    unheardNames(config, id).some((name) => name.toLowerCase() !== OWN_NAME && has(name)) ||
    Object.entries(config.projects).some(
      ([name, { root }]) => !mayHear(config, id, name) && text.includes(root),
    )
  )
}

/** A thread as whose it is is asked of it: its key, its project, and the place it is homed in. */
export interface ThreadAsked {
  key: string
  project?: string | null
  home?: string | null
}

/** Whose a project or a task is, by id; a thread's agent (`here/<topic>`) and a channel (`channel:<id>`) their owner's. */
export function orchestratorAbout(
  config: Orchestrated,
  about: string | null,
  whose?: Whose,
): string {
  if (about?.startsWith('channel:')) return ownerId(config, whose?.place(about) ?? null)
  const project = about === null ? null : projectOf(about)
  const topic =
    about === null || Object.hasOwn(config.projects, project ?? '') ? null : topicOfAgent(about)
  return topic === null
    ? orchestratorFor(config, project)
    : ownerId(config, whose?.topic(topic) ?? null)
}

/**
 * Whose a thread is, by the orchestrator's id: a topic its channel's owner's, any other its
 * project's, and one that is no project's its place's.
 */
export function orchestratorOfThread(
  config: Orchestrated,
  { key, project = null, home = null }: ThreadAsked,
  whose?: Whose,
): string {
  if (key.startsWith('topic:'))
    return ownerId(
      config,
      whose?.topic(key) ?? (home === null ? null : (whose?.place(home) ?? null)),
    )
  if (project !== null) return orchestratorFor(config, project)
  return ownerId(config, home === null ? null : (whose?.place(home) ?? null))
}

/** Whether an orchestrator may hear of a thread: a topic or nobody's its owner alone, any other whoever hears of its project. */
export function mayHearThread(
  config: Orchestrated,
  id: string,
  thread: ThreadAsked,
  whose?: Whose,
): boolean {
  if (!perCompany(config)) return id === TADE
  const { project = null } = thread
  return thread.key.startsWith('topic:') || project === null
    ? orchestratorOfThread(config, thread, whose) === id
    : mayHear(config, id, project) || (id === TADE && !Object.hasOwn(config.projects, project))
}

/** A schedule as whose it is is asked of it: its project, and where its runs are posted. */
export interface ScheduleAsked {
  project: string
  posts?: { place?: string | undefined; thread?: string | undefined } | undefined
}

/** Where a schedule posts, as whose it is is asked (`orchestratorAbout`); null where it says nowhere. */
function postsAt({ posts }: ScheduleAsked): string | null {
  if (posts?.thread?.startsWith('topic:')) return `here/${posts.thread.slice('topic:'.length)}`
  return posts?.place?.startsWith('channel:') ? posts.place : null
}

/**
 * What a schedule is about, as whose it is is asked (`orchestratorAbout`, `mayHearTask`): its
 * project, and one that is nobody's the channel or the topic it posts in.
 */
export function scheduleAbout(config: Orchestrated, one: ScheduleAsked): string {
  return Object.hasOwn(config.projects, one.project) ? one.project : (postsAt(one) ?? one.project)
}

/**
 * Whether a schedule would post what one orchestrator does into another's channel: a run of a
 * project's there would tell its company's work to whoever answers in it.
 */
export function postsElsewhere(config: Orchestrated, one: ScheduleAsked, whose?: Whose): boolean {
  if (!perCompany(config)) return false
  const into = postsAt(one)
  if (into === null) return false
  const about = scheduleAbout(config, one)
  return orchestratorAbout(config, into, whose) !== orchestratorAbout(config, about, whose)
}

/** Whether an orchestrator may hear of a channel (`channel:<id>`): its owner's alone, as of a line. */
export function mayHearPlace(
  config: Orchestrated,
  id: string,
  place: string,
  whose?: Whose,
  seq?: number,
): boolean {
  if (!perCompany(config)) return id === TADE
  const key = placeKey(place)
  if (key === null) return id === TADE
  const project = projectOfPlace(key)
  if (project !== null && Object.hasOwn(config.projects, project))
    return mayHear(config, id, project)
  const owner = whose?.place(key, seq)
  return owner !== undefined && ownerId(config, owner) === id
}

/** A topic, or a topic's agent, as a text names one. */
const TOPIC_NAMED = /(?<![\p{L}\p{N}_./-])(?:topic:|here\/)([a-z0-9]+)/giu

/**
 * Whether a text points at something an orchestrator may not hear of beyond doubt: a task
 * of such a project, a path in its folder, or a thread of another's channel. Asked of every
 * answer it is handed, where a project called `web` may not keep back each sentence with
 * that word in it.
 */
export function pointsUnheard(
  config: Orchestrated,
  id: string,
  text: string,
  whose?: Whose,
): boolean {
  if (text === '') return false
  if (perCompany(config) && whose !== undefined && !Object.hasOwn(config.projects, 'here'))
    for (const [, named] of text.matchAll(TOPIC_NAMED)) {
      const topic = named?.toLowerCase() ?? ''
      // One nobody started is only a word that reads like one.
      if (whose.topic(`topic:${topic}`) === undefined) continue
      if (!mayHearTask(config, id, `here/${topic}`, whose)) return true
    }
  if (hearsAll(config, id)) return false
  return Object.entries(config.projects).some(([name, { root }]) => {
    if (mayHear(config, id, name)) return false
    if (text.includes(root)) return true
    const at = new RegExp(
      `(?<![\\p{L}\\p{N}_./-])${name.replace(/[^\w-]/g, '\\$&')}/[a-z0-9]`,
      'iu',
    )
    return at.test(text)
  })
}

/**
 * What an agent of `project` may not be told of, or of any agent where it is null: every
 * other project whose content the accounts it runs on may not be sent (`mayBeSent`), by
 * name, title and folder; every other company; and those companies' accounts, by name and
 * folder. One of its own company never is. Asked of the whole config, never the one an
 * orchestrator is told: the person may paste anything into any conversation.
 */
export function keptFrom(
  config: Orchestrated,
  project: string | null,
): { names: string[]; paths: string[] } {
  const own = companyOf(config, project)
  const others = new Set(companiesOf(config).filter((company) => company !== own))
  const carriers = project === null ? [] : linkedTo(config, project)
  const kept = (name: string): boolean => {
    if (name === project) return false
    if (project === null) return true
    const theirs = companyOf(config, name)
    if (own !== null && theirs === own) return false
    if (carriers.length > 0) return carriers.some((one) => !mayBeSent(config, name, one))
    // Where it links nothing, what it runs on is not known: a company's or a linked project is kept.
    return own !== null || theirs !== null || hasLinks(config, name)
  }
  const projects = Object.entries(config.projects).filter(([name]) => kept(name))
  const accounts = Object.entries(config.accounts).filter(([name]) =>
    others.has(companyOfAccount(config, name) ?? ''),
  )
  // A folder written from ~ is said from a home too: `/Users/x/.claude-y` names `~/.claude-y`.
  const said = (path: string) => (path.startsWith('~/') ? path.slice(1) : path)
  return {
    names: [
      ...projects.flatMap(([name, { title }]) => [name, ...(title ? [title] : [])]),
      ...[...others].flatMap((one) => [one, groupTitle(config, one)]),
      ...accounts.map(([name]) => name),
    ],
    paths: [
      ...projects.map(([, { root }]) => said(root)),
      ...accounts.flatMap(([, { folder }]) => (folder ? [said(folder)] : [])),
    ],
  }
}

/**
 * The things in a text an agent of `project` may not be told of (`keptFrom`), each once.
 * A name may be an ordinary word, so this finds more than it must and never less: what it
 * finds is put to the person, never dropped.
 */
export function namesKept(config: Orchestrated, project: string | null, text: string): string[] {
  if (text === '') return []
  const { names, paths } = keptFrom(config, project)
  const words = text.toLowerCase()
  // A slug's parts are words: `copy-of-harbour` names harbour.
  const inWord = (one: string | undefined) => one !== undefined && /[\p{L}\p{N}_]/u.test(one)
  const has = (name: string): boolean => {
    const want = name.toLowerCase()
    for (let at = words.indexOf(want); want && at >= 0; at = words.indexOf(want, at + 1))
      if (!inWord(words[at - 1]) && !inWord(words[at + want.length])) return true
    return false
  }
  return [
    ...new Set([
      ...names.filter((name) => name.toLowerCase() !== OWN_NAME && has(name)),
      ...paths.filter((path) => path.length > 1 && text.includes(path)),
    ]),
  ]
}

/**
 * What a thread is about, by its key, as `mayHearTask` is asked of it: its task or project, a
 * topic's agent whether or not it has one, and any other Tade's.
 */
export function threadIs(key: string): string {
  const at = key.indexOf(':')
  const kind = key.slice(0, at)
  if (kind === 'topic') return `here/${key.slice(at + 1)}`
  return ['task', 'general', 'review'].includes(kind) ? key.slice(at + 1) : 'here'
}

/** Which orchestrator a journal line was written for: absent on every line from before there were several. */
export function writtenFor(event: Pick<TadeEvent, 'detail'>): string | null {
  return typeof event.detail.with === 'string' ? event.detail.with : null
}

/** What a line about one orchestrator says of whose it is, where there are several. */
export function forOrchestrator(config: Orchestrated, id: string): { with?: string } {
  return perCompany(config) ? { with: id } : {}
}

/** How an orchestrator runs: read by the one it is about alone. */
const HOW_IT_RUNS: ReadonlySet<string> = new Set([
  'orchestrator_started',
  'orchestrator_heard',
  'orchestrator_untold',
  'orchestrator_told',
  'orchestrator_compacted',
  'orchestrator_fresh',
])

/** What was said to one, or it did: whoever's it is where it says, and where nothing says so, no one's. */
const ITS_WORDS: ReadonlySet<string> = new Set([
  'said',
  'said_back',
  'tool_call',
  'question_asked',
  'question_answered',
  'question_withdrawn',
  'inbox_handed',
  'inbox_back',
  'persona_proposed',
  'persona_decided',
])

/**
 * What makes work. On 1 Jan 2027 `theirs` on these said the person asked for it, which is
 * `their_words` now: read as the person's alone, it hid a company's new task from the
 * orchestrator that made it, and no agent could be started on it.
 */
const MADE: ReadonlySet<string> = new Set(['task_created', 'thread_started'])

/**
 * Whether an orchestrator may read a journal line. A line about a task, a project or a
 * schedule is its project's (`scheduled` says a schedule's), what was said is whoever it was
 * said to's, and any other is Tade's where it names nothing kept from it. **A line nobody
 * can place is read by none of them**: what was said before there were several was said to
 * the one that heard of everything.
 */
export function mayRead(
  config: Orchestrated,
  id: string,
  event: TadeEvent,
  scheduled: (schedule: string) => string | null = () => null,
  whose?: Whose,
): boolean {
  const by = writtenFor(event)
  if (HOW_IT_RUNS.has(event.type)) return by === (perCompany(config) ? id : null)
  if (hearsAll(config, id) && !perCompany(config)) return true
  // The person's alone: a path another project's folder is at names nobody it could be told by.
  if (event.detail.theirs === true && !MADE.has(event.type) && !hearsAll(config, id)) return false
  const { project, schedule, thread } = event.detail
  // A channel's line is its owner's as it was written: made, named, given on.
  const places = [event.detail.place, event.detail.into, event.detail.home].filter(
    (place): place is string => typeof place === 'string' && place.startsWith('channel:'),
  )
  if (places.some((place) => !mayHearPlace(config, id, place, whose, event.seq))) return false
  const about = [
    ...(event.task === null ? [] : [event.task]),
    ...(typeof project === 'string' && project !== '' ? [project] : []),
    ...(typeof schedule === 'string' ? [scheduled(schedule) ?? '?'] : []),
    // A topic's line is whoever's it was said to; one that does not say is its channel's owner's.
    ...(event.task === null &&
    typeof thread === 'string' &&
    (by === null || !/^(here$|here\/)/.test(threadIs(thread)))
      ? [threadIs(thread)]
      : []),
  ]
  if (about.some((one) => !mayHearTask(config, id, one, whose, event.seq))) return false
  if (about.length === 0) {
    if (by !== null) return by === id
    // A channel's own line, heard above: whoever's the channel is.
    if (places.length > 0) return true
    if (id !== TADE || ITS_WORDS.has(event.type)) return false
  } else if (event.type === 'said' && by !== null && by !== id) return false
  return !namesUnheard(config, id, JSON.stringify(event.detail))
}

/**
 * The notes an orchestrator is told: those about its projects alone, and Tade those about
 * everything. A company's is told no headline: the note is the person's words, and the
 * headline may be Tade's, which has heard of more.
 */
export function notesFor(
  config: Orchestrated,
  id: string,
  notes: readonly Note[],
  whose?: Whose,
): Note[] {
  if (hearsAll(config, id)) return [...notes]
  return notes
    .filter((note) =>
      note.scope === null
        ? id === TADE
        : scopesOf(note).every((scope) => scope !== null && mayHearTask(config, id, scope, whose)),
    )
    .map((note) => {
      if (id === TADE || !note.summary) return note
      const { summary: _, ...words } = note
      return words
    })
}

/**
 * A journal line as an orchestrator reads it, or null where it may not. One another
 * orchestrator wrote, about work both may hear of, is what happened without a word of what
 * it said: Tade may have heard of more than the company whose work it is about.
 */
export function readAs(
  config: Orchestrated,
  id: string,
  event: TadeEvent,
  scheduled?: (schedule: string) => string | null,
  whose?: Whose,
): TadeEvent | null {
  if (!mayRead(config, id, event, scheduled, whose)) return null
  const by = writtenFor(event)
  if (by === null || by === id || !perCompany(config)) return event
  return { ...event, detail: wordless(event.detail) as TadeEvent['detail'] }
}

function wordless(value: unknown): unknown {
  if (typeof value === 'string') return /\s/.test(value) ? '' : value
  if (Array.isArray(value)) return value.map(wordless)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, wordless(one)]))
}
