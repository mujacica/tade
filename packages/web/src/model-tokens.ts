import { z } from 'zod'
import { withoutPaths } from './fields.ts'
import { withoutCredentials } from './screen.ts'

// Tokens by model since the window's own midnight (`fresh.spendSince`): the
// same fold as `spendToday`, cut by the model each turn ran on. Tokens alone:
// a model has no limit and no bill of its own — a sign-in has both.

export const MODELS_MOST = 12

export const ModelTokensSchema = z.strictObject({
  /** Most tokens first. A null model is a turn nobody wrote the model of. */
  rows: z
    .array(
      z.strictObject({
        model: z.string().min(1).max(120).nullable(),
        tokens: z.int().positive(),
      }),
    )
    .max(MODELS_MOST),
  /** The models past the most a page is sent, counted and never dropped in silence. */
  others: z.strictObject({ models: z.int().positive(), tokens: z.int().positive() }).nullable(),
})
export type ModelTokens = z.infer<typeof ModelTokensSchema>

/** What a page is sent of `SpendReport.byModel`: bounded, and no key or machine path in a name. */
export function modelTokensOut(
  byModel: Readonly<Record<string, { tokens: number }>>,
  known: readonly string[],
): ModelTokens {
  const all = Object.entries(byModel)
    .filter(([, one]) => one.tokens > 0)
    .sort(([a, x], [b, y]) => y.tokens - x.tokens || (a < b ? -1 : 1))
  const rest = all.slice(MODELS_MOST)
  return {
    rows: all.slice(0, MODELS_MOST).map(([name, { tokens }]) => ({
      model: withoutPaths(withoutCredentials(name, known)).trim().slice(0, 120) || null,
      tokens,
    })),
    others:
      rest.length === 0
        ? null
        : { models: rest.length, tokens: rest.reduce((sum, [, one]) => sum + one.tokens, 0) },
  }
}
