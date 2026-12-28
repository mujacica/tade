import {
  type Allowable,
  accountFor,
  accountSaid,
  allowedTo,
  type Carrier,
  type Config,
  foldersSaid,
  freelyTold,
  hasLinks,
  isOwnSignIn,
  linkedTo,
  linksInUse,
  linksWith,
  linksWithout,
  type OtherFolders,
  otherFolders,
  type Sender,
  senderOfTask,
  sendRefused,
  signInChosen,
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
  | { do: 'link' | 'unlink'; project: string; account: string }
  /** Every link of a project: it goes to any account nobody links again. */
  | { do: 'clear'; project: string }
  | { do: 'every'; account: string; on: boolean }
  /** One thing a linked project's agents are given beside the fixed list, by name (`given.ts`). */
  | Allowing<'allow'>
  | Allowing<'disallow'>
  /** What becomes of a linked project's agents reaching outside it (`core/src/folders.ts`). */
  | { do: 'folders'; project: string; mode: OtherFolders }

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
  /** Who would receive what new agents of a project on `account` send, whatever size or role they have. */
  carriers(project: string | null, account: string | null): Carrier[]
  /** The same for the orchestrator. */
  thinks(): Carrier
  /** What a project's agents would not be given under a config, a line each. */
  held(after: Config, project: string): string[]
  /** Why there is nothing of that name here to allow, or null. */
  missing(what: Allowable, name: string): string | null
  /** The machine agents run on. */
  platform?: NodeJS.Platform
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
  if (change.do === 'folders') {
    if (!hasLinks(config, change.project))
      throw new Error(
        `${change.project} has no linked accounts, so what its agents read is not looked at: link it first`,
      )
    project.other_folders = change.mode
    return {
      after,
      writes: [{ key: `projects.${change.project}.other_folders`, value: change.mode }],
    }
  }
  const key = `projects.${change.project}.links`
  if (change.do === 'clear') {
    delete project.links
    // What was allowed goes too, or linking it again would allow it unasked.
    const allowed = project.allow !== undefined
    delete project.allow
    const folders = project.other_folders !== undefined
    delete project.other_folders
    return {
      after,
      writes: [
        { key, value: undefined },
        ...(allowed ? [{ key: `projects.${change.project}.allow`, value: undefined }] : []),
        ...(folders ? [{ key: `projects.${change.project}.other_folders`, value: undefined }] : []),
      ],
    }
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
  return { after, writes: [{ key, value: links }] }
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
  if (change.do === 'folders') return foldersMean(on, after, change)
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
  if (change.do === 'link' && !hasLinks(on.config, change.project))
    lines.push(foldersSaid(after, change.project, on.platform ?? process.platform))
  return lines.join('\n')
}

function foldersMean(
  on: Pick<LinkHost, 'config' | 'platform'>,
  after: Config,
  { project, mode }: Extract<LinkChange, { do: 'folders' }>,
): string {
  const said = foldersSaid(after, project, on.platform ?? process.platform)
  if (mode !== 'block' || otherFolders(on.config, project) === 'block') return said
  return [
    said,
    `It holds from an agent's next command; one already running is left. A tool that reads one of those places fails until you allow it: \`tade links given ${project}\` lists what was reached for, and \`tade links allow ${project} <folder>\` lets one through.`,
    'Programs that make a sandbox of their own do not run inside this one: `swift build` without --disable-sandbox, and Chrome without --no-sandbox. Nor do `sudo`, `crontab`, or opening an app.',
    'It does not hide what `ps` shows: the environment of the programs you run, keys in it included.',
  ].join('\n')
}

function meansOf(
  config: Config,
  after: Config,
  change: Exclude<LinkChange, { what: Allowable } | { do: 'folders' }>,
): string {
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
  if (what === 'folders')
    return `${project}'s agents can read and change what is in ${name}, from their next command. What they read there goes to ${project}'s accounts.`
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
  if (change.do === 'folders')
    return foldersSaid(after, change.project, on.platform ?? process.platform)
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
