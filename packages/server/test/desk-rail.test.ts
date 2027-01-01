import { TELL_MOST as PROTOCOL_TELL_MOST } from '@tade/protocol/place'
import { ASK_BOUND, BOUNDS } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { workPath } from '../../web/src/assets/next/agent-feed.js'
import { WHY } from '../../web/src/assets/next/agent-held.js'
import { eventsOf } from '../../web/src/assets/next/agent-items.js'
import {
  agentsMoreOf,
  answerOf,
  bodyOf,
  elsewhere,
  HERE,
  leftOutOf,
  lookAnswer,
  lookOfPath,
  monogram,
  pressesOf,
  projectsOf,
  type RailAgent,
  type RailPlace,
  readAnswer,
  readOfPath,
  STEER_MOST,
  standingOf,
  steerable,
  TELL_MOST,
  talkMoreOf,
  tilesOf,
  waitsOn,
  wordsRefusal,
} from '../src/desk/rail.js'

// The machine rail on the server's own page (R2): this server, then each of
// your own linked laptops, as `/v1/places` sends them. The words, the badges
// and the bodies a press on a laptop sends; the drawing is `rail-view.js`'s.

const agent = (task: string, over: Partial<RailAgent> = {}): RailAgent => ({
  task,
  title: null,
  mark: 'working',
  reason: 'working',
  movedAt: null,
  rev: `r-${task}`,
  queued: false,
  parked: false,
  can: ['park', 'stop'],
  cannot: [],
  ...over,
})

const here: RailPlace = {
  id: HERE,
  name: 'ipax',
  kind: 'this',
  state: 'live',
  asOf: null,
  said: null,
  inbox: null,
  rev: null,
  verbs: [],
  projects: [],
  talk: null,
}

const laptop = (over: Partial<RailPlace> = {}): RailPlace => ({
  id: 'a1b2c3d4e5f60708',
  name: 'Amirs-MacBook',
  kind: 'local',
  state: 'live',
  asOf: '2026-12-16T09:12:00.000Z',
  said: null,
  inbox: 2,
  rev: 40,
  verbs: ['park', 'stop'],
  projects: [
    {
      name: 'shop',
      title: 'Shop',
      rev: 'p1',
      can: [],
      cannot: [],
      agents: [
        agent('shop/a'),
        agent('shop/b', { mark: 'needs-you' }),
        agent('shop/c', { mark: 'failed' }),
      ],
    },
    { name: 'empty', title: null, rev: null, can: [], cannot: [], agents: [] },
  ],
  talk: [],
  ...over,
})

describe('the desk’s machine rail', () => {
  it('draws this server first with the page’s own Inbox, and a laptop by what it reported', () => {
    const tiles = tilesOf([here, laptop()], HERE, 3)
    expect(tiles.map((one) => [one.mono, one.on, one.badge?.text])).toEqual([
      ['IP', true, '3'],
      ['AM', false, '2'],
    ])
    expect(tiles[1]?.label).toBe('Amirs-MacBook, up, 2 waiting')
    expect(tiles[1]?.parts).toEqual(['up', '2 waiting'])
    // Nothing waiting is not said as a 0.
    expect(tilesOf([laptop({ inbox: 0 })], HERE, 0)[0]?.label).toBe('Amirs-MacBook, up')
    // Not counted is never drawn as nought.
    expect(tilesOf([laptop({ inbox: null })], HERE, 0)[0]?.badge).toBeNull()
    expect(tilesOf([laptop({ inbox: 120 })], HERE, 0)[0]?.badge).toEqual({ dot: true, text: '' })
  })

  it('says a laptop that went quiet is drawn from its last word, with when', () => {
    const asleep = laptop({ state: 'stale' })
    expect(tilesOf([asleep], HERE, 0, Date.parse('2026-12-16T10:00:00.000Z'))[0]?.label).toMatch(
      /^Amirs-MacBook, last heard .+, 2 waiting$/,
    )
    expect(standingOf(asleep)).toMatch(/^Asleep or away: drawn from what it said at /)
    expect(standingOf(laptop({ state: 'down', said: 'not linked now' }))).toBe('not linked now')
  })

  it('counts what needs you on every place but the one chosen, for the phone’s pill', () => {
    expect(elsewhere([here, laptop()], HERE, 3)).toBe(2)
    expect(elsewhere([here, laptop()], 'a1b2c3d4e5f60708', 3)).toBe(3)
  })

  it('lists what needs you first, and leaves out a project with nothing listed', () => {
    const [shop, ...rest] = projectsOf(laptop())
    expect(rest).toEqual([])
    expect(shop?.name).toBe('Shop')
    expect(shop?.agents.map((one) => one.task)).toEqual(['shop/b', 'shop/c', 'shop/a'])
  })

  it('offers only what the laptop said may be asked, and Stop with one more press', () => {
    expect(pressesOf(agent('x', { can: ['stop', 'merge'] }))).toEqual([
      { verb: 'stop', word: 'Stop', sure: true },
    ])
    expect(pressesOf(agent('x', { parked: true, can: ['park'] }))[0]?.word).toBe('Pick up again')
  })

  it('sends a press with the laptop’s own revisions and `place`, or nothing where it said none', () => {
    const one = laptop()
    const a = agent('shop/a')
    expect(bodyOf('park', one, a, 'k_12345678')).toEqual({
      place: 'a1b2c3d4e5f60708',
      task: 'shop/a',
      was: 'r-shop/a',
      key: 'k_12345678',
      rev: 40,
      parked: true,
    })
    expect(bodyOf('stop', one, a, 'k_12345678')).toMatchObject({ confirm: true })
    expect(bodyOf('park', laptop({ rev: null }), a, 'k')).toBeNull()
    expect(bodyOf('park', one, agent('x', { rev: null }), 'k')).toBeNull()
  })

  it('answers what an agent waits on there: Allow only for a command shown whole, Deny for any', () => {
    const can = ['answer', 'park']
    const whole = agent('shop/b', {
      can,
      approval: { id: 'call_1', tool: 'bash', command: 'pnpm test', notShown: 0 },
    })
    expect(pressesOf(whole).map((one) => [one.verb, one.word, one.allow])).toEqual([
      ['answer', 'Allow', true],
      ['answer', 'Deny', false],
      ['park', 'Set aside', undefined],
    ])
    expect(waitsOn(whole)).toEqual({ tool: 'bash', command: 'pnpm test', whole: true })
    // Not all of it was sent: denied from here, allowed only at that machine.
    const cut = agent('shop/b', {
      can,
      approval: { id: 'call_1', tool: 'bash', command: 'pnpm test', notShown: 40 },
    })
    expect(pressesOf(cut).map((one) => one.word)).toEqual(['Deny', 'Set aside'])
    expect(waitsOn(cut)?.whole).toBe(false)
    // A laptop that did not say `answer` may be asked is offered neither.
    expect(pressesOf({ ...whole, can: ['park'] }).map((one) => one.verb)).toEqual(['park'])
    // The body names the approval by its own id, so a key never allows the next one.
    expect(bodyOf('answer', laptop(), whole, 'k_12345678', { allow: true })).toEqual({
      place: 'a1b2c3d4e5f60708',
      task: 'shop/b',
      was: 'r-shop/b',
      key: 'k_12345678',
      rev: 40,
      approval: 'call_1',
      allow: true,
    })
    expect(bodyOf('answer', laptop(), agent('x'), 'k_12345678', { allow: true })).toBeNull()
  })

  it('says what a laptop’s report left out, on its tile and its screen', () => {
    const cut = laptop({
      projectsMore: 2,
      talkMore: 30,
      projects: [
        {
          name: 'shop',
          title: 'Shop',
          rev: 'p1',
          can: [],
          cannot: [],
          agents: [agent('shop/a')],
          agentsMore: 1,
        },
        { name: 'site', title: null, rev: null, can: [], cannot: [], agents: [], agentsMore: 4 },
      ],
    })
    expect(leftOutOf(cut)).toEqual(['+2 more projects', '+5 more agents'])
    expect(tilesOf([cut], HERE, 0)[0]?.label).toBe(
      'Amirs-MacBook, up, 2 waiting, +2 more projects, +5 more agents not sent',
    )
    expect(talkMoreOf(cut)).toMatch(/^\+30 earlier lines not sent/)
    // A project whose agents were all left out is still drawn, with its count.
    const shown = projectsOf(cut)
    expect(shown.map((one) => [one.name, one.more])).toEqual([
      ['Shop', 1],
      ['site', 4],
    ])
    expect(agentsMoreOf(shown[0]!)).toMatch(/^\+1 more agent not sent/)
    // Nothing left out says nothing.
    expect(leftOutOf(laptop())).toEqual([])
    expect(talkMoreOf(laptop())).toBeNull()
    expect(agentsMoreOf({ more: 0 })).toBeNull()
  })

  it('carries what the away view’s work view asks to that laptop as a read, and nothing else', () => {
    const at = workPath('shop/a b')
    expect(readOfPath('GET', `${at}?limit=100`)).toEqual({
      name: 'work',
      task: 'shop/a b',
      n: null,
      query: 'limit=100',
    })
    expect(readOfPath('GET', `${at}/at/7?record=r1&text=0&from=0`)).toEqual({
      name: 'work text',
      task: 'shop/a b',
      n: 7,
      query: 'record=r1&text=0&from=0',
    })
    expect(readOfPath('GET', `${at}/find?q=cart`)?.name).toBe('work find')
    // What a gate makes of its work, and never one of its pictures.
    const looks = '/api/agent/shop/a/looks'
    expect(readOfPath('GET', `${looks}?at=7`)).toEqual({
      name: 'gate looks',
      task: 'shop/a',
      n: null,
      query: 'at=7',
    })
    expect(readOfPath('GET', `${looks}/7/picture?file=a.png`)).toBeNull()
    // A stream, a picture, another route, a write or a broken name is never carried.
    for (const path of [
      `${at}/stream`,
      `${at}/picture/1-0`,
      '/api/devices',
      '/api/agent/shop/%E0/work',
    ])
      expect(readOfPath('GET', path)).toBeNull()
    expect(readOfPath('POST', at)).toBeNull()
    // The conversation, where its harness gives no events, is a look with what is held.
    expect(lookOfPath('GET', '/api/agent/shop/a?seen=c3')).toEqual({ task: 'shop/a', seen: 'c3' })
    expect(lookOfPath('GET', `${at}`)).toBeNull()
  })

  it('hands the work view a read’s answer as its route would, and a refusal in its own words', () => {
    const page = { events: [{ n: 1 }], record: 'r1', why: null }
    expect(readAnswer({ body: JSON.stringify(page), refused: null })).toEqual({
      status: 200,
      body: page,
    })
    const down = readAnswer({ body: null, refused: 'ipax is not linked right now, so …' })
    expect(down.body).toMatchObject({ why: 'down', events: [] })
    expect(WHY[down.body.why]).toBeTruthy()
    const older = readAnswer({ body: null, refused: 'ipax runs an older Tade, which …' })
    expect(older.body.why).toBe('older')
    const odd = readAnswer({ body: null, refused: 'it broke there' })
    expect(odd.body).toMatchObject({ why: 'unread', said: 'it broke there' })
    // An answer that is not JSON is said as not read, with what failed.
    const bad = readAnswer({ body: '{', refused: null })
    expect(bad.body.why).toBe('unread')
    expect(bad.body.said).toMatch(/did not read/)
    // A look's turns in the away view's own shape, so its plain conversation draws them.
    const told = lookAnswer({
      agent: {
        task: 'shop/a',
        here: true,
        screen: null,
        why: 'no agent',
        conversation: {
          rev: 'c3',
          turns: [
            {
              id: '1',
              at: null,
              kind: 'reply',
              text: 'Fixed.',
              tool: null,
              brief: null,
              outcome: null,
              more: true,
            },
          ],
          more: 0,
          earlier: true,
          taken: 0,
        },
        unread: null,
      },
      refused: null,
    })
    expect(eventsOf(told.body.conversation.turns)).toEqual([
      {
        n: 0,
        at: null,
        kind: 'reply',
        message: null,
        text: { words: 'Fixed.', more: 0, text: 0 },
        part: null,
      },
    ])
    expect(told.body.conversation).toMatchObject({ rev: 'c3', before: '' })
    expect(lookAnswer({ agent: null, refused: 'gone' }).body).toEqual({ conversation: null })
  })

  it('says words to an agent there only where it said it takes them, as they were typed', () => {
    expect(steerable(agent('x', { can: ['steer'] }))).toBe(true)
    expect(steerable(agent('x'))).toBe(false)
    const said = '  look at the cart first\n'
    expect(bodyOf('steer', laptop(), agent('shop/a'), 'k_12345678', { said })).toMatchObject({
      task: 'shop/a',
      said,
    })
    expect(bodyOf('steer', laptop(), agent('shop/a'), 'k_12345678', { said: '  ' })).toBeNull()
  })

  it('refuses words that are nothing or too many, before anything is sent', () => {
    expect(wordsRefusal('   ', TELL_MOST)).toMatch(/Say something/)
    expect(wordsRefusal('x'.repeat(STEER_MOST + 1), STEER_MOST)).toMatch(/at most/)
    expect(wordsRefusal('What is running?', TELL_MOST)).toBeNull()
    // The page's bounds are the protocol's and the verb's, spelt again because a browser imports no `.ts`.
    expect(TELL_MOST).toBe(PROTOCOL_TELL_MOST)
    expect(PROTOCOL_TELL_MOST).toBe(ASK_BOUND)
    expect(STEER_MOST).toBe(BOUNDS.said)
  })

  it('says what a press came to in the laptop’s own words', () => {
    expect(answerOf({ outcome: { did: true, rev: 'r2', said: 'parked' }, refused: null })).toEqual({
      ok: true,
      said: 'parked',
    })
    expect(answerOf({ outcome: null, refused: 'that task moved on' })).toEqual({
      ok: false,
      said: 'that task moved on',
    })
  })

  it('makes two letters of any name', () => {
    expect(monogram('studio-mac')).toBe('SM')
    expect(monogram('ipax')).toBe('IP')
    expect(monogram('')).toBe('?')
  })
})
