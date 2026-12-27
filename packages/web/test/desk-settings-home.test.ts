import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { settingsHome } from '../src/assets/next/settings-home.js'

// Settings' home: its Changed and Safety filters are links, so the one that is
// on is said as current. `aria-pressed` is a button's, and not read on a link.

const was = ['document', 'localStorage'].map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)
const put = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
beforeEach(() => {
  put('document', new StillDocument())
  put('localStorage', { getItem: () => null, setItem() {} })
})
afterEach(() => {
  for (const [name, one] of was)
    if (one) Object.defineProperty(globalThis, name, one)
    else Reflect.deleteProperty(globalThis, name)
})

describe('Settings’ filters', () => {
  it('say which one is on as a link does, and take it back', () => {
    const home = settingsHome()
    const draw = (on: string, typed = '') =>
      home.update({
        tabs: [],
        chips: ['changed', 'safety'].map((at) => ({ at, words: at, on: at === on, n: 2 })),
        typed,
        on: true,
        home: true,
      })
    const said = () =>
      home.node
        .querySelectorAll('.set-chip')
        .map((one: StillElement) => [
          one.getAttribute('aria-current'),
          one.getAttribute('aria-pressed'),
        ])
    draw('changed')
    expect(said()).toEqual([
      ['true', null],
      [null, null],
    ])
    draw('safety')
    expect(said()).toEqual([
      [null, null],
      ['true', null],
    ])
    // A search is over every setting, so neither filter is what is shown.
    draw('safety', 'push')
    expect(said()).toEqual([
      [null, null],
      [null, null],
    ])
  })
})
