import {
  type Allowable,
  accountFor,
  accountSaid,
  allowedTo,
  type Carrier,
  type Config,
  extensionEnabled,
  findSecret,
  freelyTold,
  type Holds,
  hasLinks,
  isOwnSignIn,
  linkedTo,
  linkRows,
  linksInUse,
  linksWith,
  linksWithout,
  modelRefused,
  outsideRefused,
  rowSaid,
  type Sender,
  senderOfTask,
  sendRefused,
  signInChosen,
  TASK_SIZES,
  type TaskSize,
  type ThinkingLevel,
  workSaid,
  workWord,
} from '@tade/core'
import { type AccountStatus, identityOf } from '@tade/harnesses-core'
import type { KeptWrite } from './config-kept.ts'
import { howToAllow } from './given.ts'
import type { Asked } from './own-folders.ts'
import type { LaneRecord } from './registry.ts'

// Linking an account to a project, taking a link away, and marking an account
// as allowed to see every project (`core/src/links.ts` says what each means).
//
// **Nothing is saved until the person has read what would stop.** Each is asked
// twice: once to be told (`linkingSays`), and once with what they were told
// (`seen`). Where that is not what it would do any more, it says the new answer
// and saves nothing.

const HARNESS = 'durable'

export type LinkChange =
  /** One more row, or one changed: the account, and what of `ProjectLink` was said. */
  | {
      do: 'link'
      project: string
      account: string
      model?: string | undefined
      for?: TaskSize[] | undefined
      thinking?: ThinkingLevel | undefined
      /** Tried before the others. */
      first?: boolean | undefined
    }
  /** An account, or one model of it. */
  | { do: 'unlink'; project: string; account: string; model?: string | undefined }
  /** Every link of a project: it goes to any account nobody links again. */
  | { do: 'clear'; project: string }
  | { do: 'every'; account: string; on: boolean }
  /** One thing a linked project's agents are given beside the fixed list, by name (`given.ts`). */
  | Allowing<'allow'>
  | Allowing<'disallow'>

interface Allowing<How extends 'allow' | 'disallow'> {
  do: How
  project: string
  what: Allowable
  name: string
}

/** What these acts need of the workbench. */
export interface LinkHost {
  readonly config: Config
  /** The agents working now. */
  working(): Promise<LaneRecord[]>
  /** Who receives what a running agent sends: its account, or a provider's own sign-in. */
  carrier(lane: LaneRecord): Promise<Carrier>
  /** The model a running agent is on; undefined where nothing said. */
  model(lane: LaneRecord): Promise<string | undefined>
  /** Why an account cannot run a model, or think that hard on it, by what it said it has; null where it can, or never said. */
  lacks(
    account: string | null,
    model: string,
    thinking: ThinkingLevel | undefined,
  ): Promise<string | null>
  /** Who would receive what new agents of a project on `account` send, whatever size or role they have. */
  carriers(project: string | null, account: string | null): Carrier[]
  /** The same for the orchestrator. */
  thinks(): Carrier
  /** What a project's agents would not be given under a config, a line each. */
  held(after: Config, project: string): string[]
  /** Why there is nothing of that name here to allow, or null. */
  missing(what: Allowable, name: string): string | null
  /** Who an account is signed in as, asked now. */
  signedIn(account: string | null): Promise<AccountStatus>
  write(writes: readonly KeptWrite[], asked?: Asked): Promise<void>
  note(detail: Record<string, unknown>): Promise<void>
}

const list = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** The account a change names, or why it can name none. */
function accountOf(config: Config, said: string): string | null {
  const name = signInChosen(config, HARNESS, said.trim())
  if (name === null) return null
  const account = config.accounts[name]
  if (!account) throw new Error(`no account called ${name}`)
  if (account.kind === 'api-key')
    throw new Error(
      `${name} is paid for with an API key, and agents do not run on its key yet: they would go out on your own sign-in instead`,
    )
  return name
}

/** What a change writes, and the config as it is after. */
function changed(
  config: Config,
  change: LinkChange,
  who: string | null,
): { after: Config; writes: KeptWrite[] } {
  const after = structuredClone(config)
  if (change.do === 'every') {
    const name = accountOf(config, change.account)
    const value = change.on ? true : undefined
    const account = name === null ? undefined : after.accounts[name]
    if (account) account.every_project = value
    else after.workers.own_every_project = value
    const key = name === null ? 'workers.own_every_project' : `accounts.${name}.every_project`
    return { after, writes: [{ key, value }] }
  }
  const project = after.projects[change.project]
  if (!project) throw new Error(`no project called ${change.project}`)
  if (change.do === 'allow' || change.do === 'disallow') {
    const { what, name } = change
    if (!hasLinks(config, change.project))
      throw new Error(
        `${change.project} has no linked accounts, so its agents are given everything already`,
      )
    const had = allowedTo(config, change.project, what)
    if ((change.do === 'allow') === had.includes(name))
      throw new Error(
        `${name} is ${change.do === 'allow' ? 'allowed' : 'not allowed'} for ${change.project} already`,
      )
    const names = change.do === 'allow' ? [...had, name].sort() : had.filter((one) => one !== name)
    project.allow = { ...project.allow, [what]: names }
    return {
      after,
      writes: [
        {
          key: `projects.${change.project}.allow.${what}`,
          value: names.length > 0 ? names : undefined,
        },
      ],
    }
  }
  const key = `projects.${change.project}.links`
  if (change.do === 'clear') {
    delete project.links
    // What was allowed goes too, or linking it again would allow it unasked.
    const allowed = project.allow !== undefined
    delete project.allow
    return {
      after,
      writes: [
        { key, value: undefined },
        ...(allowed ? [{ key: `projects.${change.project}.allow`, value: undefined }] : []),
      ],
    }
  }
  const name = accountOf(config, change.account) ?? 'default'
  const links =
    change.do === 'link'
      ? linksWith(
          config,
          change.project,
          {
            account: name,
            ...(change.model ? { model: change.model } : {}),
            ...(change.for ? { for: change.for } : {}),
            ...(change.thinking ? { thinking: change.thinking } : {}),
            ...(change.first ? { first: true } : {}),
          },
          who,
        )
      : linksWithout(config, change.project, name, change.model)
  if (change.do === 'unlink' && links.length === (project.links ?? []).length)
    throw new Error(
      `${change.project} does not link ${change.model ? `${change.model} on ` : ''}${accountSaid(config, name === 'default' ? null : name)}`,
    )
  // The last one: said as clearing, since a project that links nobody runs nowhere.
  if (change.do === 'unlink' && links.length === 0)
    throw new Error(
      `that is the only link ${change.project} has, and with none left nothing of it could run. Link another first, or take its links away altogether with \`tade links clear ${change.project}\`, after which it may go to any account no project links.`,
    )
  project.links = links
  return { after, writes: [{ key, value: links }] }
}

/** What runs now and would be refused after: the orchestrator, new agents by project, and working ones. */
export async function wouldStop(
  on: Pick<LinkHost, 'config' | 'working' | 'carrier' | 'model' | 'carriers' | 'thinks'>,
  after: Config,
): Promise<string[]> {
  const stops = (sender: Sender, account: Carrier, then = account) =>
    sendRefused(on.config, sender, account) === null && sendRefused(after, sender, then) !== null
  const said: string[] = []
  const thinks = on.thinks()
  if (stops({ projects: [], every: true }, thinks))
    said.push(
      `your orchestrator, which runs as ${accountSaid(on.config, thinks)}: it may have heard of any project, so it needs an account marked as allowed to see every project`,
    )
  for (const project of Object.keys(on.config.projects)) {
    const sender = { projects: [project], agentOf: project }
    const now = accountFor(on.config, project, HARNESS)
    const then = accountFor(after, project, HARNESS)
    if (stops(sender, now, then))
      said.push(`new agents in ${project}, which run as ${accountSaid(after, then)}`)
    // What its route runs matters only to a link that names no model.
    if (hasLinks(after, project) && linkRows(after, project).every((row) => row.model)) continue
    for (const one of on.carriers(project, now))
      if (one !== null && typeof one === 'object' && stops(sender, one))
        said.push(`new agents in ${project} whose model runs on ${accountSaid(after, one)}`)
  }
  for (const project of Object.keys(after.projects)) {
    // A size nothing is linked for any more: all its links are for others.
    if (!hasLinks(after, project) || linkedTo(after, project).length === 0) continue
    for (const size of TASK_SIZES)
      if (
        linkRows(after, project, size).length === 0 &&
        (!hasLinks(on.config, project) || linkRows(on.config, project, size).length > 0)
      )
        said.push(`new agents in ${project} for ${workSaid(size)}: nothing is linked for it`)
  }
  const chats = accountFor(on.config, null, HARNESS)
  if (stops({ projects: [] }, chats))
    said.push(`new chats, which run as ${accountSaid(after, chats)}`)
  for (const lane of await on.working()) {
    const carrier = await on.carrier(lane)
    const sender = senderOfTask(lane.task)
    // One that could be told anything there may have any project in it by now.
    const every = linksInUse(on.config) && freelyTold(on.config, sender, carrier)
    if (stops({ ...sender, every }, carrier))
      said.push(`${lane.task}, working now as ${accountSaid(on.config, carrier)}`)
    else if (sender.agentOf && (carrier === null || typeof carrier === 'string')) {
      const model = await on.model(lane)
      const refused = (config: Config) =>
        model !== undefined && modelRefused(config, sender.agentOf ?? '', carrier, model) !== null
      if (refused(after) && !refused(on.config))
        said.push(
          `${lane.task}, working now on ${model} as ${accountSaid(on.config, carrier)}, until its model is switched`,
        )
    }
  }
  return [...said, ...stopsOutside(on.config, after)]
}

/** The same for what is sent outside the harness (`outside-door.ts`): a judge, and speech to text on a web service. */
function stopsOutside(before: Config, after: Config): string[] {
  const stops = (holds: Holds, service: string) => {
    const to = { provider: service, service: true as const }
    return outsideRefused(before, holds, to) === null && outsideRefused(after, holds, to) !== null
  }
  const any: Holds = { projects: [], every: true }
  const said: string[] = []
  const { driver } = before.surfaces.voice.stt
  if ((driver === 'openai' || driver === 'groq') && stops(any, driver))
    said.push(
      `speaking to Tade, which is heard on ${driver}: what you say may be about any project. whisper-cpp hears you on this machine`,
    )
  const { jev } = before.extensions
  const key = findSecret({
    settings: jev,
    key: 'key',
    env: process.env,
    variables: [typeof jev?.key_env === 'string' && jev.key_env ? jev.key_env : 'TYPESAFE_API_KEY'],
  })
  if (!key || !extensionEnabled(jev, 'built-in')) return said
  for (const project of Object.keys(before.projects))
    if (stops({ projects: [project] }, 'jev'))
      said.push(`Jev in ${project}: it reads nothing there`)
  if (stops(any, 'jev'))
    said.push(
      'what Jev reads that may be about any project: a question your orchestrator writes, a sentence typed into search',
    )
  return said
}

/** What a change means and what would stop because of it, in words. Saves nothing. */
export async function linkingSays(on: LinkHost, change: LinkChange): Promise<string> {
  const { after } = changed(on.config, change, null)
  if (change.do === 'allow' || change.do === 'disallow') {
    const why = change.do === 'allow' ? on.missing(change.what, change.name) : null
    if (why) throw new Error(why)
    return allowMeans(change)
  }
  if (change.do === 'link' && change.model) {
    const account = accountOf(on.config, change.account)
    const lacks = await on.lacks(account, change.model, change.thinking)
    if (lacks) throw new Error(lacks)
  }
  const stops = await wouldStop(on, after)
  const lines = [meansOf(on.config, after, change)]
  lines.push(
    stops.length === 0
      ? 'Nothing that runs now stops because of it.'
      : `This stops because of it:\n${stops.map((one) => `  - ${one}`).join('\n')}`,
  )
  // The first link is what takes things away from a project's agents: said before it is made.
  if (change.do === 'link' && !hasLinks(on.config, change.project)) {
    const held = on.held(after, change.project)
    if (held.length > 0)
      lines.push(
        `${change.project}'s agents are no longer given:\n${held.join('\n')}\nA command that needs one of these fails without it. ${howToAllow(change.project)}`,
      )
  }
  return lines.join('\n')
}

function meansOf(
  config: Config,
  after: Config,
  change: Exclude<LinkChange, { what: Allowable }>,
): string {
  if (change.do === 'clear')
    return `${change.project} will have no linked accounts: it may go to any account no project links.${linksInUse(after) ? '' : ' No project links one after this, so nothing is held to links any more.'}`
  const name = accountSaid(config, accountOf(config, change.account))
  if (change.do === 'every')
    return change.on
      ? `Your orchestrator and chats may run as ${name} with any project in them, so every project's content may be sent to it. An agent still runs as it only where its project links it.`
      : `${name} will carry only what the projects linked to it allow.`
  const order = `${change.project}’s links, in the order they are tried: ${linkRows(
    after,
    change.project,
  )
    .map(
      (row, index) =>
        `${index + 1}. ${rowSaid(after, row)}${row.for.length === TASK_SIZES.length ? '' : ` for ${row.for.map(workWord).join(' and ')} work`}${row.thinking ? `, thinking ${row.thinking}` : ''}`,
    )
    .join('; ')}.`
  if (change.do === 'unlink')
    return change.model &&
      linkedTo(after, change.project).includes(accountOf(config, change.account))
      ? `Nothing of ${change.project} will run on ${change.model} as ${name} any more. ${order}`
      : `Nothing of ${change.project} will be sent to ${name} any more.`
  const first = config.projects[change.project]?.links === undefined
  return [
    `The code of ${change.project} will be sent to Anthropic, on ${name}.`,
    `From now on ${name} carries only the projects linked to it.`,
    ...(first ? [`${change.project} will run only on accounts linked to it.`] : []),
    order,
  ].join(' ')
}

function allowMeans({
  do: how,
  project,
  what,
  name,
}: Extract<LinkChange, { do: 'allow' | 'disallow' }>): string {
  if (how === 'disallow') return `${project}'s agents are no longer given ${name}.`
  if (what === 'env')
    return `${project}'s agents get the variable ${name}, with its value, at their next command. It goes to ${project}'s accounts wherever an agent prints it.`
  if (what === 'notes')
    return `${project}'s new agents are told the note about everything taken at ${name}.`
  return `${project}'s agents can use ${name}, and read everything its sign-in can read: other projects' things too, which then go to ${project}'s accounts. Tade cannot narrow what it answers. An agent working now is offered it when it is started again.`
}

/** Make a change, where `seen` is still what `linkingSays` says of it. What it did, in words. */
export async function linkNow(
  on: LinkHost,
  change: LinkChange,
  seen: string,
  asked?: Asked,
): Promise<string> {
  const now = await linkingSays(on, change)
  if (now !== seen)
    throw new Error(
      `What this would do has changed since you read it, so nothing was saved.\n${now}`,
    )
  let who: string | null = null
  if (change.do === 'link') {
    // Who it is now, so somebody else signed in there later is not taken for them.
    const status = await on.signedIn(accountOf(on.config, change.account))
    who = identityOf(HARNESS, status)
    if (who === null)
      throw new Error(
        `who ${change.account} is signed in as could not be told${status.problem ? ` (${status.problem})` : ''}, so it was not linked: sign it in first`,
      )
  }
  const { after, writes } = changed(on.config, change, who)
  await on.write(writes, asked)
  await on.note({ linking: change.do, ...change, by: asked?.by ?? 'you' })
  if (change.do === 'clear') return `${change.project} has no linked accounts.`
  if (change.do === 'allow') return `${change.name} is allowed for ${change.project}.`
  if (change.do === 'disallow') return `${change.name} is not allowed for ${change.project}.`
  const name = accountSaid(after, accountOf(after, change.account))
  if (change.do === 'every')
    return change.on ? `${name} may see every project.` : `${name} may not see every project.`
  return `${change.project} is linked to ${list(linkedTo(after, change.project).map((one) => accountSaid(after, one)))}.`
}

/** The projects that name an account in their links, by whatever name it has there. */
export function linkedProjects(config: Config, account: string): string[] {
  return Object.entries(config.projects).flatMap(([project, { links }]) =>
    (links ?? []).some(
      (one) => one.account === account && !isOwnSignIn(config, HARNESS, one.account),
    )
      ? [project]
      : [],
  )
}
