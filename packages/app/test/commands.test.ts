import { describe, expect, it } from 'vitest'
import {
  actions,
  automationName,
  couldHaveBeen,
  everyOf,
  isAction,
  matchActions,
  parseCommand,
} from '../src/commands.ts'
import { type AppState, initialState, showThreadTab } from '../src/model.ts'

// What you can ask the window for, and what a typed line is.
//
// Moved here with its subject when `commands.ts` came out of `model.ts`: the
// list, whether each can be done now, and how a line splits are one thing to
// read about, and they were being read past in a thousand lines about what the
// window shows.

describe('a typed line', () => {
  it('is a command when it starts with a slash, and otherwise is something you said', () => {
    expect(isAction('/new fix it')).toBe(true)
    expect(isAction('fix it')).toBe(false)
    expect(isAction(null)).toBe(false)
  })

  it('is the first word, and everything after it is what the command is for', () => {
    expect(parseCommand('/new fix the double charge')).toEqual({
      name: '/new',
      rest: 'fix the double charge',
    })
    expect(parseCommand('  /quit  ')).toEqual({ name: '/quit', rest: '' })
  })

  it('is narrowed by the first word alone, so typing what it is for narrows nothing', () => {
    // The words after the verb are what the command is *for*: they must not
    // take the list to nothing while somebody is still typing them.
    expect(matchActions(initialState(), '/new fix the ref').map((one) => one.name)).toEqual([
      '/new',
    ])
  })
})

describe('what the window offers', () => {
  it('offers the away view, and finds it from what is typed', () => {
    // `/away` is the only way the pairing panel is opened — there is no
    // button for it, because its whole subject is off by default — so a
    // command that fell out of this list is a panel nobody can reach.
    const listed = actions(initialState()).map((one) => one.name)
    expect(listed).toContain('/away')
    expect(matchActions(initialState(), '/aw').map((one) => one.name)).toEqual(['/away'])
    // Ready whatever the setting says: the panel's own first line is what
    // tells you it is off, and a command that hid itself would leave somebody
    // with `tade web pair` pointing at a page they cannot open.
    expect(actions(initialState()).find((one) => one.name === '/away')?.ready).toBe(true)
  })

  it('lists what cannot be done now rather than hiding it, with why', () => {
    // A menu that changes shape as you work is one you have to re-read every
    // time, and "nothing is running" is more use than an option that silently
    // is not there.
    const stop = actions(initialState()).find((one) => one.name === '/stop')
    expect(stop?.ready).toBe(false)
    expect(stop?.about).toContain('nothing is running')
  })

  it('names every one of them with a slash, which is what finds them', () => {
    for (const one of actions(initialState())) expect(one.name.startsWith('/'), one.name).toBe(true)
  })
})

// THREADS.md row 1.7 and THREADS-FLOW.md row B.3: commands about a thread.
describe('the commands about a thread', () => {
  const THREAD_COMMANDS = [
    '/task',
    '/agent',
    '/link',
    '/move',
    '/summary',
    '/pin',
    '/mute',
    '/rename',
    '/archive',
  ]
  const inThread = (): AppState => ({
    ...initialState(),
    side: 'threads',
    threads: { place: 'channel:releases', thread: 'topic:t1' },
  })
  const ready = (state: AppState, name: string) =>
    actions(state).find((one) => one.name === name)?.ready

  it('are listed always, and ready only with a thread open', () => {
    for (const name of THREAD_COMMANDS) {
      expect(ready(initialState(), name), name).toBe(false)
      expect(ready(inThread(), name), name).toBe(true)
    }
    expect(actions(initialState()).find((one) => one.name === '/pin')?.about).toContain(
      'open a thread',
    )
    // A channel is made from anywhere.
    expect(ready(initialState(), '/channel')).toBe(true)
  })

  it('pin, mute, rename and archive a place open with no thread in it', () => {
    const onPlace: AppState = {
      ...initialState(),
      side: 'threads',
      threads: { place: 'channel:releases', thread: null },
    }
    for (const name of ['/pin', '/mute', '/rename', '/archive'])
      expect(ready(onPlace, name), name).toBe(true)
    for (const name of ['/task', '/agent', '/link', '/move', '/summary'])
      expect(ready(onPlace, name), name).toBe(false)
  })

  it('offers /agent and a context-sensitive /stop for a topic, in either thread view', () => {
    const onTask: AppState = {
      ...inThread(),
      threads: { place: 'project:tade', thread: 'task:tade/apns-push-sender' },
    }
    expect(ready(onTask, '/agent')).toBe(false)
    expect(ready(onTask, '/stop')).toBe(false)

    const below = showThreadTab(initialState(), 'topic:t1')
    expect(ready(below, '/agent')).toBe(true)
    expect(ready(below, '/stop')).toBe(true)
    expect(actions(below).filter((one) => one.name === '/stop')).toHaveLength(1)
    expect(actions(below).find((one) => one.name === '/stop')?.about).toContain(
      'thread and its conversation stay',
    )
  })

  it('leave the window’s own commands found first by their first letters', () => {
    // `/p` was `/project`, `/plans`; `/s` was `/stop`, `/settings`: Tab finishes the first.
    expect(matchActions(initialState(), '/p')[0]?.name).toBe('/project')
    expect(matchActions(initialState(), '/s')[0]?.name).toBe('/stop')
    expect(matchActions(initialState(), '/m').map((one) => one.name)).toEqual(['/move', '/mute'])
  })

  it('say what an unknown one could have been, nearest first', () => {
    expect(couldHaveBeen(initialState(), '/pinn')[0]).toBe('/pin')
    expect(couldHaveBeen(initialState(), '/mvoe')).toContain('/move')
    expect(couldHaveBeen(initialState(), '/archvie')).toEqual(['/archive'])
    expect(couldHaveBeen(initialState(), '/zzzzzz')).toEqual([])
    expect(couldHaveBeen(initialState(), '/')).toEqual([])
  })
})

// THREADS.md row 2.1: `/every` and `/watch`, about the place or thread open.
describe('the commands that make an automation', () => {
  const onPlace: AppState = {
    ...initialState(),
    side: 'threads',
    threads: { place: 'channel:releases', thread: null },
  }
  const ready = (state: AppState, name: string) =>
    actions(state).find((one) => one.name === name)?.ready

  it('are ready with a place or a thread open, and say why not otherwise', () => {
    for (const name of ['/every', '/watch']) {
      expect(ready(initialState(), name), name).toBe(false)
      expect(ready(onPlace, name), name).toBe(true)
    }
    expect(actions(onPlace).find((one) => one.name === '/every')?.about).toContain('/every fri')
    expect(couldHaveBeen(initialState(), '/evry')).toContain('/every')
    expect(couldHaveBeen(initialState(), '/wacth')).toContain('/watch')
  })

  it('read when, then what, from what /every was told', () => {
    expect(everyOf('fri 16:00 summarise merged PRs')).toEqual({
      when: { every: 'week', on: ['fri'], times: ['16:00'] },
      what: 'summarise merged PRs',
    })
    expect(everyOf('mon,Thursday 9:00,17:30 standup notes')).toEqual({
      when: { every: 'week', on: ['mon', 'thu'], times: ['09:00', '17:30'] },
      what: 'standup notes',
    })
    expect(everyOf('2h check the build')).toEqual({
      when: { every: '2h' },
      what: 'check the build',
    })
    // A length takes no time of day: `09:00` is then the start of what to do.
    expect(everyOf('1d 09:00 x')?.when).toEqual({ every: '1d' })
    expect(everyOf('weekday 08:30 the digest')).toEqual({
      when: { every: 'weekday', times: ['08:30'] },
      what: 'the digest',
    })
    expect(everyOf('month the invoices')).toEqual({
      when: { every: 'month' },
      what: 'the invoices',
    })
    for (const nothing of ['', 'fri', 'fri 16:00', 'sometime do it', 'fortnight x'])
      expect(everyOf(nothing), nothing).toBeNull()
  })

  it('name what it makes by its first words', () => {
    expect(automationName('summarise merged PRs')).toBe('Summarise merged PRs')
    expect(automationName('one two three four five six seven eight')).toBe(
      'One two three four five six',
    )
  })
})
