import { describe, expect, it } from 'vitest'
import { limitsOf } from '../src/assets/next/folds.js'
import {
  extensionsSaid,
  liveSaid,
  machineSaid,
  meteredOf,
  todayOf,
  todaySaid,
} from '../src/assets/next/foot.js'
import { applyDelta, applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// The foot bar's words, as the window's foot says them: the tightest plan
// windows with when each starts again, and today every turn `≈ at list` beside
// what keys billed — a plan-only day is nought billed, an idle day says nothing.

const spend = (over: object = {}) => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  usd: 0,
  usdExact: 0,
  usdEstimated: 0,
  usdListed: 0,
  usdAtList: 0,
  usdOnPlan: 0,
  tokens: 0,
  tokensOnPlan: 0,
  tokensUnpriced: 0,
  tokensOnPlanUnrated: 0,
  tokensAtListUnrated: 0,
  hasCost: false,
  ...over,
})

describe('the plan windows', () => {
  const limits = [
    {
      key: 'a',
      name: '@personal',
      why: null,
      remembered: false,
      windows: [
        { label: '5h', used: 46, resetsAt: NOW + 112 * 60_000 },
        { label: '7d', used: 93, resetsAt: NOW + 3 * 86_400_000 },
      ],
      reset: [],
    },
    { key: 'b', name: '@work', why: 'not read yet', remembered: false, windows: [], reset: [] },
  ]

  it('are the tightest first, with their tone and when each starts again', () => {
    const shown = meteredOf(limits, NOW)
    expect(shown.map((one) => [one.label, one.said, one.tone])).toEqual([
      ['7d', '93%', 'fail'],
      ['5h', '46%', 'done'],
    ])
    expect(shown[1]?.resets).toBe('in 1 h 52 min')
  })

  it('leave out a sign-in that could not say, which Usage says why of', () => {
    expect(meteredOf(limits, NOW).every((one) => one.name === '@personal')).toBe(true)
    expect(meteredOf(limits, NOW, 1)).toHaveLength(1)
  })
})

describe('today', () => {
  it('says every turn at list and the key-paid bill apart, with plan-only nought billed', () => {
    expect(
      todaySaid({
        spend: spend({
          usdAtList: 11.4,
          tokens: 1_900,
          tokensOnPlan: 1_900,
          tokensUnpriced: 1_900,
        }),
        floor: false,
      }),
    ).toEqual({ list: '≈$11.40 at list', billed: '$0.00 billed' })
    expect(
      todaySaid({
        spend: spend({
          usd: 9.64,
          usdEstimated: 9.64,
          usdAtList: 21.04,
          tokens: 1_900,
          tokensOnPlan: 1_000,
          tokensUnpriced: 1_000,
          hasCost: true,
        }),
        floor: false,
      }),
    ).toEqual({ list: '≈$21.04 at list', billed: '~$9.64 billed' })
  })

  it('is a floor where a project has not said its day', () => {
    expect(todaySaid({ spend: spend({ usdAtList: 4, tokens: 10 }), floor: true }).list).toBe(
      '≥≈$4.00 at list',
    )
  })

  it('is nothing for a day with no work, and a dash for an unpriced key bill', () => {
    expect(todaySaid(null)).toEqual({ list: '', billed: '' })
    expect(todaySaid({ spend: spend(), floor: false })).toEqual({ list: '', billed: '' })
    expect(
      todaySaid({
        spend: spend({ tokens: 100, tokensUnpriced: 100 }),
        floor: false,
      }).billed,
    ).toBe('— billed')
  })

  it('adds each project’s day of the same kind only for an older Tade', () => {
    const store = emptyStore()
    applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
    const today = todayOf(store)
    if (today === null) return
    const days = store.rows.projects as Map<
      string,
      {
        open: boolean
        desk?: { today?: { usd: number; usdOnPlan: number; usdAtList: number } | null }
      }
    >
    const open = [...days.values()].filter((one) => one.open)
    const usd = open.reduce((sum, one) => sum + (one.desk?.today?.usd ?? 0), 0)
    const plan = open.reduce((sum, one) => sum + (one.desk?.today?.usdOnPlan ?? 0), 0)
    const list = open.reduce((sum, one) => sum + (one.desk?.today?.usdAtList ?? 0), 0)
    expect(today.spend.usd).toBeCloseTo(usd)
    expect(today.spend.usdOnPlan).toBeCloseTo(plan)
    expect(today.spend.usdAtList).toBeCloseTo(list)
    expect(limitsOf(store)).toBeDefined()
  })

  it('reads the machine-wide fold the terminal reads, and moves it by delta', () => {
    const first = spend({
      usd: 9.64,
      usdEstimated: 9.64,
      usdAtList: 21.04,
      tokens: 1_900,
      hasCost: true,
    })
    const store = emptyStore()
    const made = projector(deskInput({ reach: reach(), spendToday: first }), NOW)
    applySnapshot(store, made.snapshot())
    expect(todaySaid(todayOf(store))).toEqual({
      list: '≈$21.04 at list',
      billed: '~$9.64 billed',
    })

    const next = { ...first, usd: 10, usdEstimated: 10, usdAtList: 22 }
    const moved = made.beat(deskInput({ reach: reach(), spendToday: next }), NOW + 1_000)
    expect(moved).not.toBeNull()
    applyDelta(store, moved!)
    expect(todaySaid(todayOf(store))).toEqual({
      list: '≈$22.00 at list',
      billed: '~$10.00 billed',
    })
  })
})

describe('API keys in the foot', () => {
  const key = {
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
  }

  it('keeps the foot to one line for a key in use: provider, tokens and cost', () => {
    expect(
      todaySaid({
        spend: spend({ usd: 2, usdExact: 2, hasCost: true }),
        floor: false,
        apiKeys: [key, { ...key, id: 'mistral', label: 'Mistral key (saved)' }],
      }),
    ).toEqual({
      list: '',
      billed: '$2.00 billed · OpenRouter · 100 tok · ~$1.24 today · $3.80 7d',
    })
  })
})

describe('what the extensions and the machine say there', () => {
  it('draws each extension’s own line, its tone only where one wants somebody', () => {
    expect(
      extensionsSaid([
        { extension: 'jev', text: 'jev 3/1 $0.12', tone: 'quiet' },
        { extension: 'resources', text: '41% · 2.1 GB', tone: 'warning' },
        { extension: 'empty', text: '  ', tone: 'bad' },
      ]),
    ).toEqual([
      { key: 'jev', said: 'jev 3/1 $0.12', tone: 'quiet' },
      { key: 'resources', said: '41% · 2.1 GB', tone: 'need' },
    ])
    expect(extensionsSaid(undefined)).toEqual([])
  })

  it('says the whole machine’s processors and memory, and nothing it did not read', () => {
    const host = { cpu: 23.4, memory: { used: 22.6, total: 32 } }
    expect(machineSaid(host)).toEqual({ said: 'cpu 23% · mem 71%', tone: 'quiet' })
    expect(machineSaid({ cpu: 95, memory: null })).toEqual({ said: 'cpu 95%', tone: 'need' })
    expect(machineSaid({ cpu: null, memory: null })).toBeNull()
    expect(machineSaid(null)).toBeNull()
  })

  it('says the disk’s free room beside them, and needs somebody under a tenth free', () => {
    const GB = 1024 ** 3
    const disk = { free: 70 * GB, total: 100 * GB, volumes: 1 }
    expect(machineSaid({ cpu: 23.4, memory: { used: 22.6, total: 32 }, disk })).toEqual({
      said: 'cpu 23% · mem 71% · disk 70 GB free',
      tone: 'quiet',
    })
    expect(machineSaid({ cpu: null, memory: null, disk: { ...disk, free: 5 * GB } })).toEqual({
      said: 'disk 5.0 GB free',
      tone: 'need',
    })
    expect(machineSaid({ cpu: null, memory: null, disk: { ...disk, free: 10 * GB } })?.tone).toBe(
      'quiet',
    )
    expect(machineSaid({ cpu: null, memory: null, disk: null })).toBeNull()
  })

  it('says nothing about the connection while live, and a warning where it is not', () => {
    const clock = () => '21:08'
    const fresh = { at: new Date(NOW).toISOString() }
    expect(liveSaid('live', fresh, clock)).toBe('')
    expect(liveSaid('stale', fresh, clock)).toBe('Old snapshot, as of 21:08')
    expect(liveSaid('unreachable', fresh, clock)).toBe('Not connected since 21:08')
    expect(liveSaid('closed', null, clock)).toBe('Not connected')
    expect(liveSaid('connecting', null, clock)).toBe('Connecting…')
  })
})
