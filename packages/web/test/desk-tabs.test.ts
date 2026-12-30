import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { projectTabsOf } from '../src/assets/next/agents.js'

// The chosen project tab is brought whole into its row when the choice changes,
// not on every redraw: a row somebody scrolled by hand stays where they put it.

const KEPT = ['document', 'requestAnimationFrame'] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)
let frames: (() => void)[] = []

beforeEach(() => {
  frames = []
  Object.defineProperty(globalThis, 'document', {
    value: new StillDocument(),
    configurable: true,
    writable: true,
  })
  Reflect.set(globalThis, 'requestAnimationFrame', (run: () => void) => frames.push(run))
})

afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

function tabs(chosen: string) {
  return ['one', 'two', 'three'].map((name, accent) => ({
    key: name,
    name,
    accent,
    on: name === chosen,
    counts: [],
    href: `/${name}`,
  }))
}

function scrollsIn(node: StillElement) {
  return node.querySelectorAll('.ptab').map((link) => {
    const scroll = vi.fn()
    Object.assign(link, { scrollIntoView: scroll })
    return scroll
  })
}

function flush() {
  for (const run of frames.splice(0)) run()
}

describe('the chosen project tab', () => {
  it('scrolls into view once each time it is chosen', () => {
    const view = projectTabsOf()
    const node = view.node as StillElement
    view.update(tabs('one'))
    const scrolls = scrollsIn(node)
    expect(frames).toHaveLength(1)
    flush()
    expect(scrolls[0]).toHaveBeenCalledTimes(1)
    expect(scrolls[0]).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
    expect(scrolls[1]).not.toHaveBeenCalled()

    view.update(tabs('one'))
    expect(frames).toHaveLength(0)
    view.update(tabs('two'))
    expect(frames).toHaveLength(1)
    flush()
    expect(scrolls[0]).toHaveBeenCalledTimes(1)
    expect(scrolls[1]).toHaveBeenCalledTimes(1)
  })

  it('is the same tabs as buttons when an orchestrator pick is given', () => {
    const pick = vi.fn()
    const view = projectTabsOf(pick)
    const node = view.node as StillElement
    view.update(tabs('two'))
    const buttons = node.querySelectorAll('button.ptab')
    expect(buttons).toHaveLength(3)
    expect(node.querySelector('a.ptab')).toBeNull()
    expect(buttons[1]?.getAttribute('class')).toBe('ptab on')
    expect(buttons[1]?.getAttribute('aria-current')).toBe('page')
    expect(buttons[1]?.querySelector('.pdot')?.getAttribute('class')).toBe('pdot accent-1')
    buttons[1]?.dispatchEvent(new StillEvent('click'))
    expect(pick).toHaveBeenCalledWith('two')
  })

  it('leaves a row scrolled by hand alone', () => {
    const view = projectTabsOf()
    const node = view.node as StillElement
    view.update(tabs('one'))
    const scrolls = scrollsIn(node)
    flush()
    const row = node.querySelector('.ptabs-row') as StillElement
    row.scrollLeft = 120

    view.update(tabs('one'))
    expect(frames).toHaveLength(0)
    expect(row.scrollLeft).toBe(120)
    expect(scrolls[0]).toHaveBeenCalledTimes(1)
  })
})
