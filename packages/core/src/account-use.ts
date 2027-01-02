import { OWN_SIGN_IN } from './borrows.ts'
import type { Config, HarnessId } from './config.ts'
import type { AccountKind } from './endpoint.ts'
import { answersFor } from './groups.ts'
import { takesByItself } from './link-rows.ts'
import { accountSaid, hasLinks, type Sender, sendRefused } from './links.ts'
import {
  holdsOf,
  orchestratorAt,
  orchestratorName,
  orchestratorSettings,
  orchestratorUnset,
  TADE,
} from './orchestrators.ts'
import { ownSignInOn } from './own-sign-in.ts'
import { orchestratorAccount, signInChosen } from './project.ts'

// **When an account is used is said, never worked out.** With one sign-in there
// is nothing to say. With more, whatever would run has an account somebody
// named for it — its project's, the machine's, its links, its orchestrator's —
// or nothing starts, and the refusal says where to name one. And work moves to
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

/** Whether there is more than one account, so leaving it out says nothing. */
function choiceOf(config: Pick<Config, 'accounts' | 'workers'>): boolean {
  // Off, what would run on the own sign-in is refused by name already (`ownOffSays`).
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

/** What a page writes for the own sign-in, which it says as empty: its name, where leaving it out is no answer. */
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
 * What adding an account writes beside it: the first besides the own sign-in makes leaving one
 * out no answer, so what ran on the own sign-in until now is written down as running there.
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
 * Why new work of a project — of none, for null — has no account to run as, or null where
 * somebody said: its links, its own answer or its group's, its size's, or the machine's.
 */
export function accountUnsaid(
  config: Config,
  project: string | null,
  sizeAccount?: string,
): string | null {
  if (!choiceOf(config)) return null
  if (project !== null && hasLinks(config, project)) return null
  const said =
    answersFor(config, project).accounts?.[HARNESS] ??
    sizeAccount ??
    config.workers.accounts[HARNESS]
  if (said) return null
  const known = project !== null && Object.hasOwn(config.projects, project)
  const names = accountsToChoose(config).map((one) => accountSaid(config, one))
  return `${known ? `${project} does not say` : 'nothing says'} which account its work runs as, and there is more than one (${names.join(', ')}), so nothing was started. Say it ${
    known ? `for ${project} with \`tade accounts use <account> --project ${project}\`, or ` : ''
  }for every project that does not say with \`tade accounts use <account>\`: \`default\` is your own sign-in.`
}

/** Why an orchestrator has no account to run as, or null where somebody said. */
export function orchestratorUnsaid(config: Config, id: string = TADE): string | null {
  if (id !== TADE) return orchestratorUnset(config, id)
  if (!choiceOf(config) || config.orchestrator.account) return null
  const names = accountsToChoose(config).map((one) => accountSaid(config, one))
  return `${orchestratorName(config, TADE)} has no account said to run as, and there is more than one (${names.join(', ')}). Choose it in Settings › Accounts, or with \`tade accounts orchestrator <account>\`: \`default\` is your own sign-in.`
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
