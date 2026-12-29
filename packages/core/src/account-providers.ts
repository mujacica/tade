// Who an account belongs to and what it can pay by, as Add and every card say
// it: the providers Add offers, and the sentences a key account and Tade's line
// carry. Pure, with no `node:` import (`pure.ts`): the window draws these.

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
