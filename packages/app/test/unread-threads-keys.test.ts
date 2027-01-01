import { describe, expect, it } from 'vitest'
import { caughtFrom, type UnreadView } from '../src/catch-up.ts'
import { type AppState, initialState } from '../src/model.ts'
import { THREADS_ACTIONS } from '../src/view/threads.ts'
import { draw } from '../src/view.ts'
import { Keyboard } from '../src/wire/keyboard.ts'
import { frame } from './screens/scenarios/fixtures.ts'
import { PROJECTS, threadsFacts } from './screens/scenarios/threads.ts'
import { UNREAD_LINES } from './screens/scenarios/unread-threads.ts'

// What each key runs over the list of every channel's threads and over a card, and that
// whatever a key does there is pressed with the mouse too.

const facts = threadsFacts(UNREAD_LINES, PROJECTS, [])
const catching = caughtFrom(facts)
if (catching === null) throw new Error('nothing is new')
const LIST: UnreadView = { pick: 'topic:b22y', scroll: 0 }
const CARD: UnreadView = { pick: null, scroll: 0, catching }

const on = (all: UnreadView, thread: string | null = null): AppState => ({
  ...initialState(),
  side: 'threads',
  threads: { place: 'channel:general', thread, all },
})

/** What a key runs there; `scroll` where it moves the card. */
function pressed(state: AppState, ...keys: string[]): string[] {
  const ran: string[] = []
  const keyboard = Object.assign(Object.create(Keyboard.prototype), {
    wire: { state, put: () => {}, draw: () => {}, now: () => 0 },
    deps: { run: (name: string) => ran.push(name), threads: () => facts },
    page: () => ran.push('scroll'),
  })
  for (const key of keys) keyboard.threadsKey(key)
  return ran
}
const RIGHT = '\x1b[C'
const LEFT = '\x1b[D'
const DOWN = '\x1b[B'

describe('the keys over what is new', () => {
  it('answers a card with the arrows, and scrolls it up and down', () => {
    expect(pressed(on(CARD), RIGHT, LEFT, DOWN, 'u')).toEqual([
      THREADS_ACTIONS.read,
      THREADS_ACTIONS.keep,
      'scroll',
      THREADS_ACTIONS.undo,
    ])
  })

  it('answers one card for an arrow held down', () => {
    expect(pressed(on(CARD), '\x1b[1;1:2C')).toEqual([])
  })

  it('opens the card’s thread, where the arrows answer nothing', () => {
    expect(pressed(on(CARD), '\r')).toEqual([`${THREADS_ACTIONS.thread}${catching.card?.thread}`])
    expect(pressed(on(CARD, 'topic:a11y'), RIGHT, LEFT)).toEqual([])
  })

  it('walks the list, and leaves the channel behind it alone', () => {
    expect(pressed(on(LIST), 'j', 'k', '\r', 'J')).toEqual([
      `${THREADS_ACTIONS.pick}topic:d44y`,
      `${THREADS_ACTIONS.pick}topic:a11y`,
      `${THREADS_ACTIONS.thread}topic:b22y`,
      `${THREADS_ACTIONS.thread}topic:d44y`,
    ])
    expect(pressed(on(LIST), 'r', 's', 'a', '\x7f')).toEqual([])
    expect(pressed(on(LIST), 'C', 'R', 'U')).toEqual([
      THREADS_ACTIONS.catchUp,
      THREADS_ACTIONS.readAll,
      THREADS_ACTIONS.all,
    ])
  })

  it.each([80, 160])('has a press for each at %i columns', (width) => {
    const names = (state: AppState) =>
      draw(state, frame({ width, height: 30, threads: facts })).hits.flatMap((hit) =>
        hit.target.kind === 'action' ? [hit.target.name] : [],
      )
    const list = names(on(LIST))
    expect(list).toEqual(
      expect.arrayContaining([
        THREADS_ACTIONS.all,
        THREADS_ACTIONS.catchUp,
        THREADS_ACTIONS.readAll,
        `${THREADS_ACTIONS.thread}topic:b22y`,
        `${THREADS_ACTIONS.automation}release-notes`,
      ]),
    )
    const card = names(on(CARD))
    const { upTo, thread } = catching.card ?? {}
    expect(card).toEqual(
      expect.arrayContaining([
        `${THREADS_ACTIONS.read}${upTo} ${thread}`,
        `${THREADS_ACTIONS.keep}${upTo} ${thread}`,
        `${THREADS_ACTIONS.thread}${thread}`,
        THREADS_ACTIONS.reply,
        THREADS_ACTIONS.back,
      ]),
    )
  })
})
