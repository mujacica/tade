import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sheetFor } from '../scripts/still-css.ts'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { mobileHeaderOf, phoneVitalsOf } from '../src/assets/next/agent-head.js'
import { dockRoomOn, phoneNow, seatStop } from '../src/assets/next/agent-phone.js'

const NOW = Date.parse('2026-12-19T09:00:00.000Z')
const spend = { tokens: 4_078_000, usd: 0.62, usdExact: 0.62, usdEstimated: 0, usdListed: 0 }
const task = () => ({
  id: 'parcel-api/refill-limiter',
  project: 'parcel-api',
  model: 'claude-opus-5-5',
  spend: null,
  vitals: {
    model: 'anthropic/claude-opus-5-5',
    thinking: 'high',
    worked: { ms: 874_000, unknown: false, since: NOW - 36_000 },
    tokens: { input: 4_000_000, output: 78_000 },
    row: { spend },
  },
})

describe('the phone agent vitals', () => {
  it('shows model, thinking, tokens, running time and cost in one line', () => {
    expect(phoneVitalsOf(task(), NOW)).toBe('opus-5-5 · high · 4.1M tok · 15m 10s · $0.62')
  })

  it('leaves out money when there is none, and unknown time is a floor', () => {
    const free = task()
    free.vitals.row.spend = { ...spend, tokens: 0, usd: 0, usdExact: 0 }
    Object.assign(free.vitals, { worked: { ms: 60_000, unknown: true, since: null } })
    expect(phoneVitalsOf(free, NOW)).toBe('opus-5-5 · high · ≥1m 00s')
    expect(phoneVitalsOf(free, NOW)).not.toContain('$')
    Object.assign(free.vitals, { worked: null })
    expect(phoneVitalsOf(free, NOW)).toBe('opus-5-5 · high')
  })

  it('uses the token fold when no spend row was sent', () => {
    const bare = task()
    Object.assign(bare.vitals, { row: null, worked: null })
    expect(phoneVitalsOf(bare, NOW)).toBe('opus-5-5 · high · 4.1M tok')
  })
})

const KEPT = ['document', 'getComputedStyle', 'matchMedia', 'ResizeObserver'] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)
let document!: StillDocument
let phone = true

beforeEach(() => {
  phone = true
  document = new StillDocument()
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
    writable: true,
  })
  Reflect.set(globalThis, 'ResizeObserver', undefined)
  Reflect.set(globalThis, 'matchMedia', (query: string) => ({
    matches: query.includes('max-width: 720px')
      ? phone
      : query.includes('min-width: 721px')
        ? !phone
        : query.includes('pointer: coarse'),
  }))
})

afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

describe('the phone agent header and Stop', () => {
  it('puts the name above its vitals and opens the drawer from the mark', () => {
    const over = document.createElement('div')
    const head = document.createElement('header')
    const about = document.createElement('details')
    const tools = document.createElement('div')
    const title = document.createElement('h2')
    head.append(title)
    over.append(head)
    let opened = 0
    const row = { name: 'refill-limiter', task: task() }
    const mobile = mobileHeaderOf({
      ctx: { openSheet: () => (opened += 1) },
      over,
      head,
      about,
      tools,
      title,
      row: () => row,
      now: () => NOW,
    })
    mobile.update({ agent: true })
    const name = title.parentNode as StillElement
    expect(name.className).toBe('agent-name')
    expect(name.querySelector('.agent-vitals')?.textContent).toBe(
      'opus-5-5 · high · 4.1M tok · 15m 10s · $0.62',
    )
    const machine = head.querySelector('.agent-machine') as StillElement
    expect(machine.getAttribute('aria-label')).toBe('Open machines and screens')
    machine.click()
    expect(opened).toBe(1)

    const elsewhere = document.createElement('div')
    elsewhere.append(title)
    mobile.seat(false)
    expect(title.parentNode).toBe(name)
  })

  it('moves the same Stop press to the composer on a phone and back on a laptop', () => {
    const acts = document.createElement('div')
    const seat = document.createElement('span')
    const press = document.createElement('button')
    const list = [{ verb: 'stop' }]
    seatStop(acts, seat, list, [press], true)
    expect(acts.children).toHaveLength(0)
    expect(seat.children[0]).toBe(press)
    expect(seat.hidden).toBe(false)
    seatStop(acts, seat, list, [press], false)
    expect(acts.children[0]).toBe(press)
    expect(seat.children).toHaveLength(0)
    expect(seat.hidden).toBe(true)
    expect(phoneNow()).toBe(true)
    phone = false
    expect(phoneNow()).toBe(false)
  })

  it('scrolls the last whole vital rather than clipping it', () => {
    const over = document.createElement('div')
    const head = document.createElement('header')
    const about = document.createElement('details')
    const tools = document.createElement('div')
    const title = document.createElement('h2')
    head.append(title)
    over.append(head)
    let resize = () => {}
    Reflect.set(
      globalThis,
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback
        }
        observe() {}
      },
    )
    Reflect.set(globalThis, 'getComputedStyle', () => ({
      paddingLeft: '0px',
      paddingRight: '0px',
    }))
    const mobile = mobileHeaderOf({
      ctx: { openSheet: () => {} },
      over,
      head,
      about,
      tools,
      title,
      row: () => ({ name: 'refill-limiter', task: task() }),
      now: () => NOW,
    })
    mobile.update({ agent: true })
    const vitals = head.querySelector('.agent-vitals') as StillElement
    Object.defineProperty(vitals, 'clientWidth', { value: 40, configurable: true })
    Object.defineProperty(title, 'getBoundingClientRect', {
      value: () => ({ left: 0, width: 100 }),
    })
    Object.defineProperty(vitals, 'getBoundingClientRect', {
      value: () => ({ left: 0, width: 40 }),
    })
    for (const one of vitals.children) {
      Object.defineProperty(one, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 0, width: one.className === 'agent-vital' ? 100 : 10 }),
      })
    }
    resize()
    expect(vitals.style.overflowX).toBe('auto')
    const shown = [...vitals.children].filter((one) => !one.hidden)
    expect(shown.map((one) => one.getAttribute('data-vital'))).toEqual(['cost'])
  })

  it('measures the agent dock for the Newest overlay', () => {
    const parent = document.createElement('main')
    const dock = document.createElement('form')
    parent.append(dock)
    Object.defineProperty(dock, 'getBoundingClientRect', { value: () => ({ height: 72 }) })
    dockRoomOn(dock)
    expect(parent.style.getPropertyValue('--dock-h')).toBe('72px')
  })
})

describe('the agent phone stylesheet', () => {
  const css = readFileSync(
    new URL('../src/assets/next/agent-head.css', import.meta.url),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')
  const rule = (selector: string) =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((one) => (one[1] ?? '').trim() === selector)
      .map((one) => one[2] ?? '')
      .join('\n')

  // Whole pieces give way before the line does; cost never wraps under the meter.
  it('keeps the vitals hidden on a laptop and on one line on a phone', () => {
    expect(rule('.agent-vitals')).toContain('display: none')
    expect(rule('.agent-bar .agent-vitals')).toContain('grid-row: 2')
    expect(rule('.agent-bar .agent-vitals')).toContain('display: flex')
    expect(rule('.agent-bar .agent-vitals')).toContain('white-space: nowrap')
    expect(rule('.agent-bar .agent-vitals')).not.toContain('overflow-x: auto')
  })

  it('aligns the header controls on one row, with no second row of tabs', () => {
    expect(rule('.agent-bar.is-compact > .mh')).toContain('align-items: center')
    expect(rule('.agent-bar.is-compact > .mh')).toContain('grid-template-rows: auto auto')
    expect(rule('.agent-bar.is-compact > .mtabs')).toBe('')
    expect(css).toMatch(/\.agent-bar\.is-compact \.mtabs,[^{]*\{\s*display: none/)
  })

  it('draws Stop compact without shrinking its press', () => {
    const press = rule('.wtop .mh .acts .head-primary.is-stop')
    const words = rule('.wtop .mh .acts .head-primary.is-stop .btn-words')
    expect(press).toContain('border-color: transparent')
    expect(press).not.toContain('min-height')
    expect(press).not.toContain('height:')
    expect(words).toContain('display: inline-flex')
    expect(words).toContain('min-height: 32px')
    // WebKit measured the press at 44px and this box at 32px on the Duo.
  })

  it('puts an icon-only Stop beside Send and tightens both message boxes', () => {
    expect(rule('.pane .composer')).toContain('align-items: flex-end')
    expect(rule('.agent-dock-stop .btn-words')).toContain('display: none')
    // As tall as the row, and drawn as quietly as the arrow beside it: no box.
    const stop = rule('.agent-dock-stop .head-primary')
    expect(stop).toContain('height: 44px')
    expect(stop).toContain('border-color: transparent')
    expect(stop).toContain('background: none')
    // Send now may stand between them, so Stop never touches Send.
    expect(rule('.agent-dock-stop:not([hidden]) ~ .send')).toContain('margin-left: var(--s1)')
    // Centred by `.composer`'s one rule (`pane.css`), never a second one here.
    expect(rule('.pane .composer textarea')).not.toContain('padding:')
    expect(rule('.pane .composer textarea')).not.toContain('min-height')
    expect(rule('.pane .composer textarea')).toContain('padding-left: var(--s2)')
    expect(rule('.pane .composer textarea')).toContain('padding-right: var(--s2)')
    expect(rule('.pane .say-you')).toContain('padding: var(--s2) var(--s3)')
    expect(rule('.wtop .about-body')).toContain('padding: var(--s2) var(--s3)')
  })

  it('keeps the 64px cap on both composers at 594×368', () => {
    const sheet = sheetFor(
      { width: 594, height: 368, pointer: 'coarse', scope: 'f' },
      new Set(['.pane', '.composer', '.talk-field', '.tade', '.keyboard-up']),
    )
    const last = (selector: string) => {
      let found: string | null = null
      for (const rule of sheet.split('}')) {
        const at = rule.indexOf('{')
        if (at === -1) continue
        if (
          !rule
            .slice(0, at)
            .split(',')
            .some((one) => one.trim() === `.f ${selector}`)
        )
          continue
        for (const declaration of rule.slice(at + 1).split(';')) {
          const [name, ...value] = declaration.split(':')
          if (name?.trim() === 'max-height') found = value.join(':').trim()
        }
      }
      return found
    }
    expect(last('.talk-field textarea')).toBe('64px')
    expect(last('.pane .composer textarea')).toBe('64px')
  })
})
