import { caughtUpSays } from '@tade/core/pure'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { CARD_SWIPE, caughtUp } from '../src/assets/next/catch-up.js'
import { HOME } from '../src/assets/next/place.js'
import { threadsScreen } from '../src/assets/next/threads-screen.js'

// Every channel's unread threads and catching up on them, pressed against a machine that holds
// three: what the list and a card show, what each answer sends, and what Undo takes back.

const NOW = Date.parse('2026-12-28T12:00:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const settled = async () => {
  for (let n = 0; n < 60; n += 1) await Promise.resolve()
}

let doc: StillDocument
/** A desk's three columns, or a phone's one. */
let wide = true
const had = new Map<string, unknown>()
beforeEach(() => {
  doc = new StillDocument()
  wide = true
  for (const [name, value] of Object.entries({
    document: doc,
    matchMedia: (query: string) => ({
      matches: query.includes('min-width') === wide && !query.includes('segments'),
    }),
  })) {
    had.set(name, Reflect.get(globalThis, name))
    Reflect.set(globalThis, name, value)
  }
  // A module's sheet never loads here, and is waited for: said to be there already.
  const sheet = doc.createElement('link')
  sheet.className = 'catch-up-sheet'
  doc.head.append(sheet)
})
afterEach(() => {
  for (const [name, value] of had) Reflect.set(globalThis, name, value)
})

/** A machine with what is new in each thread: `news`, its new lines by number. */
function machine(news: Record<string, number[]>, over: { most?: number; refuse?: boolean } = {}) {
  const posts: any[] = []
  const marks = new Map<string, Record<string, number[]>>()
  const said = (key: string) => ({
    key: `topic:${key}`,
    kind: 'topic',
    home: 'channel:shop',
    title: `${key}?`,
    opening: { at: ago(99), by: 'you', says: `${key}, in full?` },
    last: { at: ago(5), by: 'agent', who: 'ci', says: `about ${key}` },
    unread: news[key]?.length ?? 0,
    ...(news[key]?.length ? { newReplies: news[key]?.length } : {}),
    followed: true,
    muted: false,
    waiting: 0,
    messages: 4,
    rev: 'r',
  })
  const shop = { key: 'channel:shop', name: 'shop', unread: 1, unreadFollowed: 1, rev: 'r' }
  const unread = () => Object.keys(news).filter((key) => news[key]?.length)
  const reads: Record<string, (q: URLSearchParams) => unknown> = {
    places: () => ({
      default: 'channel:shop',
      pinned: [],
      archived: [],
      left: 0,
      why: null,
      channels: [shop],
      ...(unread().length
        ? { unreadThreads: { followed: unread().length, unread: unread().length } }
        : {}),
    }),
    channel: () => ({ channel: 'channel:shop', roots: [], left: 0, before: null, why: null }),
    'unread threads': () => ({
      threads: Object.keys(news).map((key) => ({ thread: said(key), channel: shop })),
      left: 0,
      followed: unread().length,
      unread: unread().length,
      catchUp: unread().map((key) => ({ thread: `topic:${key}`, group: 'followed' })),
      upTo: 99,
      why: null,
    }),
    'catch up': (q) => {
      const key = q.get('thread')?.slice(6) ?? ''
      const all = news[key] ?? []
      const fits = all.slice(0, over.most ?? 60)
      if (all.length === 0) return { thread: null, lines: [], left: 0, why: 'Nothing is new.' }
      return {
        thread: said(key),
        channel: shop,
        lines: fits.map((seq) => ({
          seq,
          at: ago(50 - seq),
          by: 'agent',
          who: 'ci',
          kind: 'said',
          says: `${key} ${seq}`,
        })),
        from: fits[0],
        upTo: fits.at(-1),
        left: all.length - fits.length,
        why: null,
      }
    },
  }
  const does = (body: any) => {
    const key = body.thread?.slice(6)
    if (body.change === 'read') news[key] = (news[key] ?? []).filter((seq) => seq > body.line)
    if (body.change === 'keep' && !news[key]?.length) news[key] = [body.line]
    if (body.change === 'all') {
      marks.set(body.id, { ...news })
      for (const one of Object.keys(news)) news[one] = []
    }
    if (body.change === 'undo') Object.assign(news, marks.get(body.id))
  }
  let place = { ...HOME, view: 'threads' }
  const shell = {
    node: doc.createElement('div'),
    title: doc.createElement('h2'),
    sub: doc.createElement('span'),
    acts: doc.createElement('div'),
    scroll: doc.createElement('div'),
  }
  shell.node.append(shell.scroll)
  doc.body.append(shell.node)
  const announced: string[] = []
  const ctx = {
    ask: async (method: string, path: string, body?: any) => {
      if (method === 'GET') {
        const q = new URL(path, 'http://here').searchParams
        return { status: 200, body: reads[q.get('of') ?? '']?.(q) ?? {} }
      }
      posts.push(body)
      if (over.refuse) return { status: 409, body: { error: 'stale' } }
      does(body)
      return { status: 200, body: { did: true, said: 'done' } }
    },
    sentence: () => 'It was not taken.',
    session: () => ({ device: 'd1' }),
    revOf: () => 3,
    rows: () => [],
    place: () => place,
    go: (next: typeof place) => {
      place = next
    },
    paint: () => {},
    announce: (words: string) => announced.push(words),
  }
  const screen = threadsScreen(ctx, shell)
  const at = async (next: Partial<typeof place> = {}, times = 6) => {
    place = { ...place, ...next }
    for (let n = 0; n < times; n += 1) {
      screen.update({ place, now: NOW, rows: [] })
      await settled()
      await new Promise((done) => setTimeout(done, 0))
    }
  }
  const node = shell.node as StillElement
  const find = (selector: string) => node.querySelector(selector) as StillElement
  const press = async (words: string) => {
    const all = node.querySelectorAll('button').filter((one) => !one.closest('[hidden]'))
    all.find((one) => one.textContent.startsWith(words))?.dispatchEvent(new StillEvent('click'))
    await at()
  }
  const sent = () =>
    posts.map((one) => [one.change, one.thread, one.line].filter((part) => part !== undefined))
  return {
    at,
    acts: shell.acts as StillElement,
    node,
    find,
    press,
    posts,
    sent,
    news,
    place: () => place,
  }
}

const CATCH = { of: 'catch-up', at: '' }
const shown = (m: ReturnType<typeof machine>) =>
  m.find('.cu-card').hidden
    ? m.find('.cu-end h3').textContent
    : m.find('.cu-words').textContent.replace(/\s+/g, ' ')

describe('the unread threads of every channel', () => {
  it('are a row above the channels with how many, and none of it where nothing is new', async () => {
    const m = machine({ ci: [3, 4], disk: [5] })
    await m.at({ of: 'channel:shop' })
    expect(m.find('.th-all').textContent).toBe('Threads2')
    expect(m.find('.th-all').getAttribute('href')).toBe('/?v=threads&w=unread')
    expect(m.find('.th-all-top .th-catch').hidden).toBe(false)
    const none = machine({ ci: [] })
    await none.at({ of: 'channel:shop' })
    expect(none.find('.th-all').textContent).toBe('Threads')
    expect(none.find('.th-all-top .th-catch').hidden).toBe(true)
  })

  it('list channel, question, who spoke last and how many are new, what is read under its own head', async () => {
    const m = machine({ ci: [3, 4], old: [] })
    await m.at({ of: 'unread' })
    const rows = m.node.querySelectorAll('.th-news .th-row')
    expect(rows[0]?.querySelector('.th-in')?.textContent).toBe('# shop')
    expect(rows[0]?.querySelector('b')?.textContent).toBe('ci?')
    expect(rows[0]?.querySelector('.th-r2')?.textContent).toBe('ci:about ci')
    expect(rows[0]?.querySelector('.th-new')?.textContent).toBe('2 new')
    expect(rows[0]?.getAttribute('href')).toBe('/?v=threads&w=unread&at=topic:ci')
    expect(rows[1]?.querySelector('.th-new')?.textContent).toBe('')
    expect(m.find('.th-news h4').textContent).toBe('All read')
  })

  it('keep one that is read where it was until the list is left', async () => {
    const m = machine({ ci: [3], disk: [4] })
    const titles = () => m.node.querySelectorAll('.th-news .th-row b').map((one) => one.textContent)
    await m.at({ of: 'unread' })
    const before = titles()
    m.news.ci = []
    await m.at({ of: 'unread' })
    expect(titles()).toEqual(before)
  })
})

describe('the unread threads on a phone', () => {
  it('have Catch up in the one head over the list alone, and are where they were on the way back', async () => {
    wide = false
    const m = machine({ ci: [3], disk: [4] })
    const inHead = () =>
      m.acts
        .querySelectorAll('button')
        .filter((one) => !one.hidden)
        .map((one) => one.textContent)
    // The channels, which have their own press beside the Threads row.
    await m.at({ list: true })
    expect(inHead().filter((words) => /Catch up|Mark all/.test(words))).toEqual([])
    await m.at({ of: 'unread', list: false })
    expect(inHead()).toContain('Catch up')
    const news = m.find('.th-news')
    news.scrollTop = 240
    news.dispatchEvent(new StillEvent('scroll'))
    await m.at({ at: 'topic:ci' })
    expect(inHead()).not.toContain('Catch up')
    // What a browser does to a list while it is hidden.
    news.scrollTop = 0
    await m.at({ at: '' })
    expect(news.scrollTop).toBe(240)
  })
})

describe('catching up', () => {
  it('shows one thread at a time in full, and by being looked at marks nothing', async () => {
    const m = machine({ ci: [3, 4], disk: [5] })
    await m.at(CATCH)
    expect(shown(m)).toContain('ci, in full?')
    expect(shown(m)).toContain('ci 3')
    expect(shown(m)).toContain('ci 4')
    expect(m.find('.cu-in').textContent).toBe('# shop')
    expect(m.find('.th-chan .th-meta').textContent).toBe('1 of 2')
    expect(m.posts).toEqual([])
  })

  it('reads up to the last line shown, keeps the next, and says what came of it', async () => {
    const m = machine({ ci: [3, 4], disk: [5], login: [6] })
    await m.at(CATCH)
    // One that arrives while the card is read is not on it.
    m.news.ci?.push(9)
    await m.press('Mark as read')
    expect(m.news.ci).toEqual([9])
    expect(m.find('.cu-did').textContent).toContain('Marked as read')
    await m.press('Keep unread')
    await m.press('Mark as read')
    expect(m.sent()).toEqual([
      ['read', 'topic:ci', 4],
      ['keep', 'topic:disk', 5],
      ['read', 'topic:login', 6],
    ])
    expect(shown(m)).toBe('2 threads read, 1 kept unread')
  })

  it('takes back the last answer: read is unread again from where it was, kept is the card again', async () => {
    const m = machine({ ci: [3, 4], disk: [5] })
    await m.at(CATCH)
    await m.press('Mark as read')
    await m.press('Undo')
    expect(m.sent().at(-1)).toEqual(['keep', 'topic:ci', 3])
    expect(shown(m)).toContain('ci 3')
    expect(m.find('.cu-did').hidden).toBe(true)
    await m.press('Keep unread')
    const n = m.posts.length
    await m.press('Undo')
    expect(shown(m)).toContain('ci 3')
    expect(m.posts).toHaveLength(n)
  })

  it('goes on with the same thread where its card could not hold all that is new', async () => {
    const m = machine({ ci: [3, 4, 5], disk: [6] }, { most: 2 })
    await m.at(CATCH)
    await m.press('Mark as read')
    expect(shown(m)).toContain('ci 5')
    await m.press('Mark as read')
    await m.press('Keep unread')
    expect(shown(m)).toBe('1 thread read, 1 kept unread')
  })

  it('passes over one read on another device, counting it as neither', async () => {
    const m = machine({ ci: [3], disk: [4], login: [5] })
    await m.at(CATCH)
    m.news.disk = []
    // It was read ahead, and is asked about again as it comes to the front.
    await m.press('Mark as read')
    expect(shown(m)).toContain('login 5')
    expect(m.find('.th-chan .th-meta').textContent).toBe('2 of 2')
    await m.press('Keep unread')
    expect(shown(m)).toBe('1 thread read, 1 kept unread')
  })

  it('marks all of them read up to the newest the list knew, and takes all of it back', async () => {
    const m = machine({ ci: [3], disk: [4] })
    await m.at(CATCH)
    await m.press('Mark all as read')
    expect(m.posts[0]).toMatchObject({ change: 'all', line: 99 })
    expect(shown(m)).toBe('Marked all as read')
    await m.press('Undo')
    expect(m.posts[1]).toMatchObject({ change: 'undo', id: m.posts[0].id })
    expect(shown(m)).toContain('ci 3')
  })

  it('puts the card back, and says why, where the machine did not take the answer', async () => {
    const m = machine({ ci: [3] }, { refuse: true })
    await m.at(CATCH)
    await m.press('Mark as read')
    expect(shown(m)).toContain('ci 3')
    expect(m.find('.th-chan .th-said').textContent).toContain('It was not taken.')
  })

  it('answers by a swipe past its length, not one short of it, and by the arrow keys', async () => {
    const m = machine({ ci: [3], disk: [4], login: [5] })
    await m.at(CATCH)
    const swipe = async (dx: number) => {
      const card = m.find('.cu-card')
      for (const [type, x] of [
        ['pointerdown', 200],
        ['pointermove', 200 + dx],
        ['pointerup', 200 + dx],
      ] as const)
        card.dispatchEvent(
          Object.assign(new StillEvent(type), {
            pointerType: 'touch',
            pointerId: 1,
            clientX: x,
            clientY: 50,
          }),
        )
      await m.at()
    }
    await swipe(CARD_SWIPE - 1)
    expect(m.posts).toEqual([])
    await swipe(CARD_SWIPE)
    await swipe(-CARD_SWIPE)
    doc.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'ArrowRight' }))
    await m.at()
    expect(m.sent().map(([change]) => change)).toEqual(['read', 'keep', 'read'])
  })

  it('answers in the thread from its card, and the card waits for its own answer', async () => {
    const m = machine({ ci: [3], disk: [4] })
    await m.at(CATCH)
    m.find('.cu-card textarea').value = 'go on then'
    m.find('.cu-card form').dispatchEvent(new StillEvent('submit'))
    await m.at()
    expect(m.posts).toHaveLength(1)
    expect(m.posts[0]).toMatchObject({ thread: 'topic:ci' })
    expect(JSON.stringify(m.posts[0])).toContain('go on then')
    expect(shown(m)).toContain('ci 3')
  })

  it('opens the thread over its card, which is still there on the way back', async () => {
    const m = machine({ ci: [3], disk: [4] })
    await m.at(CATCH)
    await m.press('Mark as read')
    await m.press('Open thread')
    expect(m.place()).toMatchObject({ of: 'catch-up', at: 'topic:disk' })
    await m.at({ at: '' })
    expect(shown(m)).toContain('disk 4')
    expect(m.find('.th-chan .th-meta').textContent).toBe('2 of 2')
  })

  it('says its end as the window does', () => {
    for (const [read, kept] of [
      [0, 0],
      [1, 0],
      [0, 2],
      [3, 2],
    ] as const)
      expect(caughtUp(read, kept)).toBe(caughtUpSays(read, kept))
  })
})
