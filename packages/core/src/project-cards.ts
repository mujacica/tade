import { carriesSaid } from './account-cards.ts'
import type { Config } from './config.ts'
import { companyOf, groupTitle } from './groups.ts'
import { linksWith, rowNotTheirs, rowsTaken, type Taken, whenSaid, workWord } from './link-rows.ts'
import {
  companyOfCarrier,
  hasLinks,
  linkedBy,
  linkedTo,
  linksInUse,
  mayLink,
  mayRunOn,
} from './links.ts'
import { ownSignInOn } from './own-sign-in.ts'
import { TASK_SIZES, type TaskSize } from './task-size.ts'

// What the Projects page says of each project: which accounts it may run on,
// its links by kind of work, which accounts may be linked to it and why the
// rest may not, and what linking one would change for every other project.
// Pure (`pure.ts`), and every sentence about what runs where is `mayRunOn`
// over the config, never written by hand.

const list = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** Every account a project could be thought to run on: the own sign-in where it is on, then each added. */
function carriers(config: Config): (string | null)[] {
  return [...(ownSignInOn(config) ? [null] : []), ...Object.keys(config.accounts)]
}

/** An account as a person reads it: its name, or what the own sign-in is called. */
export const accountNamed = (config: Config, account: string | null): string =>
  account ?? Object.values(config.workers.default_names)[0] ?? 'your own sign-in'

/** The accounts a project may run on, by name, in the order the config has them. */
export function mayRunOnNames(config: Config, project: string): string[] {
  return carriers(config)
    .filter((account) => account === null || config.accounts[account]?.kind !== 'api-key')
    .filter((account) => mayRunOn(config, project, account))
    .map((account) => accountNamed(config, account))
}

/**
 * Which accounts a project may run on, in words: linked ones, or with nothing
 * linked the accounts no project links, or that nothing can run it.
 */
export function canRunOnSaid(config: Config, project: string): string {
  const names = mayRunOnNames(config, project)
  if (hasLinks(config, project))
    return names.length === 0 ? 'nothing: what it links cannot carry it' : `${list(names)} (linked)`
  if (!linksInUse(config)) return names.length === 0 ? 'nothing yet' : `${list(names)}`
  const company = companyOf(config, project)
  if (names.length > 0)
    return `Nothing linked. It can run on accounts no project links: ${list(names)}.`
  return company !== null
    ? `Nothing linked, and ${groupTitle(config, company)}'s projects run only on accounts they link, so nothing can run it until you link one.`
    : 'Nothing linked, and every account is linked elsewhere or a company’s, so nothing can run it until you link one.'
}

/** One row of a project's links, as its page draws it under its kind of work. */
export interface LinkRowShown {
  /** Where it is tried for its kind of work, from 1. */
  at: number
  /** Its place among all the project's links, from 1: which one a change is of. */
  row: number
  account: string | null
  /** The model it names, or empty for every model the account has. */
  model: string
  /** How hard it thinks, or empty where the link does not say. */
  thinking: string
  /** When it takes work of this kind: `always`, `full`, `asked`, or `unsaid` for one nobody said it of. */
  when: Taken
  /** And in words. */
  takes: string
  /** Why its account is none this project may use, or empty. */
  off: string
}

/** A project's links by kind of work, heaviest first: each a numbered list of rows. */
export function linksByWork(
  config: Config,
  project: string,
): { size: TaskSize; work: string; rows: LinkRowShown[] }[] {
  return [...TASK_SIZES].reverse().map((size) => ({
    size,
    work: workWord(size),
    rows: rowsTaken(config, project, size).map(({ row, when }, at) => ({
      at: at + 1,
      row: row.at,
      account: row.account,
      model: row.model ?? '',
      thinking: row.thinking ?? '',
      when,
      takes: whenSaid(when),
      off: rowNotTheirs(config, project, row.account) ?? '',
    })),
  }))
}

/** An account offered to link to a project, or not, and why not. */
export interface LinkOffer {
  account: string
  /** Why it may not be linked here, or empty. */
  off: string
}

/**
 * Which accounts may be linked to a project: a plan of the same company as the
 * project, or any for a project of none (`mayLink`). A key account cannot carry work
 * yet, and another company's never carries this one's: both greyed out, never hidden.
 */
export function linkOffers(config: Config, project: string): LinkOffer[] {
  const company = companyOf(config, project)
  const linked = new Set(linkedTo(config, project))
  return Object.keys(config.accounts)
    .filter((account) => !linked.has(account))
    .map((account) => {
      if (config.accounts[account]?.kind === 'api-key')
        return { account, off: 'can’t yet: a key account' }
      const owner = companyOfCarrier(config, account)
      if (!mayLink(config, project, account))
        return {
          account,
          off:
            owner === null
              ? `not ${groupTitle(config, company ?? '')}'s`
              : `${groupTitle(config, owner)}'s: never carries another company's`,
        }
      return { account, off: '' }
    })
}

/**
 * What linking `account` to `project` would change for every project, worked
 * out with `mayRunOn` over the config before and after: which projects would
 * have nothing left to run on, and that `project` may then run on it.
 */
export function linkWouldSay(config: Config, project: string, account: string): string {
  const after: Config = {
    ...config,
    projects: {
      ...config.projects,
      [project]: {
        ...(config.projects[project] as Config['projects'][string]),
        links: linksWith(config, project, { account }, null),
      },
    },
  }
  const others = Object.keys(config.projects).filter((one) => one !== project)
  const stranded = others.filter(
    (one) => mayRunOnNames(config, one).length > 0 && mayRunOnNames(after, one).length === 0,
  )
  const lost = others.filter(
    (one) =>
      !stranded.includes(one) && mayRunOn(config, one, account) && !mayRunOn(after, one, account),
  )
  return [
    stranded.length > 0
      ? `${list(stranded)} will have nothing to run on until you link an account.`
      : '',
    lost.length > 0 ? `${list(lost)} will no longer run on ${account}.` : '',
    mayRunOn(after, project, account) ? `${project} may then run on ${account}.` : '',
  ]
    .filter((one) => one !== '')
    .join(' ')
}

/** Whose work an account carries, for a link row's line: the same words its card says. */
export function linkCarries(config: Config, account: string | null): string {
  return carriesSaid(config, account)
}

/** The projects that link an account, as a link row's menu names them. */
export function linkingProjects(config: Config, account: string): string[] {
  return linkedBy(config, account)
}
