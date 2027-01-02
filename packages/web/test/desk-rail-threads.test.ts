import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { startedTip } from '../src/assets/next/frame.js'
import { HERE, inboxFace, railOf } from '../src/assets/next/rail.js'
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
  it('has Threads, To-do and Agents under the Inbox, before the machines, and no Terminals or duplicate page links', () => {
    const screens: string[] = []
    const rail = railOf({ screen: (view: string) => screens.push(view), inbox: () => {} })
    rail.update([], face, true)
    const node = rail.node as StillElement
    // The machines under a rule take the rail to its foot. Extensions and Settings stay in the
    // foot bar on a desk and the drawer on a phone; orchestrators are the conversation's tabs.
    const order = node.children.map((one) => String(one.getAttribute('class')).split(' ')[1] ?? '')
    expect(order).toEqual(['', 'rail-inbox', 'rail-threads', 'rail-todos', 'rail-agents', '', ''])
    expect(node.children[0]?.getAttribute('class')).toBe('rail-brand')
    expect(node.children[5]?.getAttribute('class')).toBe('rail-rule')
    expect(node.children[6]?.getAttribute('class')).toBe('rail-tiles')
    expect(node.querySelector('.rail-pages')).toBeNull()
    expect(node.querySelector('.rail-page')).toBeNull()
    expect(node.querySelector('.rail-tades')).toBeNull()
    const threads = node.querySelector('.rail-threads') as StillElement
    expect(threads.getAttribute('href')).toBe('/?v=threads')
    expect(threads.getAttribute('aria-label')).toBe('Threads')
    threads.dispatchEvent(new StillEvent('click'))
    expect(node.querySelector('.rail-terminals')).toBeNull()
    const todos = node.querySelector('.rail-todos') as StillElement
    expect(todos.getAttribute('href')).toBe('/?v=todos&at=*')
    todos.dispatchEvent(new StillEvent('click'))
    const agents = node.querySelector('.rail-agents') as StillElement
    expect(agents.getAttribute('href')).toBe('/?v=agents')
    agents.dispatchEvent(new StillEvent('click'))
    expect(screens).toEqual(['threads', 'todos', 'agents'])
  })

  it('leads Agents back where they were left, counting what runs and never nought', () => {
    const rail = railOf({ screen: () => {}, inbox: () => {} })
    const agents = (rail.node as StillElement).querySelector('.rail-agents') as StillElement
    const todo = { open: null, on: false }
    const href = '/?v=agents&j=parcel-api'
    rail.update([], face, false, false, todo, { running: 3, on: true, href })
    expect(agents.getAttribute('href')).toBe(href)
    expect(agents.getAttribute('aria-label')).toBe('Agents 3')
    expect(agents.getAttribute('aria-current')).toBe('page')
    rail.update([], face, false, false, todo, { running: 0, on: false, href: null })
    expect(agents.querySelector('.rail-badge')?.textContent).toBe('')
    expect(agents.getAttribute('aria-label')).toBe('Agents')
    expect(agents.getAttribute('aria-current')).toBeNull()
  })

  it('counts every open to-do on its tile only where that is known and not nought', () => {
    const rail = railOf({ screen: () => {}, inbox: () => {} })
    const todos = (rail.node as StillElement).querySelector('.rail-todos') as StillElement
    const badge = todos.querySelector('.rail-badge') as StillElement
    for (const open of [null, 0]) {
      rail.update([], face, false, false, { open, on: false })
      expect(badge.hidden).toBe(true)
      expect(todos.getAttribute('aria-label')).toBe('To-do')
      expect(todos.getAttribute('aria-current')).toBeNull()
    }
    rail.update([], face, false, false, { open: 7, on: true })
    expect(badge.hidden).toBe(false)
    expect(badge.textContent).toBe('7')
    expect(todos.getAttribute('aria-label')).toBe('To-do 7')
    expect(todos.getAttribute('aria-current')).toBe('page')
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

describe('a machine on the rail', () => {
  const tile = (over: object) => ({
    id: HERE,
    name: 'laptop',
    mono: 'L',
    tone: 0,
    edge: null,
    state: 'live',
    need: 0,
    on: false,
    tip: 'idle',
    tipTone: null,
    said: 'laptop',
    href: '/',
    tades: [],
    talk: null,
    ...over,
  })
  const tade = (name: string, place: string, on = false) => ({
    id: name === 'Tade' ? null : name.toLowerCase(),
    name,
    mono: name[0],
    tone: 1,
    place,
    on,
    fresh: false,
    said: name,
    href: '/?v=tade',
  })

  it('is one box that is chosen whole, with its orchestrators in it where it has several', () => {
    const asked: unknown[] = []
    const rail = railOf({
      screen: () => {},
      inbox: () => {},
      talkOn: (...at: unknown[]) => asked.push(at),
    })
    rail.update(
      [
        tile({ on: true, tades: [tade('Tade', HERE), tade('Northwind', HERE, true)] }),
        tile({ id: 'tade', name: 'tade', talk: tade('Tade', 'tade') }),
      ],
      face,
    )
    const [here, server] = (rail.node as StillElement).querySelectorAll('.machine')
    expect(here?.classList.contains('on')).toBe(true)
    expect(server?.classList.contains('on')).toBe(false)
    const listed = here?.querySelectorAll('.rail-tade') ?? []
    expect(listed.map((one) => one.classList.contains('on'))).toEqual([false, true])
    expect(listed[1]?.getAttribute('aria-current')).toBe('page')
    expect(here?.querySelector('.machine-talk')?.hidden).toBe(true)
    expect(server?.querySelector('.rail-tade')).toBeNull()
    expect(server?.querySelector('.rail-tades')?.hidden).toBe(true)
    const talk = server?.querySelector('.machine-talk') as StillElement
    expect(talk.hidden).toBe(false)
    expect(talk.getAttribute('aria-label')).toBe('Talk to Tade on tade')
    talk.dispatchEvent(new StillEvent('click'))
    expect(asked).toEqual([['tade', null]])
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
