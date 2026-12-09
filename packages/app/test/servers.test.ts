import { describe, expect, it } from 'vitest'
import {
  NOT_LISTED_THERE,
  NOT_SAID_THERE,
  type ServerHeld,
  type ServerLine,
  serverMachine,
  serverScreen,
} from '../src/servers.ts'
import { placesOffered } from '../src/wire/new-where.ts'

// A linked Tade Server in the window's project list (design §8.5): its tasks
// stream folded into the machine every other machine is drawn as.

let seq = 0
function line(type: string, task: string | null, more: Partial<ServerLine> = {}): ServerLine {
  seq++
  return {
    seq,
    ts: new Date(Date.UTC(2026, 11, 9, 12, 0, seq)).toISOString(),
    type,
    task,
    detail: {},
    ...more,
  }
}

function held(lines: ServerLine[], more: Partial<ServerHeld> = {}): ServerHeld {
  return { name: 'next', link: 'live', said: null, asOf: 1, lines, ...more }
}

describe('a linked server, as a machine', () => {
  it('lists its tasks under their projects, each marked by the newest line that says how it stands', () => {
    const machine = serverMachine(
      held([
        line('task_created', 'shop/refund', { detail: { title: 'Fix the refund' } }),
        line('turn_started', 'shop/refund'),
        line('task_created', 'shop/cart'),
        line('turn_started', 'shop/cart'),
        line('permission_request', 'shop/cart'),
        line('task_created', 'blog/post'),
        line('turn_started', 'blog/post'),
        line('turn_done', 'blog/post'),
        line('task_done', 'blog/post'),
        line('usage', 'blog/post'),
        line('task_created', 'blog/gone'),
        line('task_removed', 'blog/gone'),
        line('said', null),
      ]),
    )
    expect(machine.name).toBe('next')
    expect(machine.link).toBe('live')
    expect(machine.heard).toBe(true)
    expect(machine.projects.map((one) => one.name)).toEqual(['blog', 'shop'])
    const marks = machine.projects.flatMap((one) =>
      one.agents.map((agent) => [agent.id, agent.mark, agent.title]),
    )
    expect(marks).toEqual([
      ['blog/post', 'done', null],
      ['shop/refund', 'working', 'Fix the refund'],
      ['shop/cart', 'needs-you', null],
    ])
  })

  it('acts with where the newest line said each task and project stands, and an answer newer than it', () => {
    const now = (task: string | null, project: string | null) => ({ now: { task, project } })
    const machine = serverMachine(
      held(
        [
          line('task_created', 'shop/refund', now('t1', 'p1')),
          line('turn_started', 'shop/refund', now('t2', 'p2')),
          line('task_created', 'shop/cart', now('c1', 'p3')),
          line('task_created', 'blog/post', now('b1', 'q1')),
        ],
        { told: new Map([['blog/post', 'b9']]) },
      ),
    )
    const [blog, shop] = machine.projects
    expect(shop?.rev).toBe('p3')
    expect(shop?.can).toEqual(['add'])
    expect(shop?.agents.map((one) => [one.id, one.rev])).toEqual([
      ['shop/refund', 't2'],
      ['shop/cart', 'c1'],
    ])
    // What an act there answered is newer than the line before it.
    expect(blog?.agents[0]?.rev).toBe('b9')
    expect(shop?.agents[0]?.cannot.map((one) => one.verb)).toEqual(['model', 'account'])
    expect(shop?.agents[0]?.cannot[0]?.why).toBe(NOT_LISTED_THERE)
    expect(machine.rev).toBe(seq)
    // The + offers each of its projects.
    const offered = placesOffered(
      { here: 'this Mac', remotes: [machine] },
      { label: 'here' },
      'An agent',
      'p:',
    )
    expect(offered.slice(1).map((one) => [one.id, one.off])).toEqual([
      ['p:next blog', undefined],
      ['p:next shop', undefined],
    ])
  })

  it('has your conversation with its orchestrator there as its talk, a line per message, once the server is read for it', () => {
    expect(serverMachine(held([])).talk).toBeNull()
    const message = (role: 'person' | 'tade' | 'agent', text: string | null) =>
      line(role === 'person' ? 'said' : 'said_back', null, {
        message: { conversation: 'orchestrator:u_1', role, author: 'u_1', surface: 'slack', text },
      })
    const talk = serverMachine(
      held([], {
        talk: [
          message('person', 'what is running?'),
          message('tade', 'two agents\non shop'),
          message('agent', 'shop/refund asks'),
          line('said', null),
          message('person', null),
          message('tade', 'evil\u001b]0;owned\u0007 reply'),
        ],
      }),
    ).talk
    expect(talk?.lines.map((one) => [one.kind, one.from, one.text])).toEqual([
      ['asked', null, 'what is running?'],
      ['reply', null, 'two agents\non shop'],
      ['tade', null, 'shop/refund asks'],
      ['asked', null, '(no longer kept)'],
      ['reply', null, 'evil␛ reply'],
    ])
    expect(talk?.lines.every((one) => typeof one.at === 'number')).toBe(true)
    // Words may be sent whenever it is linked: nothing there refuses them against a turn.
    expect([talk?.mine, talk?.busy, talk?.rev, talk?.more]).toEqual([true, false, null, 0])
  })

  it('offers nothing to do to a task or project whose standing the server has not said, and says why', () => {
    const machine = serverMachine(held([line('task_created', 'shop/refund')]))
    const agent = machine.projects[0]?.agents[0]
    expect(agent?.rev).toBeNull()
    expect(agent?.can).toEqual([])
    expect(agent?.cannot.find((one) => one.verb === 'park')?.why).toBe(NOT_SAID_THERE)
    expect(machine.projects[0]?.rev).toBeNull()
    expect(machine.projects[0]?.cannot).toEqual([{ verb: 'add', why: NOT_SAID_THERE }])
  })

  it('draws what a server wrote as text, never as escapes', () => {
    const machine = serverMachine(
      held([
        line('task_created', 'shop/refund', {
          detail: { title: 'evil\u001b]0;owned\u0007 title' },
        }),
      ]),
    )
    expect(machine.projects[0]?.agents[0]?.title).not.toContain('\u001b')
  })

  it('is drawn from the copy while its link is down, and says so', () => {
    const down = serverMachine(
      held([line('task_created', 'shop/refund')], {
        link: 'down',
        said: 'offline',
        asOf: null,
      }),
    )
    expect(down.link).toBe('down')
    expect(down.said).toBe('offline')
    expect(down.heard).toBe(true)
    expect(down.projects).toHaveLength(1)
    const never = serverMachine(held([], { link: 'linking', asOf: null }))
    expect(never.heard).toBe(false)
    expect(never.projects).toEqual([])
  })

  it('is the same object for the same held value, so a frame keeps what it drew', () => {
    const one = held([line('task_created', 'shop/refund')])
    expect(serverMachine(one)).toBe(serverMachine(one))
    expect(serverScreen(one, 'shop/refund')).toBe(serverScreen(one, 'shop/refund'))
  })
})

describe('an agent on a server, opened', () => {
  it('shows its conversation and its thread, who said each and where, oldest first', () => {
    const one = held([
      line('task_created', 'shop/refund'),
      line('said', 'shop/refund', {
        message: {
          conversation: 'agent:shop/refund',
          role: 'person',
          author: 'u_1',
          surface: 'desk',
          text: 'look at the refund\nfirst',
        },
      }),
      line('thread_message', 'shop/refund', {
        message: {
          conversation: 'thread:shop/refund',
          role: 'other',
          author: 'Kim',
          surface: 'slack',
          text: null,
        },
      }),
      line('said', 'shop/cart', {
        message: {
          conversation: 'agent:shop/cart',
          role: 'person',
          author: 'u_1',
          surface: 'desk',
          text: 'not this one',
        },
      }),
    ])
    const screen = serverScreen(one, 'shop/refund')
    expect(screen.why).toBeNull()
    expect(screen.lines).toEqual([
      'u_1 · desk',
      '  look at the refund',
      '  first',
      '',
      'Kim · slack · thread',
      '  (no longer kept)',
      '',
    ])
  })

  it('says why there is nothing to show rather than drawing an empty pane', () => {
    const live = serverScreen(held([line('task_created', 'shop/refund')]), 'shop/refund')
    expect(live.lines).toEqual([])
    expect(live.why).toBe('nothing has been said in its conversation yet')
    const down = serverScreen(held([], { link: 'down' }), 'shop/refund')
    expect(down.why).toBe('nothing of its conversation was read before next went')
  })
})
