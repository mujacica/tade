import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asker } from '../src/assets/next/ask.js'
import type * as Kept from '../src/assets/next/unsent.js'
import type * as Gone from '../src/assets/unsent.js'

// What the Desk keeps in the browser of what was typed and is not sent: the
// least there can be, gone when it is sent, cleared or signed out, and never
// another pairing's.

const KEY = 'tade.next.unsent'
const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

/** A browser's own storage, which may be full, or refuse altogether. */
class Store {
  readonly held = new Map<string, string>()
  full = false
  getItem(key: string) {
    return this.held.get(key) ?? null
  }
  setItem(key: string, value: string) {
    if (this.full) throw new Error('QuotaExceededError')
    this.held.set(key, value)
  }
  removeItem(key: string) {
    this.held.delete(key)
  }
}

let store: Store
let device: string | null
let page: typeof Kept & typeof Gone

const storageIs = (get: () => unknown) =>
  Object.defineProperty(globalThis, 'localStorage', { get, configurable: true })

/** The page opened again: the module is new and the storage is the same. */
async function opened() {
  vi.resetModules()
  page = {
    ...(await import('../src/assets/next/unsent.js')),
    ...(await import('../src/assets/unsent.js')),
  }
  return page.unsentOf('tade', () => device)
}

beforeEach(() => {
  store = new Store()
  device = 'dev_1'
  storageIs(() => store)
})
afterEach(() => {
  if (real === undefined) Reflect.deleteProperty(globalThis, 'localStorage')
  else Object.defineProperty(globalThis, 'localStorage', real)
})

const message = (key: string, over: object = {}) => ({
  key,
  words: `words of ${key}`,
  at: 1_000,
  files: 0,
  maybe: false,
  state: 'waiting',
  said: '',
  ...over,
})

describe('what is kept', () => {
  it('is there when the page opens again: the draft and what waits, by conversation', async () => {
    const kept = await opened()
    expect(kept.setDraft('half a thought', 2)).toBe(true)
    expect(kept.add(message('a'))).toBe(true)
    page.unsentOf('another', () => device).setDraft('not this one', 0)
    const again = await opened()
    expect(again.draft()).toEqual({ words: 'half a thought', files: 2 })
    expect(again.waiting()).toEqual([message('a')])
    expect(again.keys()).toEqual(new Set(['a']))
    expect(page.unsentOf('another', () => device).draft().words).toBe('not this one')
    expect([...store.held.keys()]).toEqual([KEY])
  })

  it('is a message’s words and nothing else handed with them', async () => {
    const kept = await opened()
    const more = { data: 'aGk=', shown: 'data:image/png;base64,aGk=' }
    kept.add({ ...message('a', { files: 1 }), ...more })
    expect((await opened()).waiting()).toEqual([message('a', { files: 1 })])
  })

  it('goes one by one, and leaves nothing at all once there is nothing', async () => {
    const kept = await opened()
    kept.add(message('a'))
    kept.add(message('b'))
    kept.setDraft('x', 0)
    kept.drop('a')
    expect(kept.keys()).toEqual(new Set(['b']))
    expect(store.held.get(KEY)).not.toContain('words of a')
    kept.drop('b')
    kept.setDraft('', 0)
    expect(store.held.size).toBe(0)
  })

  it('is forgotten for one that is gone, and for nobody else', async () => {
    const kept = await opened()
    const gone = page.unsentOf('agent:x', () => device)
    kept.setDraft('mine', 0)
    gone.setDraft('to somebody gone', 0)
    gone.add(message('a'))
    expect(gone.forget()).toBe(true)
    expect(store.held.get(KEY)).not.toContain('agent:x')
    expect(kept.draft().words).toBe('mine')
    device = null
    expect(gone.forget()).toBe(false)
  })

  it('is forgotten with what is under it, but for one, and never by a name that only starts alike', async () => {
    await opened()
    const of = (...under: string[]) =>
      page.unsentOf(page.boxName('m\u001fp/x', ...under), () => device)
    const words = ['', 'ask/q1', 'ask/q2', 'line/a.ts:1'].map(
      (one) => [one, of(...one.split('/').filter((part) => part !== ''))] as const,
    )
    const like = page.unsentOf(page.boxName('m\u001fp/xy'), () => device)
    for (const [name, one] of words) one.setDraft(`words ${name}`, 0)
    like.setDraft('another agent', 0)
    const left = () => words.filter(([, one]) => one.draft().words !== '').map(([name]) => name)
    of('ask').forget(page.boxName('m\u001fp/x', 'ask', 'q2'))
    expect(left()).toEqual(['', 'ask/q2', 'line/a.ts:1'])
    of().forget()
    expect(left()).toEqual([])
    expect(like.draft().words).toBe('another agent')
  })

  it('is each tab’s own part: one never drops or brings back another’s', async () => {
    const one = await opened()
    const two = page.unsentOf('tade', () => device)
    one.add(message('a'))
    two.add(message('b'))
    one.drop('a')
    expect(two.mark(message('a', { maybe: true }))).toBe(true)
    expect(two.keys()).toEqual(new Set(['b']))
  })

  it('is all gone once signed out, and that page keeps nothing more', async () => {
    const kept = await opened()
    kept.setDraft('x', 0)
    kept.add(message('a'))
    page.forgetUnsent()
    expect(store.held.size).toBe(0)
    expect(kept.setDraft('typed as it left', 0)).toBe(false)
    expect(kept.add(message('b'))).toBe(false)
    expect(kept.keys()).toBeNull()
    expect(store.held.size).toBe(0)
  })

  it('from another pairing is deleted and never shown', async () => {
    ;(await opened()).setDraft('theirs', 0)
    device = 'dev_2'
    expect((await opened()).draft()).toEqual({ words: '', files: 0 })
    expect(store.held.size).toBe(0)
  })

  it('is nothing before it is known whose this device is', async () => {
    ;(await opened()).setDraft('mine', 0)
    device = null
    const kept = await opened()
    expect(kept.draft().words).toBe('')
    expect(kept.setDraft('over it', 0)).toBe(false)
    device = 'dev_1'
    expect(kept.draft().words).toBe('mine')
  })

  it('that is not what this page writes is deleted, or passed over', async () => {
    for (const text of [
      'not json',
      'null',
      '[]',
      JSON.stringify({ v: 2, device: 'dev_1', talks: {} }),
    ]) {
      store.held.set(KEY, text)
      expect((await opened()).waiting(), text).toEqual([])
      expect(store.held.size, text).toBe(0)
    }
    // The Inbox keys handed with one are kept, and only what is a key.
    const handed = { tade: { waiting: [message('h', { inbox: ['asked:q1', 7, '', 'doc:a:b'] })] } }
    expect(
      page.keptIn(JSON.stringify({ v: 1, device: 'dev_1', talks: handed }), 'dev_1')?.get('tade')
        ?.waiting,
    ).toEqual([message('h', { inbox: ['asked:q1', 'doc:a:b'] })])
    const talks = { tade: { draft: { words: 5 }, waiting: [message('a'), { key: 'b' }, null] } }
    store.held.set(KEY, JSON.stringify({ v: 1, device: 'dev_1', talks }))
    const kept = await opened()
    expect(kept.draft()).toEqual({ words: '', files: 0 })
    expect(kept.waiting()).toEqual([message('a')])
    expect(page.keptIn('{"v":1,"device":"dev_1","talks":{"tade":null}}', 'dev_1')?.size).toBe(1)
    expect(page.keptIn('{"v":1,"device":"dev_1","talks":null}', 'dev_1')?.size).toBe(0)
    const odd = message('a', { state: 'sent' })
    const sent = { tade: { waiting: [odd] } }
    expect(
      page.keptIn(JSON.stringify({ v: 1, device: 'dev_1', talks: sent }), 'dev_1')?.get('tade')
        ?.waiting,
    ).toEqual([])
  })
})

describe('a browser that keeps nothing', () => {
  it('is said, and never thrown over', async () => {
    const kept = await opened()
    for (const get of [
      () => undefined,
      () => {
        throw new Error('SecurityError')
      },
    ]) {
      storageIs(get)
      expect(kept.setDraft('x', 0)).toBe(false)
      expect(kept.add(message('a'))).toBe(false)
      expect(kept.keys()).toBeNull()
      expect(kept.waiting()).toEqual([])
    }
    page.forgetUnsent()
  })

  it('that fills up keeps no message as it was before it went', async () => {
    const kept = await opened()
    kept.add(message('a'))
    const was = store.setItem.bind(store)
    let tries = 0
    store.setItem = (key, value) => {
      tries += 1
      if (tries === 1) throw new Error('QuotaExceededError')
      was(key, value)
    }
    kept.setDraft('', 0)
    tries = 0
    expect(kept.mark(message('a', { maybe: true }))).toBe(false)
    expect(kept.keys()).toEqual(new Set())
  })
})

describe('a session that ends', () => {
  it('is told by the first answer that says so, and by no other', async () => {
    const was = globalThis.fetch
    const ended = vi.fn()
    const ask = asker({ session: null, ended })
    const answers = (status: number, error: string) => {
      globalThis.fetch = () => Promise.resolve(new Response(JSON.stringify({ error }), { status }))
    }
    try {
      answers(403, 'locked')
      await ask('POST', '/api/ask/ask', {})
      expect(ended).not.toHaveBeenCalled()
      answers(401, 'no_session')
      await ask('POST', '/api/ask/ask', {})
      expect(ended).toHaveBeenCalledOnce()
      // Before the page knows whose it is, nobody is told.
      await asker({ session: null })('GET', '/api/devices')
    } finally {
      globalThis.fetch = was
    }
  })
})
