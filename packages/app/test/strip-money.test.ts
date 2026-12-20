import { noRuntime } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import { initialState, type TaskSnapshot, withProjects, withTasks } from '../src/model.ts'
import { renderApp } from '../src/view.ts'

// What the strip says today cost: every turn at list, subscriptions included,
// then what keys were actually billed. The list figure comes first and sheds
// first; the billed figure is the part that stays on a narrow terminal.

/** The same row without its colour, so a figure can be looked for in it. */
const plain = (row: string) =>
  row.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')

const tasks: TaskSnapshot[] = [
  { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
]

/** Eighty columns unless said, narrow enough that everything shedable has shed. */
const strip = (spend: Frame['spend'], width = 80, apiKeys?: Frame['apiKeys']): string => {
  const state = withTasks(withProjects(initialState(), ['checkout']), tasks)
  const rows = renderApp(state, { width, height: 24, screen: '', spend, apiKeys })
  return plain(rows[rows.length - 1] ?? '')
}

/** A day whose agents ran, so the day is never mistaken for an idle one. */
const ran = { ...noRuntime(), ms: 80 * 60_000, runs: 2, running: true }

describe('what today cost, in the strip', () => {
  it('draws the key-paid figure where money was reported, even with no tokens against it', () => {
    const footer = strip({
      tokens: 0,
      usd: 0.351,
      hasCost: true,
      priced: 'exact',
      byTask: {},
    })
    expect(footer).toContain('$0.35 billed ▾')
  })

  it('says the money cannot be told where a key-paid bill had no rate', () => {
    const footer = strip({
      tokens: 1_900_000,
      usd: 0,
      hasCost: false,
      unpricedBill: true,
      byTask: {},
      runtime: ran,
    })
    expect(footer).toContain('— billed ▾')
    expect(footer).not.toContain('$0.00')
  })

  it('draws a plan-only day as nought billed, not as an unknown bill', () => {
    const footer = strip(
      { tokens: 1_900_000, usd: 0, hasCost: false, byTask: {}, runtime: ran },
      150,
    )
    expect(footer).toContain('$0.00 billed ▾')
    expect(footer).not.toContain('— billed')
    expect(footer.trimEnd()).toMatch(/1\.9M tok │ +1h 20m │ +\$0\.00 billed ▾$/)
  })

  it('does not call a harness that has reported nothing a day that cost nothing', () => {
    const footer = strip({ tokens: 0, usd: 0, hasCost: false, byTask: {}, runtime: ran })
    expect(footer).not.toContain('billed')
    expect(footer).not.toContain('$0.00')
  })

  it('draws no nought for a day nothing ran in', () => {
    const footer = strip({ tokens: 0, usd: 0, hasCost: false, byTask: {}, runtime: noRuntime() })
    expect(footer).not.toContain('billed')
    expect(footer).not.toContain('$0.00')
  })

  it('claims no nought before it has read what ran', () => {
    for (const footer of [
      strip({ tokens: 0, usd: 0, hasCost: false, byTask: {} }),
      strip(undefined),
    ]) {
      expect(footer).not.toContain('billed')
      expect(footer).not.toContain('$0.00')
    }
  })

  it('keeps no room for the figure in front of its words', () => {
    const footer = strip(
      { tokens: 0, usd: 4.2, hasCost: true, priced: 'exact', byTask: {}, runtime: ran },
      150,
    )
    expect(footer).toMatch(/1h 20m │ \$4\.20 billed ▾/)
  })

  it('draws every turn at list before a plan-only day’s nought billed', () => {
    const footer = strip(
      {
        tokens: 1_900_000,
        usd: 0,
        hasCost: false,
        usdAtList: 11.4,
        listPrice: 'listed',
        byTask: {},
        runtime: ran,
      },
      150,
    )
    expect(footer).toContain('≈$11.40 at list')
    expect(footer).toContain('$0.00 billed ▾')
    expect(footer.indexOf('at list')).toBeLessThan(footer.indexOf('billed'))
  })

  it('draws the all-turn list figure as a floor where some turns had no rate', () => {
    const footer = strip(
      {
        tokens: 1_900_000,
        usd: 0,
        hasCost: false,
        usdAtList: 11.4,
        listPrice: 'partly',
        byTask: {},
        runtime: ran,
      },
      150,
    )
    expect(footer).toContain('≥≈$11.40 at list')
    expect(footer).toContain('$0.00 billed ▾')
  })

  it('keeps the pair together, marks the bill, and sheds list before billed', () => {
    const spend: Frame['spend'] = {
      tokens: 1_900_000,
      usd: 9.64,
      hasCost: true,
      priced: 'estimate',
      usdAtList: 21.04,
      listPrice: 'listed',
      byTask: {},
      runtime: ran,
    }
    const footer = strip(spend, 150)
    expect(footer).toContain('≈$21.04 at list')
    expect(footer).toContain('~$9.64 billed ▾')
    expect(footer.indexOf('at list')).toBeLessThan(footer.indexOf('billed'))
    expect(footer).not.toContain('30.68')

    const narrow = strip(spend)
    expect(narrow).toContain('~$9.64 billed ▾')
    expect(narrow).not.toContain('at list')
  })

  it('draws a key in the plan slot when no subscription reports anything', () => {
    const footer = strip(
      {
        tokens: 100,
        usd: 2,
        hasCost: true,
        priced: 'exact',
        usdAtList: 2,
        listPrice: 'listed',
        byTask: {},
      },
      240,
      [
        {
          id: 'openrouter',
          provider: 'OpenRouter',
          label: 'OpenRouter key from OPENROUTER_API_KEY',
          tokens: '100 tok',
          today: '~$1.24',
          week: '$3.80',
          reported: '$12.50',
          creditRemaining: '$46.00',
          limit: '$50.00',
          limitRemaining: '$20.00',
          problem: null,
        },
      ],
    )
    expect(footer).toContain('OpenRouter ~$1.24 today · $3.80 7d')
    expect(footer).toContain('≈$2.00 at list')
    expect(footer).toContain('$2.00 billed ▾')
    expect(footer).not.toContain('OpenRouter · 100 tok')
    expect(footer).not.toContain('OPENROUTER_API_KEY')
    expect(footer).not.toContain('$15.74')
    expect(footer).not.toContain('sk-secret')
  })
})
