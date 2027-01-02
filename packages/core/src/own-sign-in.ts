import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { offeredTo } from './companies.ts'
import type { Account, Config, HarnessId } from './config.ts'
import { answersFor, ownAnswers } from './groups.ts'
import { expandHome, typedHome } from './home.ts'
import { linkedTo } from './links.ts'
import { isInside } from './paths.ts'
import { accountFor, isOwnSignIn, orchestratorAccount } from './project.ts'
import { TASK_SIZES } from './task-size.ts'

// The harness's own sign-in as an account that can be turned off
// (`workers.own_sign_in`), and where an account's folder is.
//
// Everywhere else an account of `null` is the own sign-in, which is what
// anything that names no account runs as. Off, that answer is no account: it is
// said and refused where something would run (`ownOffSays`), never read as
// another one. A config that leaves something on it is refused by whoever
// writes it (`leftOnOwn`) and only warned about in a file edited by hand.

/** The harness every sign-in is of. */
const HARNESS: HarnessId = 'durable'

/** Where an account is kept: the person's own folder where they named one, else Tade's for it. */
export function accountDir(
  home: string,
  name: string,
  account: Pick<Account, 'folder'> | undefined,
): string {
  return account?.folder ? resolve(expandHome(account.folder)) : join(home, 'accounts', name)
}

/** Where a folder really is, links followed; null where nothing is there. */
export function realFolder(path: string): string | null {
  try {
    // The native one: it says a name's real case where the disk ignores case.
    const real = realpathSync.native(resolve(expandHome(path)))
    return statSync(real).isDirectory() ? real : null
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
}

/** The line that signs a folder in by hand, as a shell takes it. */
export function signInLine(folder: string): string {
  return `CLAUDE_CONFIG_DIR='${resolve(expandHome(folder)).replaceAll("'", "'\\''")}' claude auth login`
}

/** What is said of a folder that is not there: nothing is made in its place. */
export function folderMissing(folder: string): string {
  return `${typedHome(resolve(expandHome(folder)))} is not there: \`${signInLine(folder)}\` makes it and signs it in`
}

/**
 * Why the folder an account names cannot be used, or null: it is not there, it
 * is the own sign-in's, or it is another account's — by where each really is,
 * so a link to one is that one. Asked as a folder is set and before anything
 * runs in it, since either may have changed since.
 */
export function folderTrouble(
  config: Pick<Config, 'accounts'>,
  home: string,
  name: string,
  folder = config.accounts[name]?.folder,
): string | null {
  if (folder === undefined) return null
  const said = typedHome(resolve(expandHome(folder)))
  const real = realFolder(folder)
  if (real === null) return folderMissing(folder)
  if (real === realFolder(join(homedir(), '.claude')))
    return `${said} is your own sign-in's folder (~/.claude), which is not an added account's to have`
  const ours = realFolder(join(home, 'accounts'))
  if (ours !== null && isInside(real, ours))
    return `${said} is one Tade made: leave the folder unset to use it`
  for (const [other, account] of Object.entries(config.accounts)) {
    if (other !== name && real === realFolder(accountDir(home, other, account)))
      return `${said} is ${other}'s folder already: one folder is one account`
  }
  return null
}

/** Whether the harness's own sign-in is one of the accounts agents may run as. */
export function ownSignInOn(config: Pick<Config, 'workers'>): boolean {
  return config.workers.own_sign_in
}

/**
 * Whether running as `name` is running on the harness's own sign-in: `null` is
 * it, and so is an API-key account, whose agents reach Claude through the own
 * sign-in because the harness is given no folder for one.
 */
export function onOwnSignIn(config: Pick<Config, 'accounts'>, name: string | null): boolean {
  return name === null || config.accounts[name]?.kind === 'api-key'
}

/** The extensions that run Claude Code themselves, as the account their `account` setting names. */
const RUNS_CLAUDE = ['done-gate']

/** Those of them that name the own sign-in; one that names nothing runs as new agents do. */
function extensionsOnOwn(config: Config): string[] {
  return RUNS_CLAUDE.filter((name) => {
    const said = config.extensions[name]?.account
    return typeof said === 'string' && isOwnSignIn(config, HARNESS, said.trim())
  })
}

/** Something that runs as the own sign-in by the config, and how to have it run as another. */
export interface OwnUse {
  what: string
  how: string
}

/** Everything the config has run as the own sign-in, whether that is on or off. */
export function ownSignInUses(config: Config): OwnUse[] {
  const uses: OwnUse[] = []
  const at = (name: string | null) => (name === null ? '' : ` (${name}, paid with an API key)`)
  const machine = accountFor(config, null, HARNESS)
  if (onOwnSignIn(config, machine))
    uses.push({ what: `new agents${at(machine)}`, how: '`tade accounts use <account>`' })
  if (config.orchestrator.harness === HARNESS) {
    const orchestrator = orchestratorAccount(config)
    if (onOwnSignIn(config, orchestrator))
      uses.push({
        what: `the orchestrator${at(orchestrator)}`,
        how: 'Settings › Accounts, “Use for the orchestrator” on another account',
      })
  }
  for (const [name, { orchestrator }] of Object.entries(config.groups))
    if (orchestrator?.account !== undefined && isOwnSignIn(config, HARNESS, orchestrator.account))
      uses.push({
        what: `${name}’s orchestrator`,
        how: `\`tade companies orchestrator ${name} <account>\``,
      })
  for (const name of Object.keys(config.projects)) {
    // A link to it is one whichever account its agents run as first.
    if (linkedTo(config, name).includes(null))
      uses.push({ what: `project ${name}’s links`, how: `\`tade links remove ${name} default\`` })
    // Its own answer or its group's, whichever applies (`answersFor`).
    if (answersFor(config, name).accounts?.[HARNESS] === undefined) continue
    const chosen = accountFor(config, name, HARNESS)
    if (onOwnSignIn(config, chosen))
      uses.push({
        what: `project ${name}${at(chosen)}`,
        how: `\`tade accounts use <account> --project ${name}\``,
      })
  }
  for (const size of TASK_SIZES) {
    const said = config.workers.sizes[size]?.account
    if (said === undefined) continue
    const chosen = isOwnSignIn(config, HARNESS, said) ? null : said
    if (onOwnSignIn(config, chosen))
      uses.push({
        what: `${size} tasks${at(chosen)}`,
        how: `Settings › Models, “Account for ${size} tasks”`,
      })
  }
  for (const name of extensionsOnOwn(config))
    uses.push({
      what: `the ${name} extension`,
      how: `\`Account\` on its page in Extensions (extensions.${name}.account)`,
    })
  return uses
}

/** Why something that would run as the own sign-in does not, while that is off. */
export function ownOffSays(who: string, name: string | null, how: string): string {
  const on = name === null ? 'your own sign-in' : `${name}, whose API key runs on your own sign-in`
  return `${who} would run as ${on}, which is turned off, so nothing was started: ${how}, or turn it back on with \`tade accounts own on\``
}

/** One line for each use, as a refusal lists them. */
export function ownUsesSaid(uses: readonly OwnUse[]): string {
  return uses.map((one) => `${one.what}: ${one.how}`).join('; ')
}

/**
 * Why a change to the config may not stand: with the own sign-in off, it would
 * leave something running as it that did not before. Null where it is fine.
 */
export function leftOnOwn(before: Config | null, after: Config): string | null {
  if (ownSignInOn(after)) return null
  const had = new Set(
    before !== null && !ownSignInOn(before) ? ownSignInUses(before).map((one) => one.what) : [],
  )
  const left = ownSignInUses(after).filter((one) => !had.has(one.what))
  if (left.length === 0) return null
  return `your own sign-in is turned off, and this would leave ${left.map((one) => one.what).join(', ')} running as it: choose another account, or turn it back on first`
}

/** What a config edited by hand leaves on an own sign-in that is off. */
export function ownSignInWarnings(config: Config): string[] {
  if (ownSignInOn(config)) return []
  const uses = ownSignInUses(config)
  if (uses.length === 0) return []
  return [
    `workers.own_sign_in is off, and nothing that would run as your own sign-in starts — ${ownUsesSaid(uses)}`,
  ]
}

/** What is said once an account is taken away: a folder of the person's is left as it is. */
export function goneSaid(name: string, folder: string | null | undefined): string {
  return folder
    ? `${name} is gone from Tade; ${folder} is left as it is, signed in`
    : `${name} is gone, and signed out`
}

/**
 * The added accounts new work may be given: with the own sign-in off, none that runs on
 * it. A company's are offered to `company` alone, and to the machine never.
 */
export function accountsOffered(
  config: Config,
  harness: string,
  company: string | null = null,
): string[] {
  const names = Object.keys(config.accounts).filter(
    (name) =>
      config.accounts[name]?.harness === harness &&
      (ownSignInOn(config) || !onOwnSignIn(config, name)),
  )
  return offeredTo(config, names, company)
}

/** One key to write, `undefined` taking it away. */
export interface AccountWrite {
  key: string
  value:
    | string
    | boolean
    | readonly string[]
    | readonly Readonly<Record<string, unknown>>[]
    | Readonly<Record<string, unknown>>
    | undefined
}

/**
 * What moving the own sign-in's label to an account of that name writes: the
 * label goes, the account is there, and everything that ran as the own sign-in
 * names the account — by the label, by `default` or by saying nothing, since
 * every one of them was shown under that name.
 */
export function ownMovedTo(config: Config, name: string, folder: string): AccountWrite[] {
  const writes: AccountWrite[] = [
    { key: `workers.default_names.${HARNESS}`, value: undefined },
    {
      key: `accounts.${name}`,
      value: {
        harness: HARNESS,
        kind: 'subscription',
        share: false,
        folder,
        ...(config.workers.own_company ? { company: config.workers.own_company } : {}),
        ...(config.workers.own_who ? { who: config.workers.own_who } : {}),
      },
    },
    // Whose it is moves with it: it is the same person's sign-in, under a name.
    ...(['own_company', 'own_who'] as const).flatMap((key) =>
      config.workers[key] ? [{ key: `workers.${key}`, value: undefined }] : [],
    ),
  ]
  if (accountFor(config, null, HARNESS) === null)
    writes.push({ key: `workers.accounts.${HARNESS}`, value: name })
  if (config.orchestrator.harness === HARNESS && orchestratorAccount(config) === null)
    writes.push({ key: 'orchestrator.account', value: name })
  const asNamed = (names: readonly string[]) =>
    names.map((one) => (isOwnSignIn(config, HARNESS, one) ? name : one))
  const listed = [
    ['orchestrator.when_full', config.orchestrator.when_full],
    ['workers.swap.to', config.workers.swap.to],
    ...Object.entries(config.groups).map(
      ([group, { orchestrator }]) =>
        [`groups.${group}.orchestrator.when_full`, orchestrator?.when_full] as const,
    ),
  ] as const
  for (const [key, names] of listed)
    if (names?.some((one) => isOwnSignIn(config, HARNESS, one)))
      writes.push({ key, value: asNamed(names) })
  const wasOwn = (said: string | undefined) =>
    said !== undefined && isOwnSignIn(config, HARNESS, said)
  for (const [group, { orchestrator }] of Object.entries(config.groups))
    if (wasOwn(orchestrator?.account))
      writes.push({ key: `groups.${group}.orchestrator.account`, value: name })
  for (const [group, { accounts }] of Object.entries(config.groups))
    if (wasOwn(accounts?.[HARNESS]))
      writes.push({ key: `groups.${group}.accounts.${HARNESS}`, value: name })
  for (const [project, { links }] of Object.entries(config.projects)) {
    // Who was signed in is kept: somebody else in the folder is not who was linked.
    if (linkedTo(config, project).includes(null))
      writes.push({
        key: `projects.${project}.links`,
        value: (links ?? []).map((one) =>
          isOwnSignIn(config, HARNESS, one.account) ? { ...one, account: name } : one,
        ),
      })
    if (wasOwn(ownAnswers(config, project).accounts?.[HARNESS]))
      writes.push({ key: `projects.${project}.accounts.${HARNESS}`, value: name })
  }
  for (const size of TASK_SIZES) {
    const said = config.workers.sizes[size]?.account
    if (said !== undefined && isOwnSignIn(config, HARNESS, said))
      writes.push({ key: `workers.sizes.${size}.account`, value: name })
  }
  for (const extension of extensionsOnOwn(config))
    writes.push({ key: `extensions.${extension}.account`, value: name })
  return writes
}

/** What takes an account out of every list of accounts that names it, one write each. */
export function listsWithout(
  config: Config,
  name: string,
): { key: string; value: readonly string[] | undefined }[] {
  const lists: [string, readonly string[] | undefined][] = [
    ['orchestrator.when_full', config.orchestrator.when_full],
    ['workers.swap.to', config.workers.swap.to],
    ...Object.entries(config.groups).map(
      ([group, { orchestrator }]): [string, readonly string[] | undefined] => [
        `groups.${group}.orchestrator.when_full`,
        orchestrator?.when_full,
      ],
    ),
  ]
  return lists.flatMap(([key, names]) => {
    if (!names?.includes(name)) return []
    const left = names.filter((one) => one !== name)
    return [{ key, value: left.length > 0 ? left : undefined }]
  })
}

/** The config without an account and without anything naming it, as removing it leaves it. */
export function withoutAccount(config: Config, name: string): Config {
  const after = structuredClone(config)
  delete after.accounts[name]
  if (after.workers.accounts[HARNESS] === name) delete after.workers.accounts[HARNESS]
  if (after.orchestrator.account === name) delete after.orchestrator.account
  for (const one of [...Object.values(after.projects), ...Object.values(after.groups)] as {
    accounts?: Partial<Record<string, string>>
  }[])
    if (one.accounts?.[HARNESS] === name) delete one.accounts[HARNESS]
  for (const entry of Object.values(after.workers.sizes))
    if (entry?.account === name) delete entry.account
  for (const { key, value } of listsWithout(config, name)) {
    const of = key.startsWith('groups.')
      ? after.groups[key.split('.')[1] ?? '']?.orchestrator
      : after.orchestrator
    if (key === 'workers.swap.to') after.workers.swap.to = [...(value ?? [])]
    else if (of && value) of.when_full = [...value]
    else if (of) delete of.when_full
  }
  return after
}

/** What extensions are told of the accounts there are: never a key, nor what is sent beside one. */
export type AccountsTold = Readonly<Record<string, Omit<Account, 'key' | 'headers'>>>

/** What an extension may read of how work is routed (`ExtensionContext.routing`). */
export type Routing = Pick<Config, 'workers' | 'orchestrator' | 'projects' | 'groups'> & {
  accounts?: AccountsTold
}

/** The routing extensions are handed, out of the whole config. */
export function routingOf(config: Config): Routing {
  const accounts = Object.fromEntries(
    Object.entries(config.accounts).map(([name, { key: _key, headers: _headers, ...account }]) => [
      name,
      account,
    ]),
  )
  const { workers, orchestrator, projects, groups } = config
  return { workers, orchestrator, projects, groups, accounts }
}
