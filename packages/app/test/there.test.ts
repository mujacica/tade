import { type AgentMark, markOf, TaskId } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { goElsewhere, type Machine, NO_DETAIL, type RemoteAgent } from '../src/machines.ts'
import { focusTask, initialState, withProjects, withTasks } from '../src/model.ts'
import { menuItems, queueMenuItems } from '../src/panels/menu/state.ts'
import {
  isThere,
  nextWaiting,
  paneThere,
  queuedThere,
  refOf,
  scheduleThere,
  there,
  thereItems,
  thereScheduleItems,
  waitingItemsThere,
  waitingThere,
} from '../src/there.ts'
import { NOW } from './screens/scenarios/fixtures.ts'

// Another machine's rows as this machine's own (`there.ts`): the machine
// travels in the id every control carries, the mark is the one that machine
// drew, and its menu is the menu a row here has — every item carried there or
// off with words, never one that does nothing.

function row(over: Partial<RemoteAgent> = {}): RemoteAgent {
  return {
    id: 'tade/door',
    name: 'door',
    title: 'The door',
    mark: 'working',
    counts: 'working',
    queued: false,
    reason: 'running the suite',
    movedAt: NOW - 60_000,
    rev: 'r9',
    parked: false,
    can: ['stop', 'park'],
    cannot: [{ verb: 'done', why: 'the journal already says it is finished' }],
    ...over,
  }
}

function machine(rows: RemoteAgent[], over: Partial<Machine> = {}): Machine {
  return {
    name: 'vps',
    link: 'live',
    rev: 41,
    said: null,
    asOf: NOW,
    heard: true,
    projects: [
      { name: 'tade', title: null, agents: rows, more: 0, rev: 'p1', can: [], cannot: [] },
    ],
    talk: null,
    detail: NO_DETAIL,
    ...over,
  }
}

const DOWN: Partial<Machine> = { link: 'down', said: 'gone quiet' }

describe('an id that carries its machine', () => {
  it('goes there and back, and an id here is never read as one there', () => {
    expect(refOf(there('vps', 'tade/door'))).toEqual({ machine: 'vps', id: 'tade/door' })
    expect(refOf('tade/door')).toEqual({ machine: null, id: 'tade/door' })
    expect(isThere(there('my mac', 'nightly'))).toBe(true)
    // A task id here can never begin like one there.
    expect(TaskId.safeParse(there('vps', 'tade/door')).success).toBe(false)
    expect(isThere('tade/door')).toBe(false)
  })
})

describe('an agent there, as a row here', () => {
  it('is drawn with the mark that machine drew, for every mark there is', () => {
    const marks: AgentMark[] = [
      'working',
      'idle',
      'needs-you',
      'failed',
      'done',
      'stopped',
      'parked',
    ]
    for (const mark of marks) {
      const one = machine([row({ mark, counts: mark })])
      const agent = one.projects[0]!.agents[0]!
      expect(markOf(paneThere(agent, one.projects[0]!, one)), mark).toBe(mark)
    }
  })

  it('carries its machine in its id', () => {
    const one = machine([row({ mark: 'needs-you', counts: 'needs-you' })])
    const pane = paneThere(one.projects[0]!.agents[0]!, one.projects[0]!, one)
    expect(refOf(pane.task)).toEqual({ machine: 'vps', id: 'tade/door' })
    expect(pane.approval).toBeNull()
  })

  it('offers the menu a row here has, item for item, each carried or off with why', () => {
    const one = machine([row()])
    const agent = one.projects[0]!.agents[0]!
    const items = thereItems(agent, one.projects[0]!, one)
    const here = menuItems({ lane: null, state: 'working', finished: null }, 0)
    expect(items.map((item) => item.id)).toEqual(here.map((item) => item.id))
    const off = (id: string) => items.find((item) => item.id === id)?.off
    // What that machine offers is on; a server says nothing of a lane, so
    // stopping one is off as it is for an agent here with none.
    expect(off('park')).toBeUndefined()
    expect(off('stop')).toBe('not running')
    expect(off('open')).toBeUndefined()
    // What it says not, with its own sentence.
    expect(off('mark-done')).toBe('the journal already says it is finished')
    // What it says nothing about is offered as it is here, and that machine answers the press.
    expect(off('rename')).toBeUndefined()
    // What no link carries.
    expect(off('changes')).toBe('read on vps')
    expect(off('editor')).toBe('files on vps')
    expect(off('copy-branch')).toBe('vps sent none')
  })

  it('offers nothing but its link, saying why, while its link is down', () => {
    const one = machine([row()], DOWN)
    const items = thereItems(one.projects[0]!.agents[0]!, one.projects[0]!, one)
    // Its address is that server's own, whether the link is up or not.
    const carried = items.filter((item) => item.id !== 'copy-link')
    expect(carried.every((item) => typeof item.off === 'string' && item.off !== '')).toBe(true)
    expect(items.find((item) => item.id === 'copy-link')?.off).toBeUndefined()
    expect(items.find((item) => item.id === 'park')?.off).toBe('vps is not linked right now')
  })

  it('offers queued work the queue’s menu, and what it waits on is that machine’s words', () => {
    const one = machine([
      row({
        mark: 'stopped',
        counts: 'queued',
        queued: true,
        reason: 'after tade/base',
        can: [],
        told: { words: 'build it', cut: 0, after: [{ task: 'tade/base', why: 'after tade/base' }] },
      }),
    ])
    const agent = one.projects[0]!.agents[0]!
    expect(agent.queued).toBe(true)
    const pane = queuedThere(agent, one.projects[0]!, one)
    const items = thereItems(agent, one.projects[0]!, one)
    expect(items.map((item) => item.id)).toEqual(queueMenuItems(pane.queued).map((item) => item.id))
    expect(items.find((item) => item.id === 'queue-after')?.off).toBe('chosen on vps')
  })

  it('waits on what that machine said it waits on, and is told what it said', () => {
    const one = machine([
      row({
        mark: 'stopped',
        counts: 'queued',
        queued: true,
        told: {
          words: 'Add the retry.\nThen the test.',
          cut: 0,
          after: [{ task: 'tade/base', why: 'it changes the same client' }],
        },
      }),
    ])
    const pane = queuedThere(one.projects[0]!.agents[0]!, one.projects[0]!, one)
    expect(pane.queued.state).toEqual({ kind: 'waiting', on: ['tade/base'] })
    expect(pane.queued.after).toEqual([{ task: 'tade/base', why: 'it changes the same client' }])
    expect(pane.queued.prompt).toBe('Add the retry.\nThen the test.')
    // Waiting on nothing it named is waiting on nothing, never on a blank.
    const bare = machine([row({ mark: 'stopped', counts: 'queued', queued: true })])
    expect(queuedThere(bare.projects[0]!.agents[0]!, bare.projects[0]!, bare).queued.state).toEqual(
      { kind: 'waiting', on: [] },
    )
  })

  it('stands as that machine’s look said it does, over the waits it was queued with', () => {
    const held = machine([
      row({
        mark: 'stopped',
        counts: 'queued',
        queued: true,
        told: {
          words: 'Run the import.',
          cut: 0,
          after: [{ task: 'tade/switch', why: 'after the switch' }],
          state: { kind: 'held', on: null, because: 'there is already a box called import' },
        },
      }),
    ])
    const pane = queuedThere(held.projects[0]!.agents[0]!, held.projects[0]!, held)
    expect(pane.queued.state).toEqual({
      kind: 'held',
      on: null,
      because: 'there is already a box called import',
    })
    // What it was given to wait on is still its own, for the chain it is drawn in.
    expect(pane.queued.after).toEqual([{ task: 'tade/switch', why: 'after the switch' }])
  })

  it('waits for the time that machine said it starts at, after any task it waits on', () => {
    const at = Date.parse('2030-01-02T09:00:00Z')
    const timed = machine([
      row({
        mark: 'stopped',
        counts: 'queued',
        queued: true,
        told: { words: 'Run the import.', cut: 0, after: [], at },
      }),
    ])
    const pane = queuedThere(timed.projects[0]!.agents[0]!, timed.projects[0]!, timed)
    expect(pane.queued.state).toEqual({ kind: 'scheduled', at })
    expect(pane.queued.at).toBe(at)
    // A task it waits on is said first, as it is on that machine; its time is still kept.
    const both = machine([
      row({
        mark: 'stopped',
        counts: 'queued',
        queued: true,
        told: { words: 'Run the import.', cut: 0, after: [{ task: 'tade/base', why: '' }], at },
      }),
    ])
    const after = queuedThere(both.projects[0]!.agents[0]!, both.projects[0]!, both)
    expect(after.queued.state).toEqual({ kind: 'waiting', on: ['tade/base'] })
    expect(after.queued.at).toBe(at)
    // Parked there is parked, whatever time it was given.
    const parked = machine([
      row({
        mark: 'stopped',
        counts: 'queued',
        queued: true,
        parked: true,
        told: { words: 'Run the import.', cut: 0, after: [], at },
      }),
    ])
    expect(
      queuedThere(parked.projects[0]!.agents[0]!, parked.projects[0]!, parked).queued.state,
    ).toEqual({ kind: 'paused', all: false, parked: true })
  })
})

describe('a schedule there, as a schedule here', () => {
  const nightly = {
    id: 'nightly',
    name: 'Nightly',
    project: 'tade',
    kind: 'agent' as const,
    when: 'every day at 03:00',
    paused: false,
    next: NOW + 3_600_000,
  }

  it('carries its machine in its id and says only what that machine said', () => {
    const view = scheduleThere(nightly, 'vps')
    expect(refOf(view.id)).toEqual({ machine: 'vps', id: 'nightly' })
    expect(view).toMatchObject({ name: 'Nightly', when: 'every day at 03:00', paused: false })
    expect(view.next).toEqual([NOW + 3_600_000])
    expect(view.runs).toEqual([])
    expect(scheduleThere({ ...nightly, next: null }, 'vps').next).toEqual([])
    // What it runs, where that machine said; nothing where it did not.
    expect(view.prompt).toBe('')
    expect(scheduleThere({ ...nightly, prompt: 'Sweep the logs.' }, 'vps').prompt).toBe(
      'Sweep the logs.',
    )
  })

  it('offers its menu, and nothing but opening it while its link is down', () => {
    const view = scheduleThere(nightly, 'vps')
    expect(thereScheduleItems(view, machine([])).every((item) => !item.off)).toBe(true)
    const down = machine([], DOWN)
    const items = thereScheduleItems(view, down)
    expect(items.find((item) => item.id === 'schedule-open')?.off).toBeUndefined()
    expect(items.find((item) => item.id === 'schedule-pause')?.off).toBe(
      'vps is not linked right now',
    )
  })

  it('offers Make loud or Make quiet on a watch where that machine said how loud it is', () => {
    const view = scheduleThere({ ...nightly, kind: 'watch' }, 'vps')
    const ids = (loud?: boolean) =>
      thereScheduleItems(view, machine([]), loud).map((item) => item.id)
    expect(ids(false)).toContain('schedule-loud')
    expect(ids(true)).toContain('schedule-quiet')
    // A server that did not say offers neither: nothing guessed.
    expect(ids().some((id) => id === 'schedule-loud' || id === 'schedule-quiet')).toBe(false)
    expect(
      thereScheduleItems(view, machine([], DOWN), false).find((item) => item.id === 'schedule-loud')
        ?.off,
    ).toBe('vps is not linked right now')
  })
})

describe('the agents there that want you', () => {
  const vps = machine([
    row(),
    row({ id: 'tade/asking', mark: 'needs-you', counts: 'needs-you' }),
    row({ id: 'tade/queued', mark: 'stopped', counts: 'queued', queued: true }),
  ])
  const here = withTasks(withProjects(initialState(), ['checkout']), [
    { task: 'checkout/stripe', state: 'blocked', lane: 'checkout/stripe/agent', waiting: true },
  ])

  it('are the ones whose tab counts them as waiting, and only those', () => {
    expect(waitingThere({ here: 'this Mac', remotes: [vps] })).toEqual([
      { machine: 'vps', project: 'tade', agent: 'tade/asking' },
    ])
  })

  it('come after the ones here where `! N waiting` goes, and round again', () => {
    const away = waitingThere({ here: 'this Mac', remotes: [vps] })
    // In front, one that does not want you: the first here.
    const atDoor = goElsewhere(here, { machine: 'vps', project: 'tade', agent: 'tade/door' })
    expect(nextWaiting(atDoor, away)).toBe('checkout/stripe')
    // The one here in front: the one there next.
    const atStripe = focusTask(here, 'checkout/stripe')
    expect(nextWaiting(atStripe, away)).toEqual(away[0])
    // The one there in front: round to the one here.
    const atAsking = goElsewhere(here, { machine: 'vps', project: 'tade', agent: 'tade/asking' })
    expect(nextWaiting(atAsking, away)).toBe('checkout/stripe')
    // Nothing wants you anywhere: nowhere to go.
    expect(nextWaiting(withProjects(initialState(), ['checkout']), [])).toBeNull()
  })
})

describe('the agents there as Inbox items', () => {
  it('lists what asks and what failed there, by their machine, offering no answer from here', () => {
    const vps = machine([
      row(),
      row({ id: 'tade/asking', mark: 'needs-you', counts: 'needs-you', reason: 'which branch?' }),
      row({ id: 'tade/broke', mark: 'failed', counts: 'failed', reason: 'tests failed' }),
      row({ id: 'tade/queued', mark: 'stopped', counts: 'queued', queued: true }),
    ])
    const items = waitingItemsThere({ here: 'this Mac', remotes: [vps] })
    expect(items.map((one) => [one.key, one.group, one.task, one.says])).toEqual([
      ['there:vps:tade/asking', 'asks', there('vps', 'tade/asking'), 'which branch?'],
      ['there:vps:tade/broke', 'stuck', there('vps', 'tade/broke'), 'tests failed'],
    ])
    expect(items.every((one) => one.owner === 'person' && one.options.length === 0)).toBe(true)
    expect(refOf(items[0]?.task ?? '')).toEqual({ machine: 'vps', id: 'tade/asking' })
  })
})
