import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { limitsOf } from '../src/assets/next/folds.js'
import { frameOf } from '../src/assets/next/frame.js'
import { HOME } from '../src/assets/next/place.js'
import { sinceSaid, usageOpen, usagePanel, usageView } from '../src/assets/next/talk-usage.js'
import { NOW, plan } from './fixtures.ts'
import { usagePlans, usageStore } from './usage-world.ts'

// Every account's limits and every model's tokens beside the conversation with
// Tade, and the same accounts in the foot, in the stand-in document. How it
// looks is a browser's to say.

const KEPT = ['document', 'localStorage', 'matchMedia'] as const
const was = KEPT.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
let stored: Map<string, string>
let wide: boolean

beforeEach(() => {
  stored = new Map()
  wide = true
  const put = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  put('document', new StillDocument())
  put('matchMedia', () => ({ matches: wide }))
  put('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  })
})
afterEach(() => {
  for (const [name, had] of was)
    if (had === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, had)
})

const models = {
  rows: [
    { model: 'large', tokens: 4_000_000 },
    { model: null, tokens: 1_000_000 },
  ],
  others: { models: 2, tokens: 500 },
}

describe('what the usage says', () => {
  it('has every account in one order whatever is used, and how old a remembered one is', () => {
    const view = usageView(usageStore(), NOW)
    expect(view.accounts.map((one) => [one.name, one.known, one.note])).toEqual([
      ['@gcore', false, ''],
      ['@personal', true, 'reported 3 h ago'],
      ['@pickleball', true, ''],
    ])
    expect(view.folded).toBe(
      'fullest is @personal, 5h at least 96% used, nearly full · 1 not reported',
    )
  })

  it('draws two names of one subscription once, under both', () => {
    const [own, personal] = usagePlans()
    const store = usageStore({
      plans: [
        { ...plan(own), identity: 'same' },
        { ...plan(personal), identity: 'same' },
      ],
    })
    expect(limitsOf(store).map((one) => one.name)).toEqual(['@personal, @pickleball'])
  })

  it('says tokens by model over the period they are of, and counts those left out', () => {
    const view = usageView(usageStore({ models, spendSince: NOW - 60_000 }), NOW)
    expect(view.period).toMatch(/^Tokens by model, since \d\d:\d\d today$/)
    expect(view.models.map((one) => [one.name, one.said, one.share])).toEqual([
      ['large', '4.0M tokens', 100],
      ['Model not recorded', '1.0M tokens', 25],
      ['2 more models', '500 tokens', 0.0125],
    ])
    expect(view.none).toBe('')
  })

  it('tells none used from not read yet and from a machine that does not say', () => {
    const none = (over: object) => usageView(usageStore(over), NOW).none
    expect(none({ models: { rows: [], others: null } })).toBe('None used yet.')
    expect(none({ models: null })).toBe('Not read yet.')
    expect(none({})).toBe('This machine does not say.')
    expect(sinceSaid(null, NOW)).toBe('')
  })
})

describe('the panel', () => {
  const drawn = () => {
    const panel = usagePanel()
    panel.update(usageStore({ models }), NOW)
    return panel.node as StillElement
  }

  it('draws a ring for each limit reported, its figure in words beside it, and none for the rest', () => {
    const accounts = drawn().querySelectorAll('.us-account')
    expect(accounts.map((one) => one.querySelectorAll('.us-ring, .us-limit').length > 0)).toEqual([
      false,
      true,
      true,
    ])
    expect(accounts[0]?.textContent).toBe('@gcoreNo limits reported yet')
    const limit = accounts[1]?.querySelector('.us-limit')
    expect(limit?.textContent).toBe('5h at least 96% used, nearly fullresets in 4 h 48 min')
    expect(limit?.classList.contains('is-fail')).toBe(true)
  })

  it('never says a limit of a model', () => {
    const said = drawn().querySelector('.us-by-model')?.textContent ?? ''
    expect(said).toContain('large4.0M tokens')
    expect(said).not.toContain('%')
  })

  it('folds, and is as this device left it the next time', () => {
    const node = drawn()
    const head = node.querySelector('.us-h')
    const body = node.querySelector('.us-body')
    expect(head?.getAttribute('aria-expanded')).toBe('true')
    head?.click()
    expect([head?.getAttribute('aria-expanded'), body?.hidden]).toEqual(['false', true])
    expect(node.querySelector('.us-folded')?.hidden).toBe(false)
    expect(drawn().querySelector('.us-body')?.hidden).toBe(true)
  })

  it('starts folded where it would stand over the conversation, and where nothing is kept', () => {
    expect([usageOpen(false), usageOpen(true)]).toEqual([false, true])
    Reflect.set(globalThis, 'localStorage', {
      getItem() {
        throw new Error('private')
      },
    })
    expect([usageOpen(false), usageOpen(true)]).toEqual([false, true])
  })
})

describe('the foot', () => {
  const foot = (width: number, background: object[] = []) => {
    const doc = Reflect.get(globalThis, 'document') as StillDocument
    doc.measured = { '.footbar': width }
    // The work's own part of the line has no class; empty, it takes no room.
    const width400 = { x: 0, y: 0, width: 400, height: 30 }
    doc.bounds = background.length === 0 ? {} : { '.footbar > span:not([class])': width400 }
    const frame = frameOf({})
    frame.update({
      place: HOME,
      counts: { need: 0, queue: 0 },
      all: { need: 0, queue: 0 },
      limits: limitsOf(usageStore()),
      now: NOW,
      bars: [],
      live: 'Live',
      today: null,
      outside: 0,
      background,
    })
    return frame.foot.node as StillElement
  }

  it('says each account once, with both its limits', () => {
    const wide = foot(2_400)
    expect(wide.querySelectorAll('.m-name').map((one) => one.textContent)).toEqual([
      '@personal',
      '@pickleball',
      '@gcore',
    ])
    expect(wide.querySelector('.meter')?.textContent).toBe(
      '@personal5h at least 96% used, nearly full, resets in 4 h 48 min7d at least 61% used, resets in 3 days',
    )
    expect(wide.querySelector('.fb-more')?.hidden).toBe(true)
  })

  it('counts the accounts it has no room for, and leads to all of them', () => {
    const more = (width: number) => foot(width).querySelector('.fb-more')
    expect(more(800)?.textContent).toBe('+2 more accounts')
    expect(more(1_150)?.textContent).toBe('+1 more account')
    expect(more(300)?.textContent).toBe('3 accounts')
    expect(more(300)?.getAttribute('href')).toContain('v=usage')
  })
  it('counts the room background work takes before it says how many accounts fit', () => {
    const jobs = [{ id: 'j-aaaaaa', what: 'Find the disk hog', kind: 'helper', at: '' }]
    expect(foot(1_250).querySelector('.fb-more')?.hidden).toBe(true)
    expect(foot(1_250, jobs).querySelector('.fb-more')?.textContent).toBe('+2 more accounts')
  })
})
