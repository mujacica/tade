import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sheetFor } from '../scripts/still-css.ts'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { mobileHeaderOf, phoneVitalPartsOf } from '../src/assets/next/agent-head.js'
import { dockRoomOn, phoneNow, seatStop } from '../src/assets/next/agent-phone.js'

const NOW = Date.parse('2026-12-19T09:00:00.000Z')
/** The pieces the head draws, as one line. */
const vitalsOf = (one: unknown) =>
  phoneVitalPartsOf(one, NOW)
    .map((part) => part.text)
    .join(' · ')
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
    expect(vitalsOf(task())).toBe('opus-5-5 · high · 4.1M tok · 15m 10s · $0.62')
  })

  it('leaves out money when there is none, and unknown time is a floor', () => {
    const free = task()
    free.vitals.row.spend = { ...spend, tokens: 0, usd: 0, usdExact: 0 }
    Object.assign(free.vitals, { worked: { ms: 60_000, unknown: true, since: null } })
    expect(vitalsOf(free)).toBe('opus-5-5 · high · ≥1m 00s')
    expect(vitalsOf(free)).not.toContain('$')
    Object.assign(free.vitals, { worked: null })
    expect(vitalsOf(free)).toBe('opus-5-5 · high')
  })

  it('uses the token fold when no spend row was sent', () => {
    const bare = task()
    Object.assign(bare.vitals, { row: null, worked: null })
    expect(vitalsOf(bare)).toBe('opus-5-5 · high · 4.1M tok')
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

  it('keeps the same Stop press in the composer at every width', () => {
    const acts = document.createElement('div')
    const seat = document.createElement('span')
    const press = document.createElement('button')
    const list = [{ verb: 'stop' }]
    seatStop(acts, seat, list, [press])
    expect(acts.children).toHaveLength(0)
    expect(seat.children[0]).toBe(press)
    expect(seat.hidden).toBe(false)
    phone = false
    seatStop(acts, seat, list, [press])
    expect(acts.children).toHaveLength(0)
    expect(seat.children[0]).toBe(press)
    expect(seat.hidden).toBe(false)
    expect(phoneNow()).toBe(false)
  })

  /** The head of one agent, whose task `now` may be changed before the next update. */
  function headed(can: { verb: string }[]) {
    const over = document.createElement('div')
    const head = document.createElement('header')
    const title = document.createElement('h2')
    head.append(title)
    over.append(head)
    const asked: [string, unknown][] = []
    const row = { name: 'refill-limiter', task: { ...task(), can } }
    let at = NOW
    const mobile = mobileHeaderOf({
      ctx: { openSheet: () => {} },
      over,
      head,
      about: document.createElement('details'),
      tools: document.createElement('div'),
      title,
      row: () => row,
      on: {
        model: (from: unknown) => asked.push(['model', from]),
        thinking: (from: unknown) => asked.push(['thinking', from]),
      },
      now: () => at,
    })
    mobile.update({ agent: true })
    const vitals = head.querySelector('.agent-vitals') as StillElement
    const piece = (key: string) => vitals.querySelector(`[data-vital="${key}"]`) as StillElement
    return { mobile, row, asked, vitals, title, piece, later: (ms: number) => (at += ms) }
  }

  it('makes the model and the thinking a press each onto its own list, where it may be', () => {
    const { asked, piece } = headed([{ verb: 'model' }, { verb: 'thinking' }])
    const model = piece('model').querySelector('button') as StillElement
    const thinking = piece('thinking').querySelector('button') as StillElement
    // What a screen reader hears: the mark after it is drawn alone.
    expect(model.textContent).toBe('Switch its model, opus-5-5 ▾')
    expect(model.querySelector('.vital-more')?.getAttribute('aria-hidden')).toBe('true')
    expect(thinking.textContent).toBe('How hard it thinks, high ▾')
    model.click()
    thinking.click()
    expect(asked).toEqual([
      ['model', model],
      ['thinking', thinking],
    ])
    for (const key of ['tokens', 'time', 'cost'])
      expect(piece(key).querySelector('button')).toBeNull()
  })

  it('says them in plain words where it may not be changed, and follows what may be', () => {
    const { mobile, row, vitals, piece } = headed([{ verb: 'thinking' }])
    expect(piece('model').querySelector('button')).toBeNull()
    expect(piece('model').textContent).toBe('opus-5-5')
    expect(piece('thinking').querySelector('button')).not.toBeNull()
    row.task.can = []
    mobile.update({ agent: true })
    expect(vitals.querySelector('button')).toBeNull()
    expect(piece('thinking').textContent).toBe('high')
    row.task.can = [{ verb: 'model' }]
    mobile.update({ agent: true })
    expect(piece('model').querySelector('.vital-said')?.textContent).toBe('opus-5-5')
  })

  it('keeps the same press while the time beside it moves, so an open list keeps its anchor', () => {
    const { mobile, later, piece } = headed([{ verb: 'model' }])
    const press = piece('model').querySelector('button')
    const time = piece('time').textContent
    later(5_000)
    mobile.update({ agent: true })
    expect(piece('time').textContent).not.toBe(time)
    expect(piece('model').querySelector('button')).toBe(press)
  })

  it('gives up its figures from the end where the line is short, and never the model', () => {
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
    Reflect.set(globalThis, 'getComputedStyle', () => ({ paddingLeft: '0px', paddingRight: '0px' }))
    const { vitals, title } = headed([{ verb: 'model' }])
    let room = 0
    Object.defineProperty(vitals, 'clientWidth', { get: () => room, configurable: true })
    for (const one of [title, vitals])
      Object.defineProperty(one, 'getBoundingClientRect', {
        value: () => ({ left: 0, width: 100 }),
      })
    for (const one of vitals.children)
      Object.defineProperty(one, 'getBoundingClientRect', {
        // Drawn, the model gives way and everything fits: only measuring says how wide it is.
        value: () => {
          const wide = one.className === 'agent-vital' ? 100 : 10
          return { left: 0, top: 0, width: vitals.classList.contains('is-measuring') ? wide : 0 }
        },
      })
    const shown = (width: number) => {
      room = width
      resize()
      return [...vitals.children]
        .filter((one) => !one.hidden && one.className === 'agent-vital')
        .map((one) => one.getAttribute('data-vital'))
    }
    expect(shown(540)).toEqual(['model', 'thinking', 'tokens', 'time', 'cost'])
    expect(shown(430)).toEqual(['model', 'thinking', 'tokens', 'time'])
    expect(shown(210)).toEqual(['model', 'thinking'])
    expect(shown(40)).toEqual(['model'])
    expect(vitals.classList.contains('is-measuring')).toBe(false)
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
  it('presses the model as 44px in a 16px line, and stops at a name that opens About', () => {
    const px = (words: string, name: string) =>
      Number(new RegExp(`${name}(?::|,) (\\d+)px`).exec(words)?.[1])
    const pick = rule('.agent-bar .vital-pick')
    expect(px(pick, '--pick-up') + 16 + px(pick, '--pick-down')).toBe(44)
    // What is past the line is taken back, so the head is no taller.
    expect(pick).toContain('margin: calc(var(--pick-up, 24px) * -1)')
    expect(rule('.agent-bar .agent-vitals')).toContain('overflow: clip visible')
    const low = rule('.agent-bar:not(.is-compact) .agent-vitals:not([hidden]):not(:empty)')
    expect(px(low, '--pick-up')).toBe(22)
    // A long name's press runs on under ⋯ and ▾, which stand over it.
    expect(pick).toContain('z-index: 1')
    expect(rule('.agent-bar.is-compact > .mh > :is(.mtools, .acts)')).toContain('z-index: 2')
  })

  it('keeps the vitals hidden on a laptop and on one line on a phone', () => {
    expect(rule('.agent-vitals')).toContain('display: none')
    expect(rule('.agent-bar .agent-vitals')).toContain('grid-row: 2')
    expect(rule('.agent-bar .agent-vitals')).toContain('display: flex')
    expect(rule('.agent-bar .agent-vitals')).toContain('white-space: nowrap')
    expect(rule('.agent-bar .agent-vitals')).not.toContain('overflow-x: auto')
  })

  it('ends the phone figures before the head’s action column', () => {
    expect(rule('.agent-bar .agent-vitals')).toContain('grid-column: 3 / 5')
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

  it('shares Tade’s writing row and keeps attachment chips above it', () => {
    expect(rule('.agent-composer-files')).toContain('min-width: 0')
    expect(rule('.agent-composer-files .box-files')).toContain('padding: var(--s1) 0')
    // Stop keeps its icon here; the shared phone sheet makes the press icon-only.
    expect(rule('.agent-dock-stop .head-primary .ic')).toContain('display: inline-flex')
    expect(rule('.agent-dock-stop .head-primary')).toBe('')
    expect(rule('.agent-dock-stop .btn-words')).toBe('')
    expect(rule('.agent-dock-stop:not([hidden]) ~ .send')).toContain('margin-left: var(--s1)')
    // No second composer layout or textarea padding here: pane.css, talk.css and
    // phone.css are the one rule for both boxes.
    expect(rule('.pane .composer')).toBe('')
    expect(rule('.pane .composer textarea')).not.toContain('padding')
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

  it('counts the strip over the screen once in its head with the keys up', () => {
    // The bar has it already: added to the head under it too, the head was 48px taller.
    const css = readFileSync(new URL('../src/assets/next/pane.css', import.meta.url), 'utf8')
    const low = css.slice(css.indexOf('@media (max-height: 520px)'))
    const rule = low.match(/^ {2}(body\.pushed \.mh[^{]*)\{([^}]*)\}/m)
    expect(rule?.[2]).toContain('var(--sat)')
    expect(rule?.[1]?.trim()).toBe('body.pushed .mh:not(.agent-bar.is-compact > *)')
  })
})
