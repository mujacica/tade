import type { Config } from './config.ts'
import { companyOf, groupTitle } from './groups.ts'
import {
  companyOfCarrier,
  linkedBy,
  linksInUse,
  mayRunOn,
  seesEveryProject,
  sendRefused,
} from './links.ts'
import { holdsOf, perCompany, TADE } from './orchestrators.ts'
import { ownSignInOn } from './own-sign-in.ts'

export * from './account-providers.ts'

// What the Accounts page says about each account, worked out from the config
// and the separation rules (`links.ts`) and never written by hand: which
// provider it is, how it pays, which projects it may carry, and which accounts
// Tade itself may run as. Pure (`pure.ts`): a page and the window draw it.
//
// **Every sentence about what runs where is `mayRunOn` over the config**, so
// one can never say a project runs somewhere the gate would refuse.

const list = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/**
 * Which projects an account may carry, in words: `atlas and harbor`, `lumen and
 * quill (they link nothing)`, a company's, or that nothing can run on it.
 */
export function carriesSaid(config: Config, account: string | null): string {
  if (account !== null && config.accounts[account]?.kind === 'api-key') return 'no project work yet'
  const projects = Object.keys(config.projects)
  const may = projects.filter((project) => mayRunOn(config, project, account))
  const company = companyOfCarrier(config, account)
  if (may.length === 0)
    return company === null
      ? 'none: every project links another account'
      : `none of ${groupTitle(config, company)}'s link it yet`
  if (!linksInUse(config) || may.length === projects.length) return 'every project'
  if (company !== null) {
    const own = may.filter((one) => companyOf(config, one) === company)
    const shared = may.filter((one) => companyOf(config, one) !== company)
    return [
      ...(own.length > 0 ? [`${list(own)} (${groupTitle(config, company)}'s)`] : []),
      ...(shared.length > 0 ? [`${list(shared)} (linked by you)`] : []),
    ].join(', and ')
  }
  const linking = linkedBy(config, account)
  const unlinked = linking.length === 0
  return `${list(may)}${unlinked ? ` (${may.length === 1 ? 'it links' : 'they link'} nothing)` : ''}`
}

/** One account offered to Tade itself, or not, and why not. */
export interface TadeOffer {
  /** The account by name; null for the own sign-in. */
  account: string | null
  words: string
  /** Why it cannot be Tade's, or empty where it can. */
  off: string
}

/**
 * Which accounts Tade's own conversation may run as: only one allowed to see
 * every project, because that conversation has every project in it
 * (`sendRefused`); with one per company, one that may carry each project it hears of. The rest are listed greyed out with the reason, never hidden.
 */
export function tadeOffers(config: Config, ownName: string | null): TadeOffer[] {
  const out: TadeOffer[] = []
  const why = (account: string | null): string => {
    if (account !== null && config.accounts[account]?.kind === 'api-key')
      return 'can’t yet: a key account'
    if (perCompany(config))
      return sendRefused(config, holdsOf(config, TADE), account) === null
        ? ''
        : 'not linked to every project Tade hears of'
    const company = companyOfCarrier(config, account)
    if (company !== null) return `${groupTitle(config, company)}'s: never sees every project`
    if (linksInUse(config) && !seesEveryProject(config, account))
      return 'not allowed to see every project'
    return ''
  }
  if (ownSignInOn(config))
    out.push({ account: null, words: ownName ?? 'your own sign-in', off: why(null) })
  for (const name of Object.keys(config.accounts))
    if (config.accounts[name]?.harness === config.orchestrator.harness)
      out.push({ account: name, words: name, off: why(name) })
  return out
}
