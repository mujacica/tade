import { accountsOfCompany, companyOfAccount } from './companies.ts'
import type { Config } from './config.ts'
import { groupTitle, membersOf } from './groups.ts'
import { linkedBy, seesEveryProject } from './links.ts'
import {
  heardOf,
  orchestratorName,
  orchestratorSettings,
  orchestratorUnset,
  perCompany,
  TADE,
  tadeHeld,
} from './orchestrators.ts'
import { ownSignInOn } from './own-sign-in.ts'
import { accountNamed, mayRunOnNames } from './project-cards.ts'

// What the Groups page says of each group of projects: its projects, the accounts they run
// on, the accounts that are its own where it is a company, which more it may be given and why
// not the rest, and the orchestrator it has. Pure, and every answer is the separation
// rules' own (`mayRunOn`, `companyOfAccount`, `orchestratorUnset`), never worked out twice.

/** An account by the name a change sends and the name a person reads. */
export interface AccountNamed {
  account: string
  name: string
}

/** The orchestrator a group's projects are told to: its own, or Tade's. */
export interface GroupTade {
  /** The account it runs on, by name, or null where it has none and so does not run. */
  account: string | null
  /** Whether Tade's own orchestrator hears of the group too. */
  hears: boolean
}

export interface GroupCard {
  id: string
  title: string
  /** Kept apart: its projects run only on accounts of its own. */
  company: boolean
  projects: string[]
  /** Every account one of its projects may run on, by name. */
  runs: string[]
  /** The accounts that are its own: none where it is no company. */
  owns: AccountNamed[]
  /** The rest of the accounts, and why one may not be given to it, or empty. */
  offers: (AccountNamed & { off: string })[]
  /** Its own orchestrator, or null where Tade's has its projects. */
  tade: GroupTade | null
}

const idOf = (account: string | null) => account ?? 'default'

/** Why an account cannot be made a company's, or empty: what `tade companies add` refuses. */
function notGiven(config: Config, group: string, account: string | null): string {
  if (account !== null && config.accounts[account]?.kind === 'api-key')
    return 'can’t yet: a key account'
  const owner = companyOfAccount(config, account)
  if (owner !== null) return `${groupTitle(config, owner)}'s already`
  const others = linkedBy(config, account).filter((project) => {
    const company = config.projects[project]?.group
    return company !== undefined && company !== group && config.groups[company]?.company === true
  })
  if (others.length > 0) return `${others.join(' and ')} uses it, and is another company's`
  return seesEveryProject(config, account)
    ? 'it may see every project, which a company’s account may not'
    : ''
}

/** Every group as its card and its page draw it, in the order they are written. */
export function groupCards(config: Config): GroupCard[] {
  const accounts = [...(ownSignInOn(config) ? [null] : []), ...Object.keys(config.accounts)]
  return Object.entries(config.groups).map(([id, group]) => {
    const company = group.company === true
    const projects = membersOf(config, id)
    const owns = company ? accountsOfCompany(config, id) : []
    const both = (account: string | null) => ({
      account: idOf(account),
      name: accountNamed(config, account),
    })
    return {
      id,
      title: groupTitle(config, id),
      company,
      projects,
      runs: [...new Set(projects.flatMap((project) => mayRunOnNames(config, project)))],
      owns: owns.map(both),
      offers: accounts
        .filter((account) => !owns.includes(account))
        .map((account) => ({ ...both(account), off: notGiven(config, id, account) })),
      tade:
        company && perCompany(config)
          ? { account: tadeAccount(config, id), hears: group.tade_reaches === true }
          : null,
    }
  })
}

function tadeAccount(config: Config, id: string): string | null {
  if (orchestratorUnset(config, id) !== null) return null
  return accountNamed(config, orchestratorSettings(config, id).account ?? null)
}

/** Tade's own orchestrator beside the groups' (`TADE`), and why it cannot answer on its account, or empty. */
export function tadeCard(config: Config): {
  name: string
  projects: string[]
  account: string
  held: string
} {
  return {
    name: orchestratorName(config, TADE),
    projects: heardOf(config, TADE),
    account: accountNamed(config, config.orchestrator.account ?? null),
    held: tadeHeld(config) ?? '',
  }
}
