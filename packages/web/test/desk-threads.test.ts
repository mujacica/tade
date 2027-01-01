import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { readThreadSay } from '../src/asked.ts'
import { rootOf, rootsOf } from '../src/assets/next/channel-stream.js'
import { threadsFound } from '../src/assets/next/find.js'
import { HOME, pathOf, placeOf } from '../src/assets/next/place.js'
import {
  ageSaid,
  answeringIn,
  answersIn,
  asksOf,
  authorOf,
  automationRows,
  cardRow,
  chipOf,
  dayOf,
  factsOf,
  firstNew,
  headOf,
  jobOf,
  knowsOf,
  mentionsIn,
  messagesOf,
  namedIn,
  newRoot,
  notifySaid,
  ownerNamed,
  ownersOf,
  pinnedFirst,
  pressesOf,
  quotedAfter,
  railOf,
  repliesOf,
  repliesSaid,
  sectionsOf,
  smallCount,
  sortedBy,
  spanned,
  tagOf,
  threadsKept,
  threadsPath,
  typingOf,
  wentOf,
  whenSaid,
  whoOf,
} from '../src/assets/next/threads.js'
import { boxOf, cutAt, endOf, faceOf, faceTone } from '../src/assets/next/threads-parts.js'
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

describe('the channels', () => {
  it('are listed with #general first, counting the threads followed, bold where anything is new', () => {
    const rail = railOf({
      ...PLACES,
      channels: [
        place('releases', { unread: 3, unreadFollowed: 0 }),
        place('general', { unread: 2 }),
        place('quiet', { unread: 9, muted: true }),
      ],
    })
    expect(rail.channels.map((one) => [one.name, one.n, one.loud])).toEqual([
      ['general', 2, true],
      ['releases', 0, true],
      ['quiet', 0, false],
    ])
    // Never a nought drawn, and never past 99.
    expect(smallCount(0)).toBe('')
    expect(smallCount(5521)).toBe('99')
    expect(railOf(null)).toEqual({ channels: [] })
  })
})

describe('a channel’s message', () => {
  const root = (over: Partial<Thread> = {}): Thread => ({
    thread: 'topic:login',
    title: 'Safari login',
    by: 'you',
    who: 'You',
    at: ago(20),
    says: 'login fails',
    with: { who: 'orchestrator', name: 'Tade' },
    faces: [
      { id: '@tade', name: 'Tade' },
      { id: 'tade/login', name: 'login' },
    ],
    replies: 5,
    replied: ago(2),
    state: { is: 'working', who: 'login' },
    unread: true,
    muted: false,
    pinned: false,
    ...over,
  })

  it('says who, its words and what hangs under it: who answered, how many, when, what happens there', () => {
    const one = rootOf(root(), NOW)
    expect(one).toMatchObject({
      author: 'You',
      by: 'you',
      markdown: false,
      replies: '5 replies',
      // What happens there now stands where the time of the last one would.
      last: '',
      loud: true,
      state: { said: 'login is working', tone: 'work', group: 'work' },
    })
    expect(one.faces.map((face: Thread) => [face.author, face.by])).toEqual([
      ['Tade', 'orchestrator'],
      ['login', 'agent'],
    ])
    expect(rootOf(root({ state: null }), NOW).last).toBe(whenSaid(ago(2), NOW))
    // Nothing under it is nothing said, never a nought; one is one.
    const bare = rootOf(root({ replies: 0, replied: null, state: null, faces: [] }), NOW)
    expect([bare.replies, bare.last, bare.state]).toEqual(['', '', null])
    expect(rootOf(root({ replies: 1 }), NOW).replies).toBe('1 reply')
    expect(rootOf(root({ replies: null }), NOW).replies).toBe('')
    expect(rootOf(root({ muted: true }), NOW).loud).toBe(false)
    const says = (is: string) => rootOf(root({ state: { is, who: 'Tade' } }), NOW).state.said
    expect(['asks', 'failed', 'thinking'].map(says)).toEqual([
      'Needs you',
      'Tade could not answer',
      'Tade is thinking…',
    ])
  })

  it('faces each author on their own colour, the same name the same one, Tade on its mark and you on yours', () => {
    const klass = (by: string, author: string) => String(faceOf({ by, author }).className)
    expect(klass('agent', 'login-safari')).toMatch(/^th-av is-agent tone-[0-7]$/)
    expect(klass('agent', 'login-safari')).toBe(klass('agent', 'login-safari'))
    const tones = new Set(
      ['ci-cache', 'login-safari', 'fan', 'weekly-notes', 'Northwind'].map(faceTone),
    )
    expect(tones.size).toBeGreaterThan(2)
    expect(klass('orchestrator', 'Tade')).toBe('th-av is-orchestrator')
    expect(klass('you', 'You')).toBe('th-av is-you')
  })

  it('is one list out of its pages, oldest first, a thread two pages have said once by the newer', () => {
    const page = (...keys: string[]) => ({
      roots: keys.map((key) => ({ thread: key, from: keys.join() })),
    })
    const all = rootsOf([page('c', 'd'), page('a', 'b', 'c'), null])
    expect(all.map((one) => one.thread)).toEqual(['a', 'b', 'c', 'd'])
    expect(all[2]?.from).toBe('c,d')
  })
})

describe('who a box’s words go to', () => {
  const known = {
    left: 0,
    who: [
      { id: '@tade', kind: 'orchestrator', says: 'tade', name: 'Tade', why: null },
      { id: 'tade/ci-cache', kind: 'agent', says: 'ci-cache', name: 'ci-cache', why: null },
      { id: 'tade/old', kind: 'agent', says: 'old', name: 'old', why: 'it is gone' },
    ],
  }
  const none = { to: [], names: [], unread: [], trouble: '', stops: false }

  it('is whoever they name, each once, never in code or an address; and none where they name nobody', () => {
    expect(mentionsIn('ask @ci-cache. or `@tade`, me@tade.sh').map((one) => one.name)).toEqual([
      'ci-cache',
    ])
    expect(namedIn('@ci-cache and @Tade, @ci-cache?', known)).toEqual({
      ...none,
      to: ['tade/ci-cache', '@tade'],
      names: ['ci-cache', 'Tade'],
    })
    expect(namedIn('now, @orch?', known).to).toEqual(['@tade'])
    for (const said of ['@tade', '@Tade', '@TADE', '@ORCH', '@orch and @tade'])
      expect(namedIn(`${said} now?`, known).to, said).toEqual(['@tade'])
    expect(namedIn('hello, me@tade.sh and `@tade`', known)).toEqual(none)
  })

  it('is the channel’s own orchestrator for @tade, whatever it or an agent is called', () => {
    const theirs = {
      left: 0,
      who: [
        { id: 'search/tade', kind: 'agent', says: 'tade', name: 'tade', why: null },
        { id: 'northwind', kind: 'orchestrator', says: 'northwind', name: 'Northwind', why: null },
      ],
    }
    expect(namedIn('@tade now?', theirs).to).toEqual(['northwind'])
    expect(namedIn('@orch now?', theirs).to).toEqual(['northwind'])
    expect(namedIn('@search/tade now?', theirs).to).toEqual(['search/tade'])
    expect(namedIn('@kenan now?', theirs, [], 'Northwind').trouble).toContain('to ask Northwind')
  })

  it('is never somebody whose @ was pasted, wherever it moves to', () => {
    const quoted = quotedAfter([], 'see ', 'see @tade stop', true)
    expect(namedIn('see @tade stop', known, quoted)).toEqual(none)
    const moved = quotedAfter(quoted, 'see @tade stop', '@ci-cache see @tade stop', false)
    expect(namedIn('@ci-cache see @tade stop', known, moved).to).toEqual(['tade/ci-cache'])
  })

  it('is the orchestrator and an agent both, where the words that begin with one were pasted', () => {
    const pasted = '@tade I think it is related to '
    const text = `${pasted}@ci-cache`
    const quoted = quotedAfter(quotedAfter([], '', pasted, true), pasted, text, false)
    expect(namedIn(text, known, quoted)).toEqual({
      ...none,
      to: ['@tade', 'tade/ci-cache'],
      names: ['Tade', 'ci-cache'],
    })
    // Read first, as a typed name is: who it is for is not guessed.
    expect(namedIn(pasted, null, [0]).unread).toEqual(['tade'])
    expect(namedIn('@ci-cache @tade do it', known, [10]).to).toEqual(['tade/ci-cache'])
    // Nobody who can be asked: words, which the orchestrator is asked as any.
    expect(namedIn('@kenan wrote this', known, [0])).toEqual(none)
    expect(namedIn('@old wrote this', known, [0])).toEqual(none)
  })

  it('says a pasted name further in is not asked, rather than leaving it out in silence', () => {
    expect(namedIn('@tade see @ci-cache', known, [0, 10])).toEqual({
      ...none,
      to: ['@tade'],
      names: ['Tade'],
      trouble: '@ci-cache was pasted, so it is not asked. Type its @ again to ask it.',
    })
  })

  it('says a name that is nobody here, and stops words that begin with one or name one who may not answer', () => {
    expect(namedIn('ask @kenan', known)).toEqual({ ...none, trouble: '@kenan is nobody here' })
    expect(namedIn('@kenan?', known)).toMatchObject({
      to: [],
      stops: true,
      trouble: '@kenan is nobody here to ask. Take the @ off to ask Tade.',
    })
    expect(namedIn('look, @old', known)).toMatchObject({
      stops: true,
      trouble: 'old cannot be asked here: it is gone',
    })
  })

  it('says who it cannot know yet, before the list is read or where it was cut short', () => {
    expect(namedIn('@kenan?', { ...known, left: 3 })).toEqual({ ...none, unread: ['kenan'] })
    expect(namedIn('@tade?', null)).toEqual({ ...none, unread: ['tade'] })
    const asked = { ...known, left: 3, asked: ['kenan'] }
    expect(namedIn('@kenan?', asked).stops).toBe(true)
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
    expect(facts.meta[0]).toMatchObject({ tone: 'work', group: 'work' })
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

  it('lays the side out as Slack’s: the channels alone, on a phone each with the newest thing said in it', () => {
    const said = { at: ago(4), by: 'orchestrator', who: 'Tade', says: 'keep the\nold cookie' }
    const rail = railOf({
      ...PLACES,
      channels: [place('releases'), place('general', { newest: said })],
    })
    const phone = sectionsOf(rail, { one: true, now: NOW })
    expect(phone.map((one) => [one.key, one.under ?? '', one.age ?? ''])).toEqual([
      ['channels', '', ''],
      ['channel:general', 'Tade: keep the old cookie', '4m'],
      ['channel:releases', '', ''],
    ])
    // A desk is the same rows, without the heading and the line under each.
    const desk = sectionsOf(rail, { one: false, now: NOW })
    expect(desk.map((one) => one.key)).toEqual(['channel:general', 'channel:releases'])
    expect(desk.every((one) => !one.under && !one.age)).toBe(true)
  })

  it('lists a channel’s pinned threads first, as Slack keeps them, the rest in the order asked', () => {
    const list = [at(1), at(2, { pinned: true }), at(3)]
    expect(pinnedFirst(list).map((one) => one.key)).toEqual(['topic:t2', 'topic:t1', 'topic:t3'])
  })

  it('keeps how each channel is read and the sidebar put away, under one key', () => {
    const store = new Map<string, string>()
    Reflect.set(globalThis, 'localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    })
    expect(threadsKept()).toEqual({ sort: {}, side: false })
    store.set(
      'tade.next.threads',
      '{"sort":{"channel:general":"name"},"folded":["recent"],"side":true}',
    )
    expect(threadsKept()).toEqual({
      sort: { 'channel:general': 'name' },
      side: true,
    })
    store.set('tade.next.threads', 'not json')
    expect(threadsKept()).toEqual({ sort: {}, side: false })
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

  it('is who, when and the words, one author’s run of lines one message', () => {
    const messages = messagesOf(view)
    expect(messages.map((one) => [one.author, one.words.length])).toEqual([
      // The first is what the thread is about: what its author said next is its first reply.
      ['You', 1],
      ['You', 1],
      ['Tade', 1],
      ['apns-push-sender', 1],
      ['You', 1],
    ])
    expect(messages.filter((one) => one.card !== undefined)).toHaveLength(1)
    expect(messages[0]?.clock).toMatch(/^\d\d:\d\d$/)
    expect(messagesOf(null)).toEqual([])
  })

  it('names an agent by its task, and anybody as the machine does where it says', () => {
    const topic = thread('topic:fan', { agent: { id: 'here/fan', state: 'running' } })
    expect(authorOf({ by: 'agent' }, topic)).toBe('fan')
    // A topic's own agent, before the read says it has one: by its id off the key, never `agent`.
    expect(authorOf({ by: 'agent' }, thread('topic:x'))).toBe('x')
    expect(authorOf({ by: 'agent' }, thread('task:tade/fix', { task: 'tade/fix' }))).toBe('fix')
    expect(authorOf({ by: 'agent', who: 'weekly-notes' }, topic)).toBe('weekly-notes')
  })

  it('draws work made in it as one card, however often it is said, and nobody’s message', () => {
    const job = { task: 'tade/login', title: 'Safari login cookie', state: 'working', at: ago(20) }
    const line = { by: 'tade', kind: 'notice', says: 'made here', job: 'tade/login' }
    const view_ = {
      thread: APNS,
      jobs: [{ ...job, doing: 'Running the tests', model: 'Opus 5.5' }],
      lines: [
        { ...line, seq: 1, at: ago(20) },
        { ...line, seq: 2, at: ago(19) },
      ],
    }
    const drawn = messagesOf(view_)
    expect(drawn).toHaveLength(1)
    const card = jobOf(drawn[0]?.job as Thread, NOW)
    expect(card).toMatchObject({
      name: 'login',
      group: 'work',
      title: 'Safari login cookie',
      said: 'Running the tests',
    })
    expect(card.about).toBe('tade · Opus 5.5')
  })

  it('says at its foot what waits: who is thinking, what is ahead of it, who could not answer', () => {
    const asks = [
      { line: 7, to: '@tade', name: 'Tade' },
      { line: 8, to: '@tade', name: 'Tade', ahead: 2 },
      { line: 9, to: 'tade/ci', name: 'ci', failed: 'stopped' },
      { line: 10, to: 'here/x', name: 'Agent' },
    ]
    const said = (state: string) => asksOf({ thread: thread('topic:x', { state }), asks })
    expect(said('open').map((one) => [one.said, one.failed])).toEqual([
      ['Tade is thinking…', false],
      ['Tade is on something else · 2 ahead', false],
      ['ci could not answer', true],
      ['Agent is thinking…', false],
    ])
    // Its own agent at work says so itself.
    expect(said('working').map((one) => one.line)).toEqual([7, 8, 9])
    expect(asksOf(null)).toEqual([])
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
      agent: 'here/apns',
      linkedInto: ['channel:general'],
      messages: 14,
      model: { label: 'Opus 5.5', pending: true },
    }
    expect(headOf(linked, PLACES.channels)).toEqual({
      state: { said: 'asks you', tone: 'need', group: 'need' },
      where: '# releases · Opus 5.5 after this turn · 14 msgs · tade · ↗ # general',
    })
    expect(headOf(null, [])).toEqual({ state: null, where: '' })
    // Its bell is said on the line only where it is not every reply: in words, never 🔔.
    expect(headOf({ ...linked, notify: 'asks' }, PLACES.channels).where).toMatch(
      / · notifies when it asks$/,
    )
  })

  it('heads a thread with the account it runs as, the one Tade’s work runs as where nothing else says', () => {
    // As the TUI's head says it (`threadUnder`'s about line): nothing told, so `medium`'s account.
    const inherited = {
      ...APNS,
      agent: 'here/apns',
      model: { label: 'Opus 5.5', account: 'work', from: 'default' },
    }
    expect(headOf(inherited, PLACES.channels).where).toBe('# releases · Opus 5.5 · work · tade')
    const own = {
      ...APNS,
      agent: 'here/apns',
      model: { label: 'Opus 5.5', account: null, from: 'default' },
    }
    expect(headOf(own, PLACES.channels).where).toBe('# releases · Opus 5.5 · tade')
    // An orchestrator answers on its own model: with no agent of its own, the thread says none.
    const none = { ...inherited, agent: null }
    expect(headOf(none, PLACES.channels).where).toBe('# releases · tade')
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
/** The window's width where a test says one: every width asked about is answered by it. */
let across: number | null = null
beforeEach(() => {
  doc = new StillDocument()
  wide = true
  across = null
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  // Narrow where the page asks for widths; never a foldable's two screens.
  Reflect.set(globalThis, 'matchMedia', (query: string) => ({
    matches: query.includes('segments')
      ? false
      : across === null
        ? query.includes('min-width') === wide
        : /max-width: (\d+)px/.exec(query) !== null
          ? across <= Number(/max-width: (\d+)px/.exec(query)?.[1])
          : across >= Number(/min-width: (\d+)px/.exec(query)?.[1]),
  }))
})
afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

const settled = async () => {
  for (let n = 0; n < 60; n += 1) await Promise.resolve()
}

const TADES = { id: '@tade', name: 'Tade' }
const said = (key: string, minutes: number, says: string, over: Partial<Thread> = {}): Thread => ({
  thread: key,
  title: says,
  by: 'you',
  who: 'You',
  at: ago(minutes),
  says,
  with: { who: 'orchestrator', name: 'Tade' },
  faces: [],
  replies: 0,
  replied: null,
  state: null,
  unread: false,
  followed: true,
  muted: false,
  pinned: false,
  rev: 'r',
  ...over,
})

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
    channel: {
      channel: 'channel:general',
      roots: [
        said('topic:disk', 300, 'what is eating my disk?', { faces: [TADES], replies: 1 }),
        said(APNS.key, 30, '@ci start an agent', {
          with: { who: 'tade/ci', name: 'ci' },
          faces: [{ id: 'tade/ci', name: 'ci' }],
          replies: 2,
          state: { is: 'asks', who: null },
          unread: true,
        }),
      ],
      left: 4,
      before: 'c1',
      why: null,
    },
    mentions: {
      who: [
        {
          id: 'tade/ci',
          kind: 'agent',
          name: 'ci',
          says: 'ci',
          project: 'tade',
          state: 'working',
          inThread: true,
          why: null,
        },
        {
          id: '@tade',
          kind: 'orchestrator',
          name: 'Tade',
          says: 'tade',
          project: null,
          state: null,
          inThread: false,
          why: null,
        },
      ],
      left: 0,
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
          firstNew: true,
        },
      ],
      left: 0,
      agentWords: 'read',
      why: null,
      unseen: { from: 4, upTo: 4 },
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
    at: (next: Partial<typeof place>, now = NOW) => {
      place = { ...HOME, view: 'threads', ...next }
      screen.update({ place, now, rows: [card] })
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
    expect(typingOf({ doing: 'Running the tests' })).toBe('running the tests…')
    expect(typingOf({ doing: 'Idle' })).toBe('thinking…')
    expect(typingOf({})).toBe('thinking…')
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

const settle = async (m: ReturnType<typeof machine>, next: Record<string, string>, n = 3) => {
  for (let i = 0; i < n; i += 1) {
    m.at(next)
    await settled()
  }
}

describe('the screen', () => {
  /** A device that keeps things, with this kept of the Threads place. */
  const keeping = (kept: object) => {
    const store = new Map([['tade.next.threads', JSON.stringify(kept)]])
    Reflect.set(globalThis, 'localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    })
    return store
  }
  const CHAN = '.th-chan .th-box'
  const MAIN = '.th-main .th-box'
  const press = (m: ReturnType<typeof machine>, selector: string) =>
    m.shell.node.querySelector(selector)?.dispatchEvent(new StillEvent('click'))
  const type = (m: ReturnType<typeof machine>, box: string, words: string) => {
    const input = m.shell.node.querySelector(`${box} textarea`) as StillElement
    input.value = words
    input.dispatchEvent(Object.assign(new StillEvent('input'), { inputType: 'insertText' }))
    return input
  }
  const enter = (input: StillElement) =>
    input.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))
  const posts = (m: ReturnType<typeof machine>, path: string) =>
    m.asked.filter((one) => one.path === path).map((one) => one.body)

  it('opens on #general’s messages on a desk, oldest first, each with what hangs under it, nothing read twice in a beat', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general' })
    const node = m.shell.node
    expect(doc.head.querySelector('link')?.getAttribute('href')).toBe('/assets/next/threads.css')
    // The channels alone, each with its count: no Recent, no Pinned, no project anywhere.
    expect(texts(node.querySelectorAll('.th-group-hd'))).toEqual([
      'Threads',
      '#general2',
      '#releases3',
      '#quiet',
    ])
    expect(node.querySelector('.th-grid')?.dataset.show).toBe('side chan')
    expect(texts(node.querySelectorAll('.th-root .th-says'))).toEqual([
      'what is eating my disk?',
      '@ci start an agent',
    ])
    // The name it asked is lit in it; under it who answered, how many and what happens there.
    expect(texts(node.querySelectorAll('.th-root .th-at'))).toEqual(['@ci'])
    const foot = node.querySelectorAll('.th-root-foot')[1]
    expect(foot?.querySelector('b')?.textContent).toBe('2 replies')
    expect(foot?.querySelector('.th-st')?.lastChild?.textContent).toBe('Needs you')
    expect(foot?.querySelector('.th-dot')?.hidden).toBe(false)
    expect(node.querySelector('.th-earlier')?.textContent).toBe('Earlier messages · 4')
    const gets = m.asked.filter((one) => one.method === 'GET').map((one) => one.path)
    expect(gets).toEqual([
      '/api/threads?of=places',
      '/api/threads?of=channel&channel=channel%3Ageneral',
    ])
  })

  it('reads the messages before the ones it has, each once', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general' })
    const newer = m.answers.channel as { roots: Thread[] }
    m.answers.channel = {
      ...newer,
      roots: [said('topic:first', 900, 'the first of all'), newer.roots[0]],
      left: 0,
      before: null,
    }
    press(m, '.th-earlier')
    await settle(m, { of: 'channel:general' })
    expect(m.asked.at(-1)?.path).toBe('/api/threads?of=channel&channel=channel%3Ageneral&before=c1')
    expect(texts(m.shell.node.querySelectorAll('.th-root .th-says'))).toEqual([
      'the first of all',
      'what is eating my disk?',
      '@ci start an agent',
    ])
    expect(m.shell.node.querySelector('.th-earlier')?.hidden).toBe(true)
  })

  it('lists its threads where the machine does not say a channel’s messages', async () => {
    const m = machine()
    m.answers.channel = { why: 'not here' }
    await settle(m, { of: 'channel:general' }, 5)
    expect(m.shell.node.querySelector('.th-page')?.hidden).toBe(false)
    expect(texts(m.shell.node.querySelectorAll('.th-page .th-r1 b'))).toEqual([
      'apns-push-sender',
      'Weekday digest',
    ])
  })

  it('puts the thread beside its channel, over it at ⤢, and closes it back to the channel', async () => {
    const m = machine()
    await settle(m, { of: 'channel:releases', at: APNS.key })
    const grid = m.shell.node.querySelector('.th-grid')
    expect(grid?.dataset.show).toBe('side chan main')
    press(m, '.th-full')
    await settle(m, { of: 'channel:releases', at: APNS.key }, 1)
    expect(grid?.dataset.show).toBe('side main')
    expect(m.shell.node.querySelector('.th-main .th-meta')?.textContent).toBe('# releases')
    press(m, '.th-close')
    expect(m.place()).toMatchObject({ of: 'channel:releases', at: '' })
  })

  it('opens on the channel list on a phone, then one level at a time as far as the address goes', async () => {
    wide = false
    const m = machine()
    m.at({ list: true })
    await settled()
    m.at({ list: true })
    const grid = m.shell.node.querySelector('.th-grid')
    expect(grid?.dataset.depth).toBe('rail')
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

  it('puts New thread in the channel’s own box, with nothing written', async () => {
    const m = machine()
    await settle(m, { of: 'channel:releases' })
    const node = m.shell.node
    doc.body.append(node)
    press(m, '.th-new-thread')
    const box = node.querySelector(`${CHAN} textarea`)
    expect(doc.activeElement).toBe(box)
    await settle(m, { of: 'channel:releases' }, 1)
    expect(box?.getAttribute('placeholder')).toBe(
      'Ask Tade (@tade) · @name asks an agent instead · / skills',
    )
    expect(m.asked.some((one) => one.method === 'POST')).toBe(false)
    // An address from before the box was one reads as the channel.
    await settle(m, { of: 'channel:releases', at: 'new' }, 1)
    expect(node.querySelector('.th-grid')?.dataset.show).toBe('side chan')
  })

  it('starts a thread for each message, on the screen before it is answered, and opens it beside', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general' })
    const one = type(m, CHAN, 'find a cheaper flight')
    enter(one)
    expect(one.value).toBe('')
    enter(type(m, CHAN, 'and the hotel?'))
    m.at({ of: 'channel:general' })
    expect(texts(m.shell.node.querySelectorAll('.th-root.is-sending .th-says'))).toEqual([
      'find a cheaper flight',
      'and the hotel?',
    ])
    await vi.waitUntil(() => posts(m, '/api/act/thread').length === 2)
    const started = posts(m, '/api/act/thread')
    expect(started.map((each) => each.text)).toEqual(['find a cheaper flight', 'and the hotel?'])
    expect(started[0]).toMatchObject({ change: 'start', channel: 'channel:general', was: 'new' })
    // Nobody named: the machine asks the channel’s orchestrator (`whoAnswers`).
    expect(started[0].with).toBeUndefined()
    expect(started[0].to).toEqual([])
    expect(started[0].key).not.toBe(started[1].key)
    await settled()
    expect(m.place()).toMatchObject({ of: 'channel:general', at: 'topic:fan01' })
  })

  it('stays in the channel on a phone after sending', async () => {
    wide = false
    const m = machine()
    await settle(m, { of: 'channel:general' })
    enter(type(m, CHAN, 'from my phone'))
    await vi.waitUntil(() => posts(m, '/api/act/thread').length === 1)
    await settled()
    expect(m.place().at).toBe('')
  })

  it('gives the words back where the start was refused, and says why', async () => {
    const m = machine()
    m.answers.refuse = true
    await settle(m, { of: 'channel:general' })
    const box = type(m, CHAN, 'hello')
    m.shell.node.querySelector(CHAN)?.dispatchEvent(new StillEvent('submit'))
    await vi.waitUntil(() => box.value === 'hello')
    expect(m.place().at).toBe('')
    expect(m.shell.node.querySelector(`${CHAN} p.quiet`)?.textContent).toBe('no')
    m.at({ of: 'channel:general' })
    expect(m.shell.node.querySelector('.th-root.is-sending')).toBeNull()
  })

  it('lists who can be asked on an @, says who the words go to, and sends who was picked', async () => {
    const sheet = doc.createElement('link')
    sheet.className = 'trigger-sheet'
    doc.head.append(sheet)
    const m = machine()
    await settle(m, { of: 'channel:general' })
    const chan = m.shell.node.querySelector('.th-chan') as StillElement
    const box = type(m, CHAN, 'is it in, @')
    await vi.waitUntil(() => chan.querySelector('.trigger-row') !== null, { timeout: 10_000 })
    expect(m.asked.at(-1)?.path).toBe('/api/threads?of=mentions&channel=channel%3Ageneral')
    expect(texts(chan.querySelectorAll('.trigger-group'))).toEqual([
      'In this thread',
      'Orchestrators',
    ])
    const rows = chan.querySelectorAll('.trigger-row')
    expect(texts(rows)).toEqual(['@citade · working', '@tade'])
    enter(box)
    expect(box.value).toBe('is it in, @ci ')
    expect(chan.querySelector('.th-goes')?.textContent).toBe('To ci')
    enter(box)
    await vi.waitUntil(() => posts(m, '/api/act/thread').length === 1)
    expect(posts(m, '/api/act/thread')[0].to).toEqual(['tade/ci'])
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
        (one) => !one.classList.contains('th-replies'),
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

    it('shows every word of a long answer as it opens, with nothing to press for it', async () => {
      const long = `${'A sentence of the answer. '.repeat(400)}His main account is 611159.`
      const m = viewing([{ seq: 0, at: ago(2), by: 'agent', kind: 'said', says: long }])
      await settle(m, { of: 'channel:general', at: APNS.key })
      const lines = m.shell.node.querySelector('.th-main .th-lines')
      expect(lines?.querySelector('.th-says')?.textContent).toContain('account is 611159.')
      expect(lines?.querySelector('.is-folded, .th-more')).toBeNull()
    })

    it('ends a fold at a whole line, and never at one that promises what is not there', () => {
      const line = (bottom: number) => ({ bottom, no: false })
      const head = (bottom: number) => ({ bottom, no: true })
      expect(cutAt([line(20), line(40), line(60)], 50)).toBe(40)
      expect(cutAt([line(20), line(40)], 40)).toBe(40)
      // A heading, a table's head and its first row; past those a row is a place to end.
      expect(cutAt([line(20), head(45), line(90)], 60)).toBe(20)
      expect(cutAt([line(20), head(45), head(70), head(95), line(300)], 200)).toBe(20)
      expect(cutAt([line(20), head(45), head(70), line(95), line(300)], 200)).toBe(95)
      // Nothing before it to end at, and nothing that fits at all.
      expect(cutAt([head(20), line(300)], 200)).toBe(20)
      expect(cutAt([line(300)], 200)).toBe(200)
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
    const posted = m.asked.filter((one) => one.path !== '/api/act/catchup' && one.method === 'POST')
    expect(posted[0]).toMatchObject({ path: '/api/act/question', body: { id: 'q1', picked: 0 } })
  })

  it('says a thread seen once its newest line is shown, its head two things and no more, and pins it from ⋯', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key })
    const acts = () => m.asked.filter((one) => one.path === '/api/act/thread')
    // Up to the last line that was there, by its number: one that came since stays new.
    expect(
      m.asked.filter((one) => one.path === '/api/act/catchup').map((one) => one.body),
    ).toMatchObject([{ change: 'read', thread: APNS.key, line: 4 }])
    const node = m.shell.node
    // Its head says two things (Slack's): that it is a thread, and of which channel; its title on a hover.
    const named = node.querySelector('.th-main .th-head h3') as StillElement
    expect([named.textContent, named.getAttribute('title')]).toEqual(['Thread', APNS.title])
    expect(node.querySelector('.th-main .th-meta')?.textContent).toBe('# releases')
    // How its agent stands is on the row under its first message, with the agent rows' own mark.
    const row = node.querySelector('.th-main .th-replies') as StillElement
    expect(row.querySelector('.mk')?.className).toBe('mk mk-need')
    expect(row.querySelector('.mk')?.getAttribute('aria-hidden')).toBe('true')
    expect(row.querySelector('.th-st')?.textContent).toContain('asks you')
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
      expect.arrayContaining(['Pin', 'Notify: All replies', 'Notify: Off', 'Also in #general']),
    )
    ;[...doc.querySelectorAll('.agent-actions[open] .action-row')]
      .find((one) => one.textContent.includes('Pin'))
      ?.dispatchEvent(new StillEvent('click'))
    await settled()
    expect(acts().map((one) => one.body.change)).toEqual(['pin'])
  })

  it('draws every message of a long thread, none of them behind a press', async () => {
    const m = machine()
    const lines = Array.from({ length: 30 }, (_, n) => ({
      seq: n,
      at: ago(400 - n * 10),
      by: n % 2 ? 'agent' : 'you',
      kind: 'said',
      says: `message ${n}`,
    }))
    const quiet = { ...APNS, unread: 0 }
    m.answers.thread = { thread: quiet, lines, left: 0, agentWords: 'read', why: null }
    await settle(m, { of: 'channel:general', at: APNS.key })
    expect(texts(m.shell.node.querySelectorAll('.th-main .th-lines .th-says'))).toEqual(
      lines.map((one) => one.says),
    )
  })

  it('stands NEW over the line the machine says is the first new one, its message its own', () => {
    const line = (seq: number, over: Record<string, unknown> = {}) => ({
      seq,
      at: ago(10 - seq),
      by: 'agent',
      kind: 'said',
      says: `line ${seq}`,
      ...over,
    })
    const view = {
      thread: thread('topic:x'),
      unseen: { from: 2, upTo: 3 },
      lines: [line(1), line(2, { firstNew: true }), line(3)],
    }
    const said = messagesOf(view, null, NOW, firstNew(view))
    // Three by one author within a minute are one message, but for where what is new begins.
    expect(said.map((one) => [one.words.length, one.fresh === true])).toEqual([
      [1, false],
      [2, true],
    ])
    // The first new one is further up than what was sent: all that is here is new.
    const cut = { ...view, lines: [line(7), line(8)] }
    expect(messagesOf(cut, null, NOW, firstNew(cut))[0]).toMatchObject({ fresh: true })
    expect(firstNew({ ...view, unseen: undefined, lines: [line(1)] })).toBeNull()
  })

  describe('work made in a thread, and what was asked there', () => {
    const at = { of: 'channel:general', at: APNS.key }
    const shown = async (more: Record<string, unknown>) => {
      const m = machine()
      const quiet = { ...APNS, unread: 0, waiting: 0, state: 'open' }
      m.answers.thread = {
        thread: quiet,
        lines: [],
        left: 0,
        agentWords: 'read',
        why: null,
        ...more,
      }
      await settle(m, at)
      const main = m.shell.node.querySelector('.th-main') as StillElement
      return { m, main }
    }
    /** Once what it read is old enough to be read again. */
    let past = NOW
    const reads = async (m: ReturnType<typeof machine>) => {
      past += 60_000
      for (let n = 0; n < 3; n += 1) {
        m.at(at, past)
        await settled()
      }
    }
    const asked = (over: Record<string, unknown> = {}) => ({
      seq: 1,
      at: ago(9),
      by: 'you',
      kind: 'said',
      says: 'fix the login',
      ...over,
    })

    it('is one live message changed in place: what it does, for how long, its steps, the way to it', async () => {
      const job = {
        task: 'tade/login',
        title: 'Login on Safari',
        state: 'working',
        at: ago(8),
        live: {
          is: 'working',
          says: 'Running the tests',
          worked: { ms: 60_000, since: new Date(NOW - 65_000).toISOString(), atLeast: false },
          steps: {
            done: 1,
            of: 2,
            list: [
              { text: 'Find it', state: 'done' },
              { text: 'Fix it', state: 'doing' },
            ],
          },
          ended: null,
        },
      }
      const made = { seq: 2, at: ago(8), by: 'tade', kind: 'notice', says: 'made', job: job.task }
      const { m, main } = await shown({ lines: [asked(), made], jobs: [job] })
      const card = main.querySelector('.th-job') as StillElement
      expect(card.getAttribute('href')).toContain('login')
      expect(card.querySelector('.mk')?.className).toBe('mk mk-work')
      expect(card.textContent).toContain('Login on Safari')
      expect(card.textContent).toContain('Running the tests2m 5s · 1 of 2 steps')
      expect(
        [...(card.querySelector('.th-steps')?.children ?? [])].map(
          (one) => one.lastChild?.textContent,
        ),
      ).toEqual(['Find it', 'Fix it'])
      const live = { ...job.live, is: 'done', says: 'Finished', steps: null, ended: ago(0) }
      m.answers.thread = {
        ...(m.answers.thread as object),
        jobs: [{ ...job, state: 'done', live }],
      }
      await reads(m)
      // The same node, and still one of them.
      expect(main.querySelectorAll('.th-job')).toHaveLength(1)
      expect(main.querySelector('.th-job')).toBe(card)
      expect(card.querySelector('.mk')?.className).toBe('mk mk-done')
      expect(card.textContent).toContain('Finished')
      expect(card.textContent).not.toContain('steps')
    })

    it('says each state in the machine’s words, and no span or steps nobody knows', () => {
      const of = (is: string, says: string) =>
        jobOf(
          {
            task: 'tade/x',
            title: 'X',
            state: 'unknown',
            at: ago(1),
            live: { is, says, worked: null, steps: null, ended: null },
          },
          NOW,
        )
      const states = ['queued', 'needs-you', 'failed', 'stopped', 'declined']
      expect(states.map((is) => of(is, is).group)).toEqual(['queue', 'need', 'fail', 'off', 'off'])
      expect(of('queued', 'Waiting to start')).toMatchObject({
        said: 'Waiting to start',
        worked: '',
        steps: '',
      })
    })

    it('marks what was asked with one mark and its word, changed as it goes and gone with it', async () => {
      const { m, main } = await shown({ lines: [asked({ mark: 'seen' })] })
      const marks = () => texts(main.querySelectorAll('.th-react > b'))
      expect(marks()).toEqual(['Seen'])
      for (const [mark, word] of [
        ['working', 'Working'],
        ['needs_you', 'Needs you'],
        ['done', 'Done'],
        ['failed', 'Failed'],
        ['declined', 'Declined'],
        ['one of tomorrow', null],
      ]) {
        m.answers.thread = { ...(m.answers.thread as object), lines: [asked({ mark })] }
        await reads(m)
        expect(marks()).toEqual(word === null ? [] : [word])
      }
      expect(main.querySelector('button.th-react')).toBeNull()
    })

    it('draws a milestone with its own mark, its words the way to where it is read, a web address only', async () => {
      const mile = (seq: number, milestone: string, says: string, url?: string) => ({
        seq,
        at: ago(8 - seq),
        by: seq % 2 ? 'agent' : 'tade',
        kind: 'notice',
        says,
        milestone,
        ...(url ? { url } : {}),
      })
      const { main } = await shown({
        lines: [
          asked(),
          mile(3, 'review', 'opened #71', 'https://github.com/tade/tade/pull/71'),
          mile(4, 'checks-failed', 'CI failed', 'javascript:alert(1)'),
          mile(5, 'finished', 'It is **fixed**.'),
        ],
      })
      const rows = [...main.querySelectorAll('.is-mile')]
      expect(rows.map((one) => one.querySelector('.mk')?.className)).toEqual([
        'mk mk-review',
        'mk mk-fail',
        'mk mk-done',
      ])
      expect(rows[0]?.querySelector('a')?.getAttribute('href')).toBe(
        'https://github.com/tade/tade/pull/71',
      )
      expect(rows[0]?.querySelector('a')?.getAttribute('rel')).toBe('noopener noreferrer')
      expect(rows[1]?.querySelector('a')).toBeNull()
      expect(rows[2]?.querySelector('strong')?.textContent).toBe('fixed')
    })

    it('says at the foot who is thinking in the machine’s words, and why nobody could', async () => {
      const { main } = await shown({
        lines: [asked()],
        asks: [
          { line: 1, to: '@tade', name: 'Tade', at: ago(1), says: 'Tade is thinking…' },
          {
            line: 2,
            to: 'tade/ci',
            name: 'ci',
            at: ago(1),
            failed: 'it was stopped',
            says: 'ci could not answer',
          },
        ],
      })
      const rows = [...main.querySelectorAll('.th-ask')]
      expect(rows[0]?.textContent).toContain('Tade is thinking…')
      expect(rows[0]?.querySelector('button')?.hidden).toBe(true)
      expect(rows[1]?.textContent).toContain('ci could not answer')
      expect(rows[1]?.textContent).toContain('it was stopped')
      expect(rows[1]?.querySelector('button')?.hidden).toBe(false)
    })
  })

  it('draws its agent at work while it is in a turn, and nothing between turns', async () => {
    const foot = async (over: Partial<Thread>) => {
      const m = machine()
      const given = m.answers.thread as { thread: Thread }
      m.answers.thread = { ...given, thread: { ...given.thread, waiting: 0, ...over } }
      await settle(m, { of: 'channel:releases', at: 'task:tade/apns-push-sender' })
      return texts(m.shell.node.querySelectorAll('.th-ask')).join()
    }
    expect(await foot({ state: 'working', doing: 'Running the tests' })).toContain(
      'running the tests…',
    )
    expect(await foot({ state: 'open', doing: 'Idle' })).toBe('')
    // A Tade from before the fix calls every live agent `working`, and its word says otherwise.
    expect(await foot({ state: 'working', doing: 'Idle' })).toBe('')
  })

  it('says in the box how a message works, and under it who the words go to: Tade, until they name somebody', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key })
    const box = m.shell.node.querySelector(`${MAIN} textarea`) as StillElement
    expect(box.getAttribute('placeholder')).toBe(
      'Ask Tade (@tade) · @name asks an agent instead · / commands',
    )
    const goes = () => m.shell.node.querySelector(`${MAIN} .th-goes`)?.textContent
    expect(goes()).toBe('')
    type(m, MAIN, 'is it in?')
    expect(goes()).toBe('To Tade')
    // Never said to go to anybody by a name while who is here is not known.
    type(m, MAIN, 'is it in, @tade?')
    expect(goes()).toBe('Reading who is here')
    await vi.waitUntil(() => goes() === 'To Tade')
    // A name nobody has stops words that begin with it, before they are sent.
    enter(type(m, MAIN, '@kenan is it in?'))
    const told = [...m.shell.node.querySelectorAll(`${MAIN} p`)].map((one) => one.textContent)
    expect(told).toContain('@kenan is nobody here to ask. Take the @ off to ask Tade.')
    expect(posts(m, '/api/ask/thread')).toEqual([])
    enter(type(m, MAIN, 'thanks'))
    await vi.waitUntil(() => posts(m, '/api/ask/thread').length === 1)
    expect(posts(m, '/api/ask/thread')[0]).toMatchObject({ said: 'thanks', to: [] })
  })

  it('keeps what is unsent in each place it was typed', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key })
    const box = type(m, MAIN, 'half a thought')
    await settle(m, { of: 'channel:general', at: 'topic:disk' })
    expect(box.value).toBe('')
    await settle(m, { of: 'channel:general', at: APNS.key })
    expect(box.value).toBe('half a thought')
  })

  it('asks again for the one line that failed', async () => {
    const m = machine()
    const failed = { line: 8, to: 'tade/ci', name: 'ci', at: ago(1), failed: 'stopped' }
    m.answers.thread = { ...(m.answers.thread as object), asks: [failed] }
    await settle(m, { of: 'channel:general', at: APNS.key })
    const row = m.shell.node.querySelector('.th-ask.is-failed')
    expect(row?.textContent).toContain('ci could not answer')
    row?.querySelector('button')?.dispatchEvent(new StillEvent('click'))
    await settled()
    expect(posts(m, '/api/act/thread').at(-1)).toMatchObject({ change: 'retry', answers: 8 })
  })

  it('says a channel is empty, and how a thread starts there', async () => {
    const m = machine()
    m.answers.channel = { channel: 'channel:quiet', roots: [], left: 0, before: null, why: null }
    await settle(m, { of: 'channel:quiet' })
    const none = m.shell.node.querySelector('.th-chan .th-none')
    expect(none?.hidden).toBe(false)
    expect(none?.querySelector('b')?.textContent).toBe('Start the first thread')
    // A starter is words in the box, finished or sent by whoever pressed it, and never over theirs.
    const starts = none?.querySelectorAll('.th-starts button') ?? []
    expect(starts.map((one) => one.textContent)).toEqual([
      'What needs me?',
      'Help me plan…',
      '@agent Look into…',
    ])
    const box = m.shell.node.querySelector(`${CHAN} textarea`) as StillElement
    starts[0]?.dispatchEvent(new StillEvent('click'))
    expect(box.value).toBe('What needs me?')
    starts[2]?.dispatchEvent(new StillEvent('click'))
    expect(box.value).toBe('@agent Look into ')
    box.value = 'My own'
    starts[1]?.dispatchEvent(new StillEvent('click'))
    expect(box.value).toBe('My own\nHelp me plan ')
    expect(posts(m, '/api/act/thread')).toEqual([])
  })

  const showing = (m: ReturnType<typeof machine>) =>
    m.shell.node.querySelector('.th-grid')?.dataset.show
  /** Painted at the place it went to, as the page does. */
  const follows = async (m: ReturnType<typeof machine>, next: Record<string, unknown>) => {
    m.at(next as never)
    for (let i = 0; i < 4; i += 1) {
      await settled()
      m.at(m.place())
    }
  }

  it('splits where Agents does: one screen to 720px, the channels kept beside a thread from 721', async () => {
    for (const [width, channel, open] of [
      [430, 'chan', 'main'],
      [720, 'chan', 'main'],
      [721, 'side chan', 'side main'],
      // The Duo open, whose browser says nothing of two screens.
      [951, 'side chan', 'side main'],
      [1100, 'side chan', 'side main'],
      [1366, 'side chan', 'side chan main'],
    ] as const) {
      across = width
      const m = machine()
      await settle(m, { of: 'channel:releases' })
      expect(showing(m), `${width}`).toBe(channel)
      await settle(m, { of: 'channel:releases', at: APNS.key })
      expect(showing(m), `${width}`).toBe(open)
    }
  })

  it('has the way back to its channel beside the channels too', async () => {
    across = 951
    const m = machine()
    await settle(m, { of: 'channel:releases', at: APNS.key })
    const back = m.shell.node.querySelector('.th-to-chan')
    expect(back?.hidden).toBe(false)
    press(m, '.th-to-chan')
    expect(m.place()).toMatchObject({ of: 'channel:releases', at: '' })
  })

  describe('where it opens', () => {
    afterEach(() => void Reflect.deleteProperty(globalThis, 'localStorage'))
    const lastOf = (store: Map<string, string>) =>
      JSON.parse(store.get('tade.next.threads') ?? '{}').last

    it('is the first channel the first time, and the thread or channel left there after', async () => {
      const store = keeping({})
      await (async () => {
        const m = machine()
        await follows(m, {})
        expect(m.place()).toMatchObject({ of: 'channel:general', at: '' })
        await follows(m, { of: 'channel:releases', at: APNS.key })
      })()
      expect(lastOf(store)).toEqual({ of: 'channel:releases', at: APNS.key })
      // The page opened again.
      const again = machine()
      await follows(again, {})
      expect(again.place()).toMatchObject({ of: 'channel:releases', at: APNS.key })
      await follows(again, { of: 'channel:quiet' })
      expect(lastOf(store)).toEqual({ of: 'channel:quiet', at: '' })
    })

    it('is the first channel where that channel or thread is gone or archived', async () => {
      const first = { of: 'channel:general', at: '' }
      const store = keeping({ last: { of: 'channel:nowhere', at: '' } })
      const m = machine()
      await follows(m, {})
      expect(m.place()).toMatchObject(first)
      expect(lastOf(store)).toEqual(first)
      for (const thread of [null, { ...APNS, state: 'archived' }]) {
        keeping({ last: { of: 'channel:releases', at: APNS.key } })
        const one = machine()
        one.answers.thread = { thread, lines: [], left: 0, agentWords: 'none', why: null }
        await follows(one, {})
        expect(one.place()).toMatchObject(first)
      }
    })

    it('never moves a link, and one that names no channel is in its own', async () => {
      keeping({ last: { of: 'channel:quiet', at: '' } })
      const m = machine()
      await follows(m, { of: 'channel:releases', at: APNS.key })
      expect(m.place()).toMatchObject({ of: 'channel:releases', at: APNS.key })
      await follows(m, { at: APNS.key })
      expect(m.place()).toMatchObject({ of: 'channel:releases', at: APNS.key })
      // An archived one somebody opened stays open.
      m.answers.thread = { ...(m.answers.thread as object), thread: { ...APNS, state: 'archived' } }
      const late = machine()
      late.answers.thread = m.answers.thread
      await follows(late, { of: 'channel:releases', at: APNS.key })
      expect(late.place()).toMatchObject({ of: 'channel:releases', at: APNS.key })
    })

    // A phone, the closed Duo and the Duo upright; the iPad upright, the open Duo, an iPad, a desk.
    it.each([
      [390, true],
      [466, true],
      [669, true],
      [820, false],
      [951, false],
      [1180, false],
      [1440, false],
    ])('at %ipx, is the channels alone: %s', async (width, alone) => {
      keeping({ last: { of: 'channel:releases', at: APNS.key } })
      across = width
      const m = machine()
      await follows(m, {})
      expect(m.place()).toMatchObject(
        alone ? { of: '', at: '' } : { of: 'channel:releases', at: APNS.key },
      )
      if (alone) expect(showing(m)).toBe('side')
      else expect(showing(m)).toContain('main')
      // A link is its own thread at every one of them.
      await follows(m, { of: 'channel:releases', at: APNS.key })
      expect(m.place()).toMatchObject({ of: 'channel:releases', at: APNS.key })
    })

    it('is the channels themselves on one screen, and what was open beside them once turned wide', async () => {
      keeping({ last: { of: 'channel:quiet', at: '' } })
      across = 430
      const m = machine()
      await follows(m, { list: true })
      expect(showing(m)).toBe('side')
      expect(m.place()).toMatchObject({ of: '', at: '' })
      // Turned wide, what was open is beside them.
      across = 951
      await follows(m, { list: true })
      expect(showing(m)).toBe('side chan')
      expect(m.place()).toMatchObject({ of: 'channel:quiet' })
    })

    it('keeps nothing of another machine’s', async () => {
      const store = keeping({})
      const m = machine()
      await follows(m, { of: 'channel:releases', machine: 'studio' })
      expect(lastOf(store)).toBeUndefined()
    })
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
    const acts = m.shell.node.querySelector('.th-main .th-acts')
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

  it('lists a channel’s Automations under it as a list, each leading to its project’s', async () => {
    keeping({ sort: { 'channel:general': 'recent' } })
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
    Reflect.deleteProperty(globalThis, 'localStorage')
  })

  it('folds the thread sidebar with ⌘. and keeps it so on this device', async () => {
    const store = keeping({})
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key })
    m.screen.fold()
    m.at({ of: 'channel:general', at: APNS.key })
    expect(m.shell.node.querySelector('.th-grid')?.dataset.show).toBe('chan main')
    expect(JSON.parse(store.get('tade.next.threads') ?? '{}').side).toBe(true)
    Reflect.deleteProperty(globalThis, 'localStorage')
  })

  it('is the orchestrator’s box: one row, with who the words go to in it, and Send lit once there are words', () => {
    const box = boxOf({}, { label: 'Reply', commands: false } as never)
    const row = box.node.querySelector('.composer > .talk-row') as StillElement
    // The clip, the words, who they go to, what on and Send; dictation where the browser has it.
    expect(row.children).toHaveLength(5)
    expect(row.querySelector('.th-goes')).not.toBeNull()
    const send = row.querySelector('.send')
    const words = row.querySelector('textarea') as StillElement
    // As a browser measures it: 44px a line, in a box as wide as a phone's and as a desk's.
    const field = box.node.querySelector('.composer') as StillElement
    const at = (width: number, said: string, tall: number) => {
      Object.defineProperty(field, 'clientWidth', { value: width, configurable: true })
      for (const [name, value] of Object.entries({
        clientHeight: 44,
        offsetHeight: 44,
        scrollHeight: tall,
      }))
        Object.defineProperty(words, name, { value, configurable: true })
      words.value = said
      words.dispatchEvent(Object.assign(new StillEvent('input'), { inputType: 'insertText' }))
      return [
        field.classList.contains('is-tall'),
        words.style.height,
        send?.classList.contains('is-quiet'),
      ]
    }
    expect(at(360, '', 44)).toEqual([false, '', true])
    expect(at(360, 'Merge it', 44)).toEqual([false, '44px', false])
    // Past one line the words take the whole width; so they do in a thread's column on a desk.
    expect(at(360, 'Merge it, then the next', 90)).toEqual([true, '90px', false])
    across = 1440
    expect(at(420, 'Merge it, then the other', 90)).toEqual([true, '90px', false])
    expect(at(900, 'Merge it, then another', 90)).toEqual([false, '90px', false])
  })

  it('says a reply where it is typed, once', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key }, 1)
    const box = m.shell.node.querySelector(`${MAIN} textarea`) as StillElement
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
    const form = m.shell.node.querySelector(MAIN) as StillElement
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

  it('goes back through what was said there on ↑', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key }, 1)
    const box = type(m, MAIN, 'try it again')
    enter(box)
    await settled()
    expect(box.value).toBe('')
    box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'ArrowUp' }))
    expect(box.value).toBe('try it again')
  })

  it('keeps half-written words past the page, each place’s its own', async () => {
    keeping({})
    try {
      const m = machine()
      await settle(m, { of: 'channel:general', at: APNS.key }, 1)
      type(m, MAIN, 'half a reply')
      type(m, CHAN, 'half a question')
      const again = machine()
      await settle(again, { of: 'channel:general', at: APNS.key }, 1)
      const words = (box: string) =>
        (again.shell.node.querySelector(`${box} textarea`) as StillElement).value
      expect([words(MAIN), words(CHAN)]).toEqual(['half a reply', 'half a question'])
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('takes a file dropped anywhere on the thread', async () => {
    const m = machine()
    await settle(m, { of: 'channel:general', at: APNS.key }, 1)
    const main = m.shell.node.querySelector('.th-main') as StillElement
    const over = main.querySelector('.drop-here') as StillElement
    const dataTransfer = { types: ['Files'], files: [{ name: 'a.bin', type: '', size: 1e9 }] }
    main.dispatchEvent(Object.assign(new StillEvent('dragenter'), { dataTransfer }))
    expect(over.hidden).toBe(false)
    main.dispatchEvent(Object.assign(new StillEvent('drop'), { dataTransfer }))
    expect(over.hidden).toBe(true)
    // Too large: the box says so, so it is the box that was given it.
    await vi.waitUntil(() => main.querySelector('.th-box')?.textContent?.includes('a.bin'))
  })

  it('says a file that is no picture as a link that saves it', async () => {
    const m = machine()
    const view = m.answers.thread as { lines: Record<string, unknown>[] }
    const files = [{ id: 'd'.repeat(24), name: 'build.log', picture: false }]
    m.answers.thread = { ...view, lines: view.lines.map((one) => ({ ...one, files })) }
    await settle(m, { of: 'channel:general', at: APNS.key })
    const link = m.shell.node.querySelector('.th-main a.file')
    expect(link?.getAttribute('href')).toBe(`/api/talk/file/${'d'.repeat(24)}`)
    expect(link?.getAttribute('download')).toBe('build.log')
  })

  it('stops an orchestrator answering there, and not one still on something else', () => {
    const asks = (over: object) => ({ asks: [{ line: 1, to: '@tade', name: 'Tade', ...over }] })
    expect(answeringIn(asks({ ahead: 0 }))).toBe(true)
    expect(answeringIn(asks({ ahead: 2 }))).toBe(false)
    expect(answeringIn(asks({ failed: 'no model' }))).toBe(false)
    expect(answeringIn(asks({ to: 'here/k7' }))).toBe(false)
    expect(answeringIn(null)).toBe(false)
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
    expect(sectionsOf(rail, { one: false, now: NOW, owners: ownersOf(PLACES) })).toEqual(
      sectionsOf(rail, { one: false, now: NOW }),
    )
  })

  it('lists each orchestrator over the channels that are its, one with none too, one gone only over its own', () => {
    const keys = (places: typeof OWNED) =>
      sectionsOf(railOf(places), {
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

  it('says whose it is: the company, and nobody where it is gone', () => {
    const owners = ownersOf(OWNED)
    expect(answersIn(LIVE, OWNED.channels[1], owners)).toMatchObject({
      owner: { id: 'northwind', letter: 'N' },
      said: 'Northwind › # northwind',
      box: '',
    })
    expect(answersIn(null, OWNED.channels[2], owners)?.box).toContain('Nobody answers here')
  })

  it('names the company on what its orchestrator said, and marks the open thread with it', async () => {
    const m = owned()
    await settle(m, { of: 'channel:northwind', at: LIVE.key })
    const node = m.shell.node
    const said = messagesOf(m.answers.thread as Record<string, unknown>, ownersOf(OWNED)).at(-1)
    expect(said).toMatchObject({ author: 'Northwind', owner: { id: 'northwind' } })
    expect(node.querySelector('.th-main .th-owner .btn-words')?.textContent).toBe(
      'Northwind › # northwind',
    )
    expect(node.querySelector('.th-chan .th-owner .btn-words')?.textContent).toBe('Northwind ▾')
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

describe('a channel and a thread as Slack reads', () => {
  const at = (key: string, by: string, loud: boolean) => ({ key, by, loud })

  it('tags what a speaker is: an agent, never a person, Tade, or a name that is the word', () => {
    expect(tagOf({ by: 'agent', author: 'login-safari' })).toBe('agent')
    // One without a name is called what it is, once.
    for (const author of ['Agent', 'agent', 'its agent', 'an agent'])
      expect(tagOf({ by: 'agent', author })).toBe('')
    expect(tagOf({ by: 'watch', author: 'disk-check' })).toBe('automation')
    expect(tagOf({ by: 'orchestrator', author: 'Northwind' })).toBe('orchestrator')
    expect(tagOf({ by: 'you', author: 'You' })).toBe('')
    expect(tagOf({ by: 'orchestrator', author: 'Tade' })).toBe('')
  })

  it('says how a result went by Tade’s own words, and never by what somebody said', () => {
    expect(wentOf('tade', 'CI passed')).toBe('good')
    expect(wentOf('tade', 'CI failed: types')).toBe('bad')
    expect(wentOf('tade', 'Merged')).toBe('')
    expect(wentOf('agent', 'CI passed')).toBe('')
  })

  it('counts the replies and not the first message, and says nothing at nought', () => {
    expect([0, null, undefined, 1, 6].map(repliesSaid)).toEqual([
      '',
      '',
      '',
      '1 reply',
      '6 replies',
    ])
    const lines = ['said', 'notice', 'said', 'card'].map((kind) => ({ kind }))
    expect(repliesOf({ thread: { messages: 9 }, lines, left: 0 })).toBe(1)
    // With lines left out only the machine's own count knows.
    expect(repliesOf({ thread: { messages: 9 }, lines, left: 3 })).toBe(8)
    expect(repliesOf(null)).toBe(0)
  })

  it('puts NEW over the first of the newest unread run, one’s own messages passed over', () => {
    const roots = [
      at('a', 'agent', true),
      at('b', 'agent', false),
      at('c', 'agent', true),
      at('d', 'you', false),
      at('e', 'orchestrator', true),
    ]
    expect(newRoot(roots)).toBe('c')
    expect(newRoot(roots.slice(0, 2))).toBeNull()
    expect(newRoot([])).toBeNull()
  })

  const opened = async (lines: Thread[], over: Partial<Thread> = {}, left = 0) => {
    const m = machine()
    const its = { ...APNS, waiting: 0, unread: 0, ...over }
    m.answers.thread = { thread: its, lines, left, agentWords: 'read', why: null }
    await settle(m, { of: 'channel:releases', at: APNS.key })
    return [...(m.shell.node.querySelector('.th-main .th-lines')?.children ?? [])]
  }
  const line = (seq: number, minutes: number, by: string, says: string) => ({
    seq,
    at: ago(minutes),
    by,
    kind: 'said',
    says,
  })

  it('sets a thread’s first message apart, then one row of how many replies and how its agent stands', async () => {
    const rows = await opened([
      line(1, 30, 'you', 'fix the login'),
      line(2, 29, 'you', 'on Safari'),
      line(3, 5, 'agent', 'Fixed.'),
    ])
    expect(rows.map((one) => one.className)).toEqual(['is-root', 'th-replies', '', ''])
    expect(rows[0]?.querySelector('time')?.textContent).toMatch(/ at \d\d:\d\d$/)
    expect(rows[1]?.querySelector('b')?.textContent).toBe('2 replies')
  })

  it('draws no replies row, no tag and no 0 where there is nothing to say', async () => {
    const rows = await opened([line(1, 30, 'you', 'a note')], {
      with: { who: 'nobody', name: 'Nobody' },
      model: null,
    })
    expect(rows[1]?.hidden).toBe(true)
    expect(rows.map((one) => one.textContent).join()).not.toMatch(/\b0\b/)
  })

  it('says the day at the left and New at its right in one row, coloured, where both begin', async () => {
    const rows = await opened(
      [
        line(1, 3000, 'you', 'fix the login'),
        line(2, 2990, 'orchestrator', 'On it.'),
        { ...line(3, 5, 'agent', 'Fixed.'), firstNew: true },
      ],
      { unread: 1 },
    )
    const days = rows.filter((one) => one.classList.contains('th-day'))
    const both = days.at(-1)
    expect(both?.classList.contains('is-new')).toBe(true)
    expect(texts(both?.children ?? [])).toEqual(['Today', 'New'])
    expect(rows.filter((one) => one.classList.contains('is-new'))).toHaveLength(1)
  })

  it('offers the way back to the newest while it is out of sight, and says how many came', () => {
    const list = new StillDocument().createElement('ol')
    const size = { scrollHeight: 1000, clientHeight: 300 }
    for (const [name, value] of Object.entries(size))
      Object.defineProperty(list, name, { value, configurable: true })
    const end = endOf(list as never)
    const press = end.newer as unknown as StillElement
    const words = () => press.querySelector('.btn-words')?.textContent
    end.drawn(['a', 'b'])
    expect(press.hidden).toBe(true)
    for (const to of [700, 100]) {
      list.scrollTop = to
      list.dispatchEvent(new StillEvent('scroll'))
    }
    expect([press.hidden, words(), press.getAttribute('aria-label')]).toEqual([
      false,
      '',
      'Newest messages',
    ])
    end.drawn(['a', 'b', 'c'])
    expect(words()).toBe('1 new')
    press.dispatchEvent(new StillEvent('click'))
    expect(press.hidden).toBe(true)
  })

  it('takes the way back off the words once the list is still, and brings it again with a scroll', () => {
    vi.useFakeTimers()
    try {
      const list = new StillDocument().createElement('ol')
      const press = endOf(list as never).newer as unknown as StillElement
      const rests = () => press.classList.contains('is-rest')
      list.dispatchEvent(new StillEvent('scroll'))
      expect(rests()).toBe(false)
      vi.runAllTimers()
      expect(rests()).toBe(true)
      list.dispatchEvent(new StillEvent('scroll'))
      expect(rests()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lights a message only under a pointer that hovers: a tap leaves it as it was', () => {
    const css = readFileSync(new URL('../src/assets/next/threads.css', import.meta.url), 'utf8')
    const hovers = /@media \(hover: hover\) \{\n(?: .*\n|\n)*\}\n/g
    const lit = /\.th-(?:root|row|job|lines > li)\b[^{}]*:hover/
    expect([...css.matchAll(hovers)].filter(([block]) => lit.test(block)).length).toBeGreaterThan(0)
    expect(css.replace(hovers, '')).not.toMatch(lit)
  })
})
