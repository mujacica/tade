import {
  type Allowable,
  accountFor,
  accountSaid,
  accountsOfCompany,
  allowedTo,
  bareModel,
  type Carrier,
  type Config,
  companyOf,
  companyOfAccount,
  endpointHost,
  extensionEnabled,
  findSecret,
  foldersSaid,
  groupOf,
  groupTitle,
  type Holds,
  hasLinks,
  holdsOf,
  isOwnSignIn,
  type LinkEdit,
  type LinkWhen,
  linkedBy,
  linkedTo,
  linkedWho,
  linkRows,
  linksEdited,
  linksInUse,
  linksTaken,
  linksWith,
  linksWithout,
  mayHaveHeard,
  mayLink,
  membersOf,
  modelRefused,
  type OtherFolders,
  orchestratorAt,
  orchestratorName,
  orchestratorsOf,
  orchestratorsRefused,
  orchestratorUnset,
  otherFolders,
  outsideRefused,
  perCompany,
  reachSays,
  rowSaid,
  rowsTaken,
  type Sender,
  seesEveryProject,
  sendRefused,
  signInChosen,
  switchSays,
  TASK_SIZES,
  type TaskSize,
  type ThinkingLevel,
  tadeHeld,
  whenSaid,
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
      when?: LinkWhen | undefined
      /** Tried before the others. */
      first?: boolean | undefined
    }
  /** The model and thinking of one link, where it stands (`linksEdited`). */
  | ({ do: 'relink'; project: string } & LinkEdit)
  /** When one link takes work, by its place in the list (`rowsTaken`). */
  | { do: 'when'; project: string; row: number; when: LinkWhen }
  /** An account, or one model of it. */
  | { do: 'unlink'; project: string; account: string; model?: string | undefined }
  /** Every link of a project: it goes to any account nobody links again. */
  | { do: 'clear'; project: string }
  | { do: 'every'; account: string; on: boolean }
  /** A project group is a company, or is not one any more (`core/src/companies.ts`). */
  | { do: 'company'; group: string; on: boolean }
  /** An account is a company's, or no company's again. */
  | { do: 'give'; account: string; company: string | null }
  /** One orchestrator for every project, or one for each company (`core/src/orchestrators.ts`). */
  | { do: 'orchestrators'; each: boolean }
  /** Which of its company's accounts a company's orchestrator runs on. */
  | { do: 'runs-on'; company: string; account: string }
  /** Whether Tade's own orchestrator hears of a company too. */
  | { do: 'reach'; company: string; on: boolean }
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
  /** What a task's agent sends, by whose it is (`Workbench.senderOf`). */
  sender(task: string): Sender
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
  /** The same for an orchestrator, by which it is. */
  thinks(id: string): Carrier
  /** What a project's agents would not be given under a config, a line each. */
  held(after: Config, project: string): string[]
  /** Why there is nothing of that name here to allow, or null. */
  missing(what: Allowable, name: string): string | null
  /** Whether a linked project's agents read a connection without it being allowed (`ToGive.read`). */
  reads?(name: string): boolean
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
    const owner = companyOfAccount(config, name)
    if (change.on && owner !== null)
      throw new Error(
        `${accountSaid(config, name)} is ${groupTitle(config, owner)}'s, and a company's account sees only that company's projects`,
      )
    const value = change.on ? true : undefined
    const account = name === null ? undefined : after.accounts[name]
    if (account) account.every_project = value
    else after.workers.own_every_project = value
    const key = name === null ? 'workers.own_every_project' : `accounts.${name}.every_project`
    return { after, writes: [{ key, value }] }
  }
  if (change.do === 'orchestrators' || change.do === 'runs-on' || change.do === 'reach')
    return orchestrated(config, after, change)
  if (change.do === 'company') return asCompany(config, after, change)
  if (change.do === 'give') return given(config, after, change, who)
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
  if (change.do === 'relink') {
    const links = linksEdited(config, change.project, change)
    project.links = links
    return { after, writes: [{ key, value: links }] }
  }
  if (change.do === 'when') {
    const links = linksTaken(config, change.project, change.row, change.when)
    project.links = links
    return { after, writes: [{ key, value: links }] }
  }
  const name = accountOf(config, change.account) ?? 'default'
  if (change.do === 'link') {
    const owner = companyOfAccount(config, name === 'default' ? null : name)
    const company = companyOf(config, change.project)
    if (!mayLink(config, change.project, name === 'default' ? null : name))
      throw new Error(
        company === null || owner !== null
          ? `${accountSaid(config, name === 'default' ? null : name)} is ${groupTitle(config, owner ?? '')}'s, and never carries another company's projects`
          : `${change.project} is ${groupTitle(config, company)}'s, and links only ${groupTitle(config, company)}'s accounts: give it this one first, with \`tade companies add ${company} ${name}\``,
      )
  }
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
            ...(change.when ? { when: change.when } : {}),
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

type Orchestrates = Extract<LinkChange, { do: 'orchestrators' | 'runs-on' | 'reach' }>

/** What a change to which orchestrators there are writes, or why it may not. */
function orchestrated(
  config: Config,
  after: Config,
  change: Orchestrates,
): { after: Config; writes: KeptWrite[] } {
  if (change.do === 'orchestrators') {
    if (perCompany(config) === change.each)
      throw new Error(
        change.each
          ? 'each company has an orchestrator of its own already'
          : 'there is one orchestrator for every project already',
      )
    const value = change.each ? true : undefined
    after.orchestrator.per_company = value
    return { after, writes: [{ key: 'orchestrator.per_company', value }] }
  }
  const { company } = change
  const entry = after.groups[company]
  if (entry?.company !== true)
    throw new Error(
      `${company} is not a company: mark its project group as one first, with \`tade companies mark ${company}\``,
    )
  const write = ((): KeptWrite => {
    if (change.do === 'reach') {
      if ((entry.tade_reaches === true) === change.on)
        throw new Error(
          `Tade ${change.on ? 'hears' : 'does not hear'} of ${groupTitle(config, company)} already`,
        )
      const value = change.on ? true : undefined
      entry.tade_reaches = value
      return { key: `groups.${company}.tade_reaches`, value }
    }
    const account = accountOf(config, change.account) ?? 'default'
    entry.orchestrator = { ...entry.orchestrator, account }
    return { key: orchestratorAt(company, 'account'), value: account }
  })()
  const refused = orchestratorsRefused(config, after)
  if (refused !== null) throw new Error(refused)
  return { after, writes: [write] }
}

/** The key an account's own fact is written at: under its name, or the own sign-in's under `workers`. */
const at = (name: string | null, key: 'company' | 'who'): string =>
  name === null ? `workers.own_${key}` : `accounts.${name}.${key}`

/** An account made a company's in `after`, null for no company's: what that writes. */
function owned(
  after: Config,
  name: string | null,
  company: string | null,
  who: string | null,
): KeptWrite[] {
  const value = company ?? undefined
  const mark = company === null ? undefined : (who ?? undefined)
  const account = name === null ? undefined : after.accounts[name]
  if (account) Object.assign(account, { company: value, who: mark })
  else Object.assign(after.workers, { own_company: value, own_who: mark })
  return [
    { key: at(name, 'company'), value },
    { key: at(name, 'who'), value: mark },
  ]
}

/** The accounts a group's projects link that become its own as it is made a company. */
function takenAlong(config: Config, group: string): (string | null)[] {
  const linked = new Set(membersOf(config, group).flatMap((one) => linkedTo(config, one)))
  return [...linked]
}

function asCompany(
  config: Config,
  after: Config,
  { group, on }: Extract<LinkChange, { do: 'company' }>,
): { after: Config; writes: KeptWrite[] } {
  const entry = after.groups[group]
  if (!entry)
    throw new Error(
      `no project group called ${group}: make one in Settings › Project groups, and put its projects in it`,
    )
  const title = groupTitle(config, group)
  if ((entry.company === true) === on)
    throw new Error(`${title} is ${on ? 'a company' : 'no company'} already`)
  entry.company = on ? true : undefined
  const writes: KeptWrite[] = [{ key: `groups.${group}.company`, value: on ? true : undefined }]
  if (!on) {
    for (const name of accountsOfCompany(config, group))
      writes.push(...owned(after, name, null, null))
    return { after, writes }
  }
  for (const name of takenAlong(config, group)) {
    const said = accountSaid(config, name)
    const owner = companyOfAccount(config, name)
    if (owner !== null)
      throw new Error(
        `${said} is ${groupTitle(config, owner)}'s, and an account belongs to one company: take ${title}'s link to it away first`,
      )
    const others = linkedBy(config, name).filter(
      (one) => groupOf(config, one) !== group && companyOf(config, one) !== null,
    )
    if (others.length > 0)
      throw new Error(
        `${said} is linked to ${list(others)} too, and ${title}'s accounts never carry another company's projects: take that link away first`,
      )
    if (seesEveryProject(config, name))
      throw new Error(
        `${said} may see every project, which a company's account may not: take that off first, with \`tade accounts every-project ${name ?? 'default'} off\``,
      )
    // Who it was as it was linked is who it is given as.
    const who = linkedWho(config, name)[0]?.who ?? null
    writes.push(...owned(after, name, group, who))
  }
  return { after, writes }
}

function given(
  config: Config,
  after: Config,
  change: Extract<LinkChange, { do: 'give' }>,
  who: string | null,
): { after: Config; writes: KeptWrite[] } {
  const name = accountOf(config, change.account)
  const said = accountSaid(config, name)
  const owner = companyOfAccount(config, name)
  const { company } = change
  if (company === null) {
    if (owner === null) throw new Error(`${said} is no company's already`)
    return { after, writes: owned(after, name, null, null) }
  }
  if (config.groups[company]?.company !== true)
    throw new Error(
      `${company} is not a company: mark its project group as one first, with \`tade companies mark ${company}\``,
    )
  if (owner !== null && owner !== company)
    throw new Error(
      `${said} is ${groupTitle(config, owner)}'s, and an account belongs to one company: take it from them first, with \`tade companies remove ${owner} ${change.account}\``,
    )
  const others = linkedBy(config, name).filter(
    (one) => companyOf(config, one) !== null && companyOf(config, one) !== company,
  )
  if (others.length > 0)
    throw new Error(
      `${said} is linked to ${list(others)}, which ${others.length === 1 ? 'is' : 'are'} not ${groupTitle(config, company)}'s: take ${others.length === 1 ? 'that link' : 'those links'} away first`,
    )
  if (seesEveryProject(config, name))
    throw new Error(
      `${said} may see every project, which a company's account may not: take that off first, with \`tade accounts every-project ${change.account} off\``,
    )
  return { after, writes: owned(after, name, company, who) }
}

/** What runs now and would be refused after: the orchestrator, new agents by project, and working ones. */
export async function wouldStop(
  on: Pick<LinkHost, 'config' | 'working' | 'carrier' | 'model' | 'carriers' | 'thinks' | 'sender'>,
  after: Config,
): Promise<string[]> {
  const stops = (sender: Sender, account: Carrier, then = account) =>
    sendRefused(on.config, sender, account) === null && sendRefused(after, sender, then) !== null
  const said: string[] = []
  for (const id of orchestratorsOf(on.config)) {
    // One with no account to run on yet runs nothing that could stop.
    if (orchestratorUnset(on.config, id) !== null) continue
    const thinks = on.thinks(id)
    if (
      sendRefused(on.config, holdsOf(on.config, id), thinks) === null &&
      sendRefused(after, holdsOf(after, id), thinks) !== null
    )
      said.push(
        perCompany(on.config)
          ? `${orchestratorName(on.config, id)}'s orchestrator, which runs as ${accountSaid(on.config, thinks)}`
          : `your orchestrator, which runs as ${accountSaid(on.config, thinks)}: it may have heard of any project, so it needs an account marked as allowed to see every project`,
      )
  }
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
    const sender = on.sender(lane.task)
    // What it could be told there it may have in it by now.
    const heard = mayHaveHeard(on.config, sender, carrier)
    const holds = {
      projects: [...new Set([...sender.projects, ...(heard?.projects ?? [])])],
      every: heard?.every === true,
    }
    if (stops({ ...sender, ...holds }, carrier))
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

/** The same for what is sent outside the harness (`outside-door.ts`): a judge. */
function stopsOutside(before: Config, after: Config): string[] {
  const stops = (holds: Holds, service: string) => {
    const to = { provider: service, service: true as const }
    return outsideRefused(before, holds, to) === null && outsideRefused(after, holds, to) !== null
  }
  const any: Holds = { projects: [], every: true }
  const said: string[] = []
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
    return allowMeans(change, on.reads?.(change.name) === true)
  }
  if (change.do === 'folders') return foldersMean(on, after, change)
  if ((change.do === 'link' || change.do === 'relink') && change.model) {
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
  // Tade's own account, held by this or before it: the time to say so is before a conversation.
  const held = tadeHeld(after)
  if (held !== null) lines.push(held)
  // The first link, or being a company's, takes things away from a project's agents: said before.
  for (const project of Object.keys(after.projects)) {
    if (hasLinks(on.config, project) || !hasLinks(after, project)) continue
    const without = on.held(after, project)
    if (without.length > 0)
      lines.push(
        `${project}'s agents are no longer given:\n${without.join('\n')}\nA command that needs one of these fails without it. ${howToAllow(project)}`,
      )
    lines.push(foldersSaid(after, project, on.platform ?? process.platform))
  }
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
  if (change.do === 'orchestrators') return switchSays(config, change.each).join('\n')
  if (change.do === 'reach') return reachSays(config, change.company, change.on).join('\n')
  if (change.do === 'runs-on')
    return `${groupTitle(config, change.company)}'s orchestrator will run on ${accountSaid(config, accountOf(config, change.account))}, which it needs no project linked to. Everything it hears of ${groupTitle(config, change.company)} is sent there.${perCompany(config) ? '' : ' It starts once each company has an orchestrator of its own: `tade companies orchestrators each`.'}`
  if (change.do === 'company') {
    const title = groupTitle(config, change.group)
    if (!change.on)
      return `${title} will be a project group and no company: its accounts are nobody's, and each of its projects goes where it links, or anywhere no project links where it links none.`
    const members = membersOf(config, change.group)
    const bare = members.filter((one) => linkedTo(after, one).length === 0)
    const accounts = accountsOfCompany(after, change.group)
    const along = accounts.map((one) => accountSaid(config, one))
    const shared = [...new Set(accounts.flatMap((one) => linkedBy(after, one)))].filter(
      (one) => companyOf(after, one) === null,
    )
    return [
      `${title} will be a company: ${members.length === 0 ? 'it has no projects yet' : list(members)}.`,
      `Its projects go only to accounts of its own that they link, and its accounts carry no other company's.`,
      ...(shared.length > 0
        ? [`${list(shared)}, of no company, ${shared.length === 1 ? 'goes' : 'go'} on using them.`]
        : []),
      ...(along.length > 0
        ? [`Its own from now on, being linked to its projects: ${list(along)}.`]
        : []),
      ...(bare.length > 0
        ? [`Nothing of ${list(bare)} runs until you link an account of ${title}'s to it.`]
        : []),
    ].join(' ')
  }
  if (change.do === 'give') {
    const name = accountSaid(config, accountOf(config, change.account))
    if (change.company === null) return `${name} will be no company's.`
    const title = groupTitle(config, change.company)
    return `${name} will be ${title}'s. It may be sent anything of ${title}'s projects, and nothing of another company's. A project's agents still run on it only where that project links it.`
  }
  if (change.do === 'clear')
    return `${change.project} will have no linked accounts: ${companyOf(config, change.project) === null ? 'it may go to any account no project links' : `it is ${groupTitle(config, companyOf(config, change.project) ?? '')}'s, so nothing of it runs until it links one again`}.${linksInUse(after) ? '' : ' No project links one after this, so nothing is held to links any more.'}`
  if (change.do === 'when') return `${takesMean(after, change)} ${orderSaid(after, change.project)}`
  const name = accountSaid(config, accountOf(config, change.account))
  if (change.do === 'every')
    return change.on
      ? `Your orchestrator and chats may run as ${name} with any project in them, so every project's content may be sent to it. An agent still runs as it only where its project links it.`
      : `${name} will carry only what the projects linked to it allow.`
  const order = orderSaid(after, change.project)
  if (change.do === 'unlink')
    return change.model &&
      linkedTo(after, change.project).includes(accountOf(config, change.account))
      ? `Nothing of ${change.project} will run on ${change.model} as ${name} any more. ${order}`
      : `Nothing of ${change.project} will be sent to ${name} any more.`
  if (change.do === 'relink')
    return `New agents of ${change.project} on ${name} will run ${editSaid(change)}. ${order}`
  const first = config.projects[change.project]?.links === undefined
  const owner = companyOfAccount(config, accountOf(config, change.account))
  return [
    `The code of ${change.project} will be sent to ${sentTo(config, accountOf(config, change.account))}, on ${name}.`,
    owner === null
      ? `From now on ${name} carries only the projects linked to it.`
      : companyOf(config, change.project) === owner
        ? `${name} is ${groupTitle(config, owner)}'s.`
        : `${name} is ${groupTitle(config, owner)}'s, and ${change.project} is not: they share it because you link it.`,
    ...(first ? [`${change.project} will run only on accounts linked to it.`] : []),
    order,
  ].join(' ')
}

/** Who receives what an account sends, by the name a person knows them by. */
function sentTo(config: Config, account: string | null): string {
  const endpoint = account === null ? undefined : config.accounts[account]?.endpoint
  return endpoint === undefined ? 'Anthropic' : endpointHost(endpoint)
}

/** A project's links in the order they are tried, with when each takes work where that is not always. */
function orderSaid(after: Config, project: string): string {
  const rows = linkRows(after, project).map((row, index) => {
    const whens = new Set(
      row.for.flatMap((size) =>
        rowsTaken(after, project, size)
          .filter((one) => one.row.at === row.at)
          .map(({ when }) => when),
      ),
    )
    const [when] = whens
    return [
      `${index + 1}. ${rowSaid(after, row)}`,
      ...(row.for.length === TASK_SIZES.length
        ? []
        : [` for ${row.for.map(workWord).join(' and ')} work`]),
      ...(row.thinking ? [`, thinking ${row.thinking}`] : []),
      ...(whens.size === 1 && when && when !== 'always' ? [`, ${whenSaid(when)}`] : []),
    ].join('')
  })
  return `${project}’s links, in the order they are tried: ${rows.join('; ')}.`
}

/** What a link taking work at another time means. */
function takesMean(
  after: Config,
  { project, row, when }: Extract<LinkChange, { do: 'when' }>,
): string {
  const one = linkRows(after, project)[row - 1]
  const said = one ? rowSaid(after, one) : `link ${row}`
  if (when === 'always')
    return `New agents of ${project} start on ${said} whenever it can run them and nothing before it took them.`
  return when === 'full'
    ? `New agents of ${project} start on ${said} while every link before it has used up its plan, and working ones may be moved there then.`
    : `Nothing of ${project} starts on ${said} by itself: only what somebody names it for.`
}

/** What a changed link says now: `claude-opus-5-6, thinking high`. */
const editSaid = ({ model, thinking, when }: LinkEdit): string =>
  `${model ? bareModel(model) : 'any model it has'}${thinking ? `, thinking ${thinking}` : ''}${when ? `, ${whenSaid(when)}` : ''}`

function allowMeans(
  { do: how, project, what, name }: Extract<LinkChange, { do: 'allow' | 'disallow' }>,
  reads: boolean,
): string {
  const changes = what === 'connections' && reads
  if (how === 'disallow')
    return changes
      ? `${project}'s agents can no longer change anything through ${name}. They still read it, as the account they run on.`
      : `${project}'s agents are no longer given ${name}.`
  if (what === 'env')
    return `${project}'s agents get the variable ${name}, with its value, at their next command. It goes to ${project}'s accounts wherever an agent prints it.`
  if (what === 'notes')
    return `${project}'s new agents are told the note about everything taken at ${name}.`
  if (what === 'folders')
    return `${project}'s agents can read and change what is in ${name}, from their next command. What they read there goes to ${project}'s accounts.`
  if (changes)
    return `${project}'s agents can change things through ${name}, as the account they run on, once agents may at all (\`extensions.connectors.agents_write\`). They read it already.`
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
  if (change.do === 'link' || (change.do === 'give' && change.company !== null)) {
    // Who it is now, so somebody else signed in there later is not taken for them.
    const status = await on.signedIn(accountOf(on.config, change.account))
    who = identityOf(HARNESS, status)
    if (who === null)
      throw new Error(
        `who ${change.account} is signed in as could not be told${status.problem ? ` (${status.problem})` : ''}, so ${change.do === 'link' ? 'it was not linked' : 'nothing was changed'}: sign it in first`,
      )
  }
  const { after, writes } = changed(on.config, change, who)
  await on.write(writes, asked)
  await on.note({ linking: change.do, ...change, by: asked?.by ?? 'you' })
  if (change.do === 'orchestrators')
    return change.each
      ? 'Each company has an orchestrator of its own.'
      : 'One orchestrator has every project.'
  if (change.do === 'reach')
    return `Tade ${change.on ? 'hears' : 'does not hear'} of ${groupTitle(after, change.company)}.`
  if (change.do === 'runs-on')
    return `${groupTitle(after, change.company)}'s orchestrator runs on ${accountSaid(after, accountOf(after, change.account))}.`
  if (change.do === 'company')
    return `${groupTitle(after, change.group)} is ${change.on ? 'a company' : 'no company any more'}.`
  if (change.do === 'give') {
    const said = accountSaid(after, accountOf(after, change.account))
    return change.company === null
      ? `${said} is no company's.`
      : `${said} is ${groupTitle(after, change.company)}'s.`
  }
  if (change.do === 'clear') return `${change.project} has no linked accounts.`
  if (change.do === 'allow') return `${change.name} is allowed for ${change.project}.`
  if (change.do === 'folders')
    return foldersSaid(after, change.project, on.platform ?? process.platform)
  if (change.do === 'disallow') return `${change.name} is not allowed for ${change.project}.`
  if (change.do === 'when')
    return `Link ${change.row} of ${change.project} takes work ${whenSaid(change.when)}.`
  const name = accountSaid(after, accountOf(after, change.account))
  if (change.do === 'every')
    return change.on ? `${name} may see every project.` : `${name} may not see every project.`
  if (change.do === 'relink') return `${change.project} runs ${editSaid(change)} on ${name}.`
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
