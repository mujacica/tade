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
  it('has Threads under the Inbox, before the machines, and no Terminals or duplicate page links', () => {
    const screens: string[] = []
    const rail = railOf({ screen: (view: string) => screens.push(view), inbox: () => {} })
    rail.update([], face, true)
    const node = rail.node as StillElement
    // The machines under a rule take the rail to its foot. Extensions and Settings stay in the
    // foot bar on a desk and the drawer on a phone; orchestrators are the conversation's tabs.
    const order = node.children.map((one) => String(one.getAttribute('class')).split(' ')[1] ?? '')
    expect(order).toEqual(['', 'rail-inbox', 'rail-threads', '', ''])
    expect(node.children[0]?.getAttribute('class')).toBe('rail-brand')
    expect(node.children[3]?.getAttribute('class')).toBe('rail-rule')
    expect(node.children[4]?.getAttribute('class')).toBe('rail-tiles')
    expect(node.querySelector('.rail-pages')).toBeNull()
    expect(node.querySelector('.rail-page')).toBeNull()
    expect(node.querySelector('.rail-tades')).toBeNull()
    const threads = node.querySelector('.rail-threads') as StillElement
    expect(threads.getAttribute('href')).toBe('/?v=threads')
    expect(threads.getAttribute('aria-label')).toBe('Threads')
    threads.dispatchEvent(new StillEvent('click'))
    expect(node.querySelector('.rail-terminals')).toBeNull()
    expect(screens).toEqual(['threads'])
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
      'This machine: processors busy, memory used, disk free. Tade started 3 min ago',
    )
  })

  it('says nothing of it where the machine did not say', () => {
    expect(startedTip(null, NOW)).toBe('This machine: processors busy, memory used, disk free')
    expect(startedTip('', NOW)).toBe('This machine: processors busy, memory used, disk free')
  })
})
