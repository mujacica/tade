import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { HOME, shellList, shellPlace } from '../src/assets/next/place.js'
import { besideIn, besideOf } from '../src/assets/next/shell-beside.js'

// The terminals beside the orchestrator on a desk, without a browser: which are tabs, which is in
// front, and what puts the conversation back. How it looks, and a real keyboard in one, is
// `scripts/browser-desk-shell.ts`.

const KEPT = ['document', 'requestAnimationFrame'] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)
const put = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
let doc: StillDocument
beforeEach(() => {
  doc = new StillDocument()
  put('document', doc)
  put('requestAnimationFrame', (does: () => void) => {
    does()
    return 0
  })
})
afterEach(() => {
  for (const [name, value] of was) put(name, value)
})

const row = (project: string, n: number, name = `terminal ${n}`) => ({
  id: `${project}/terminals/${n}`,
  since: n,
  project,
  task: '',
  name,
  agent: false,
})
const ONE = row('ledger', 1)
const TWO = row('ledger', 2, 'watch')
const THERE = row('tides', 1, 'maps')
const at = (one: { id: string; since: number }) => `${one.id}@${one.since}`

function desk(
  shells = [ONE, TWO, THERE],
  more: { acts?: boolean; opens?: boolean } = {},
  looks = true,
) {
  let held = { shells, acts: true, opens: true, read: true, ...more }
  let reads = 1
  const head = doc.createElement('header')
  const tabsAt = doc.createElement('div')
  const node = doc.createElement('section')
  head.append(tabsAt)
  node.append(head)
  doc.body.append(node)
  const said: string[] = []
  const did: unknown[] = []
  const drawn: { at: string }[] = []
  let project: string | null = 'ledger'
  let machine = 'here'
  const ctx = {
    session: () => ({ clear: false }),
    place: () => ({ ...HOME, machine }),
    now: () => 0,
    announce: (words: string) => said.push(words),
    foldTade: () => {},
    paint: () => beside.update({ project, now: 0 }),
    ask: async () => ({ status: 200, body: null }),
  }
  const beside = besideOf(ctx, {
    talk: { front: () => ({ node, tabsAt }) },
    terminals: { now: () => held, took: () => {}, reads: () => reads, again: () => reads + 1 },
    read: async () => () => ({
      type: () => did.push('type'),
      make: (into: string | null) => did.push(['make', into]),
      shut: (one: { id: string }) => did.push(['shut', one.id]),
      close: () => did.push('close'),
      update: (view: { place: { at: string } }) => drawn.push(view.place),
    }),
  })
  if (looks) ctx.paint()
  const settle = async () => {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve()
  }
  return {
    beside,
    node,
    said,
    did,
    drawn,
    settle,
    tabs: () => node.querySelectorAll('.talk-tab-h') as StillElement[],
    press: async (selector: string) => {
      ;(node.querySelector(selector) as StillElement).click()
      await settle()
    },
    lists(next: typeof shells, over = {}) {
      reads += 1
      held = { ...held, shells: next, ...over }
      ctx.paint()
    },
    on(next: string | null, there = 'here') {
      project = next
      machine = there
      ctx.paint()
    },
  }
}
const words = (tabs: StillElement[]) => tabs.map((one) => one.textContent)

describe('the terminals beside the orchestrator', () => {
  it('are the project’s in front, every one where none is, and always the one open', () => {
    expect(besideIn([ONE, THERE], 'ledger', '')).toEqual([ONE])
    expect(besideIn([ONE, THERE], null, '')).toEqual([ONE, THERE])
    expect(besideIn([ONE, THERE], 'ledger', at(THERE))).toEqual([ONE, THERE])
  })

  it('is in the conversation’s place while its tab is lit, with the keyboard in it', async () => {
    const on = desk()
    expect(words(on.tabs())).toEqual(['terminal 1', 'watch'])
    expect(on.beside.on()).toBe(false)
    on.tabs()[1]?.click()
    await on.settle()
    expect(on.beside.on()).toBe(true)
    expect(on.node.classList.contains('on-shell')).toBe(true)
    expect(on.tabs()[1]?.classList.contains('on')).toBe(true)
    expect(on.drawn.at(-1)?.at).toBe(at(TWO))
    expect(on.did).toContain('type')
    on.beside.leave()
    expect(on.node.classList.contains('on-shell')).toBe(false)
  })

  it('opens another in the project in front, and asks which where none is', async () => {
    const on = desk()
    await on.press('.term-add')
    on.on(null)
    await on.press('.term-add')
    expect(on.did).toEqual([
      ['make', 'ledger'],
      ['make', null],
    ])
  })

  it('goes back to the conversation when the one in front is closed anywhere, and says so', async () => {
    const on = desk()
    on.tabs()[1]?.click()
    await on.settle()
    on.lists([ONE])
    expect(on.beside.on()).toBe(false)
    expect(on.said).toEqual(['watch is closed.'])
    expect(words(on.tabs())).toEqual(['terminal 1'])
  })

  it('shows one opened somewhere else as a tab, without putting it in front', () => {
    const on = desk([ONE])
    on.lists([ONE, TWO])
    expect(words(on.tabs())).toEqual(['terminal 1', 'watch'])
    expect(on.beside.on()).toBe(false)
  })

  it('keeps `+` in the row when no terminal is open', () => {
    const on = desk([])
    expect(on.tabs()).toHaveLength(0)
    expect((on.node.querySelector('.term-add') as StillElement).hidden).toBe(false)
  })

  it('follows an address: the one it names, the project’s first, or the `+` where there is none', async () => {
    const on = desk()
    on.beside.to(shellPlace('ledger', '', at(TWO)))
    await on.settle()
    expect(on.drawn.at(-1)?.at).toBe(at(TWO))
    on.beside.to(shellPlace('ledger'))
    expect(on.drawn.at(-1)?.at).toBe(at(ONE))
    const none = desk([])
    none.beside.to(shellList(HOME))
    expect(none.beside.on()).toBe(false)
    expect(none.said[0]).toContain('No terminal is open.')
  })

  it('keeps one just opened that no list has yet, and lets it go once a later one has not', async () => {
    const on = desk([ONE])
    on.beside.to(shellPlace('ledger', '', at(TWO)))
    await on.settle()
    on.on('ledger')
    expect(on.beside.on()).toBe(true)
    on.lists([ONE, TWO])
    expect(on.tabs()[1]?.classList.contains('on')).toBe(true)
    on.lists([ONE])
    expect(on.beside.on()).toBe(false)
  })

  it('stays in front where its address is followed before the first look at the page', async () => {
    const on = desk([ONE, TWO], {}, false)
    on.beside.to(shellPlace('ledger', '', at(TWO)))
    await on.settle()
    expect(on.beside.on()).toBe(true)
  })

  it('waits for the first list before it says there is none', async () => {
    const on = desk([], { read: false } as object)
    on.beside.to(shellPlace('ledger'))
    expect(on.said).toEqual([])
    on.lists([ONE], { read: true })
    await on.settle()
    expect(on.drawn.at(-1)?.at).toBe(at(ONE))
  })

  it('offers no press where this device may only read, and leaves with the machine', async () => {
    const on = desk([ONE], { acts: false })
    expect((on.node.querySelector('.term-add') as StillElement).hidden).toBe(true)
    on.tabs()[0]?.click()
    await on.settle()
    on.on('ledger', 'build-box')
    expect(on.beside.on()).toBe(false)
  })
})
