import { z } from 'zod'
import { withoutPaths } from './fields.ts'
import { withoutCredentials } from './screen.ts'

// API-key spend as the Desk reads it: Tade's own marked figures beside the
// provider's, already formed into short words. There is no field here that
// can hold a credential — only the provider, which key location somebody chose,
// and figures — and every word is cleaned again before it crosses.

export const API_KEYS_MOST = 16

export const ApiKeyRowSchema = z.strictObject({
  id: z.string().min(1).max(100),
  provider: z.string().min(1).max(80),
  label: z.string().min(1).max(180),
  tokens: z.string().max(40),
  today: z.string().max(40),
  week: z.string().max(40),
  reported: z.string().max(40).nullable(),
  creditRemaining: z.string().max(40).nullable(),
  limit: z.string().max(40).nullable(),
  limitRemaining: z.string().max(40).nullable(),
  problem: z.string().max(200).nullable(),
})
export type ApiKeyRow = z.infer<typeof ApiKeyRowSchema>
export type ApiKeyIn = ApiKeyRow

/** The rows a page is sent: bounded, one line each, and no key or machine path in any word. */
export function apiKeysOut(items: readonly ApiKeyIn[], known: readonly string[]): ApiKeyRow[] {
  const clean = (value: string, most: number): string => {
    const text = withoutPaths(withoutCredentials(value, known)).replace(/\s+/g, ' ').trim()
    return text.length > most ? `${text.slice(0, most - 1)}…` : text
  }
  const nullable = (value: string | null, most: number): string | null =>
    value === null ? null : clean(value, most)
  return items.slice(0, API_KEYS_MOST).map((one) => ({
    id: clean(one.id, 100) || '?',
    provider: clean(one.provider, 80) || '?',
    label: clean(one.label, 180) || 'API key',
    tokens: clean(one.tokens, 40),
    today: clean(one.today, 40),
    week: clean(one.week, 40),
    reported: nullable(one.reported, 40),
    creditRemaining: nullable(one.creditRemaining, 40),
    limit: nullable(one.limit, 40),
    limitRemaining: nullable(one.limitRemaining, 40),
    problem: nullable(one.problem, 200),
  }))
}
