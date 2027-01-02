import { providerOf, providerTitle } from './account-providers.ts'
import type { Config } from './config.ts'

/**
 * What an account runs on where that is not a Claude plan, as a sentence says it, or null where
 * it is one. claude.ai's connectors come with the plan: an agent on anything else has none, and is
 * told so rather than lent another account's. Null for `account` is the own sign-in, which is one.
 */
export function notClaudePlan(
  config: Pick<Config, 'accounts'>,
  account: string | null,
): string | null {
  const one = account === null ? undefined : config.accounts[account]
  if (!one) return null
  if (one.kind === 'api-key') return 'an API key'
  if (one.kind === 'endpoint') return 'a server of your own choosing'
  const provider = providerOf(one)
  return provider === 'anthropic' ? null : `a ${providerTitle(provider)} sign-in`
}
