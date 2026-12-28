import type { Config } from './config.ts'
import { groupTitle } from './groups.ts'
import { companyOfCarrier, linkedBy, linksInUse, mayRunOn, seesEveryProject } from './links.ts'
import { ownSignInOn } from './own-sign-in.ts'

// What the Accounts page says about each account, worked out from the config
// and the separation rules (`links.ts`) and never written by hand: which
// provider it is, how it pays, which projects it may carry, and which accounts
// Tade itself may run as. Pure (`pure.ts`): a page and the window draw it.
//
// **Every sentence about what runs where is `mayRunOn` over the config**, so
// one can never say a project runs somewhere the gate would refuse.

/** A provider an account can be of, as Add offers it, with the kinds of paying it has. */
export interface ProviderKind {
  id: string
  /** As people call it: `Claude`, `DeepSeek`. */
  title: string
  /** A plan signed in to, an API key, or both, in the order offered. */
  pays: readonly ('subscription' | 'api-key')[]
}

/**
 * The providers Add offers, first the one every account was before there was a
 * choice. Only Claude's plan can carry project work today; every other is a key
 * Tade keeps, said so on its card (`KEY_CANNOT_CARRY`) until key accounts run work.
 */
export const PROVIDERS: readonly ProviderKind[] = [
  { id: 'anthropic', title: 'Claude', pays: ['subscription', 'api-key'] },
  { id: 'deepseek', title: 'DeepSeek', pays: ['api-key'] },
  { id: 'moonshotai', title: 'Moonshot', pays: ['api-key'] },
  { id: 'openai', title: 'OpenAI', pays: ['api-key'] },
  { id: 'openrouter', title: 'OpenRouter', pays: ['api-key'] },
]

/** An account's provider: what it says, or Claude, which every account was before it could say. */
export function providerOf(account: { provider?: string | undefined }): string {
  return account.provider ?? 'anthropic'
}

/** A provider as people call it. */
export function providerTitle(id: string): string {
  return PROVIDERS.find((one) => one.id === id)?.title ?? id
}

/** Why a key account carries no project yet, on its card. */
export const KEY_CANNOT_CARRY =
  'Can’t carry project work yet: an agent on a key runs on your own sign-in today.'

/** Under "Tade runs as": why only some accounts are offered. */
export const TADE_RUNS_AS_SAYS =
  'Only accounts allowed to see every project: Tade’s conversation has every project in it. Changing it asks first.'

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
  const whose = company === null ? '' : ` (${groupTitle(config, company)}'s)`
  const linking = linkedBy(config, account)
  const unlinked = may.length > 0 && linking.length === 0 && company === null
  return `${list(may)}${unlinked ? ` (${may.length === 1 ? 'it links' : 'they link'} nothing)` : whose}`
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
 * (`sendRefused`). The rest are listed greyed out with the reason, never hidden.
 */
export function tadeOffers(config: Config, ownName: string | null): TadeOffer[] {
  const out: TadeOffer[] = []
  const why = (account: string | null): string => {
    if (account !== null && config.accounts[account]?.kind === 'api-key')
      return 'can’t yet: a key account'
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
