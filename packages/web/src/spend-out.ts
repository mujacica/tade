import { z } from 'zod'

// A leaf, like `said.ts`: `protocol.ts` composes `desk.ts`, and both carry money.

/**
 * The money and the tokens, never collapsed to one figure.
 *
 * The three kinds of dollar claim stay apart because adding them in silence is
 * the thing `pricedOf` exists to stop, and `usdOnPlan` is in **no** total: a
 * subscription pays a flat fee, so nobody is charged it.
 */
export const SpendOutSchema = z.strictObject({
  usd: z.number(),
  usdExact: z.number(),
  usdEstimated: z.number(),
  usdListed: z.number(),
  /** Every turn at list, subscriptions included; optional from an older Tade. */
  usdAtList: z.number().optional(),
  /** What a plan's turns would have cost at list. In no total here. */
  usdOnPlan: z.number(),
  tokens: z.int().nonnegative(),
  /** Of `tokens`, those a plan paid for; optional so an older Tade's rows still parse. */
  tokensOnPlan: z.int().nonnegative().optional(),
  /** Of `tokens`, what no dollar figure here covers. */
  tokensUnpriced: z.int().nonnegative(),
  tokensOnPlanUnrated: z.int().nonnegative(),
  /** Tokens no rate covered, making the all-turn list figure a floor. */
  tokensAtListUnrated: z.int().nonnegative().optional(),
  /** Whether anything reported money at all: free told apart from unpriced. */
  hasCost: z.boolean(),
})
export type SpendOut = z.infer<typeof SpendOutSchema>
