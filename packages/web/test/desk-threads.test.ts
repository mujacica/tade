import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { readThreadSay } from '../src/asked.ts'
import { threadsFound } from '../src/assets/next/find.js'
import { HOME, pathOf, placeOf } from '../src/assets/next/place.js'
import {
  ageSaid,
  agoOf,
  answersIn,
  authorOf,
  automationRows,
  cardRow,
  channelModelOf,
  chipOf,
  dayOf,
  factsOf,
  foldBefore,
  groupOf,
  headOf,
  isLong,
  knowsOf,
  markOf,
  messagesOf,
  notifySaid,
  ownerNamed,
  ownersOf,
  pinnedFirst,
  pressesOf,
  railOf,
  sectionsOf,
  smallCount,
  sortedBy,
  spanned,
  threadsKept,
  threadsPath,
  typingOf,
  whoOf,
} from '../src/assets/next/threads.js'
import { threadsScreen } from '../src/assets/next/threads-screen.js'
import { threadsWanted } from '../src/reads.ts'
import { routeFor } from '../src/routes.ts'

// Away's Threads place (Amir, 28 Dec: "Channels only, one default #general"):
// what the page works out of `tade/1`'s own answers, then the screen in the
// stand-in document over a machine that answers as `GET /api/threads` does.
// How it looks is the README's reel (`away-page.svg`).

const NOW = Date.parse('2026-12-28T09:41:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

type Thread = Record<string, any>
const thread = (key: string, over: Partial<Thread> = {}): Thread => ({
  key,
  kind: key.slice(0, key.indexOf(':')),
  home: 'channel:general',
  linkedInto: [],
  project: null,
  title: key,
  task: null,
  subjects: [],
  last: null,
  unread: 0,
  waiting: 0,
  state: 'open',
  pinned: false,
  followed: false,
  muted: false,
  rev: 'r1',
  ...over,
})
const place = (name: string, over: Record<string, unknown> = {}) => ({
  key: `channel:${name}`,
  name,
  unread: 0,
  waiting: 0,
  threads: 0,
  muted: false,
  archived: false,
  pinned: false,
  follows: [],
  rev: 'p1',
  ...over,
})

const PLACES = {
  default: 'channel:general',
  pinned: [
    { kind: 'thread', key: 'topic:rel', title: 'Release 0.6.0' },
    { kind: 'place', key: 'channel:gone' },
  ],
  channels: [
    place('releases', { unread: 3 }),
    place('general', { unread: 2 }),
    place('quiet', { unread: 9, muted: true }),
  ],
  archived: [],
  left: 0,
  why: null,
}

const APNS = thread('task:tade/apns-push-sender', {
  home: 'channel:releases',
  project: 'tade',
  task: 'tade/apns-push-sender',
  title: 'apns-push-sender',
  waiting: 1,
  unread: 2,
  last: { at: ago(2), by: 'agent', says: 'Keep the payload\ngeneric?' },
})
const DIGEST = thread('run:digest:2026-12-26', {
  home: 'channel:releases',
  project: 'vrolta',
  title: 'Weekday digest',
  last: { at: ago(60 * 50), by: 'tade', says: '3 red checks, 2 merged' },
})
const NOTICE = thread('finding:mcp.poll:612', {
  home: 'channel:incidents',
  project: 'tade',
  title: 'GitHub: review requested on #612',
  muted: true,
  unread: 4,
  last: { at: ago(6), by: 'watch', says: '1 new notification' },
})

describe('the rail', () => {
  it('is THREADS, PINNED, then CHANNELS with #general first, counts small, muted ones counted nowhere', () => {
    const rail = railOf(PLACES)
    expect(rail.unread).toBe(5)
    expect(rail.channels.map((one) => [one.glyph, one.name, one.n])).toEqual([
      ['#', 'general', 2],
      ['#', 'releases', 3],
      ['#', 'quiet', 0],
    ])
    // A pin of a channel no longer listed is left out, never drawn as a dead row.
    expect(rail.pinned.map((one) => [one.glyph, one.name])).toEqual([['★', 'Release 0.6.0']])
    expect(smallCount(0)).toBe('')
    expect(smallCount(5521)).toBe('99')
    expect(railOf(null)).toEqual({ unread: 0, pinned: [], channels: [] })
  })
})

describe('a row', () => {
  const FAN = thread('topic:fan', {
    title: 'Fan noise on the laptop',
    unread: 2,
    state: 'working',
    last: { at: ago(2), by: 'agent', who: 'Agent', says: 'Done: excluded\nmds_stores' },
    opening: { at: ago(30), by: 'you', says: 'why is my fan going?' },
    agent: { id: 'here/fan', state: 'running', harness: 'durable', cwd: '~', since: null },
    model: {
      asked: null,
      model: 'm',
      label: 'Opus 5.5',
      account: null,
      thinking: null,
      from: 'default',
      pending: false,
    },
    messages: 14,
    automations: 1,
  })

  it('says a row that does not say it is muted is not, so a pinned one is the same however often it is drawn', () => {
    const pinned = factsOf({ key: 'topic:release-2-4', title: 'Release 2.4', pinned: true }, NOW)
    expect(pinned.muted).toBe(false)
    expect(pinned.loud).toBe(false)
    expect(factsOf({ ...FAN, muted: true }, NOW).muted).toBe(true)
  })

  it('says unread, title, when; who spoke last and what; its agent, model, messages and automations', () => {
    const facts = factsOf(FAN, NOW)
    expect(facts).toMatchObject({
      title: 'Fan noise on the laptop',
      age: '2m',
      loud: true,
      who: 'Agent',
      says: 'Done: excluded mds_stores',
      tip: 'Fan noise on the laptop\n\nwhy is my fan going?',
    })
    // Its state as the agent rows draw it (their turning mark, `group`), and no emoji: `⏱` is one.
    expect(facts.meta.map((one) => one.said)).toEqual([
      'working',
      'Opus 5.5',
      '14 msgs',
      '1 automation',
    ])
    expect(facts.meta[0]).toMatchObject({ tone: 'work', group: 'work', live: true })
    expect(JSON.stringify(facts.meta)).not.toMatch(/\p{Extended_Pictographic}/u)
    // No kind word anywhere: never `chat`, `topic`, `conversation` or `thread agent`.
    const old = factsOf({ ...APNS, chat: true }, NOW)
    expect(JSON.stringify(old)).not.toMatch(/"chat"|conversation|thread agent|"topic"/)
    // Words the machine could not read are `''`: drawn as …, never `replied (line N)`.
    expect(factsOf({ ...FAN, last: { at: ago(1), by: 'tade', says: '' } }, NOW).says).toBe('…')
    // From an older Tade with no `who`, the speaker is worked out as before.
    expect(factsOf(APNS, NOW).who).toBe('apns-push-sender')
  })

  it('says when as a day reads it: now, minutes, a clock today, Yesterday, a weekday, then a date', () => {
    expect(ageSaid(ago(0), NOW)).toBe('now')
    expect(ageSaid(ago(9), NOW)).toBe('9m')
    expect(ageSaid(ago(120), NOW)).toMatch(/^\d\d:\d\d$/)
    expect(ageSaid(ago(60 * 24), NOW)).toBe('Yesterday')
    expect(ageSaid(ago(60 * 24 * 3), NOW)).toMatch(/^[A-Z][a-z]{2}$/)
    expect(ageSaid(ago(60 * 24 * 20), NOW)).toMatch(/^\d{1,2} [A-Z][a-z]{2}$/)
    expect(ageSaid(null, NOW)).toBe('')
    expect(agoOf(ago(59), NOW)).toBe('59m')
  })

  it('marks ★ pinned, ✓ done by its task’s row, and asks-you above both', () => {
    expect(markOf(thread('topic:a', { pinned: true })).glyph).toBe('★')
    expect(markOf(thread('task:x/y'), true).glyph).toBe('✓')
    expect(markOf(thread('task:x/y', { waiting: 1, pinned: true }), true).glyph).toBe('?')
    expect(markOf(thread('topic:b')).glyph).toBe('·')
  })
})

describe('a channel’s order and groups', () => {
  const at = (minutes: number, over: Partial<Thread> = {}) =>
    thread(`topic:t${minutes}`, { last: { at: ago(minutes), by: 'you', says: '' }, ...over })
  const threads = [
    at(30, { title: 'Bravo', sort: { active: ago(30), created: ago(31), title: 'bravo' } }),
    at(5, { title: 'Charlie', sort: { active: ago(5), created: ago(900), title: 'charlie' } }),
    at(60, {
      title: 'alpha',
      unread: 1,
      sort: { active: ago(60), created: ago(61), title: 'alpha' },
    }),
  ]
  const keys = (list: Thread[]) => list.map((one) => one.title)

  it('sorts by recent activity by default, then unread first, newest created or name, never the read’s own list', () => {
    expect(keys(sortedBy(threads))).toEqual(['Charlie', 'Bravo', 'alpha'])
    expect(keys(sortedBy(threads, 'unread'))).toEqual(['alpha', 'Charlie', 'Bravo'])
    expect(keys(sortedBy(threads, 'created'))).toEqual(['Bravo', 'alpha', 'Charlie'])
    expect(keys(sortedBy(threads, 'name'))).toEqual(['alpha', 'Bravo', 'Charlie'])
    expect(keys(threads)).toEqual(['Bravo', 'Charlie', 'alpha'])
    // From an older Tade with no sort keys: its last line and title stand in.
    expect(keys(sortedBy([at(9, { title: 'b' }), at(3, { title: 'a' })]))).toEqual(['a', 'b'])
  })

  it('shows a channel’s five newest in the sidebar, how many more on its page, never an archived one', () => {
    const many = Array.from({ length: 8 }, (_, n) => at(n + 1))
    const group = groupOf([...many, at(0, { state: 'archived' })], 5)
    expect(group.shown.map((one) => one.key)).toEqual([
      'topic:t1',
      'topic:t2',
      'topic:t3',
      'topic:t4',
      'topic:t5',
    ])
    expect(group.more).toBe(3)
  })

  it('lays the side out as Slack’s: the channels alone, never a Recent list or a thread twice', () => {
    const rail = railOf(PLACES)
    const listed = (key: string) => (key === 'channel:general' ? { threads: [at(4), at(9)] } : null)
    const phone = sectionsOf(rail, null, listed, { one: true, now: NOW })
    expect(phone.map((one) => one.key)).toEqual([
      'channels',
      'channel:general',
      'channel:releases',
      'channel:quiet',
    ])
    // A channel's row folds no threads under it: on a phone it says its newest, and opens its page.
    const general = phone.find((one) => one.key === 'channel:general')
    expect(general).toMatchObject({ threads: [], more: 0, under: 'topic:t4 · 4m' })
    expect(phone.find((one) => one.key === 'channel:releases')?.under).toBe('')
    // A desk is the same rows, without the heading and the line under each.
    const desk = sectionsOf(rail, null, listed, { one: false, now: NOW })
    expect(desk.map((one) => one.key)).toEqual([
      'channel:general',
      'channel:releases',
      'channel:quiet',
    ])
    expect(desk.every((one) => one.threads.length === 0 && !one.under)).toBe(true)
    // Amir's case: one channel, nothing in it yet.
    const alone = railOf({ default: 'channel:general', channels: [place('general')] })
    const home = sectionsOf(alone, null, () => ({ threads: [] }), { one: true, now: NOW })
    expect(home.map((one) => [one.key, one.under ?? ''])).toEqual([
      ['channels', ''],
      ['channel:general', 'No threads yet'],
    ])
  })

  it('lists a channel’s pinned threads first, as Slack keeps them, the rest in the order asked', () => {
    const list = [at(1), at(2, { pinned: true }), at(3)]
    expect(pinnedFirst(list).map((one) => one.key)).toEqual(['topic:t2', 'topic:t1', 'topic:t3'])
  })

  it('keeps each channel’s sort, the folded groups and the sidebar put away, under one key', () => {
    const store = new Map<string, string>()
    Reflect.set(globalThis, 'localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    })
    expect(threadsKept()).toEqual({ sort: {}, folded: [], side: false, wide: false })
    store.set(
      'tade.next.threads',
      '{"sort":{"channel:general":"name"},"folded":["recent",3],"side":true}',
    )
    expect(threadsKept()).toEqual({
      sort: { 'channel:general': 'name' },
      folded: ['recent'],
      side: true,
      wide: false,
    })
    store.set('tade.next.threads', 'not json')
    expect(threadsKept()).toEqual({ sort: {}, folded: [], side: false, wide: false })
    Reflect.deleteProperty(globalThis, 'localStorage')
  })

  it('marks what search found by where the machine says it is, never by guessing', () => {
    expect(spanned('mds_stores at 180%', { from: 0, length: 10 })).toEqual([
      '',
      'mds_stores',
      ' at 180%',
    ])
    expect(spanned('short', { from: 99, length: 5 })).toEqual(['short', '', ''])
  })

  it('finds every thread by its name in ⌘K, recent and archived too, each once', () => {
    const found = threadsFound(
      PLACES,
      [
        {
          threads: [APNS],
          archived: [thread('topic:old', { title: 'Old', home: 'channel:general' })],
        },
      ],
      { threads: [{ thread: APNS }] },
    )
    expect(found.map((one) => [one.name, one.where, one.group])).toEqual([
      ['apns-push-sender', '#releases', 'Thread'],
      ['Old', '#general', 'Thread'],
    ])
  })

  it('says on the model chip the thread’s own, else its channel’s, else every thread’s', () => {
    const model = (label: string, from: string) => ({
      label,
      from,
      asked: null,
      account: 'work',
      pending: false,
    })
    expect(chipOf({ model: model('Sonnet', 'thread') }, null, null)).toEqual({
      said: 'Sonnet · work',
      told: true,
      pending: false,
    })
    expect(chipOf(null, { model: model('Flash', 'channel') }, null)?.said).toBe('Flash')
    expect(chipOf(null, null, { model: model('Opus 5.5', 'default') })?.said).toBe('Opus 5.5')
    expect(chipOf(null, null, null)).toBeNull()
  })
})

describe('a thread’s conversation', () => {
  const view = {
    thread: APNS,
    lines: [
      { seq: 1, at: ago(30), by: 'you', kind: 'said', says: 'Start an agent on the APNs sender' },
      { seq: 2, at: ago(29), by: 'you', kind: 'said', says: 'same port as Web Push' },
      { seq: 3, at: ago(28), by: 'orchestrator', kind: 'said', says: 'Started apns-push-sender.' },
      {
        seq: 4,
        at: ago(20),
        by: 'agent',
        kind: 'card',
        says: 'Keep the payload generic?',
        card: { waiting: 'asked:q1', rev: 'r' },
      },
      // The same question again is never a second card.
      {
        seq: 5,
        at: ago(19),
        by: 'agent',
        kind: 'card',
        says: 'Keep the payload generic?',
        card: { waiting: 'asked:q1', rev: 'r' },
      },
      { seq: 6, at: ago(10), by: 'device', kind: 'said', says: 'Generic', asked: 'q1' },
    ],
    left: 0,
    agentWords: 'read',
    why: null,
  }

  it('is who, when and the words, one author’s run of lines one message, a reply indented', () => {
    const messages = messagesOf(view)
    expect(messages.map((one) => [one.author, one.words.length, one.reply])).toEqual([
      ['You', 2, false],
      ['Tade', 1, false],
      ['apns-push-sender', 1, false],
      ['You', 1, true],
    ])
    expect(messages.filter((one) => one.card !== undefined)).toHaveLength(1)
    expect(messages[0]?.clock).toMatch(/^\d\d:\d\d$/)
    expect(messagesOf(null)).toEqual([])
  })

  it('names an agent by its task, and indents its words where the thread is not its task’s', () => {
    const topic = thread('topic:fan', { agent: { id: 'here/fan', state: 'running' } })
    expect(authorOf({ by: 'agent' }, topic)).toBe('fan')
    // A topic's own agent, before the read says it has one: by its id off the key, never `agent`.
    expect(authorOf({ by: 'agent' }, thread('topic:x'))).toBe('x')
    expect(authorOf({ by: 'agent' }, thread('task:tade/fix', { task: 'tade/fix' }))).toBe('fix')
    expect(
      messagesOf({
        thread: topic,
        lines: [{ seq: 1, at: ago(1), by: 'agent', kind: 'said', says: 'hi' }],
      })[0]?.reply,
    ).toBe(true)
  })

  it('names the orchestrator that answers by its own name, where there are several', () => {
    const owners = ownersOf({
      owners: [
        { id: '@tade', name: 'Tade', accounts: [] },
        { id: 'pickleball', name: 'Pickleball', accounts: [] },
      ],
    })
    const theirs = thread('topic:x', { owner: 'pickleball' })
    expect(authorOf({ by: 'orchestrator' }, theirs, owners)).toBe('Pickleball')
    expect(authorOf({ by: 'orchestrator', owner: '@tade' }, theirs, owners)).toBe('Tade')
    // One orchestrator: Tade's own, as ever.
    expect(authorOf({ by: 'orchestrator' }, theirs)).toBe('Tade')
  })

  it('says who is in a thread: whose it is, and every agent called from it with its state', () => {
    const owners = ownersOf({
      owners: [
        { id: '@tade', name: 'Tade', accounts: [] },
        { id: 'pickleball', name: 'Pickleball', accounts: [] },
      ],
    })
    const view = {
      thread: thread('topic:c10d', { owner: 'pickleball' }),
      lines: [],
      agents: [
        { task: 'here/c10d', state: 'idle' },
        { task: 'tade/fix-it', state: 'needs-you' },
        { task: 'here/other', state: 'gone' },
      ],
    }
    expect(whoOf(view, owners)).toEqual({
      answers: 'Pickleball',
      agents: [
        { task: 'here/c10d', name: 'c10d', kind: 'its own agent', said: '◆ idle', tone: 'idle' },
        { task: 'tade/fix-it', name: 'fix-it', kind: 'task', said: '? asks you', tone: 'need' },
        { task: 'here/other', name: 'other', kind: 'a thread’s agent', said: 'gone', tone: 'idle' },
      ],
      none: '',
    })
    // One orchestrator: Tade's own, said; none called is said too, and an older Tade's silence apart.
    expect(whoOf({ ...view, agents: [] })).toMatchObject({
      answers: 'Tade',
      none: 'No agent was called from here',
    })
    expect(whoOf({ thread: view.thread, lines: [] })?.none).toMatch(/does not say/)
    expect(whoOf(null)).toBeNull()
  })

  it('heads a thread with how its agent stands, then its model, messages, project, home and links', () => {
    const linked = {
      ...APNS,
      linkedInto: ['channel:general'],
      messages: 14,
      model: { label: 'Opus 5.5', pending: true },
    }
    expect(headOf(linked, PLACES.channels)).toEqual({
      state: { said: 'asks you', tone: 'need', group: 'need' },
      where: 'Opus 5.5 after this turn · 14 msgs · tade · in #releases · ↗ #general',
    })
    expect(headOf(null, [])).toEqual({ state: null, where: '' })
    // Its bell is said on the line only where it is not every reply: in words, never 🔔.
    expect(headOf({ ...linked, notify: 'asks' }, PLACES.channels).where).toMatch(
      / · notifies when it asks$/,
    )
  })

  it('heads a thread with the account it runs as, the one Tade’s work runs as where nothing else says', () => {
    // As the TUI's head says it (`threadUnder`'s about line): nothing told, so `medium`'s account.
    const inherited = { ...APNS, model: { label: 'Opus 5.5', account: 'work', from: 'default' } }
    expect(headOf(inherited, PLACES.channels).where).toBe('Opus 5.5 · work · tade · in #releases')
    const own = { ...APNS, model: { label: 'Opus 5.5', account: null, from: 'default' } }
    expect(headOf(own, PLACES.channels).where).toBe('Opus 5.5 · tade · in #releases')
  })

  it('heads a channel with its model and the account it runs as, its own else every thread’s', () => {
    const work = { label: 'Opus 5.5', asked: null, account: 'work', from: 'default' }
    expect(channelModelOf(null, { model: work })).toBe('Opus 5.5 · work')
    expect(
      channelModelOf({ model: { ...work, label: 'Flash', account: null } }, { model: work }),
    ).toBe('Flash')
    expect(channelModelOf(null, null)).toBeNull()
  })

  it('divides a conversation by day: Today, Yesterday, then the date', () => {
    expect(dayOf(ago(5), NOW)).toBe('Today')
    expect(dayOf(ago(60 * 24), NOW)).toBe('Yesterday')
    expect(dayOf(ago(60 * 24 * 3), NOW)).toMatch(/^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}$/)
    expect(dayOf('never', NOW)).toBe('')
  })

  it('offers Link… into every channel it is not in, Open agent by its task, Stop by its running agent', () => {
    const channels = PLACES.channels
    const linked = { ...APNS, linkedInto: ['channel:general'] }
    expect(pressesOf(linked, channels)).toEqual({
      link: [channels[2]],
      open: 'tade/apns-push-sender',
      stop: false,
    })
    const agent = { id: 'here/k7', state: 'running', harness: 'durable', cwd: '~', since: null }
    expect(pressesOf(thread('topic:k7', { agent }), channels)).toMatchObject({
      open: null,
      stop: true,
    })
    expect(pressesOf(null, channels)).toEqual({ link: [], open: null, stop: false })
    expect(
      automationRows({ automations: [{ id: 'd', name: 'Digest', project: 'tade', posts: {} }] }),
    ).toEqual([{ key: 'd', name: 'Digest', project: 'tade' }])
    expect(automationRows(null)).toEqual([])
  })

  it('finds a card’s Inbox row by its item key, never another machine’s', () => {
    const mine = { kind: 'asked', waiting: { key: 'asked:q1' } }
    const there = { kind: 'there', waiting: { key: 'asked:q1' } }
    expect(cardRow({ waiting: 'asked:q1' }, [there, mine])).toBe(mine)
    expect(cardRow({ waiting: 'asked:q2' }, [mine])).toBeNull()
    // An agent's approval, on a page whose rows carry no Inbox fold: by its task and request.
    const asks = { kind: 'task', id: 'app/s', task: { approval: { id: '908' } } }
    expect(cardRow({ waiting: 'approval:app/s:908' }, [there, asks])).toBe(asks)
  })
})

describe('where it is asked and said', () => {
  it('is one GET at read, its read named by `of`, and the rest the read’s own query', () => {
    expect(routeFor('GET', '/api/threads')?.route).toMatchObject({ needs: 'read', mutates: false })
    expect(threadsPath('threads', { channel: 'channel:general', q: '' })).toBe(
      '/api/threads?of=threads&channel=channel%3Ageneral',
    )
    const asked = (path: string) => threadsWanted(new URL(path, 'http://here').searchParams)
    expect(asked(threadsPath('thread', { thread: 'topic:k7f2' }))).toEqual({
      name: 'thread',
      query: 'thread=topic%3Ak7f2',
    })
    expect(asked('/api/threads?of=work')).toBeNull()
    expect(asked('/api/threads?of=places&of=thread')).toBeNull()
  })

  it('takes words in a thread as a saying of their own, bounded, never trimmed into meaning', () => {
    const body = { was: 'thread', key: 'k'.repeat(16), rev: 1, thread: 'topic:k7f2', said: ' hi ' }
    const read = readThreadSay(body)
    expect(read.ok && read.saying.verb).toBe('thread')
    expect(read.ok && read.saying.said).toBe('said 4 characters in a thread')
    expect(readThreadSay({ ...body, said: '   ' }).ok).toBe(false)
    expect(readThreadSay({ ...body, thread: 'channel:general' }).ok).toBe(false)
    expect(readThreadSay({ ...body, extra: 1 }).ok).toBe(false)
  })

  it('keeps a channel and a thread in the address, and never a project', () => {
    const at = { ...HOME, view: 'threads', of: 'channel:releases', at: APNS.key }
    expect(placeOf(pathOf(at).slice(1))).toEqual(at)
    expect(pathOf({ ...at, project: 'tade' })).toBe(pathOf(at))
    expect(placeOf('?v=threads&j=tade')).toMatchObject({
      view: 'threads',
      of: '',
      at: '',
      project: null,
    })
  })
})

// ── the screen ────────────────────────────────────────────────────────────

const was = ['document', 'matchMedia'].map((name) => [name, Reflect.get(globalThis, name)] as const)
let doc: StillDocument
let wide = true
beforeEach(() => {
  doc = new StillDocument()
  wide = true
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  // Narrow where the page asks for widths; never a foldable's two screens.
  Reflect.set(globalThis, 'matchMedia', (query: string) => ({
    matches: query.includes('segments') ? false : !wide,
  }))
})
afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

const settled = async () => {
  for (let n = 0; n < 60; n += 1) await Promise.resolve()
}

function machine() {
  const asked: { method: string; path: string; body?: any }[] = []
  const announced: string[] = []
  let place = { ...HOME, view: 'threads' }
  const card = {
    kind: 'asked',
    key: '\u001fasked:q1',
    id: 'tade/apns-push-sender',
    task: null,
    waiting: {
      key: 'asked:q1',
      asked: 'q1',
      options: ['Generic unless push_details', 'Always name the task'],
      recommended: 0,
      says: { words: 'Keep the payload generic?' },
    },
  }
  const answers: Record<string, unknown> = {
    places: PLACES,
    'recent threads': { threads: [{ thread: APNS, at: ago(2), how: 'wrote' }], why: null },
    threads: {
      channel: 'channel:general',
      threads: [APNS, DIGEST],
      left: 2,
      automations: [],
      why: null,
    },
    thread: {
      thread: APNS,
      lines: [
        { seq: 1, at: ago(30), by: 'you', kind: 'said', says: 'Start an agent' },
        {
          seq: 4,
          at: ago(20),
          by: 'agent',
          kind: 'card',
          says: 'Keep the payload generic?',
          card: { waiting: 'asked:q1', rev: 'r' },
        },
      ],
      left: 0,
      agentWords: 'read',
      why: null,
    },
  }
  const shell = {
    node: doc.createElement('div'),
    title: doc.createElement('h2'),
    sub: doc.createElement('span'),
    acts: doc.createElement('div'),
    scroll: doc.createElement('div'),
  }
  shell.node.append(shell.scroll)
  const ctx = {
    ask: async (method: string, path: string, body?: unknown) => {
      asked.push({ method, path, body })
      if (path === '/api/act/thread')
        return answers.refuse === true
          ? { status: 409, body: { error: 'there', said: 'there is no channel there' } }
          : { status: 200, body: { did: true, rev: 'topic:fan01', said: 'started' } }
      if (path === '/api/ask/file') return { status: 200, body: { id: 'beef0000beef0000beef0000' } }
      if (method === 'POST') return { status: 200, body: { did: true, said: 'answered' } }
      if (path.startsWith('/api/thread/skills'))
        return { status: 200, body: { skills: answers.skills ?? [], commands: [], why: null } }
      const of = new URL(path, 'http://here').searchParams.get('of') ?? ''
      if (answers.unread === of) return { status: 503, body: { error: 'broke' } }
      return { status: 200, body: answers[of] }
    },
    sentence: () => 'no',
    session: () => ({ device: 'd1' }),
    revOf: () => 3,
    rows: (): Record<string, unknown>[] => [card],
    place: () => place,
    go: (next: typeof place) => {
      place = next
    },
    paint: () => {},
    announce: (said: string) => {
      announced.push(said)
    },
  }
  const screen = threadsScreen(ctx, shell)
  return {
    ctx,
    asked,
    announced,
    answers,
    shell,
    screen,
    at: (next: Partial<typeof place>) => {
      place = { ...HOME, view: 'threads', ...next }
      screen.update({ place, now: NOW, rows: [card] })
    },
    place: () => place,
  }
}

const texts = (nodes: StillElement[]) => nodes.map((one) => one.textContent)

describe('a thread’s bell, its typing row and what its agent knows (design §4.4, §7.3, §9.2)', () => {
  it('says the bell in words where it is not every reply, muted first, never an emoji', () => {
    expect(notifySaid({ notify: 'all', muted: false })).toBe('')
    expect(notifySaid({ notify: 'asks', muted: false })).toBe('notifies when it asks')
    expect(notifySaid({ notify: 'asks', muted: true })).toBe('muted')
    expect(notifySaid({ notify: 'none' })).toBe('muted')
    // An older Tade says no answer: every reply, as before.
    expect(notifySaid({ muted: false })).toBe('')
  })

  it('says the agent rows’ state word on the typing row, and thinking where none is said', () => {
    expect(typingOf({ state: 'working', doing: 'Running the tests' })).toBe('running the tests…')
    expect(typingOf({ state: 'working' })).toBe('thinking…')
  })

  it('says nothing where nobody is in a turn: between turns, stopped, gone, or no agent', () => {
    expect(typingOf({ state: 'open', doing: 'Idle' })).toBe('')
    expect(typingOf({ state: 'open' })).toBe('')
    expect(typingOf(null)).toBe('')
    // A Tade from before the fix calls every live agent `working`, and its word says otherwise.
    expect(typingOf({ state: 'working', doing: 'Idle' })).toBe('')
    const live = { state: 'running' }
    expect(
      headOf(thread('topic:a', { state: 'working', doing: 'Idle', agent: live }), []).state,
    ).toMatchObject({ said: 'idle' })
  })

  it('lists what it knows: its conversation, the notes it is told, its channel’s threads, its summary', () => {
    const knows = {
      conversation: { harness: 'durable', kept: true, told: true, turns: 41, since: null },
      notes: [
        { text: 'Answer briefly.', from: null },
        { text: 'Deploys are Fridays.', from: 'ipax' },
      ],
      notesLeft: 2,
      summaries: [{ thread: 'topic:wifi', title: 'wifi', summary: 'Router on channel 13.' }],
      summary: { says: 'Fan noise was Spotlight.', at: '2026-12-29T09:00:00Z' },
      fresh: null,
    }
    expect(knowsOf(knows)).toEqual([
      { head: 'Its conversation' },
      { row: 'Kept by durable · 41 turns · started fresh' },
      { head: 'Notes it is told' },
      { row: 'Answer briefly.' },
      { row: '(on ipax) Deploys are Fridays.' },
      { row: '+ 2 more' },
      { head: 'Its channel’s threads' },
      { row: 'wifi: Router on channel 13.' },
      { head: 'Its summary' },
      { row: 'Fan noise was Spotlight.' },
    ])
    // No agent yet, nothing told: the conversation alone, and nothing from an older Tade.
    const bare = {
      ...knows,
      conversation: null,
      notes: [],
      notesLeft: 0,
      summaries: [],
      summary: null,
    }
    expect(knowsOf(bare)).toEqual([{ head: 'Its conversation' }, { row: 'No agent yet' }])
    expect(knowsOf(undefined)).toEqual([])
  })
})

describe('the screen', () => {
  const settle = async (m: ReturnType<typeof machine>, next: Record<string, string>, n = 3) => {
    for (let i = 0; i < n; i += 1) {
      m.at(next)
      await settled()
    }
  }

  it('opens on #general’s page on a desk: the sidebar’s groups, every project’s threads, nothing read twice in a beat', async () => {
    const m = machine()
    await settle(m, {})
    const node = m.shell.node
    expect(doc.head.querySelector('link')?.getAttribute('href')).toBe('/assets/next/threads.css')
    // The channels alone, each with its count: no Recent, no Pinned, no project anywhere.
    const heads = texts(node.querySelectorAll('.th-group-hd'))
    expect(heads).toEqual(['#general2', '#releases3', '#quiet'])
    expect(node.querySelector('select')).toBeNull()
    expect(node.querySelector('.th-main')?.dataset.showing).toBe('page')
    // The page's rows, newest activity first, three lines each.
    expect(texts(node.querySelectorAll('.th-page .th-r1 b'))).toEqual([
      'apns-push-sender',
      'Weekday digest',
    ])
    expect(node.querySelector('.th-page .th-r2')?.textContent).toBe(
      'apns-push-sender:Keep the payload generic?',
    )
    expect(node.querySelector('.th-main .th-said')?.textContent).toBe(
      '2 earlier threads are not shown.',
    )
    const gets = m.asked.filter((one) => one.method === 'GET').map((one) => one.path)
    expect(gets[0]).toBe('/api/threads?of=places')
    expect(gets).not.toContain('/api/threads?of=recent+threads')
    expect(new Set(gets).size).toBe(gets.length)
    // The side lists no thread: a channel's threads are its page's.
    expect(node.querySelector('.th-group-rows a')).toBeNull()
  })

  it('keeps the sort out of the way: its icon alone while recent, its order said where not', async () => {
    const m = machine()
    await settle(m, {})
    const sort = m.shell.node.querySelector('.th-sort') as StillElement
    expect(sort.querySelector('.btn-words')?.textContent).toBe('')
    expect(sort.getAttribute('aria-label')).toBe('Sort threads · Recent activity')
  })

  it('opens on the channel list on a phone, then one level at a time as far as the address goes', async () => {
    wide = false
    const m = machine()
    await settle(m, {}, 2)
    const grid = m.shell.node.querySelector('.th-grid')
    expect(grid?.dataset.depth).toBe('rail')
    // One screen holds the channels alone: their threads are on each channel's page.
    expect(m.shell.node.querySelectorAll('.th-group-rows li').length).toBeLessThanOrEqual(2)
    // One head: Threads alone, never a count of channels or a word of projects; compose is in it.
    expect(m.shell.title.textContent).toBe('Threads')
    expect(m.shell.sub.textContent).toBe('')
    expect(m.shell.acts.querySelector('.th-new-thread')).not.toBeNull()
    expect(m.shell.node.querySelector('.th-add-channel')?.hidden).toBe(false)
    m.at({ of: 'channel:releases' })
    expect(grid?.dataset.depth).toBe('list')
    expect(m.shell.title.textContent).toBe('# releases')
    m.at({ of: 'channel:releases', at: APNS.key })
    expect(grid?.dataset.depth).toBe('thread')
  })

  it('opens New thread as an empty draft with its box focused, no form, writing nothing', async () => {
    const m = machine()
    await settle(m, { of: 'channel:releases' })
    const node = m.shell.node
    node.querySelector('.th-new-thread')?.dispatchEvent(new StillEvent('click'))
    expect(m.place()).toMatchObject({ of: 'channel:releases', at: 'new' })
    await settle(m, { of: 'channel:releases', at: 'new' }, 1)
    expect(node.querySelector('.th-main')?.dataset.showing).toBe('draft')
    expect(node.querySelector('.th-none b')?.textContent).toBe('What’s on your mind?')
    expect(node.querySelector('.th-box textarea')?.getAttribute('placeholder')).toBe(
      'Start a thread in # releases',
    )
    // The side lists channels, never the draft; and nothing is asked of the machine.
    expect(node.querySelector('.th-row.is-draft')).toBeNull()
    expect(node.querySelector('.th-make input[aria-label="Name"], .th-agent')).toBeNull()
    expect(m.asked.some((one) => one.method === 'POST')).toBe(false)
    // Left with nothing sent: gone, with nothing written.
    await settle(m, { of: 'channel:releases' }, 1)
    expect(node.querySelector('.th-row.is-draft')).toBeNull()
    expect(m.asked.some((one) => one.method === 'POST')).toBe(false)
  })

  it('starts the thread and its agent in one act on the first send, named from its words, and opens it in place', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: 'new' })
    const box = m.shell.node.querySelector('.th-box textarea') as StillElement
    box.value = 'find a cheaper flight to Sarajevo'
    box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))
    await settled()
    const started = m.asked.filter((one) => one.path === '/api/act/thread')
    expect(started).toHaveLength(1)
    expect(started[0]?.body).toMatchObject({
      change: 'start',
      channel: 'channel:general',
      title: '',
      text: 'find a cheaper flight to Sarajevo',
      agent: true,
      model: '',
    })
    expect(m.asked.some((one) => one.path === '/api/act/threadagent')).toBe(false)
    expect(m.place()).toMatchObject({ of: 'channel:general', at: 'topic:fan01' })
    expect(box.value).toBe('')
  })

  it('keeps the words and the draft where the start was refused, and says why', async () => {
    const m = machine()
    m.answers.refuse = true
    await settle(m, { of: 'channel:general', at: 'new' })
    const box = m.shell.node.querySelector('.th-box textarea') as StillElement
    box.value = 'hello'
    m.shell.node.querySelector('.th-box')?.dispatchEvent(new StillEvent('submit'))
    await settled()
    expect(m.place().at).toBe('new')
    expect(box.value).toBe('hello')
    expect(m.shell.node.querySelector('.th-box p[role="status"]')?.textContent).toBe('no')
  })

  describe('a thread’s messages (Kenan, 30 Dec)', () => {
    // An agent's answer with its markdown — the shape of Kenan's — and the person's line before it.
    const ANSWER = [
      'This thread runs inside your **control room**.',
      '',
      '- **Me:** the agent of this thread.',
      '- **The orchestrator:** the control room’s own coordinating agent.',
      '',
      'Everything on the database side I ran myself.',
    ].join('\n')
    const viewing = (lines: Record<string, unknown>[]) => {
      const m = machine()
      m.answers.thread = { thread: APNS, lines, left: 0, agentWords: 'read', why: null }
      return m
    }

    it('draws an agent’s answer as markdown blocks, apart from the person’s line', async () => {
      const m = viewing([
        { seq: 1, at: ago(3), by: 'you', kind: 'said', says: 'who runs this thread?' },
        { seq: 0, at: ago(2), by: 'agent', kind: 'said', says: ANSWER },
      ])
      await settle(m, { of: 'channel:general', at: APNS.key })
      const node = m.shell.node
      const items = [...(node.querySelector('.th-lines')?.children ?? [])].filter(
        (one) => !one.classList.contains('th-day'),
      )
      expect(items).toHaveLength(2)
      const answer = items[1]?.querySelector('.th-says')
      expect(answer?.classList.contains('ui-md')).toBe(true)
      expect(answer?.querySelectorAll('li')).toHaveLength(2)
      expect(answer?.querySelector('strong')?.textContent).toBe('control room')
      expect(answer?.textContent).not.toContain('**')
      // The person's own words are drawn as they typed them, never read as markdown.
      expect(items[0]?.querySelector('.th-says')?.classList.contains('ui-md')).toBe(false)
    })

    it('keeps every word of a long answer, folded behind Show more that opens all of it', async () => {
      const long = `${'A sentence of the answer. '.repeat(400)}His main account is 611159.`
      expect(isLong(long)).toBe(true)
      const m = viewing([{ seq: 0, at: ago(2), by: 'agent', kind: 'said', says: long }])
      await settle(m, { of: 'channel:general', at: APNS.key })
      const node = m.shell.node
      const body = node.querySelector('.th-lines .th-says')
      expect(body?.textContent).toContain('His main account is 611159.')
      expect(body?.textContent).not.toContain('…')
      expect(body?.classList.contains('is-folded')).toBe(true)
      const more = node.querySelector('.th-lines .th-more')
      expect(more?.textContent).toBe('Show more')
      more?.dispatchEvent(new StillEvent('click'))
      expect(body?.classList.contains('is-folded')).toBe(false)
      expect(more?.textContent).toBe('Show less')
      expect(isLong('a short reply')).toBe(false)
    })
  })

  it('draws a question once, as a card answered by the Inbox’s own press, with the way to the Inbox', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key }, 2)
    const node = m.shell.node
    expect(node.querySelectorAll('.th-card')).toHaveLength(1)
    const presses = node.querySelectorAll('.th-card button')
    expect(texts(presses)).toEqual(['Generic unless push_details ★', 'Always name the task'])
    expect(node.querySelector('.th-card a')?.getAttribute('href')).toBe('/?i=asked:q1')
    presses[0]?.dispatchEvent(new StillEvent('click'))
    await settled()
    const posted = m.asked.filter((one) => one.path !== '/api/act/thread' && one.method === 'POST')
    expect(posted[0]).toMatchObject({ path: '/api/act/question', body: { id: 'q1', picked: 0 } })
  })

  it('says a thread seen once its newest line is shown, its head one quiet line, and pins it from ⋯', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key })
    const acts = () => m.asked.filter((one) => one.path === '/api/act/thread')
    expect(acts().map((one) => [one.body.change, one.body.thread, one.body.was])).toEqual([
      ['seen', APNS.key, APNS.rev],
    ])
    const node = m.shell.node
    // One quiet line under its name: the agent rows' own mark, its word, then where it is — one
    // node in a row, never a column of chips beside it (Amir, 30 Dec: drawn a letter a line).
    const meta = node.querySelector('.th-main .th-head .th-meta') as StillElement
    expect(meta.querySelector('.mk')?.className).toBe('mk mk-need')
    expect(meta.querySelector('.th-st')?.textContent).toBe('asks you')
    expect(meta.querySelector('.mk')?.getAttribute('aria-hidden')).toBe('true')
    expect(meta.getAttribute('title')).toBe('asks you · tade · in #releases')
    expect(node.querySelector('.th-chips, .th-chip')).toBeNull()
    // No emoji anywhere in the head: its presses are ■ Stop and ⋯, away's own line icons.
    const head = node.querySelector('.th-main .th-head') as StillElement
    expect(head.textContent).not.toMatch(/\p{Extended_Pictographic}|☆|★/u)
    const more = head.querySelector('.th-acts button[aria-label="More for this thread"]')
    expect(more?.querySelector('.ic-more')).not.toBeNull()
    // ⋯ holds pin, the bell and another channel, as an agent's head holds the rest of its acts.
    doc.head.append(doc.createElement('link'))
    ;(doc.head.lastChild as StillElement).className = 'agent-pane-sheet'
    // A menu opens only from a press on the page.
    doc.body.append(node)
    more?.dispatchEvent(new StillEvent('click'))
    await vi.waitUntil(() => doc.querySelector('.agent-actions[open] .action-row') !== null)
    const rows = [...doc.querySelectorAll('.agent-actions[open] .action-label')].map(
      (one) => one.textContent,
    )
    expect(rows).toEqual(
      expect.arrayContaining([
        'Pin',
        'Answers here: Tade',
        'Notify: All replies',
        'Notify: Off',
        'Also in #general',
      ]),
    )
    ;[...doc.querySelectorAll('.agent-actions[open] .action-row')]
      .find((one) => one.textContent.includes('Pin'))
      ?.dispatchEvent(new StillEvent('click'))
    await settled()
    expect(acts().map((one) => one.body.change)).toEqual(['seen', 'pin'])
  })

  it('draws the typing row while its agent is in a turn, and takes it off when the turn ends', async () => {
    const m = machine()
    const given = m.answers.thread as { thread: Thread }
    const say = async (over: Partial<Thread>) => {
      m.answers.thread = { ...given, thread: { ...given.thread, waiting: 0, ...over } }
      const again = machine()
      again.answers.thread = m.answers.thread
      await settle(again, { of: 'channel:releases', at: 'task:tade/apns-push-sender' })
      return again.shell.node.querySelector('.th-lines') as StillElement
    }
    const on = await say({ state: 'working', doing: 'Running the tests' })
    expect(on.classList.contains('is-typing')).toBe(true)
    expect(on.dataset.doing).toBe('◆ running the tests…')
    const off = await say({ state: 'open', doing: 'Idle' })
    expect(off.classList.contains('is-typing')).toBe(false)
    expect(off.dataset.doing).toBe('')
  })

  it('says Reply in the box, and what it can be asked for only while it is focused', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key })
    const box = m.shell.node.querySelector('.th-box textarea') as StillElement
    expect(box.getAttribute('placeholder')).toBe('Reply')
    box.focus()
    await settle(m, { of: 'channel:general', at: APNS.key }, 1)
    expect(box.getAttribute('placeholder')).toBe('Reply · @tade asks Tade · / commands')
  })

  it('says why a channel is empty, and how a thread starts there', async () => {
    const m = machine()
    m.answers.threads = {
      channel: 'channel:quiet',
      threads: [],
      left: 0,
      automations: [],
      why: null,
    }
    await settle(m, { of: 'channel:quiet' })
    const none = m.shell.node.querySelector('.th-none')
    expect(none?.hidden).toBe(false)
    expect(none?.querySelector('b')?.textContent).toBe('No threads in #quiet yet')
  })

  it('makes a channel from the sidebar’s head, by its name alone', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general' })
    const node = m.shell.node
    node
      .querySelector('.th-side-hd button[aria-label="New channel"]')
      ?.dispatchEvent(new StillEvent('click'))
    const box = node.querySelector('.th-make') as StillElement
    expect(box.hidden).toBe(false)
    ;(box.querySelector('input') as StillElement).value = '#ops'
    box.dispatchEvent(new StillEvent('submit'))
    await settled()
    const made = m.asked.find((one) => one.path === '/api/act/channel')
    expect(made?.body).toMatchObject({ change: 'make', channel: '', name: 'ops', was: 'new' })
  })

  it('stops a topic’s own agent, and offers no Open agent or Stop where there is nothing to stop', async () => {
    const m = machine()
    const topic = thread('topic:fan01', {
      agent: { id: 'here/fan01', state: 'running', harness: 'durable', cwd: '~', since: null },
    })
    m.answers.thread = { thread: topic, lines: [], left: 0, agentWords: 'read', why: null }
    await settle(m, { of: 'channel:general', at: topic.key })
    const acts = m.shell.node.querySelector('.th-acts')
    // ■ Stop, as an agent's head draws it: its icon and its word in one face.
    const stop = acts?.querySelector('button.th-stop') as StillElement
    expect(stop.hidden).toBe(false)
    expect(stop.querySelector('.th-stop-face .ic-stop')).not.toBeNull()
    expect(stop.textContent).toBe('Stop')
    stop?.dispatchEvent(new StillEvent('click'))
    stop?.dispatchEvent(new StillEvent('click'))
    await settled()
    const stopped = m.asked.find((one) => one.path === '/api/act/threadagent')
    expect(stopped?.body).toMatchObject({ change: 'stop', thread: 'topic:fan01', was: 'r1' })
  })

  it('lists a channel’s Automations on its page, each leading to its project’s', async () => {
    const m = machine()
    m.answers.threads = {
      channel: 'channel:general',
      threads: [APNS],
      left: 0,
      automations: [{ id: 'digest', name: 'Weekday digest', project: 'vrolta', posts: {} }],
      why: null,
    }
    await settle(m, { of: 'channel:general' })
    const auto = m.shell.node.querySelector('.th-autos a')
    expect(auto?.textContent).toBe('Weekday digestvrolta')
    expect(auto?.getAttribute('href')).toBe('/?v=agents&j=vrolta&s=automations')
  })

  it('folds the thread sidebar with ⌘. and keeps it so on this device', async () => {
    const store = new Map<string, string>()
    Reflect.set(globalThis, 'localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    })
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key })
    m.screen.fold()
    m.at({ of: 'channel:general', at: APNS.key })
    expect(m.shell.node.querySelector('.th-grid')?.dataset.side).toBe('folded')
    expect(JSON.parse(store.get('tade.next.threads') ?? '{}').side).toBe(true)
    Reflect.deleteProperty(globalThis, 'localStorage')
  })

  it('reads a thread beside its channel, opens it to the full width and back, and closes it', async () => {
    const store = new Map<string, string>()
    Reflect.set(globalThis, 'localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    })
    const m = machine()
    const at = { of: 'channel:general', at: APNS.key }
    await settle(m, at)
    const node = m.shell.node
    const channel = node.querySelector('.th-channel')
    expect(channel?.hidden).toBe(false)
    // The channel's own threads, the open one lit, under its own head; the thread's words beside it.
    expect(channel?.querySelector('h3')?.textContent).toBe('# general')
    expect(channel?.querySelectorAll('.th-rows li').length).toBeGreaterThan(1)
    expect(channel?.querySelector('.th-row.on b')?.textContent).toBe(APNS.title)
    expect(node.querySelector('.th-main .th-lines')?.hidden).toBe(false)
    expect(node.querySelector('.th-main .th-box')?.hidden).toBe(false)
    const widen = node.querySelector('.th-widen')
    expect(widen?.getAttribute('aria-label')).toBe('Open to the full width')
    widen?.click()
    m.at(at)
    expect(channel?.hidden).toBe(true)
    expect(widen?.getAttribute('aria-label')).toBe('Back beside the channel')
    expect(JSON.parse(store.get('tade.next.threads') ?? '{}').wide).toBe(true)
    widen?.click()
    m.at(at)
    expect(channel?.hidden).toBe(false)
    node.querySelector('.th-shut')?.click()
    expect(m.place()).toMatchObject({ of: 'channel:general', at: '' })
    m.at(m.place())
    // Closed, the page is the main column's again: one list, never two.
    expect(channel?.hidden).toBe(true)
    expect(node.querySelectorAll('.th-page')).toHaveLength(1)
    expect(node.querySelector('.th-main .th-page')?.hidden).toBe(false)
    Reflect.deleteProperty(globalThis, 'localStorage')
  })

  it('gives a thread the screen on a phone, with no channel beside it and nothing to widen', async () => {
    wide = false
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key })
    const node = m.shell.node
    expect(node.querySelector('.th-channel')?.hidden).toBe(true)
    expect(node.querySelector('.th-widen')?.hidden).toBe(true)
    expect(node.querySelector('.th-shut')?.hidden).toBe(true)
  })

  it('folds the middle of a long thread behind one press, and folds it again', async () => {
    const m = machine()
    const said = (n: number) => ({
      seq: n,
      at: ago(400 - n * 10),
      by: n % 2 ? 'agent' : 'you',
      kind: 'said',
      says: `message ${n}`,
    })
    const lines = Array.from({ length: 20 }, (_, n) => said(n))
    const quiet = { ...APNS, unread: 0 }
    m.answers.thread = { thread: quiet, lines, left: 0, agentWords: 'read', why: null }
    const at = { of: 'channel:general', at: APNS.key }
    await settle(m, at)
    const shown = () => texts(m.shell.node.querySelectorAll('.th-lines .th-says'))
    const fold = () => m.shell.node.querySelector('.th-fold')
    expect(shown()).toEqual(['message 0', ...[15, 16, 17, 18, 19].map((n) => `message ${n}`)])
    expect(fold()?.textContent).toBe('Show 14 more messages')
    fold()?.click()
    m.at(at)
    expect(shown()).toHaveLength(20)
    expect(fold()?.textContent).toBe('Fold 14 messages')
    // What is said next is drawn under it, and the fold stays where it was.
    m.answers.thread = { thread: quiet, lines: [...lines, said(20)], left: 0, why: null }
    fold()?.click()
    m.at(at)
    expect(shown()).toHaveLength(6)
  })

  it('never folds away what is unread or a question still open', () => {
    const all = Array.from({ length: 20 }, (_, n) => ({ at: ago(400 - n * 10), n }))
    const open = (over: number) => all.map((one) => (one.n === over ? { ...one, card: {} } : one))
    expect(foldBefore(all, -1, () => true)).toBe(all[15]?.at)
    expect(foldBefore(all, 9, () => true)).toBe(all[9]?.at)
    expect(foldBefore(open(6), 9, () => true)).toBe(all[6]?.at)
    expect(foldBefore(open(6), 9, () => false)).toBe(all[9]?.at)
    // Nothing worth folding: a short thread, or one with all of it unread.
    expect(foldBefore(all.slice(0, 12), -1, () => true)).toBeNull()
    expect(foldBefore(all, 1, () => true)).toBeNull()
  })

  it('says a reply where it is typed, once', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key }, 1)
    const box = m.shell.node.querySelector('.th-box textarea') as StillElement
    box.value = 'Generic'
    box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))
    await settled()
    const said = m.asked.find((one) => one.path === '/api/ask/thread')
    expect(said?.body).toMatchObject({ thread: APNS.key, said: 'Generic', was: 'thread', rev: 3 })
    expect(box.value).toBe('')
  })

  it('says a reply with a picked file, the file handed over first and named by its id', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key }, 1)
    const form = m.shell.node.querySelector('.th-box') as StillElement
    expect(form.querySelector('.th-field .talk-clip')).not.toBeNull()
    const reader = Reflect.get(globalThis, 'FileReader')
    Reflect.set(
      globalThis,
      'FileReader',
      class {
        result = `data:text/plain;base64,${Buffer.from('log').toString('base64')}`
        onload: (() => void) | null = null
        readAsDataURL() {
          queueMicrotask(() => this.onload?.())
        }
      },
    )
    try {
      ;(form.querySelector('.th-field .talk-clip') as StillElement).dispatchEvent(
        new StillEvent('click'),
      )
      await vi.waitUntil(() => form.querySelector('input[type=file]') !== null)
      const picker = form.querySelector('input[type=file]') as StillElement
      Object.defineProperty(picker, 'files', {
        value: [{ name: 'build.log', type: 'text/plain', size: 3 }],
      })
      picker.dispatchEvent(new StillEvent('change'))
      await settled()
      const box = form.querySelector('textarea') as StillElement
      box.value = 'Why did this fail?'
      box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))
      await settled()
    } finally {
      Reflect.set(globalThis, 'FileReader', reader)
    }
    const asks = m.asked.filter((one) => one.path.startsWith('/api/ask/')).map((one) => one.path)
    expect(asks).toEqual(['/api/ask/file', '/api/ask/thread'])
    const said = m.asked.find((one) => one.path === '/api/ask/thread')
    expect(said?.body).toMatchObject({
      thread: APNS.key,
      said: 'Why did this fail?',
      files: ['beef0000beef0000beef0000'],
    })
    expect(form.querySelector('.box-files')?.hidden).toBe(true)
  })

  it('lists on a slash what whoever the thread’s lines go to can be asked for, and Enter chooses', async () => {
    const sheet = doc.createElement('link')
    sheet.className = 'trigger-sheet'
    doc.head.append(sheet)
    const m = machine()
    m.answers.skills = [
      { word: 'deploy', name: 'deploy', about: 'Ships it.', from: 'tade', off: null },
    ]
    await settle(m, { of: 'channel:general', at: APNS.key }, 1)
    const main = m.shell.node.querySelector('.th-main') as StillElement
    const box = main.querySelector('.th-box textarea') as StillElement
    box.value = '/de'
    box.dispatchEvent(Object.assign(new StillEvent('input'), { inputType: 'insertText' }))
    await vi.waitUntil(() => main.querySelector('.trigger-row') !== null, { timeout: 10_000 })
    const read = m.asked.find((one) => one.path.startsWith('/api/thread/skills'))
    expect(read?.path).toBe(`/api/thread/skills?thread=${encodeURIComponent(APNS.key)}`)
    box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))
    expect(box.value).toBe('/deploy ')
    expect(m.asked.some((one) => one.path === '/api/ask/thread')).toBe(false)
  })
})

// Several orchestrators: each channel is one's own (`PlacesOut.owners`), so the list is kept by
// whose it is, a new channel says whose, and an open thread says who answers there.
describe('whose a channel is', () => {
  const OWNED = {
    channels: [
      place('general', { owner: '@tade' }),
      place('northwind', { owner: 'northwind', rev: 'nw1' }),
      place('harbor', { owner: 'harbor' }),
    ],
    archived: [],
    pinned: [],
    accounts: ['personal', 'nw-team'],
    why: null,
    owners: [
      { id: '@tade', name: 'Tade', accounts: ['personal'] },
      { id: 'northwind', name: 'Northwind', accounts: ['nw-team'] },
      { id: 'bluefin', name: 'Bluefin', accounts: [] },
      { id: 'harbor', name: 'Harbor', gone: true, accounts: [] },
    ],
  }
  const LIVE = thread('topic:live', { home: 'channel:northwind', owner: 'northwind' })
  const settle = async (m: ReturnType<typeof machine>, next: Record<string, string>) => {
    for (let i = 0; i < 3; i += 1) {
      m.at(next)
      await settled()
    }
  }
  const owned = () => {
    const m = machine()
    m.answers.places = OWNED
    m.answers.threads = {
      channel: 'channel:northwind',
      threads: [LIVE],
      left: 0,
      automations: [],
      why: null,
    }
    m.answers['recent threads'] = {
      threads: [{ thread: LIVE, at: ago(2), how: 'wrote' }],
      why: null,
    }
    m.answers.thread = {
      thread: LIVE,
      lines: [
        { seq: 1, at: ago(3), by: 'you', kind: 'said', says: 'where do you live' },
        {
          seq: 2,
          at: ago(2),
          by: 'orchestrator',
          owner: 'northwind',
          kind: 'said',
          says: 'With Northwind.',
        },
      ],
      left: 0,
      agentWords: 'none',
      why: null,
    }
    return m
  }
  const picked = (node: StillElement) =>
    [...node.querySelectorAll('.th-owners button')]
      .filter((one) => one.getAttribute('aria-checked') === 'true')
      .map((one) => one.textContent)

  it('is nothing at all with one orchestrator', () => {
    expect(ownersOf(PLACES)).toBeNull()
    expect(answersIn(LIVE, OWNED.channels[1], null)).toBeNull()
    const rail = railOf(PLACES)
    expect(
      sectionsOf(rail, null, () => null, { one: false, now: NOW, owners: ownersOf(PLACES) }),
    ).toEqual(sectionsOf(rail, null, () => null, { one: false, now: NOW }))
  })

  it('lists each orchestrator over the channels that are its, one with none too, one gone only over its own', () => {
    const keys = (places: typeof OWNED) =>
      sectionsOf(railOf(places), null, () => null, {
        one: false,
        now: NOW,
        owners: ownersOf(places),
      }).map((one) => one.key)
    expect(keys(OWNED)).toEqual([
      'owner:@tade',
      'channel:general',
      'owner:northwind',
      'channel:northwind',
      'owner:bluefin',
      'owner:harbor',
      'channel:harbor',
    ])
    expect(keys({ ...OWNED, channels: OWNED.channels.slice(0, 2) })).not.toContain('owner:harbor')
  })

  it('reads an owner out of a name, never a gone one', () => {
    const owners = ownersOf(OWNED)
    if (owners === null) throw new Error('there are several')
    expect(ownerNamed(owners, '#Northwind')).toBe('northwind')
    expect(ownerNamed(owners, 'northwind-refunds')).toBe('northwind')
    expect(ownerNamed(owners, 'northwinds')).toBe('@tade')
    expect(ownerNamed(owners, 'harbor')).toBe('@tade')
    expect(ownerNamed(owners, '')).toBe('@tade')
  })

  it('says who answers: the company, its own agent where there is one, nobody where it is gone', () => {
    const owners = ownersOf(OWNED)
    expect(answersIn(LIVE, OWNED.channels[1], owners)).toMatchObject({
      owner: { id: 'northwind', letter: 'N' },
      said: 'Northwind › # northwind',
      box: 'Message Northwind',
      hint: '/ commands',
    })
    expect(answersIn({ ...LIVE, agent: { id: 'here/live' } }, null, owners)).toMatchObject({
      box: 'Message its agent',
      hint: '@tade asks Northwind · / commands',
    })
    expect(answersIn(null, OWNED.channels[2], owners)?.box).toContain('Nobody answers here')
  })

  it('names the company on what its orchestrator said, and marks the open thread with it', async () => {
    const m = owned()
    await settle(m, { of: 'channel:northwind', at: LIVE.key })
    const node = m.shell.node
    const said = messagesOf(m.answers.thread as Record<string, unknown>, ownersOf(OWNED)).at(-1)
    expect(said).toMatchObject({ author: 'Northwind', owner: { id: 'northwind' } })
    expect(node.querySelector('.th-owner .btn-words')?.textContent).toBe('Northwind › # northwind')
    expect(node.querySelector('.th-box textarea')?.getAttribute('placeholder')).toBe(
      'Message Northwind',
    )
  })

  it('makes a channel for the company its name says, until another is pressed', async () => {
    const m = owned()
    await settle(m, { of: 'channel:general' })
    const node = m.shell.node
    node
      .querySelector('.th-side-hd button[aria-label="New channel"]')
      ?.dispatchEvent(new StillEvent('click'))
    const form = node.querySelector('.th-make') as StillElement
    expect(picked(form)).toEqual(['TTade'])
    const name = form.querySelector('input') as StillElement
    name.value = 'northwind-refunds'
    name.dispatchEvent(new StillEvent('input'))
    expect(picked(form)).toEqual(['NNorthwind'])
    const bluefin = [...form.querySelectorAll('.th-owners button')].find((one) =>
      one.textContent.includes('Bluefin'),
    )
    bluefin?.dispatchEvent(new StillEvent('click'))
    name.value = 'northwind-refund'
    name.dispatchEvent(new StillEvent('input'))
    expect(picked(form)).toEqual(['BBluefin'])
    form.dispatchEvent(new StillEvent('submit'))
    await settled()
    expect(m.asked.find((one) => one.path === '/api/act/channel')?.body).toMatchObject({
      change: 'make',
      name: 'northwind-refund',
      owner: 'bluefin',
    })
  })

  it('opens the form for a company from its own +', async () => {
    const m = owned()
    await settle(m, { of: 'channel:general' })
    m.shell.node
      .querySelector('button[aria-label="New channel for Bluefin"]')
      ?.dispatchEvent(new StillEvent('click'))
    expect(picked(m.shell.node.querySelector('.th-make') as StillElement)).toEqual(['BBluefin'])
  })
})
