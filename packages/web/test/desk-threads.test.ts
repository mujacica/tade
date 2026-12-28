import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { readThreadSay } from '../src/asked.ts'
import { HOME, pathOf, placeOf } from '../src/assets/next/place.js'
import {
  agoOf,
  authorOf,
  automationRows,
  cardRow,
  dayOf,
  headOf,
  markOf,
  messagesOf,
  pressesOf,
  projectsIn,
  railOf,
  repliesSaid,
  rowOf,
  rowsOf,
  smallCount,
  threadsPath,
  yoursOf,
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

describe('a channel’s threads', () => {
  it('draws each as Slack’s stream does: who began it, when, what; then its replies', () => {
    const opened = {
      ...APNS,
      opening: { at: ago(30), by: 'device', says: 'Start an agent on\nthe APNs sender' },
      replies: 3,
    }
    const row = rowOf(opened, 'channel:releases', NOW)
    expect(row).toMatchObject({
      mark: { glyph: '?', tone: 'need' },
      by: 'you',
      author: 'You',
      says: 'Start an agent on the APNs sender',
      about: 'apns-push-sender · task · tade',
      replies: '3 replies · last reply 2m',
      n: '2',
      loud: true,
    })
    expect(row.clock).toMatch(/^\d\d:\d\d$/)
    // From an older Tade, with no first line: its title is the words, its newest speaker the name.
    expect(rowOf(APNS, 'channel:releases', NOW)).toMatchObject({
      author: 'apns-push-sender',
      says: 'apns-push-sender',
      about: 'task · tade',
      replies: '1 reply · last reply 2m',
    })
    // Linked from another channel, and quiet: said, and its count never loud.
    const quiet = rowOf(NOTICE, 'channel:releases', NOW)
    expect(quiet.about).toBe('finding · tade · linked · quiet')
    expect(quiet).toMatchObject({ mark: { glyph: '◆' }, n: '', loud: false })
    // Begun on Slack, on a Tade Server: marked with where it came from, as the window marks it.
    expect(rowOf({ ...APNS, via: 'slack' }, 'channel:releases', NOW).about).toBe('slack · tade')
    expect(rowOf({ ...DIGEST, replies: 0 }, 'channel:releases', NOW)).toMatchObject({
      mark: { glyph: '○' },
      replies: '',
    })
    expect(repliesSaid(1, ago(0), NOW)).toBe('1 reply · last reply now')
  })

  it('gathers the threads you are in across channels, newest first, each once', () => {
    const followed = thread('topic:f1', {
      followed: true,
      last: { at: ago(1), by: 'tade', says: 'x' },
    })
    const yours = yoursOf([
      [APNS, DIGEST, followed],
      [APNS, NOTICE],
    ])
    expect(yours.map((one) => one.key)).toEqual([followed.key, APNS.key])
  })

  it('marks ★ pinned, ✓ done by its task’s row, and asks-you above both', () => {
    expect(markOf(thread('topic:a', { pinned: true })).glyph).toBe('★')
    expect(markOf(thread('task:x/y'), true).glyph).toBe('✓')
    expect(markOf(thread('task:x/y', { waiting: 1, pinned: true }), true).glyph).toBe('?')
    expect(markOf(thread('topic:b')).glyph).toBe('·')
  })

  it('takes a project as a filter on the list, never as a place', () => {
    const threads = [APNS, DIGEST, thread('topic:free')]
    expect(projectsIn(threads)).toEqual(['tade', 'vrolta'])
    expect(rowsOf(threads, 'channel:releases', 'vrolta', NOW).map((one) => one.key)).toEqual([
      DIGEST.key,
    ])
    expect(rowsOf(threads, 'channel:releases', '', NOW)).toHaveLength(3)
    // Oldest first, as Slack's stream is, so the newest is by the box, whatever order they came in.
    expect(rowsOf([APNS, DIGEST], 'channel:releases', '', NOW).map((one) => one.key)).toEqual([
      DIGEST.key,
      APNS.key,
    ])
    const done = rowsOf([APNS, DIGEST], 'channel:releases', '', NOW, (task) => task === 'nobody')
    expect(done.map((one) => one.mark.glyph)).toEqual(['○', '?'])
  })

  it('says how long ago in the fewest characters', () => {
    expect(agoOf(ago(0), NOW)).toBe('now')
    expect(agoOf(ago(59), NOW)).toBe('59m')
    expect(agoOf(ago(60 * 47), NOW)).toBe('47h')
    expect(agoOf(ago(60 * 72), NOW)).toBe('3d')
    expect(agoOf(null, NOW)).toBe('')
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
    expect(authorOf({ by: 'agent' }, thread('topic:x'))).toBe('agent')
    expect(
      messagesOf({
        thread: topic,
        lines: [{ seq: 1, at: ago(1), by: 'agent', kind: 'said', says: 'hi' }],
      })[0]?.reply,
    ).toBe(true)
  })

  it('heads a thread with its kind, project, home, links and how it stands', () => {
    const linked = { ...APNS, linkedInto: ['channel:general'] }
    expect(headOf(linked, PLACES.channels)).toEqual({
      chips: [
        { said: 'task', tone: '' },
        { said: 'tade', tone: '' },
        { said: 'asks you', tone: 'need' },
      ],
      where: 'in #releases · linked into #general',
    })
    expect(headOf(null, [])).toEqual({ chips: [], where: '' })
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

  it('keeps a channel, a thread and a project filter in the address', () => {
    const at = { ...HOME, view: 'threads', of: 'channel:releases', at: APNS.key, project: 'tade' }
    expect(placeOf(pathOf(at).slice(1))).toEqual(at)
    expect(placeOf('?v=threads')).toMatchObject({ view: 'threads', of: '', at: '', project: null })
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
  Reflect.set(globalThis, 'matchMedia', () => ({ matches: !wide }))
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

describe('the screen', () => {
  it('opens on #general on a desk: the rail, its threads and their filter, and reads nothing twice in a beat', async () => {
    const m = machine()
    // The places first, then the default channel they name, then each drawn.
    for (let n = 0; n < 3; n += 1) {
      m.at({})
      await settled()
    }
    const node = m.shell.node
    expect(doc.head.querySelector('link')?.getAttribute('href')).toBe('/assets/next/threads.css')
    const names = node.querySelectorAll('.th-rail li a').map((one) => one.textContent)
    expect(names).toEqual(['★Release 0.6.0', '#general2', '#releases3', '#quiet'])
    // Threads, as Slack's: the ones you are in, across channels, with how many have something unread.
    expect(node.querySelector('.th-rail > a')?.textContent).toBe('≡Threads5')
    expect(node.querySelector('.th-rail > a')?.getAttribute('href')).toBe('/?v=threads&w=yours')
    // The open channel heads its list with how many threads it holds, and the third column waits.
    // Its slim head says how many threads; the projects are its filter, behind ⋯.
    expect(node.querySelector('.th-hd p')?.textContent).toBe('4 threads')
    expect(node.querySelector('.th-talk .th-none b')?.textContent).toBe('Pick a thread')
    // A stream of messages, oldest first, each saying what it is about and its replies.
    expect(texts(node.querySelectorAll('.th-stream .th-about'))).toEqual([
      '○ automation · vrolta · linked',
      '? task · tade · linked',
    ])
    // From an older Tade, with no first line: the title is the words, never said twice.
    expect(texts(node.querySelectorAll('.th-stream .th-says'))).toEqual([
      'Weekday digest',
      'apns-push-sender',
    ])
    expect(node.querySelector('.th-said')?.textContent).toBe('2 earlier threads are not shown.')
    expect(node.querySelector('.th-list .th-box textarea')?.getAttribute('placeholder')).toBe(
      'Message #general',
    )
    // No tabs: the filter and the Automations wait behind the head's ⋯.
    expect(node.querySelector('.th-tabs')).toBeNull()
    expect(node.querySelector('.th-info')?.hidden).toBe(true)
    expect(texts(node.querySelectorAll('select option'))).toEqual([
      'Every project',
      'tade',
      'vrolta',
    ])
    // A link to a thread keeps the channel it was opened from.
    expect(node.querySelectorAll('.th-stream a')[1]?.getAttribute('href')).toBe(
      '/?v=threads&w=channel:general&at=task:tade/apns-push-sender',
    )
    const gets = m.asked.filter((one) => one.method === 'GET').map((one) => one.path)
    expect(gets).toEqual([
      '/api/threads?of=places',
      '/api/threads?of=threads&channel=channel%3Ageneral',
    ])
  })

  it('opens on the rail on a phone, then one column at a time as far as the address goes', async () => {
    wide = false
    const m = machine()
    m.at({})
    await settled()
    m.at({})
    const grid = m.shell.node.querySelector('.th-grid')
    expect(grid?.dataset.depth).toBe('rail')
    m.at({ of: 'channel:releases' })
    expect(grid?.dataset.depth).toBe('list')
    m.at({ of: 'channel:releases', at: APNS.key })
    expect(grid?.dataset.depth).toBe('thread')
  })

  it('draws a question once, as a card answered by the Inbox’s own press, with the way to the Inbox', async () => {
    const m = machine()
    m.at({ of: 'channel:general', at: APNS.key })
    await settled()
    m.at({ of: 'channel:general', at: APNS.key })
    const node = m.shell.node
    expect(node.querySelectorAll('.th-card')).toHaveLength(1)
    const presses = node.querySelectorAll('.th-card button')
    expect(texts(presses)).toEqual(['Generic unless push_details ★', 'Always name the task'])
    expect(node.querySelector('.th-card a')?.textContent).toBe('also in Inbox ›')
    expect(node.querySelector('.th-card a')?.getAttribute('href')).toBe('/?i=asked:q1')
    presses[0]?.dispatchEvent(new StillEvent('click'))
    await settled()
    const posted = m.asked.filter((one) => one.path !== '/api/act/thread' && one.method === 'POST')
    expect(posted[0]).toMatchObject({
      path: '/api/act/question',
      body: { id: 'q1', picked: 0, machine: 'here' },
    })
  })

  it('starts a thread in the open channel, or makes a channel, from the sidebar’s top', async () => {
    const m = machine()
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:releases' })
      await settled()
    }
    const node = m.shell.node
    const [thread, channel] = node.querySelectorAll('.th-new button')
    const box = node.querySelector('.th-make')
    const name = node.querySelector('.th-make input')
    if (box === null || name === null) throw new Error('no box')
    thread?.dispatchEvent(new StillEvent('click'))
    expect(box.hidden).toBe(false)
    name.value = 'Release 2.4'
    box.dispatchEvent(new StillEvent('submit'))
    await settled()
    channel?.dispatchEvent(new StillEvent('click'))
    name.value = '#incidents'
    box.dispatchEvent(new StillEvent('submit'))
    await settled()
    const posted = m.asked.filter((one) => one.method === 'POST')
    expect(posted.map((one) => [one.path, one.body.change, one.body.channel])).toEqual([
      ['/api/act/thread', 'start', 'channel:releases'],
      ['/api/act/channel', 'make', ''],
    ])
    expect(posted[0]?.body.title).toBe('Release 2.4')
    expect(posted[1]?.body.name).toBe('incidents')
    // No second way back in a column: the screen's head has the one arrow (`ctx.back`).
    expect(node.querySelector('.th-back')).toBeNull()
  })

  it('starts a thread on its first line, and its own agent on that line where the switch is on', async () => {
    const m = machine()
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:general' })
      await settled()
    }
    const node = m.shell.node
    const box = node.querySelector('.th-make')
    const [name, agent] = node.querySelectorAll('.th-make input')
    const first = node.querySelector('.th-make textarea')
    if (box === null || name === undefined || agent === undefined || first === null)
      throw new Error('no box')
    node.querySelectorAll('.th-new button')[0]?.dispatchEvent(new StillEvent('click'))
    expect(first.hidden).toBe(false)
    expect(agent.checked).toBe(false)
    name.value = 'Fan noise'
    first.value = 'Why is the fan loud?'
    agent.checked = true
    box.dispatchEvent(new StillEvent('submit'))
    await settled()
    const posted = m.asked.filter((one) => one.method === 'POST')
    expect(posted.map((one) => one.path)).toEqual(['/api/act/thread', '/api/act/threadagent'])
    expect(posted[0]?.body).toMatchObject({ title: 'Fan noise', text: 'Why is the fan loud?' })
    // The agent is told the first line, against the new topic as the machine reads it now.
    expect(posted[1]?.body).toMatchObject({
      change: 'start',
      thread: 'topic:fan01',
      said: 'Why is the fan loud?',
      was: APNS.rev,
    })
    expect(m.asked.some((one) => one.path === '/api/threads?of=thread&thread=topic%3Afan01')).toBe(
      true,
    )
    expect(m.place().at).toBe('topic:fan01')
    // With the switch off, a thread starts and no agent does; a channel has neither.
    node.querySelectorAll('.th-new button')[0]?.dispatchEvent(new StillEvent('click'))
    expect(agent.checked).toBe(false)
    name.value = 'Quiet one'
    box.dispatchEvent(new StillEvent('submit'))
    await settled()
    node.querySelectorAll('.th-new button')[1]?.dispatchEvent(new StillEvent('click'))
    expect(first.hidden).toBe(true)
    const after = m.asked.filter((one) => one.method === 'POST').map((one) => one.path)
    expect(after).toEqual(['/api/act/thread', '/api/act/threadagent', '/api/act/thread'])
    expect(m.asked.filter((one) => one.method === 'POST')[2]?.body.text).toBe('')
  })

  it('says its agent was not started where the new thread could not be read, and starts none', async () => {
    const m = machine()
    m.answers.unread = 'thread'
    m.at({ of: 'channel:general' })
    await settled()
    const node = m.shell.node
    const box = node.querySelector('.th-make')
    const [name, agent] = node.querySelectorAll('.th-make input')
    if (box === null || name === undefined || agent === undefined) throw new Error('no box')
    node.querySelectorAll('.th-new button')[0]?.dispatchEvent(new StillEvent('click'))
    name.value = 'Fan noise'
    agent.checked = true
    box.dispatchEvent(new StillEvent('submit'))
    await settled()
    const posted = m.asked.filter((one) => one.method === 'POST').map((one) => one.path)
    expect(posted).toEqual(['/api/act/thread'])
    expect(m.announced.at(-1)).toBe('started. Its agent was not started: no')
    // The thread itself was started, so it is opened.
    expect(m.place().at).toBe('topic:fan01')
  })

  it('starts no agent where the thread was refused, and keeps the box open', async () => {
    const m = machine()
    m.answers.refuse = true
    m.at({ of: 'channel:general' })
    await settled()
    const node = m.shell.node
    const box = node.querySelector('.th-make')
    const [name, agent] = node.querySelectorAll('.th-make input')
    if (box === null || name === undefined || agent === undefined) throw new Error('no box')
    node.querySelectorAll('.th-new button')[0]?.dispatchEvent(new StillEvent('click'))
    name.value = 'Fan noise'
    agent.checked = true
    box.dispatchEvent(new StillEvent('submit'))
    await settled()
    const posted = m.asked.filter((one) => one.method === 'POST').map((one) => one.path)
    expect(posted).toEqual(['/api/act/thread'])
    expect(box.hidden).toBe(false)
    expect(m.place().at).toBe('')
  })

  it('says a thread seen once its newest line is shown, pins it from its head, and divides by day', async () => {
    const m = machine()
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:general', at: APNS.key })
      await settled()
    }
    const acts = () => m.asked.filter((one) => one.path === '/api/act/thread')
    // Two unread, looked at: one `seen`, against the rev drawn, never once a beat.
    expect(acts().map((one) => [one.body.change, one.body.thread, one.body.was])).toEqual([
      ['seen', APNS.key, APNS.rev],
    ])
    const node = m.shell.node
    expect(texts(node.querySelectorAll('.th-chip'))).toEqual(['task', 'tade', 'asks you'])
    // Its first message, then how many replies, as Slack's thread opens.
    expect(texts(node.querySelectorAll('.th-day'))).toEqual(['1 reply'])
    const [pin, mute] = node.querySelectorAll('.th-acts button')
    expect(texts([pin, mute] as StillElement[])).toEqual(['☆ Pin', 'Mute'])
    pin?.dispatchEvent(new StillEvent('click'))
    await settled()
    mute?.dispatchEvent(new StillEvent('click'))
    await settled()
    expect(acts().map((one) => one.body.change)).toEqual(['seen', 'pin', 'mute'])
  })

  it('says why a column is empty, with the one thing to do there', async () => {
    const m = machine()
    m.answers.threads = {
      channel: 'channel:quiet',
      threads: [],
      left: 0,
      automations: [],
      why: null,
    }
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:quiet' })
      await settled()
    }
    const none = m.shell.node.querySelectorAll('.th-none')[0]
    expect(none?.hidden).toBe(false)
    expect(none?.querySelector('b')?.textContent).toBe('No threads in #quiet yet')
    none?.querySelector('button')?.dispatchEvent(new StillEvent('click'))
    expect(m.shell.node.querySelector('.th-make')?.hidden).toBe(false)
  })

  it('starts a thread where its Where chip says, and a new channel from the same row', async () => {
    const m = machine()
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:general' })
      await settled()
    }
    const node = m.shell.node
    node.querySelectorAll('.th-new button')[0]?.dispatchEvent(new StillEvent('click'))
    const chips = () => node.querySelectorAll('.th-where button')
    // The open channel first picked, every channel offered, and a new one last.
    expect(texts(chips())).toEqual(['#general', '#releases', '#quiet', '＋ new channel'])
    expect(chips()[0]?.classList.contains('on')).toBe(true)
    chips()[1]?.dispatchEvent(new StillEvent('click'))
    expect(chips()[1]?.classList.contains('on')).toBe(true)
    const box = node.querySelector('.th-make')
    const name = node.querySelector('.th-make input')
    if (box === null || name === null) throw new Error('no box')
    name.value = 'Release 2.4'
    box.dispatchEvent(new StillEvent('submit'))
    await settled()
    const started = m.asked.find((one) => one.path === '/api/act/thread')
    expect(started?.body).toMatchObject({ change: 'start', channel: 'channel:releases' })
    expect(m.place().of).toBe('channel:releases')
    node.querySelectorAll('.th-new button')[0]?.dispatchEvent(new StillEvent('click'))
    chips()[3]?.dispatchEvent(new StillEvent('click'))
    expect(name.getAttribute('placeholder')).toBe('Channel name')
  })

  it('links a thread into another channel, opens its task’s agent, and stops it after asking', async () => {
    const m = machine()
    const row = {
      kind: 'task',
      id: APNS.task,
      task: { id: APNS.task, rev: 'a1', can: [{ verb: 'stop' }], cannot: [] },
    }
    const rows = m.ctx.rows
    m.ctx.rows = () => [...rows(), row]
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:releases', at: APNS.key })
      await settled()
    }
    const node = m.shell.node
    const acts = node.querySelector('.th-acts')
    const [, , link] = acts?.querySelectorAll('button') ?? []
    const linking = acts?.querySelector('.th-where')
    expect(link?.hidden).toBe(false)
    expect(linking?.hidden).toBe(true)
    link?.dispatchEvent(new StillEvent('click'))
    expect(linking?.hidden).toBe(false)
    // Every channel it is not filed in yet: its home, #releases, is not offered.
    expect(texts(linking?.querySelectorAll('button') ?? [])).toEqual(['#general', '#quiet'])
    linking?.querySelectorAll('button')[0]?.dispatchEvent(new StillEvent('click'))
    await settled()
    const linked = m.asked.find((one) => one.body?.change === 'link')
    expect(linked?.body).toMatchObject({ thread: APNS.key, channel: 'channel:general', was: 'r1' })
    const open = acts?.querySelector('a')
    expect(open?.hidden).toBe(false)
    expect(open?.getAttribute('href')).toBe('/?t=tade/apns-push-sender')
    const stop = [...(acts?.querySelectorAll('button') ?? [])].find((one) =>
      one.textContent.startsWith('Stop'),
    )
    expect(stop?.hidden).toBe(false)
    stop?.dispatchEvent(new StillEvent('click'))
    await settled()
    expect(m.asked.some((one) => one.path === '/api/act/stop')).toBe(false)
    stop?.dispatchEvent(new StillEvent('click'))
    await settled()
    const stopped = m.asked.find((one) => one.path === '/api/act/stop')
    expect(stopped?.body).toMatchObject({ task: APNS.task, was: 'a1', confirm: true })
  })

  it('stops a topic’s own agent, and offers no Open agent or Stop where there is nothing to stop', async () => {
    const m = machine()
    const topic = thread('topic:fan01', {
      agent: { id: 'here/fan01', state: 'running', harness: 'durable', cwd: '~', since: null },
    })
    m.answers.thread = { thread: topic, lines: [], left: 0, agentWords: 'read', why: null }
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:general', at: topic.key })
      await settled()
    }
    const acts = m.shell.node.querySelector('.th-acts')
    expect(acts?.querySelector('a')?.hidden).toBe(true)
    const stop = [...(acts?.querySelectorAll('button') ?? [])].find((one) =>
      one.textContent.startsWith('Stop'),
    )
    stop?.dispatchEvent(new StillEvent('click'))
    stop?.dispatchEvent(new StillEvent('click'))
    await settled()
    const stopped = m.asked.find((one) => one.path === '/api/act/threadagent')
    expect(stopped?.body).toMatchObject({ change: 'stop', thread: 'topic:fan01', was: 'r1' })
    m.answers.thread = {
      thread: { ...topic, agent: { ...topic.agent, state: 'stopped' } },
      lines: [],
      left: 0,
      agentWords: 'read',
      why: null,
    }
    for (let n = 0; n < 2; n += 1) {
      m.at({ of: 'channel:general', at: 'topic:fan02' })
      await settled()
    }
    expect(stop?.hidden).toBe(true)
  })

  it('lists a channel’s Automations behind its head’s ⋯, each leading to its project’s', async () => {
    const m = machine()
    m.answers.threads = {
      channel: 'channel:general',
      threads: [APNS],
      left: 0,
      automations: [{ id: 'digest', name: 'Weekday digest', project: 'vrolta', posts: {} }],
      why: null,
    }
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:general' })
      await settled()
    }
    const node = m.shell.node
    const info = node.querySelector('.th-info')
    expect(info?.hidden).toBe(true)
    node.querySelector('.th-list header .th-i')?.dispatchEvent(new StillEvent('click'))
    m.at({ of: 'channel:general' })
    expect(info?.hidden).toBe(false)
    expect(info?.querySelector('h4')?.textContent).toBe('Automations')
    expect(texts(info?.querySelectorAll('b') ?? [])).toEqual(['Weekday digest'])
    expect(info?.querySelector('a')?.getAttribute('href')).toBe('/?v=schedules&at=vrolta')
    // Moving elsewhere puts them away again.
    m.at({ of: 'channel:releases' })
    expect(info?.hidden).toBe(true)
  })

  it('begins a thread from the channel’s own box, its first line its title', async () => {
    const m = machine()
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:general' })
      await settled()
    }
    const box = m.shell.node.querySelector('.th-list .th-box textarea')
    if (box === null) throw new Error('no box')
    box.value = 'Why is the fan loud?\nIt started today'
    box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))
    await settled()
    const started = m.asked.find((one) => one.path === '/api/act/thread')
    expect(started?.body).toMatchObject({
      change: 'start',
      channel: 'channel:general',
      title: 'Why is the fan loud?',
      text: 'Why is the fan loud?\nIt started today',
    })
    expect(box.value).toBe('')
    expect(m.place().at).toBe('topic:fan01')
  })

  it('names where you are in the one head on a phone, its back arrow the only one', async () => {
    wide = false
    const m = machine()
    for (let n = 0; n < 3; n += 1) {
      m.at({ of: 'channel:releases' })
      await settled()
    }
    expect([m.shell.title.textContent, m.shell.sub.textContent]).toEqual(['#releases', '4 threads'])
    m.at({})
    expect([m.shell.title.textContent, m.shell.sub.textContent]).toEqual(['Threads', '3 channels'])
  })

  it('says a reply where it is typed, once, with the key again where no answer came', async () => {
    const m = machine()
    m.at({ of: 'channel:general', at: APNS.key })
    await settled()
    const box = m.shell.node.querySelector('.th-talk .th-box textarea')
    if (box === null) throw new Error('no box')
    box.value = 'Generic'
    box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))
    await settled()
    const said = m.asked.find((one) => one.path === '/api/ask/thread')
    expect(said?.body).toMatchObject({ thread: APNS.key, said: 'Generic', was: 'thread', rev: 3 })
    expect(box.value).toBe('')
  })

  it('lists on a slash what whoever the thread’s lines go to can be asked for, and Enter chooses', async () => {
    // Its sheet is there, so nothing waits for one to load.
    const sheet = doc.createElement('link')
    sheet.className = 'trigger-sheet'
    doc.head.append(sheet)
    const m = machine()
    m.answers.skills = [
      { word: 'deploy', name: 'deploy', about: 'Ships it.', from: 'tade', off: null },
    ]
    m.at({ of: 'channel:general', at: APNS.key })
    await settled()
    const talk = m.shell.node.querySelector('.th-talk') as StillElement
    const box = talk.querySelector('.th-box textarea') as StillElement
    box.value = '/de'
    box.dispatchEvent(Object.assign(new StillEvent('input'), { inputType: 'insertText' }))
    await vi.waitUntil(() => talk.querySelector('.trigger-row') !== null, { timeout: 10_000 })
    // Asked of this thread, whoever answers in it: its agent's skills, else its orchestrator's.
    const read = m.asked.find((one) => one.path.startsWith('/api/thread/skills'))
    expect(read?.path).toBe(`/api/thread/skills?thread=${encodeURIComponent(APNS.key)}`)
    expect(talk.querySelector('.trigger-row b')?.textContent).toBe('/deploy')
    box.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter' }))
    expect(box.value).toBe('/deploy ')
    // Chosen, never sent: the words are still the person's to finish.
    expect(m.asked.some((one) => one.path === '/api/ask/thread')).toBe(false)
  })
})
