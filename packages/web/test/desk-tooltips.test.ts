import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { button, tooltipsOn } from '../src/assets/next/make.js'

// One delegated reader for every icon press. The stand-in has no layout, so
// positioning is given measured boxes; Chromium checks the real drawing in
// `scripts/browser-desk.ts`.

let doc: StillDocument
let off: (() => void) | null

beforeEach(() => {
  vi.useFakeTimers()
  doc = new StillDocument()
  doc.wide = 320
  doc.tall = 640
  vi.stubGlobal('document', doc)
  vi.stubGlobal('innerWidth', 320)
  vi.stubGlobal('innerHeight', 640)
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('removeEventListener', () => {})
  vi.stubGlobal('getComputedStyle', undefined)
  off = tooltipsOn(doc)
})

afterEach(() => {
  off?.()
  off = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function fire(type: string, target: StillElement, over: object = {}): StillEvent {
  const event = Object.assign(new StillEvent(type), { target }, over)
  doc.dispatchEvent(event)
  return event
}

function iconButton(label = 'Move the orchestrator panel: bottom, left or right'): StillElement {
  const node = button('', { kind: 'bare dock-press', icon: 'panel-bottom', label })
  doc.body.append(node)
  return node as StillElement
}

const tooltip = () => doc.querySelector('.tade-tooltip')

describe('an icon button says what it does', () => {
  it('shows its current aria-label after a hover wait, and leaves no native title behind', () => {
    const node = iconButton('Add a picture or a file')
    node.setAttribute('title', 'the browser’s own tip')
    fire('pointerover', node, { pointerType: 'mouse' })
    expect(node.getAttribute('title')).toBeNull()
    vi.advanceTimersByTime(399)
    expect(tooltip()).toBeNull()
    node.setAttribute('aria-label', 'Add a picture, a file, or both')
    vi.advanceTimersByTime(1)
    expect(tooltip()?.textContent).toBe('Add a picture, a file, or both')
    expect(tooltip()?.getAttribute('role')).toBe('tooltip')
    expect(node.getAttribute('aria-describedby')).toBe(tooltip()?.getAttribute('id'))
    fire('pointerout', node, { relatedTarget: doc.body })
    expect(tooltip()).toBeNull()
    expect(node.getAttribute('aria-describedby')).toBeNull()
    expect(node.getAttribute('title')).toBe('the browser’s own tip')
  })

  it('shows on keyboard focus, hides on Escape, and ignores a button with words', () => {
    const node = iconButton()
    fire('focusin', node)
    vi.advanceTimersByTime(400)
    expect(tooltip()?.textContent).toBe(node.getAttribute('aria-label'))
    fire('keydown', node, { key: 'Escape' })
    expect(tooltip()).toBeNull()

    const words = button('Send', { icon: 'send', label: 'Send' })
    // Aria-hidden says nothing to a reader; it does not hide words on screen.
    words.querySelector('.btn-words').setAttribute('aria-hidden', 'true')
    doc.body.append(words)
    fire('pointerover', words as StillElement, { pointerType: 'mouse' })
    vi.advanceTimersByTime(400)
    expect(tooltip()).toBeNull()
  })

  it('delegates to a raw button made later, but not to one detached before the wait ends', () => {
    const node = doc.createElement('button')
    node.setAttribute('type', 'button')
    node.setAttribute('aria-label', 'Open machines and screens')
    const brand = doc.createElement('span')
    brand.setAttribute('class', 'brand')
    brand.setAttribute('aria-hidden', 'true')
    node.append(brand)
    doc.body.append(node)
    fire('pointerover', node, { pointerType: 'mouse' })
    node.remove()
    vi.advanceTimersByTime(400)
    expect(tooltip()).toBeNull()

    doc.body.append(node)
    fire('pointerover', node, { pointerType: 'mouse' })
    vi.advanceTimersByTime(400)
    expect(tooltip()?.textContent).toBe('Open machines and screens')
  })

  it('a long touch shows nothing and still presses: nothing pops up under a finger', () => {
    const node = iconButton()
    let clicked = 0
    node.addEventListener('click', () => {
      clicked += 1
    })
    fire('pointerdown', node, {
      pointerType: 'touch',
      pointerId: 7,
      isPrimary: true,
      clientX: 20,
      clientY: 30,
    })
    vi.advanceTimersByTime(2_000)
    expect(tooltip()).toBeNull()
    fire('pointerup', node, { pointerType: 'touch', pointerId: 7 })
    const click = new StillEvent('click')
    click.target = node
    doc.dispatchEvent(click)
    if (!click.defaultPrevented && !click.stopped) node.dispatchEvent(click)
    expect(clicked).toBe(1)
  })

  it('a pen held shows the label, and its release does not also press the button', () => {
    const node = iconButton()
    let clicked = 0
    node.addEventListener('click', () => {
      clicked += 1
    })
    fire('pointerdown', node, { pointerType: 'pen', pointerId: 7, isPrimary: true })
    vi.advanceTimersByTime(500)
    expect(tooltip()?.textContent).toBe(node.getAttribute('aria-label'))
    fire('pointerup', node, { pointerType: 'pen', pointerId: 7 })
    expect(tooltip()).toBeNull()
    const click = new StillEvent('click')
    click.target = node
    doc.dispatchEvent(click)
    if (!click.defaultPrevented && !click.stopped) node.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    expect(clicked).toBe(0)
  })

  it('shows nothing on focus a script hands back after a touch', () => {
    const node = iconButton('Open machines and screens')
    fire('pointerdown', doc.body, { pointerType: 'touch', pointerId: 3, isPrimary: true })
    fire('pointerup', doc.body, { pointerType: 'touch', pointerId: 3 })
    fire('click', doc.body)
    fire('focusin', node)
    vi.advanceTimersByTime(400)
    expect(tooltip()).toBeNull()
    // The keyboard asks again: then it says.
    fire('keydown', node, { key: 'Tab' })
    fire('focusin', node)
    vi.advanceTimersByTime(400)
    expect(tooltip()?.textContent).toBe('Open machines and screens')
  })

  it('a short touch presses as before, and scroll or press dismisses a tip', () => {
    const node = iconButton()
    let clicked = 0
    node.addEventListener('click', () => {
      clicked += 1
    })
    fire('pointerdown', node, { pointerType: 'touch', pointerId: 2, isPrimary: true })
    vi.advanceTimersByTime(499)
    fire('pointerup', node, { pointerType: 'touch', pointerId: 2 })
    const click = new StillEvent('click')
    click.target = node
    doc.dispatchEvent(click)
    if (!click.defaultPrevented && !click.stopped) node.dispatchEvent(click)
    expect(clicked).toBe(1)
    expect(tooltip()).toBeNull()

    fire('pointerover', node, { pointerType: 'mouse' })
    vi.advanceTimersByTime(400)
    expect(tooltip()).not.toBeNull()
    fire('scroll', doc.body)
    expect(tooltip()).toBeNull()
    fire('pointerover', node, { pointerType: 'mouse' })
    vi.advanceTimersByTime(400)
    expect(tooltip()).not.toBeNull()
    fire('pointerdown', node, { pointerType: 'mouse' })
    expect(tooltip()).toBeNull()
  })

  it('stays on screen above a button at the bottom-right edge', () => {
    doc.bounds = {
      '.dock-press': { x: 260, y: 600, width: 32, height: 32 },
      '.tade-tooltip': { x: 0, y: 0, width: 200, height: 40 },
    }
    const node = iconButton()
    fire('pointerover', node, { pointerType: 'mouse' })
    vi.advanceTimersByTime(400)
    const tip = tooltip()
    expect(tip?.style.left).toBe('112px')
    expect(tip?.style.top).toBe('552px')
    expect(tip?.style.visibility).toBe('visible')
  })
})
