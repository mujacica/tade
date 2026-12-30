import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { limitsOf } from '../src/assets/next/folds.js'
import { accountsSaid } from '../src/assets/next/foot.js'
import { cardOf, modelsView, reportedSaid, sinceSaid } from '../src/assets/next/foot-card.js'
import { frameOf } from '../src/assets/next/frame.js'
import { HOME } from '../src/assets/next/place.js'
import { NOW, plan } from './fixtures.ts'
import { usagePlans, usageStore } from './usage-world.ts'

// The foot's usage, one account at a time with ‹ › round the others, and the
// card it opens with each limit's reset and every model's tokens, in the
// stand-in document. How it looks is a browser's to say (`browser-desk.ts`).

const KEPT = ['document', 'localStorage', 'matchMedia'] as const
const was = KEPT.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
let stored: Map<string, string>
let wide: boolean
const doc = () => (globalThis as unknown as { document: StillDocument }).document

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

describe('what the card says', () => {
  it('says how old a remembered reading is, and nothing of a fresh one', () => {
    const store = usageStore()
    const [personal, side] = accountsSaid(limitsOf(store), NOW)
    expect(reportedSaid(store, personal!.key, NOW)).toBe('reported 3 h ago')
    expect(reportedSaid(store, side!.key, NOW)).toBe('')
  })

  it('draws two names of one subscription once, under both', () => {
    const [own, personal] = usagePlans()
    const store = usageStore({
      plans: [
        { ...plan(own), identity: 'same' },
        { ...plan(personal), identity: 'same' },
      ],
    })
    expect(limitsOf(store).map((one) => one.name)).toEqual(['@personal, @side'])
  })

  it('says tokens by model over the period they are of, and counts those left out', () => {
    const view = modelsView(usageStore({ models, spendSince: NOW - 60_000 }), NOW)
    expect(view.period).toMatch(/^Tokens by model, since \d\d:\d\d today$/)
    expect(view.models.map((one) => [one.name, one.said, one.share])).toEqual([
      ['large', '4.0M tokens', 100],
      ['Model not recorded', '1.0M tokens', 25],
      ['2 more models', '500 tokens', 0.0125],
    ])
    expect(view.none).toBe('')
  })

  it('leaves out models with no tokens', () => {
    const view = modelsView(
      usageStore({
        models: {
          rows: [
            { model: 'unused', tokens: 0 },
            { model: 'used', tokens: 25 },
          ],
          others: { models: 1, tokens: 0 },
        },
      }),
      NOW,
    )
    expect(view.models.map((one) => one.name)).toEqual(['used'])
    expect(
      modelsView(
        usageStore({ models: { rows: [{ model: 'unused', tokens: 0 }], others: null } }),
        NOW,
      ).none,
    ).toBe('None used yet.')
  })

  it('tells none used from not read yet and from a machine that does not say', () => {
    const none = (over: object) => modelsView(usageStore(over), NOW).none
    expect(none({ models: { rows: [], others: null } })).toBe('None used yet.')
    expect(none({ models: null })).toBe('Not read yet.')
    expect(none({})).toBe('This machine does not say.')
    expect(sinceSaid(null, NOW)).toBe('')
  })
})

describe('the card', () => {
  const store = usageStore({ models })
  const accounts = accountsSaid(limitsOf(store), NOW)
  const drawn = (chosen: string | null, forStore = store, forAccounts = accounts) => {
    const steps: number[] = []
    const card = cardOf({ step: (by) => steps.push(by) })
    card.update({ accounts: forAccounts, chosen, store: forStore, now: NOW })
    return { node: card.node as StillElement, steps }
  }

  it('draws the account in view, each limit a bar with its share and when it resets', () => {
    const { node } = drawn(null)
    expect(node.querySelector('.fc-name')?.textContent).toBe('@personal')
    expect(node.querySelector('.fc-note')?.textContent).toBe('reported 3 h ago')
    const limits = node.querySelectorAll('.fc-limit')
    expect(limits.map((one) => one.textContent)).toEqual([
      '5h≥96%resets in 4 h 48 min',
      '7d≥61%resets in 3 days',
    ])
    expect(limits[0]?.querySelector('.m-part')?.classList.contains('is-fail')).toBe(true)
    expect(node.querySelector('.fc-all')?.getAttribute('href')).toContain('v=usage')
  })

  it('never draws a zero share, and keeps a small positive bar visible', () => {
    const side = accounts.find((one) => one.name === '@side')!
    const { node } = drawn(side.key)
    expect(node.querySelectorAll('.fc-limit')).toHaveLength(1)
    expect(node.querySelector('.fc-limits')?.textContent).not.toContain('0%')
    const bars = drawn(null).node.querySelectorAll('.fc-model .m-track i')
    expect(bars.at(-1)?.style.width).toBe('0.5%')
  })

  it('says no usage where every reported share is zero', () => {
    const unused = usageStore({
      plans: [
        {
          ...usagePlans()[0]!,
          windows: [{ label: '7d', used: 0, resetsAt: NOW + 98 * 3_600_000 }],
        },
      ],
    })
    const empty = accountsSaid(limitsOf(unused), NOW)
    const { node } = drawn(null, unused, empty)
    expect(node.querySelectorAll('.fc-limit')).toHaveLength(0)
    expect(node.querySelector('.fc-none')?.textContent).toBe('No usage reported yet')
    expect(node.querySelector('.fc-limits')?.textContent).not.toContain('0%')
  })

  it('says an account that reported nothing in words, with no bar', () => {
    const { node } = drawn(accounts[2]!.key)
    expect(node.querySelectorAll('.fc-limit')).toHaveLength(0)
    expect(node.querySelector('.fc-none')?.textContent).toBe('No limits reported yet')
  })

  it('steps the foot’s account with its arrows', () => {
    const { node, steps } = drawn(null)
    for (const press of node.querySelectorAll('.fb-step')) press.click()
    expect(steps).toEqual([-1, 1])
  })

  it('never says a limit of a model', () => {
    const said = drawn(null).node.querySelector('.fc-by-model')?.textContent ?? ''
    expect(said).toContain('large4.0M tokens')
    expect(said).not.toContain('%')
  })
})

describe('the foot', () => {
  const foot = (limits = limitsOf(usageStore())) => {
    const said: string[] = []
    const frame = frameOf({ announce: (one: string) => said.push(one), store: () => usageStore() })
    const update = (over: Record<string, unknown> = {}) => ({
      place: HOME,
      counts: { need: 0, queue: 0 },
      all: { need: 0, queue: 0 },
      limits,
      now: NOW,
      bars: [],
      live: 'Live',
      today: null,
      outside: 0,
      background: [],
      ...over,
    })
    frame.update(update())
    return { node: frame.foot.node as StillElement, said, frame, update }
  }

  it('shows one account, the fullest, as two labelled bars and no words', () => {
    const { node } = foot()
    expect(node.querySelectorAll('.m-name').map((one) => one.textContent)).toEqual(['@personal'])
    expect(node.querySelectorAll('.m-bars .m-part').map((one) => one.textContent)).toEqual([
      '5h≥96%',
      '7d≥61%',
    ])
    const bar = node.querySelector('.m-bars .m-part')
    expect(bar?.querySelector('.m-track i')?.style.width).toBe('96%')
    // When it resets is the pointer's, and the whole of it the screen reader's.
    expect(bar?.title).toBe('5h at least 96% used, nearly full, resets in 4 h 48 min')
    expect(node.querySelector('.fb-acct .sr-only')?.textContent).toBe(
      '@personal: 5h at least 96% used, nearly full, resets in 4 h 48 min; 7d at least 61% used, resets in 3 days',
    )
  })

  it('steps round the accounts with ‹ › and the arrow keys, and says where it went', () => {
    const { node, said } = foot()
    const [back, next] = node.querySelectorAll('.fb-step')
    const name = () => node.querySelector('.m-name')?.textContent
    next?.click()
    expect(name()).toBe('@side')
    back?.click()
    back?.click()
    expect(name()).toBe('@work')
    expect(node.querySelector('.m-used')?.textContent).toBe('—')
    const plan = node.querySelector('.fb-plan')
    const key = (k: string) => {
      const event = new StillEvent('keydown')
      Object.assign(event, { key: k })
      plan?.dispatchEvent(event)
    }
    key('ArrowRight')
    expect(name()).toBe('@personal')
    key('ArrowLeft')
    expect(name()).toBe('@work')
    expect(said.at(-1)).toBe('@work: no limits reported yet')
  })

  it('closes the usage card when the connection drops', async () => {
    const sheet = doc().createElement('link')
    sheet.className = 'foot-card-sheet'
    doc().head.append(sheet)
    const { node, frame, update } = foot()
    const account = node.querySelector('.fb-acct') as StillElement
    account.click()
    await expect.poll(() => doc().body.querySelector('.foot-card')?.hidden).toBe(false)
    frame.update(update({ connected: false, live: 'Not connected' }))
    expect(doc().body.querySelector('.foot-card')?.hidden).toBe(true)
  })

  it('has no arrows with one account, and nothing with none', () => {
    const [one] = limitsOf(usageStore())
    const single = foot([one!]).node
    expect(single.querySelectorAll('.fb-step').map((press) => press.hidden)).toEqual([true, true])
    expect(foot([]).node.querySelector('.fb-plan')?.hidden).toBe(true)
  })
})
