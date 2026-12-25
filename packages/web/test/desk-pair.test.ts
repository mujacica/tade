import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import {
  deviceWord,
  FLOWS,
  formOf,
  IN_AFTER_MS,
  MEANS,
  pairPage,
  STEP_COUNT,
  startPairing,
  stepOf,
  ticketOf,
} from '../src/assets/next/pair.js'
import { TROUBLES } from '../src/assets/trouble.js'

// Pairing a device, at `/pair`: the code out of the address, the four steps, and
// what each answer from the machine leaves on the page.

const CODE = 'a'.repeat(27)
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'

let was: PropertyDescriptor | undefined
let drawn: StillDocument
beforeEach(() => {
  was = Object.getOwnPropertyDescriptor(globalThis, 'document')
  drawn = new StillDocument()
  Object.defineProperty(globalThis, 'document', { value: drawn, configurable: true })
})
afterEach(() => {
  vi.useRealTimers()
  if (was === undefined) Reflect.deleteProperty(globalThis, 'document')
  else Object.defineProperty(globalThis, 'document', was)
})

function page(over: { ticket?: string | null; agent?: string; answers?: object[] } = {}) {
  const asked: unknown[][] = []
  const went: string[] = []
  const answers = [...(over.answers ?? [])]
  const made = pairPage({
    ask: async (...said: unknown[]) => {
      asked.push(said)
      return (answers.shift() ?? { status: 0, body: null }) as { status: number; body: unknown }
    },
    ticket: over.ticket === undefined ? CODE : over.ticket,
    agent: over.agent ?? IPHONE,
    coarse: true,
    enter: () => went.push('in'),
    again: () => went.push('again'),
  })
  const node = made.node as unknown as StillElement
  const all = (selector: string) => [...node.querySelectorAll(selector)] as StillElement[]
  return {
    ...made,
    node,
    asked,
    went,
    steps: () => all('.step').map((one) => one.getAttribute('data-state')),
    press: (words: string) => {
      const found = all('button').find((one) => one.textContent === words)
      if (found === undefined) throw new Error(`no button says ${words}`)
      found.dispatchEvent(new StillEvent('click'))
    },
    hidden: (selector: string) => (node.querySelector(selector) as StillElement | null)?.hidden,
  }
}

describe('the code', () => {
  it('is what stands after # in the link, and nothing else is one', () => {
    expect(ticketOf(`#t=${CODE}`)).toBe(CODE)
    for (const no of ['', '#', `#t=${CODE}x`, '#t=short', `#x=${CODE}`, `#t=${'a'.repeat(26)}!`])
      expect(ticketOf(no), no).toBeNull()
  })
})

describe('what the page guesses', () => {
  it('is whether this is held in a hand, by its own words or by its finger', () => {
    expect(formOf(IPHONE, false)).toBe('handheld')
    expect(formOf(MAC, false)).toBe('computer')
    // An iPad asking for the desktop site says it is a Mac.
    expect(formOf(MAC, true)).toBe('handheld')
    expect(formOf(undefined, undefined)).toBe('computer')
  })

  it('is a name for it: what it is, and nothing more particular', () => {
    expect(deviceWord(IPHONE)).toBe('iPhone')
    expect(deviceWord('… iPad …')).toBe('iPad')
    expect(deviceWord('Android 15; Mobile')).toBe('Android phone')
    expect(deviceWord('Android 15')).toBe('Android tablet')
    expect(deviceWord(MAC)).toBe('Mac')
    expect(deviceWord('Windows NT 10.0')).toBe('Windows PC')
    expect(deviceWord('CrOS x86')).toBe('Chromebook')
    expect(deviceWord('X11; Linux')).toBe('Linux')
    expect(deviceWord(undefined)).toBe('')
  })

  it('has as many steps on either, and is on the first one not done', () => {
    for (const flow of Object.values(FLOWS)) expect(flow).toHaveLength(STEP_COUNT)
    expect(stepOf(false, 'idle')).toBe(0)
    expect(stepOf(true, 'idle')).toBe(2)
    expect(stepOf(true, 'asking')).toBe(3)
    expect(stepOf(true, 'refused')).toBe(1)
    expect(stepOf(true, 'done')).toBe(STEP_COUNT)
  })
})

describe('the page', () => {
  it('with no code says how to get one, and has nothing to press but the other kind of device', () => {
    const one = page({ ticket: null })
    expect(one.steps()).toEqual(['now', 'next', 'next', 'next'])
    expect(one.hidden('.pair-form')).toBe(true)
    expect(one.node.textContent).toContain('Scan its code')
    one.press('On a computer?')
    expect(one.node.textContent).toContain('Open its link here')
    one.press('On a phone?')
    expect(one.node.textContent).toContain('Scan its code')
  })

  it('with a code names this device, says what letting it in means, and lets it in', async () => {
    vi.useFakeTimers()
    const one = page({ answers: [{ status: 201, body: {} }] })
    expect(one.steps()).toEqual(['done', 'done', 'now', 'next'])
    expect(one.node.textContent).toContain(MEANS)
    one.press('Pair')
    expect(one.steps()).toEqual(['done', 'done', 'done', 'now'])
    expect(one.node.textContent).toContain('Waiting for the machine')
    await vi.waitFor(() => expect(one.node.textContent).toContain('Paired'))
    expect(one.asked).toEqual([['POST', '/api/pair', { ticket: CODE, label: 'iPhone' }]])
    // A moment to see that it worked, and then the Desk.
    expect(one.went).toEqual([])
    vi.advanceTimersByTime(IN_AFTER_MS)
    expect(one.went).toEqual(['in'])
  })

  it('tries one code once: a refusal says what to do, and starts over with a new one', async () => {
    const one = page({ answers: [{ status: 401, body: { error: 'no_session' } }] })
    one.press('Pair')
    await vi.waitFor(() => expect(one.node.textContent).toContain('Code expired'))
    expect(one.hidden('.pair-form')).toBe(true)
    expect(one.steps()).toEqual(['done', 'now', 'next', 'next'])
    one.press('Start over')
    expect(one.went).toEqual(['again'])
    expect(one.asked).toHaveLength(1)
  })

  it('says when the machine does not answer, which is not the same as not paired', () => {
    const away = page({ ticket: null })
    away.standing(0)
    expect(away.node.textContent).toContain(TROUBLES.offline?.title ?? 'no such words')
    const unpaired = page({ ticket: null })
    unpaired.standing(401)
    expect(unpaired.hidden('.pair-trouble')).toBe(true)
  })

  it('has a way into the Desk on a device that is paired already', () => {
    const one = page({ ticket: null })
    one.standing(200)
    expect(one.node.querySelector('a')?.getAttribute('href')).toBe('/')
    // Not over a code in hand, which is why it was opened.
    const coded = page()
    coded.standing(200)
    expect(coded.node.querySelector('a')).toBeNull()
  })
})

describe('the page, started', () => {
  const GLOBALS = ['location', 'history', 'localStorage', 'fetch', 'navigator', 'self'] as const
  let held: [string, PropertyDescriptor | undefined][]
  beforeEach(() => {
    held = GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
  })
  afterEach(() => {
    for (const [name, one] of held) {
      if (one === undefined) Reflect.deleteProperty(globalThis, name)
      else Object.defineProperty(globalThis, name, one)
    }
  })

  function start(status: number, hash: string) {
    const kept = new Map([['tade.next.unsent', 'words for nobody']])
    const addresses: string[] = []
    const put = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
    put('location', { pathname: '/pair', search: '', hash, replace() {} })
    put('history', { replaceState: (_: unknown, __: string, to: string) => addresses.push(to) })
    put('self', { isSecureContext: false })
    put('navigator', { userAgent: IPHONE })
    put('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key),
    })
    put('fetch', async () => ({ status, json: async () => null }))
    const started = startPairing()
    return { kept, addresses, started, words: () => drawn.body.textContent }
  }

  it('takes the code out of the address as it reads it', async () => {
    const one = start(401, `#t=${CODE}`)
    expect(one.addresses).toEqual(['/pair'])
    await one.started
    expect(one.words()).toContain('This device')
  })

  it('deletes the messages kept for a pairing that is over, and no others', async () => {
    const over = start(401, '')
    await vi.waitFor(() => expect(over.kept.has('tade.next.unsent')).toBe(false))
    const away = start(0, '')
    await vi.waitFor(() => expect(away.words()).toContain('Can’t reach Tade'))
    expect(away.kept.has('tade.next.unsent')).toBe(true)
  })
})
