import {
  accountFor,
  accountSaid,
  type Carrier,
  type Config,
  extensionEnabled,
  findSecret,
  freelyTold,
  type Holds,
  isOwnSignIn,
  linkedTo,
  linksInUse,
  linksWith,
  linksWithout,
  outsideRefused,
  type Sender,
  senderOfTask,
  sendRefused,
  signInChosen,
} from '@tade/core'
import { type AccountStatus, identityOf } from '@tade/harnesses-core'
import type { KeptWrite } from './config-kept.ts'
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
  | { do: 'link' | 'unlink'; project: string; account: string }
  /** Every link of a project: it goes to any account nobody links again. */
  | { do: 'clear'; project: string }
  | { do: 'every'; account: string; on: boolean }

/** What these acts need of the workbench. */
export interface LinkHost {
  readonly config: Config
  /** The agents working now. */
  working(): Promise<LaneRecord[]>
  /** Who receives what a running agent sends: its account, or a provider's own sign-in. */
  carrier(lane: LaneRecord): Promise<Carrier>
  /** Who would receive what new agents of a project on `account` send, whatever size or role they have. */
  carriers(project: string | null, account: string | null): Carrier[]
  /** The same for the orchestrator. */
  thinks(): Carrier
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
): { after: Config; write: KeptWrite } {
  const after = structuredClone(config)
  if (change.do === 'every') {
    const name = accountOf(config, change.account)
    const value = change.on ? true : undefined
    const account = name === null ? undefined : after.accounts[name]
    if (account) account.every_project = value
    else after.workers.own_every_project = value
    const key = name === null ? 'workers.own_every_project' : `accounts.${name}.every_project`
    return { after, write: { key, value } }
  }
  const project = after.projects[change.project]
  if (!project) throw new Error(`no project called ${change.project}`)
  const key = `projects.${change.project}.links`
  if (change.do === 'clear') {
    delete project.links
    return { after, write: { key, value: undefined } }
  }
  const name = accountOf(config, change.account) ?? 'default'
  const links =
    change.do === 'link'
      ? linksWith(config, change.project, name, who)
      : linksWithout(config, change.project, name)
  if (change.do === 'unlink' && links.length === (project.links ?? []).length)
    throw new Error(
      `${change.project} does not link ${accountSaid(config, name === 'default' ? null : name)}`,
    )
  // The last one: said as clearing, since a project that links nobody runs nowhere.
  if (change.do === 'unlink' && links.length === 0)
    throw new Error(
      `that is the only account ${change.project} links, and with none left nothing of it could run. Link another first, or take its links away altogether with \`tade links clear ${change.project}\`, after which it may go to any account no project links.`,
    )
  project.links = links
  return { after, write: { key, value: links } }
}

/** What runs now and would be refused after: the orchestrator, new agents by project, and working ones. */
export async function wouldStop(
  on: Pick<LinkHost, 'config' | 'working' | 'carrier' | 'carriers' | 'thinks'>,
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
    for (const one of on.carriers(project, now))
      if (one !== null && typeof one === 'object' && stops(sender, one))
        said.push(`new agents in ${project} whose model runs on ${accountSaid(after, one)}`)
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
  const stops = await wouldStop(on, after)
  const lines = [meansOf(on.config, after, change)]
  lines.push(
    stops.length === 0
      ? 'Nothing that runs now stops because of it.'
      : `This stops because of it:\n${stops.map((one) => `  - ${one}`).join('\n')}`,
  )
  return lines.join('\n')
}

function meansOf(config: Config, after: Config, change: LinkChange): string {
  if (change.do === 'clear')
    return `${change.project} will have no linked accounts: it may go to any account no project links.${linksInUse(after) ? '' : ' No project links one after this, so nothing is held to links any more.'}`
  const name = accountSaid(config, accountOf(config, change.account))
  if (change.do === 'every')
    return change.on
      ? `Your orchestrator and chats may run as ${name} with any project in them, so every project's content may be sent to it. An agent still runs as it only where its project links it.`
      : `${name} will carry only what the projects linked to it allow.`
  if (change.do === 'unlink')
    return `Nothing of ${change.project} will be sent to ${name} any more.`
  const first = config.projects[change.project]?.links === undefined
  return [
    `The code of ${change.project} will be sent to Anthropic, on ${name}.`,
    `From now on ${name} carries only the projects linked to it.`,
    ...(first ? [`${change.project} will run only on accounts linked to it.`] : []),
  ].join(' ')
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
  const { after, write } = changed(on.config, change, who)
  await on.write([write], asked)
  await on.note({ linking: change.do, ...change, by: asked?.by ?? 'you' })
  if (change.do === 'clear') return `${change.project} has no linked accounts.`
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
