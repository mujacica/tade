import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { lastSaid, unreached } from '../src/assets/next/unreached.js'

// What the Desk shows when it opens and the machine does not answer: that, what
// this device was last told, and the asking again that goes on by itself.

const NOW = Date.parse('2026-11-30T10:00:00Z')
const VIEW = {
  savedAt: NOW - 125_000,
  at: NOW - 130_000,
  projects: 3,
  tasks: 9,
  working: 2,
  wantsYou: 1,
  queue: 4,
  inbox: 0,
  runs: null,
}

let was: PropertyDescriptor | undefined
beforeEach(() => {
  was = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { value: new StillDocument(), configurable: true })
})
afterEach(() => {
  if (was === undefined) Reflect.deleteProperty(globalThis, 'document')
  else Object.defineProperty(globalThis, 'document', was)
})

/** The page, with a clock a test turns by hand. */
function page(answers: number[], kept: object | null = null) {
  const timers: { run: () => void; ms: number }[] = []
  let asked = 0
  let opened = 0
  const made = unreached({
    ask: async () => {
      asked += 1
      return { status: answers.shift() ?? 0, body: null }
    },
    answered: (mine: { status: number }) => {
      if (mine.status !== 200) return false
      opened += 1
      return true
    },
    kept: async () => kept,
    now: () => NOW,
    later: (run: () => void, ms: number) => timers.push({ run, ms }),
    unlater: () => {},
  })
  const node = made.node as unknown as StillElement
  return {
    ...made,
    node,
    timers,
    asked: () => asked,
    opened: () => opened,
    press: () =>
      (node.querySelector('button') as StillElement).dispatchEvent(new StillEvent('click')),
  }
}

describe('what was last told', () => {
  it('is when, by this device and by the machine, and nothing where nothing was kept', () => {
    expect(lastSaid(VIEW, NOW)).toMatch(/^Last seen 2m ago, as of \d\d:\d\d:\d\d$/)
    expect(lastSaid({ ...VIEW, at: null }, NOW)).toBe('Last seen 2m ago')
    expect(lastSaid(null, NOW)).toBeNull()
    expect(lastSaid({ at: NOW }, NOW)).toBeNull()
  })

  it('is drawn as counts, and a count never told is not drawn as none', async () => {
    const one = page([], VIEW)
    await vi.waitFor(() => expect(one.node.textContent).toContain('Last seen'))
    const said = [...one.node.querySelectorAll('dl > div')].map((each) => each.textContent)
    expect(said).toEqual(['Need you1', 'Working2', 'In the queue4', 'Requests0', 'Projects3'])
    expect(one.node.textContent).toContain('not what is happening now')
  })

  it('is left out where nothing was kept', async () => {
    const one = page([])
    await Promise.resolve()
    expect(one.node.querySelector('dl')).toBeNull()
    expect(one.node.textContent).toContain('The machine is not answering')
  })
})

describe('asking again', () => {
  it('goes on by itself, less and less often, until the machine answers', async () => {
    const one = page([0, 502, 200])
    expect(one.asked()).toBe(0)
    for (const n of [1, 2, 3]) {
      one.timers.at(-1)?.run()
      expect(one.node.textContent).toContain('Trying…')
      await vi.waitFor(() => expect(one.asked()).toBe(n))
      if (n < 3) await vi.waitFor(() => expect(one.timers).toHaveLength(n + 1))
    }
    await vi.waitFor(() => expect(one.opened()).toBe(1))
    expect(one.timers.map((each) => each.ms)).toEqual([1000, 2000, 4000])
    // Answered is the end of it: nothing is asked again behind the page that opened.
    one.wake()
    expect(one.asked()).toBe(3)
  })

  it('asks at once on a press, and not twice while it is asking', async () => {
    const one = page([0, 200])
    one.press()
    one.press()
    expect(one.asked()).toBe(1)
    await vi.waitFor(() => expect(one.node.textContent).toContain('Trying again in 1s'))
    one.press()
    await vi.waitFor(() => expect(one.opened()).toBe(1))
    expect(one.asked()).toBe(2)
  })
})
