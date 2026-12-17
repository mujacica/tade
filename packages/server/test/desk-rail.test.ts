import { TELL_MOST as PROTOCOL_TELL_MOST } from '@tade/protocol/place'
import { ASK_BOUND, BOUNDS } from '@tade/web'
import { describe, expect, it } from 'vitest'
import {
  agentsMoreOf,
  answeredByOne,
  answerOf,
  bodyOf,
  choicesOf,
  choicesWhy,
  elsewhere,
  HERE,
  heldLook,
  leftOutOf,
  monogram,
  pickedWith,
  picksReady,
  pressesOf,
  projectsOf,
  type RailAgent,
  type RailAsked,
  type RailLook,
  type RailPlace,
  STEER_MOST,
  screenOf,
  seenOf,
  sheetOf,
  standingOf,
  steerable,
  TELL_MOST,
  talkMoreOf,
  tilesOf,
  turnsOf,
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

  it('offers the options an agent put up as presses, and says why where one press cannot answer it', () => {
    const asked = {
      id: 'ask_1',
      kind: 'question' as const,
      says: 'Which store?',
      questions: [
        {
          ask: 'Which store?',
          header: null,
          many: false,
          options: [
            { label: 'EU', detail: null },
            { label: 'US', detail: 'the default' },
          ],
        },
      ],
      pressable: true,
      why: null,
    }
    const one = agent('shop/b', { can: ['reply'], asked })
    expect(choicesOf(one)).toEqual([
      { verb: 'reply', word: 'EU', detail: null, picks: [[0]] },
      { verb: 'reply', word: 'US', detail: 'the default', picks: [[1]] },
    ])
    expect(choicesWhy(one)).toBeNull()
    expect(bodyOf('reply', laptop(), one, 'k_12345678', { picks: [[1]] })).toMatchObject({
      asked: 'ask_1',
      picks: [[1]],
    })
    // One that takes several picks is no one press: it is picked in the sheet.
    const many = agent('shop/b', {
      can: ['reply'],
      asked: { ...asked, questions: [{ ...asked.questions[0]!, many: true }] },
    })
    expect(choicesOf(many)).toEqual([])
    expect(choicesWhy(many)).toBeNull()
    expect(sheetOf(many)?.id).toBe('ask_1')
    expect(sheetOf(one)).toBeNull()
    // A question with nothing to pick asks for words.
    const words = agent('shop/b', {
      can: ['reply'],
      asked: { ...asked, questions: [{ ...asked.questions[0]!, options: [] }] },
    })
    expect(choicesWhy(words)).toMatch(/asks for words/)
    expect(sheetOf(words)).toBeNull()
    // What the laptop said cannot be answered from away, in its words.
    const held = agent('shop/b', {
      can: ['reply'],
      asked: { ...asked, pressable: false, why: 'it is a plan' },
    })
    expect(choicesOf(held)).toEqual([])
    expect(choicesWhy(held)).toBe('it is a plan')
    const refused = agent('shop/b', {
      can: [],
      cannot: [{ verb: 'reply', why: 'its harness answers nothing from away' }],
      asked,
    })
    expect(choicesWhy(refused)).toBe('its harness answers nothing from away')
    expect(choicesWhy(agent('x'))).toBeNull()
  })

  it('picks several questions, or several options of one, in a sheet and sends them as one reply', () => {
    const two: RailAsked = {
      id: 'ask_2',
      kind: 'question',
      says: 'Where, and what?',
      questions: [
        {
          ask: 'Which stores?',
          header: 'Stores',
          many: true,
          options: [
            { label: 'EU', detail: null },
            { label: 'US', detail: null },
            { label: 'JP', detail: null },
          ],
        },
        {
          ask: 'Ship now?',
          header: null,
          many: false,
          options: [
            { label: 'Yes', detail: null },
            { label: 'No', detail: null },
          ],
        },
      ],
      pressable: true,
      why: null,
    }
    expect(answeredByOne(two)).toBe(false)
    expect(answeredByOne({ ...two, kind: 'permission' })).toBe(true)
    const a = agent('shop/b', { can: ['reply'], asked: two })
    expect(sheetOf(a)).toBe(two)
    expect(choicesOf(a)).toEqual([])
    // Many of the first, toggled on and off and kept in order; one of the second.
    let picks: number[][] = [[], []]
    expect(picksReady(two, picks)).toBe(false)
    picks = pickedWith(picks, two, 0, 2)
    picks = pickedWith(picks, two, 0, 0)
    expect(picks).toEqual([[0, 2], []])
    picks = pickedWith(picks, two, 0, 2)
    expect(picks).toEqual([[0], []])
    expect(picksReady(two, picks)).toBe(false)
    picks = pickedWith(picks, two, 1, 0)
    picks = pickedWith(picks, two, 1, 1)
    expect(picks).toEqual([[0], [1]])
    expect(picksReady(two, picks)).toBe(true)
    // Pressing the one picked of one again takes it off.
    expect(pickedWith(picks, two, 1, 1)).toEqual([[0], []])
    // All of it as one reply, naming what is up by its id and every pick by its place.
    expect(bodyOf('reply', laptop(), a, 'k_12345678', { picks })).toMatchObject({
      task: 'shop/b',
      asked: 'ask_2',
      picks: [[0], [1]],
    })
    // Not pressable, or not answerable from away: no sheet, and the laptop's words say why.
    expect(
      sheetOf(agent('shop/b', { can: ['reply'], asked: { ...two, pressable: false } })),
    ).toBeNull()
    expect(sheetOf(agent('shop/b', { can: [], asked: two }))).toBeNull()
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

  it('draws an opened agent’s screen and conversation as that laptop sent them, and what it left out', () => {
    const look: RailLook = {
      task: 'shop/a',
      here: true,
      screen: {
        lines: ['$ pnpm test', '<b>ok</b>'],
        at: '2026-12-16T09:12:00.000Z',
        above: 12,
        cut: 1,
        taken: 2,
      },
      why: null,
      conversation: {
        rev: 'c3',
        turns: [
          {
            id: '1',
            at: null,
            kind: 'sent',
            text: 'Fix the cart.',
            tool: null,
            brief: null,
            outcome: null,
            more: false,
          },
          {
            id: '2',
            at: null,
            kind: 'tool',
            text: null,
            tool: 'bash',
            brief: 'pnpm test',
            outcome: 'failed',
            more: false,
          },
          {
            id: '3',
            at: null,
            kind: 'reply',
            text: 'Fixed.',
            tool: null,
            brief: null,
            outcome: null,
            more: true,
          },
        ],
        more: 4,
        earlier: true,
        taken: 0,
      },
      unread: null,
    }
    const screen = screenOf(look)
    // Its rows as they came: drawn as text, so markup in them is only characters.
    expect(screen.lines).toEqual(['$ pnpm test', '<b>ok</b>'])
    expect(screen.notes).toEqual([
      '12 rows above these not shown.',
      '1 row cut at the width.',
      '2 things like a key or a path taken out there.',
    ])
    const talk = turnsOf(look)
    expect(talk.turns.map((one) => [one.head, one.text, one.how, one.more])).toEqual([
      ['Told', 'Fix the cart.', null, false],
      ['bash', 'pnpm test', 'failed', false],
      ['Said', 'Fixed.', null, true],
    ])
    expect(talk.notes).toEqual(['4 earlier turns not sent: the whole is on that machine.'])
    // Asked again with the revision held, it sends no turns, and the held ones stay.
    expect(seenOf(look)).toBe('c3')
    const again: RailLook = { ...look, conversation: { ...look.conversation!, turns: null } }
    expect(heldLook(look, again)?.conversation?.turns).toHaveLength(3)
    // Turns that moved replace what was held; a refusal keeps the last look.
    const moved: RailLook = {
      ...look,
      conversation: { ...look.conversation!, rev: 'c4', turns: [] },
    }
    expect(heldLook(look, moved)?.conversation?.turns).toEqual([])
    expect(heldLook(look, null)).toBe(look)
    expect(seenOf(null)).toBeNull()
    // Why there is nothing to draw, in words: never an empty screen.
    expect(screenOf({ ...look, screen: null, why: 'not read yet' }).notes).toEqual([
      'Its screen is being read there: a moment.',
    ])
    expect(turnsOf({ ...look, conversation: null, unread: 'could not read' }).notes).toEqual([
      'Its conversation could not be read there.',
    ])
    expect(screenOf({ ...look, here: false }).notes).toEqual(['That task is not there any more.'])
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
