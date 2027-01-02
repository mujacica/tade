import { OWN_SIGN_IN } from './borrows.ts'
import type { Config, HarnessId } from './config.ts'
import type { AccountKind } from './endpoint.ts'
import { answersFor } from './groups.ts'
import { takesByItself } from './link-rows.ts'
import { accountSaid, hasLinks, type Sender, sendRefused } from './links.ts'
import {
  holdsOf,
  orchestratorAt,
  orchestratorSettings,
  orchestratorUnset,
  TADE,
} from './orchestrators.ts'
import { ownOffSays, ownSignInOn } from './own-sign-in.ts'
import { orchestratorAccount, signInChosen } from './project.ts'

// **When an account is used is said, never worked out.** With one sign-in there
// is nothing to say. With more, whatever would run has an account somebody
// named for it — its project's, the machine's, its links, its orchestrator's —
// or runs as the own sign-in, as it did before there was a second: nobody is
// asked, and nothing stops (Amir, 2027-01-02). Only with the own sign-in off
// does nothing start, and the refusal says where to name one. And work moves to
// another account only where that one was named for it: a link by its `when`,
// an orchestrator by its `when_full`, the rest by `workers.swap.to`.
//
// Pure, over the config: the workbench asks before a start, the orchestrator
// before it runs, and the pages say the same sentences.

const HARNESS: HarnessId = 'durable'

/** The accounts work can run as, null for the own sign-in: a key account's has none of its own. */
export function accountsToChoose(config: Pick<Config, 'accounts' | 'workers'>): (string | null)[] {
  return [
    ...(ownSignInOn(config) ? [null] : []),
    ...Object.entries(config.accounts).flatMap(([name, one]) =>
      one.kind === 'api-key' ? [] : [name],
    ),
  ]
}

/** Whether there is another account beside the own sign-in, so which one is used is worth saying. */
function choiceOf(config: Pick<Config, 'accounts' | 'workers'>): boolean {
  return ownSignInOn(config) && accountsToChoose(config).length > 1
}

/** What to write for an account: the own sign-in by its name once there is another to mean. */
export function accountWritten(
  config: Pick<Config, 'accounts' | 'workers'>,
  name: string | null,
): string | undefined {
  return name ?? (accountsToChoose(config).some((one) => one !== null) ? OWN_SIGN_IN : undefined)
}

const RUNS_AS = /^(?:workers\.accounts\.[^.]+|orchestrator\.account)$/

/** What a page writes for the own sign-in, which it says as empty: its name, once there is another. */
export function ownByName(
  config: Pick<Config, 'accounts' | 'workers'>,
  path: string,
  value: string,
): string {
  return value.trim() === '' && RUNS_AS.test(path) && ownSignInOn(config)
    ? (accountWritten(config, null) ?? '')
    : value
}

/**
 * What adding an account writes beside it: with the first besides the own sign-in there is a
 * choice, so what ran on the own sign-in until now is written down as running there.
 */
export function firstChoices(before: Config, kind: AccountKind): { key: string; value: string }[] {
  if (kind === 'api-key' || !ownSignInOn(before) || choiceOf(before)) return []
  return [
    ...(before.workers.accounts[HARNESS] === undefined
      ? [{ key: `workers.accounts.${HARNESS}`, value: OWN_SIGN_IN }]
      : []),
    ...(before.orchestrator.account === undefined
      ? [{ key: 'orchestrator.account', value: OWN_SIGN_IN }]
      : []),
  ]
}

/** What is said once it did. */
export const FIRST_CHOSEN =
  'New agents and the orchestrator stay on your own sign-in, now written down as such: say where this one is used with `tade accounts use`, `tade links` and `tade accounts orchestrator`'

/**
 * Why new work of a project — of none, for null — has no account to run as, or null where it
 * has: one its links, its own answer or its group's, its size's or the machine's names, else the
 * own sign-in. So only with that turned off and nobody having named another.
 */
export function accountUnsaid(
  config: Config,
  project: string | null,
  sizeAccount?: string,
): string | null {
  if (ownSignInOn(config)) return null
  if (project !== null && hasLinks(config, project)) return null
  const said =
    answersFor(config, project).accounts?.[HARNESS] ??
    sizeAccount ??
    config.workers.accounts[HARNESS]
  if (said) return null
  const known = project !== null && Object.hasOwn(config.projects, project)
  return ownOffSays(
    known ? `new work of ${project}` : 'new work',
    null,
    `choose an account with \`tade accounts use <account>${known ? ` --project ${project}` : ''}\``,
  )
}

/**
 * Why an orchestrator has no account to run as, or null where it has. Tade's own runs as the own
 * sign-in where nobody named another, unless that is off; a company's must have its own.
 */
export function orchestratorUnsaid(config: Config, id: string = TADE): string | null {
  if (id !== TADE) return orchestratorUnset(config, id)
  if (ownSignInOn(config) || config.orchestrator.account) return null
  return ownOffSays(
    'the orchestrator',
    null,
    'choose its account in Settings › Accounts, “Use for the orchestrator”',
  )
}

/**
 * What the Accounts page says where there are several accounts and nobody named the one new
 * agents or the orchestrator run as: that it is the own sign-in. Null where somebody did.
 */
export function ownUsedSaid(config: Config): string | null {
  if (!choiceOf(config)) return null
  const agents = config.workers.accounts[HARNESS] === undefined
  const orchestrator = config.orchestrator.account === undefined
  if (!agents && !orchestrator) return null
  const who = [
    ...(agents ? ['new agents'] : []),
    ...(orchestrator ? ['the orchestrator'] : []),
  ].join(' and ')
  const own = accountSaid(config, null)
  return `Where no account is named, ${who} ${agents ? 'run' : 'runs'} as ${own}. Change it with Agent account in Settings › Models, or Account in Settings › Talking to Tade.`
}

/** The accounts an orchestrator goes on as while its own plan is full, in order, null for the own sign-in. */
export function orchestratorNext(config: Config, id: string = TADE): (string | null)[] {
  return (orchestratorSettings(config, id).when_full ?? []).map((name) =>
    signInChosen(config, HARNESS, name),
  )
}

/**
 * The account an orchestrator runs as now: its own, and while that one's plan is full the first
 * of those named after it that has room and may hold what its conversation does. It stays on its
 * own where none can.
 */
export function orchestratorOn(
  config: Config,
  id: string,
  full: (account: string | null) => boolean,
): string | null {
  const own =
    id === TADE
      ? orchestratorAccount(config)
      : signInChosen(config, HARNESS, orchestratorSettings(config, id).account ?? null)
  const next = orchestratorNext(config, id)
  if (next.length === 0 || !full(own)) return own
  const to = next.find(
    (account) => account !== own && !full(account) && nextRefused(config, id, account) === null,
  )
  return to === undefined ? own : to
}

/** Why an account named after an orchestrator's own is not gone on to, or null where it may be. */
export function nextRefused(config: Config, id: string, account: string | null): string | null {
  if (account === null && !ownSignInOn(config)) return 'your own sign-in is turned off'
  if (account !== null && config.accounts[account]?.kind === 'api-key')
    return 'it is paid for with an API key, which nothing runs on yet'
  return sendRefused(config, holdsOf(config, id), account)
}

/**
 * Whether work of `sender` may be moved to an account by itself, once its plan runs low: one its
 * project links and says takes work by itself, or for the rest one of `workers.swap.to`.
 */
export function mayMoveTo(
  config: Config,
  sender: Pick<Sender, 'agentOf'> | undefined,
  account: string | null,
): boolean {
  const project = sender?.agentOf
  if (project !== undefined && hasLinks(config, project))
    return takesByItself(config, project, account)
  return config.workers.swap.to.some((one) => signInChosen(config, HARNESS, one) === account)
}

/** What a config says of when accounts are used that does not do what it reads like. */
export function accountUseWarnings(config: Config): string[] {
  const said: string[] = []
  if (config.workers.swap.enabled && config.workers.swap.to.length === 0)
    said.push(
      'workers.swap is on and names no account to move work to, so it moves nothing of a project without links: name them in workers.swap.to',
    )
  const ids = [
    TADE,
    ...Object.entries(config.groups).flatMap(([id, one]) =>
      one.orchestrator?.when_full ? [id] : [],
    ),
  ]
  for (const id of ids)
    for (const account of orchestratorNext(config, id)) {
      const why = nextRefused(config, id, account)
      if (why)
        said.push(
          `${orchestratorAt(id, 'when_full')} names ${accountSaid(config, account)}, which it will not go on as: ${why}`,
        )
    }
  return said
}
