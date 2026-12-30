import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { startedTip } from '../src/assets/next/frame.js'
import { inboxFace, railOf } from '../src/assets/next/rail.js'
import { NOW } from './fixtures.ts'

// On a desk (wider than 1100px, with a mouse) the screens down the right are
// hidden (`side.css`), so the machine rail down the left is the way to every
// place. It had the Inbox and the machines alone, so Threads, with no tile
// there, could be reached only through the drawer behind Tade's mark (28 Dec).

const KEPT = ['document'] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)

beforeEach(() => {
  Object.defineProperty(globalThis, 'document', {
    value: new StillDocument(),
    configurable: true,
    writable: true,
  })
})

afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

const face = inboxFace({ total: 0, unseen: 0, tade: 0 })

describe('the desk’s rail', () => {
  it('has Threads under the Inbox, before the machines, opening the Threads screen', () => {
    const screens: string[] = []
    const rail = railOf({ screen: (view: string) => screens.push(view), inbox: () => {} })
    rail.update([], face, true)
    const node = rail.node as StillElement
    const order = node.children.map((one) => String(one.getAttribute('class')).split(' ')[1] ?? '')
    // The machines under a rule, then the two page marks at the foot. The orchestrators are the
    // conversation's tabs (`talks.js`), never listed on the rail.
    expect(order).toEqual(['', 'rail-inbox', 'rail-threads', '', '', ''])
    expect(node.children[3]?.getAttribute('class')).toBe('rail-rule')
    expect(node.children[5]?.getAttribute('class')).toBe('rail-pages')
    expect(node.querySelector('.rail-tades')).toBeNull()
    const pages = node.querySelectorAll('.rail-page')
    expect(pages.map((one) => one.getAttribute('href'))).toEqual(['/?v=extensions', '/?v=settings'])
    expect(pages.map((one) => one.getAttribute('aria-label'))).toEqual(['Extensions', 'Settings'])
    expect(pages.map((one) => one.getAttribute('title'))).toEqual([null, null])
    expect(node.querySelector('.rail-extensions .ic-extensions')).not.toBeNull()
    expect(node.querySelector('.rail-settings .ic-settings')).not.toBeNull()
    const threads = node.querySelector('.rail-threads') as StillElement
    expect(threads.getAttribute('href')).toBe('/?v=threads')
    expect(threads.getAttribute('aria-label')).toBe('Threads')
    threads.dispatchEvent(new StillEvent('click'))
    pages[0]?.dispatchEvent(new StillEvent('click'))
    pages[1]?.dispatchEvent(new StillEvent('click'))
    expect(screens).toEqual(['threads', 'extensions', 'settings'])
  })

  it('lights Extensions and Settings on their own pages, and Settings on its groups', () => {
    const rail = railOf({ screen: () => {}, inbox: () => {} })
    const node = rail.node as StillElement
    const extensions = node.querySelector('.rail-extensions') as StillElement
    const settings = node.querySelector('.rail-settings') as StillElement
    const update = (view: string) => rail.update([], face, false, false, view)
    update('extensions')
    expect(extensions.classList.contains('on')).toBe(true)
    expect(extensions.getAttribute('aria-current')).toBe('page')
    expect(settings.classList.contains('on')).toBe(false)
    update('accounts')
    expect(extensions.classList.contains('on')).toBe(false)
    expect(settings.classList.contains('on')).toBe(true)
    expect(settings.getAttribute('aria-current')).toBe('page')
    update('agents')
    expect(settings.classList.contains('on')).toBe(false)
    expect(settings.getAttribute('aria-current')).toBeNull()
  })

  it('lights Threads while it is the screen shown, and the Inbox does not stay lit', () => {
    const rail = railOf({ screen: () => {}, inbox: () => {} })
    const node = rail.node as StillElement
    const threads = node.querySelector('.rail-threads') as StillElement
    const inbox = node.querySelector('.rail-inbox') as StillElement
    rail.update([], face, false, true)
    expect(threads.classList.contains('on')).toBe(true)
    expect(threads.getAttribute('aria-current')).toBe('page')
    expect(inbox.classList.contains('on')).toBe(false)
    rail.update([], face, true, false)
    expect(threads.classList.contains('on')).toBe(false)
    expect(threads.getAttribute('aria-current')).toBeNull()
  })
})

describe('when Tade last started', () => {
  it('is said on the machine figure, so a reload can be seen to have taken', () => {
    const at = new Date(NOW - 3 * 60_000).toISOString()
    expect(startedTip(at, NOW)).toBe(
      'This machine: processors busy, memory used. Tade started 3 min ago',
    )
  })

  it('says nothing of it where the machine did not say', () => {
    expect(startedTip(null, NOW)).toBe('This machine: processors busy, memory used')
    expect(startedTip('', NOW)).toBe('This machine: processors busy, memory used')
  })
})
