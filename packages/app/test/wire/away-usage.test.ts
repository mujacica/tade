import { noSpend } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { closeAll, machine, paired, projectionOf } from './away-harness.ts'

// Tokens by model, from the window's own fold of today to what a page is sent.

afterEach(closeAll)

describe('tokens by model, from the window to a page', () => {
  it('are the fold the day’s spend is of, each model its own', async () => {
    const one = await machine()
    const spent = (tokens: number) => ({ ...noSpend(), tokens })
    one.spentToday(spent(12), { small: spent(3), large: spent(9) })
    await paired(one.home, one.port)
    await one.away.open()
    await one.refresh()
    const snapshot = projectionOf(one)
    expect(snapshot.spendToday?.tokens).toBe(12)
    expect(snapshot.models).toEqual({
      rows: [
        { model: 'large', tokens: 9 },
        { model: 'small', tokens: 3 },
      ],
      others: null,
    })
  })
})
