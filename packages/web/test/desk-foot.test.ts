import { describe, expect, it } from 'vitest'
import { limitsOf } from '../src/assets/next/folds.js'
import {
  accountIn,
  accountSpoken,
  accountsSaid,
  extensionsSaid,
  footFits,
  liveSaid,
  machineSaid,
  todayOf,
  todaySaid,
} from '../src/assets/next/foot.js'
import { applyDelta, applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'
import { usageStore } from './usage-world.ts'

// The foot bar's words: one account at a time, each limit a bar and its share
// alone, the words it used to say a screen reader's; and today every turn `≈ at list` beside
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

describe('the accounts', () => {
  const limits = limitsOf(usageStore())
  const said = accountsSaid(limits, NOW)

  it('are each there once, the fullest first and one that reported nothing last', () => {
    expect(said.map((one) => one.name)).toEqual(['@personal', '@side', '@work'])
    expect(said[0]?.parts.map((one) => [one.label, one.said, one.resets, one.tone])).toEqual([
      ['5h', '≥96%', 'resets in 4 h 48 min', 'fail'],
      ['7d', '≥61%', 'resets in 3 days', 'done'],
    ])
  })

  it('label a bar with its window and share alone, the words kept for a screen reader', () => {
    expect(said[1]?.parts.map((one) => [one.label, one.said, one.spoken])).toEqual([
      ['5h', '78%', '78% used, filling up'],
      ['7d', '0%', '0% used'],
    ])
    for (const one of said)
      for (const part of one.parts)
        expect(part.said).not.toMatch(/used|filling|nearly|full|reset|reported/)
    expect(accountSpoken(said[0]!)).toBe(
      '@personal: 5h at least 96% used, nearly full, resets in 4 h 48 min; 7d at least 61% used, resets in 3 days',
    )
  })

  it('never say 0% of one that has not reported, but a dash', () => {
    expect(said[2]).toMatchObject({ known: false, why: 'none of its agents has replied' })
    expect(said[2]?.parts.map((one) => [one.used, one.said, one.spoken])).toEqual([
      [null, '—', 'no limits reported yet'],
    ])
  })

  it('draw a limit that started over as a dash, and say it reset', () => {
    const [one] = limits
    if (one === undefined) throw new Error('no limits')
    const over = { ...one, why: null, windows: [], reset: [{ label: '5h', at: NOW - 60_000 }] }
    expect(accountsSaid([over], NOW)[0]?.parts).toMatchObject([
      { label: '5h', used: null, said: '—', spoken: 'has reset', resets: 'not reported since' },
    ])
  })

  it('step round from the fullest either way, and hold one chosen while it is there', () => {
    const at = (key: string | null, by = 0) => accountIn(said, key, by)?.name
    expect(at(null)).toBe('@personal')
    expect(at(null, 1)).toBe('@side')
    expect(at(null, -1)).toBe('@work')
    expect(at(said[2]!.key, 1)).toBe('@personal')
    expect(at(said[1]!.key)).toBe('@side')
    // Gone: back to the fullest.
    expect(at('gone')).toBe('@personal')
    expect(accountIn([], null, 1)).toBeNull()
  })
})

describe('the foot’s width', () => {
  // Columns, so the same cases are the 80, 120 and 200-column goldens asked for.
  // The browser measures the same pieces in pixels; the rule is unit-agnostic.
  const PIECES = [
    { name: 'usage', width: 30, priority: 50 },
    { name: 'spacer', width: 0, priority: 0, fixed: true },
    { name: 'background', width: 20, priority: 40 },
    { name: 'extensions', width: 35, priority: 10 },
    { name: 'machine', width: 25, priority: 30 },
    { name: 'money', width: 30, priority: 20 },
    { name: 'warning', width: 14, priority: 70 },
    { name: 'tools', width: 4, priority: 60 },
  ] as const
  const GAP = 2
  const pieces = (connected: boolean) =>
    PIECES.map((one) => ({
      ...one,
      shown:
        one.name === 'spacer' ||
        one.name === 'tools' ||
        (one.name === 'warning' ? !connected : connected),
    }))
  const needed = (kept: readonly boolean[]) =>
    PIECES.reduce((sum, one, at) => sum + (kept[at] ? one.width : 0), 0) +
    Math.max(0, kept.filter(Boolean).length - 1) * GAP

  it('keeps every piece whole and every neighbour apart at every width', () => {
    for (const connected of [true, false]) {
      for (let room = 0; room <= 250; room++) {
        const kept = footFits(pieces(connected), room, GAP)
        expect(
          needed(kept),
          `${connected ? 'connected' : 'offline'} at ${room}`,
        ).toBeLessThanOrEqual(room)
        expect(kept[1], 'the zero-width spacer stays').toBe(true)
        if (!connected) {
          for (const [at, one] of PIECES.entries()) {
            if (!['spacer', 'warning', 'tools'].includes(one.name))
              expect(kept[at], `${one.name} needs a connection`).toBe(false)
          }
        }
      }
    }
  })

  for (const [name, connected, room] of [
    ['offline-80', false, 80],
    ['offline-120', false, 120],
    ['offline-200', false, 200],
    ['connected-narrow', true, 40],
  ] as const) {
    it(`goldens ${name}`, async () => {
      const kept = footFits(pieces(connected), room, GAP)
      const visible = PIECES.filter((_, at) => kept[at]).map((one) => one.name)
      await expect(`${visible.join('\n')}\n`).toMatchFileSnapshot(`__goldens__/foot-${name}.txt`)
    })
  }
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
      {
        key: 'jev',
        said: 'jev 3/1 $0.12',
        tip: expect.stringContaining('changes it read · findings it flagged'),
        tone: 'quiet',
      },
      {
        key: 'resources',
        said: '41% · 2.1 GB',
        tip: expect.stringContaining("Tade's own share"),
        tone: 'need',
      },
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

  it('always says the disk’s free room beside them, and needs somebody under a tenth free', () => {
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
