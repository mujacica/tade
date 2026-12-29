import type { Config } from './config.ts'
import { groupTitle } from './groups.ts'

// Companies: a project group the person marked as one, and the accounts that are its own.
//
// An account belongs to one company or none, and says which itself
// (`accounts.<name>.company`), so it can never be in two. **What is one company's never
// goes to another's**: its projects run only on accounts of its own, and its accounts carry
// its projects and those of no company that the person linked to them (`mayLink`, `links.ts`). Any of a company's accounts may be sent any of its projects'
// content, linked or not, because both are the company's (`links.ts`).
//
// An account naming a group that is not there, or is no company, belongs to something
// nobody can tell, so it carries nothing until that is put right (`companyWarnings`).

/** As much of a config as says whose an account is. */
export type Owned = Pick<Config, 'accounts' | 'groups' | 'workers'>

/** The company an account belongs to, null for none; the own sign-in is null. */
export function companyOfAccount(config: Owned, account: string | null): string | null {
  if (account === null) return config.workers.own_company ?? null
  return config.accounts[account]?.company ?? null
}

/** The groups that are companies, in the order they are written. */
export function companiesOf(config: Pick<Config, 'groups'>): string[] {
  return Object.keys(config.groups).filter((group) => config.groups[group]?.company === true)
}

/** A company's accounts, null for the own sign-in: what its projects link, and its orchestrator runs on. */
export function accountsOfCompany(config: Owned, company: string): (string | null)[] {
  return [null, ...Object.keys(config.accounts)].filter(
    (account) => companyOfAccount(config, account) === company,
  )
}

/** Whether anything here is a company's, which is when these rules begin to refuse. */
export function companiesInUse(config: Owned): boolean {
  return (
    companiesOf(config).length > 0 ||
    [null, ...Object.keys(config.accounts)].some((one) => companyOfAccount(config, one) !== null)
  )
}

/** The accounts something of `company` may be offered: its own alone, and for null those of no company. */
export function offeredTo(
  config: Owned,
  names: readonly string[],
  company: string | null,
): string[] {
  return names.filter((name) => companyOfAccount(config, name) === company)
}

/** What a config says of companies that does not do what it reads like. */
export function companyWarnings(config: Config): string[] {
  const said: string[] = []
  for (const account of [null, ...Object.keys(config.accounts)]) {
    const company = companyOfAccount(config, account)
    if (company === null) continue
    const at = account === null ? 'workers.own_company' : `accounts.${account}.company`
    const name = account ?? 'your own sign-in'
    if (config.groups[company]?.company !== true)
      said.push(
        `${at} names ${company}, which is not a group marked as a company, so ${name} carries nothing`,
      )
    if (
      account === null
        ? config.workers.own_every_project === true
        : config.accounts[account]?.every_project === true
    )
      said.push(
        `${name} is marked as allowed to see every project and belongs to ${groupTitle(config, company)}: it carries ${groupTitle(config, company)}'s projects alone`,
      )
  }
  return said
}
