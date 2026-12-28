import { describe, expect, it } from 'vitest'
import { linkLine, listedThere } from '../src/machines.ts'
import {
  agentScreen,
  copyFold,
  foldLines,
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

  it('keeps what each option of a question there changes, and its revision, only where it lines up with the options', () => {
    const question = {
      id: 'q1',
      question: 'Turn linear off?',
      options: ['Yes', 'No'],
      recommended: 0,
      project: '',
      task: null,
      since: null,
    }
    const off = {
      path: 'mcp.servers.linear.enabled',
      says: 'MCP server linear: on → off',
      reach: '',
    }
    const sets = [
      { was: 'open:0a1b2c3d', changes: [off] },
      { was: 'open', changes: [] },
    ]
    const glanced = (asked: unknown[]) =>
      serverMachine(
        held([], {
          glance: {
            said: {
              projects: [],
              projectsMore: 0,
              tasks: [],
              tasksMore: 0,
              queue: [],
              queueMore: 0,
              asked,
            },
            at: 1,
          } as ServerHeld['glance'],
        }),
      ).detail.asked
    expect(glanced([{ ...question, sets }])?.[0]?.sets).toEqual(sets)
    // One option's changes and not the other's is none: never drawn under the wrong one.
    expect(glanced([{ ...question, sets: sets.slice(0, 1) }])?.[0]).not.toHaveProperty('sets')
    expect(glanced([question])?.[0]).not.toHaveProperty('sets')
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
    expect(talk?.lines.map((one) => [one.kind, one.text])).toEqual([
      ['asked', 'what is running?'],
      ['reply', 'two agents\non shop'],
      ['tade', 'shop/refund asks'],
      ['asked', '(no longer kept)'],
      ['reply', 'evil␛ reply'],
    ])
    expect(talk?.lines.every((one) => typeof one.at === 'number')).toBe(true)
    // Words may be sent whenever it is linked: nothing there refuses them against a turn.
    expect([talk?.busy, talk?.rev, talk?.more]).toEqual([false, null, 0])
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

  // Lines as ipax's `tasks` stream carried them on 12 Dec 2026, trimmed: its
  // agents run in boxes, and nothing of their turns is in its journal.
  const ipax = (seq: number, ts: string, type: string, task: string, detail = {}): ServerLine => ({
    seq,
    ts,
    type,
    task,
    detail,
    now: { task: 'p0.a0.q0.g0.f0.kheld.lnone.r0', project: 'o1.c1' },
  })
  const refused = {
    why: 'no credential',
    what: 'launched',
    says: 'the anthropic route has no key on this node',
    fix: 'start its task again',
    node: 'k007986a',
  }
  const box = { node: 'ef6de2827240dd98', box: 'tade-server-p3-knowledge-e3770774', lane: 'x' }
  const knowledge = 'tade/server-p3-knowledge'
  const lookSaidQueued: ServerHeld['standing'] = new Map([
    [
      'tade',
      {
        queued: [
          {
            task: knowledge,
            told: 'Phase 3, knowledge',
            cut: 0,
            after: [{ task: 'tade/server-switch-ipax', why: 'after it' }],
            parked: false,
            rev: 'r1',
          },
        ],
        queuedMore: 0,
        schedules: [],
        schedulesMore: 0,
        checks: null,
        checksSaid: null,
      },
    ],
  ])

  it('draws an agent whose box the server made or came back to as running, never as queued', () => {
    const lines = [
      ipax(27248, '2026-12-09T08:37:56.058Z', 'task_created', knowledge),
      ipax(55700, '2026-12-12T07:11:45.173Z', 'queue_changed', knowledge, { change: 'wait' }),
      ipax(55701, '2026-12-12T07:11:45.259Z', 'queue_held', knowledge, { start: 'failed' }),
      ipax(55703, '2026-12-12T07:11:45.283Z', 'egress_refused', knowledge, refused),
      ipax(55820, '2026-12-12T08:01:45.060Z', 'queue_changed', knowledge, { change: 'start' }),
      ipax(55821, '2026-12-12T08:01:45.614Z', 'box_reopened', knowledge, box),
      ipax(55822, '2026-12-12T08:01:45.621Z', 'queue_started', knowledge, { reopened: true }),
    ]
    // Even where its newest look, older than the start, still lists it as queued.
    const machine = serverMachine(held(lines, { standing: lookSaidQueued }))
    const agent = machine.projects[0]?.agents[0]
    expect(agent?.mark).toBe('working')
    expect(agent?.queued).toBe(false)
    expect(agent?.counts).toBe('working')
    expect(agent?.reason).toBe('running in a box there, as the server last said')
    expect(listedThere(agent!)).toBe(true)

    // Before the box came back, its refusal was its state, in its own words, as a local one's is.
    const before = serverMachine(held(lines.slice(0, 4))).projects[0]?.agents[0]
    expect(before?.mark).toBe('needs-you')
    expect(before?.reason).toBe('model calls refused: the anthropic route has no key on this node')

    // Its box taken down is not running, and drawn as queued only where the server says it is.
    const stopped = [...lines, ipax(55900, '2026-12-12T09:00:00.000Z', 'box_stopped', knowledge)]
    const down = serverMachine(held(stopped)).projects[0]?.agents[0]
    expect(down?.mark).toBe('stopped')
    expect(listedThere(down!)).toBe(false)
    expect(
      serverMachine(held(stopped, { standing: lookSaidQueued })).projects[0]?.agents[0]?.queued,
    ).toBe(true)
  })

  // What ipax's journal said on 13 Dec 2026 once its node's lines were said
  // there: five agents whose turns had ended, one finished, all drawn working.
  it('draws a boxed agent by its own turns, and a box come back to leaves an ended turn or a finish as it was', () => {
    const turn = (seq: number, ts: string, type: string) =>
      ipax(seq, ts, type, knowledge, { node: 'k007986a', nodeSeq: seq })
    const lines = [
      ipax(1, '2026-12-12T22:56:52.444Z', 'box_reopened', knowledge, box),
      turn(2, '2026-12-12T23:43:00.000Z', 'turn_started'),
    ]
    const mark = (all: typeof lines) => serverMachine(held(all)).projects[0]?.agents[0]
    expect(mark(lines)?.mark).toBe('working')
    expect(mark(lines)?.reason).toBe('on a turn, as the server last said')
    const ended = [...lines, turn(3, '2026-12-12T23:43:33.240Z', 'turn_done')]
    expect(mark(ended)?.mark).toBe('idle')
    // The server restarted and came back to its box: the turn is still over.
    const back = [...ended, ipax(4, '2026-12-12T23:51:12.060Z', 'box_reopened', knowledge, box)]
    expect(mark(back)?.mark).toBe('idle')
    expect(mark(back)?.reason).toBe('its turn ended, as the server last said')
    const done = [...back, turn(5, '2026-12-13T08:03:43.056Z', 'task_done')]
    const reopened = [...done, ipax(6, '2026-12-13T09:20:00.000Z', 'box_reopened', knowledge, box)]
    expect(mark(reopened)?.mark).toBe('done')
    // A new box is a new agent at work.
    const fresh = [...done, ipax(7, '2026-12-13T09:30:00.000Z', 'box_started', knowledge, box)]
    expect(mark(fresh)?.mark).toBe('working')
  })

  it('says what a boxed agent runs on: the harness its box was started with, and the model its newest call went to', () => {
    const agent = (lines: ServerLine[]) => serverMachine(held(lines)).projects[0]?.agents[0]
    const created = ipax(1, '2026-12-12T07:00:00.000Z', 'task_created', knowledge)
    // Nothing said yet is not said, never a harness or a model guessed.
    expect(agent([created])?.runsOn).toBeUndefined()
    const started = ipax(2, '2026-12-12T07:00:01.000Z', 'box_started', knowledge, {
      ...box,
      harness: 'claude-code',
      route: 'anthropic',
    })
    expect(agent([created, started])?.runsOn).toEqual({ harness: 'claude-code', model: null })
    const called = (seq: number, model: string) =>
      ipax(seq, '2026-12-12T07:01:00.000Z', 'usage', knowledge, {
        model,
        harness: 'claude-code',
        provider: 'anthropic',
      })
    const lines = [created, started, called(3, 'claude-opus-5-5'), called(4, 'claude-sonnet-5-5')]
    expect(agent(lines)?.runsOn).toEqual({ harness: 'claude-code', model: 'claude-sonnet-5-5' })
    // A line about something else, or one naming nothing, leaves them as they were.
    const quiet = [...lines, ipax(5, '2026-12-12T07:02:00.000Z', 'usage', knowledge, {})]
    expect(agent(quiet)?.runsOn).toEqual({ harness: 'claude-code', model: 'claude-sonnet-5-5' })
    // What a server wrote is text, never escapes.
    const odd = ipax(6, '2026-12-12T07:03:00.000Z', 'run_model', knowledge, {
      model: 'op\u001b[31mus',
    })
    expect(agent([...lines, odd])?.runsOn?.model).not.toContain('\u001b')
  })

  it("says how full a boxed agent's context is, as the newest reading its node wrote since its box was started", () => {
    const agent = (lines: ServerLine[]) => serverMachine(held(lines)).projects[0]?.agents[0]
    const created = ipax(1, '2026-12-13T07:00:00.000Z', 'task_created', knowledge)
    const started = ipax(2, '2026-12-13T07:00:01.000Z', 'box_started', knowledge, {
      ...box,
      harness: 'claude-code',
    })
    const read = (seq: number, percent: unknown) =>
      ipax(seq, '2026-12-13T07:01:00.000Z', 'context_said', knowledge, { percent })
    // None read is none said, never a nought.
    expect(agent([created, started])?.runsOn).toEqual({ harness: 'claude-code', model: null })
    const lines = [created, started, read(3, 12), read(4, 64)]
    expect(agent(lines)?.runsOn).toEqual({ harness: 'claude-code', model: null, context: 64 })
    // A reading alone is still said, and one that is not a percent changes nothing.
    expect(agent([created, read(3, 12)])?.runsOn).toEqual({
      harness: null,
      model: null,
      context: 12,
    })
    expect(agent([...lines, read(5, 'full'), read(6, 140)])?.runsOn?.context).toBe(64)
    // A box started again is an agent that has not said yet.
    const again = ipax(7, '2026-12-13T08:00:00.000Z', 'box_started', knowledge, box)
    expect(agent([...lines, again])?.runsOn?.context).toBeUndefined()
  })

  it('ends a refusal by a model call that went through, drawing its agent running again', () => {
    const lines = [
      ipax(1, '2026-12-12T07:00:00.000Z', 'box_started', knowledge, box),
      ipax(2, '2026-12-12T07:11:45.283Z', 'egress_refused', knowledge, refused),
      ipax(3, '2026-12-12T07:12:00.000Z', 'queue_changed', knowledge, { change: 'wait' }),
    ]
    expect(serverMachine(held(lines)).projects[0]?.agents[0]?.mark).toBe('needs-you')
    const through = serverMachine(
      held([...lines, ipax(4, '2026-12-12T07:20:00.000Z', 'usage', knowledge)]),
    ).projects[0]?.agents[0]
    expect(through?.mark).toBe('working')
    expect(through?.reason).toBe('running in a box there, as the server last said')
    // A refusal that is not a credential wanted — a refused tunnel — says nothing of its agent.
    const tunnel = { ...refused, why: 'not allowed' }
    expect(
      serverMachine(
        held([lines[0]!, ipax(2, '2026-12-12T07:11:45.283Z', 'egress_refused', knowledge, tunnel)]),
      ).projects[0]?.agents[0]?.mark,
    ).toBe('working')
  })

  it('draws what lines let go of from the front of its window said, as the whole stream would', () => {
    // A long-running agent: its box was made long before the newest lines,
    // which are all model calls that say nothing of whether it runs.
    const lines = [
      ipax(1, '2026-11-24T16:00:00.000Z', 'task_created', knowledge, { title: 'Phase 3' }),
      ipax(2, '2026-11-24T16:00:01.000Z', 'box_started', knowledge, box),
      ipax(3, '2026-11-24T16:00:02.000Z', 'task_created', 'tade/gone', { title: 'Gone' }),
      ipax(4, '2026-11-24T16:00:03.000Z', 'egress_refused', 'tade/gone', refused),
      ipax(5, '2026-11-25T09:00:00.000Z', 'task_removed', 'tade/gone'),
      ipax(6, '2026-12-12T09:00:00.000Z', 'usage', knowledge),
      ipax(7, '2026-12-12T09:00:01.000Z', 'usage', knowledge),
    ]
    const whole = serverMachine(held(lines))
    expect(whole.projects[0]?.agents.map((one) => [one.id, one.mark, one.title])).toEqual([
      [knowledge, 'working', 'Phase 3'],
    ])
    for (let cut = 1; cut < lines.length; cut++) {
      const earlier = foldLines(copyFold(), lines.slice(0, cut))
      expect(serverMachine(held(lines.slice(cut), { earlier })).projects).toEqual(whole.projects)
    }
    // Without what was let go of, the window alone loses it: why it is carried.
    expect(serverMachine(held(lines.slice(5))).projects[0]?.agents[0]?.mark).toBe('stopped')
    // A fold handed on is a copy: folding into one leaves the other as it was.
    const once = foldLines(copyFold(), lines.slice(0, 2))
    foldLines(copyFold(once), [ipax(8, '2026-12-12T10:00:00.000Z', 'box_stopped', knowledge)])
    expect(once.tasks.get(knowledge)?.mark).toBe('working')
  })

  it('says how old its copy is while it links again, never drawing it as current', () => {
    const clock = (at: number) => new Date(at).toISOString().slice(11, 16)
    const asOf = Date.UTC(2026, 11, 12, 7, 10)
    const again = serverMachine(
      held([line('task_created', 'shop/refund')], { link: 'linking', asOf }),
    )
    expect(linkLine(again, clock)).toBe('linking… as of 07:10')
    expect(linkLine(serverMachine(held([], { link: 'linking', asOf: null })), clock)).toBe(
      'linking…',
    )
    expect(linkLine(serverMachine(held([], { link: 'down', asOf })), clock)).toBe(
      'down · as of 07:10',
    )
    expect(linkLine(serverMachine(held([], { link: 'down', asOf: null })), clock)).toBe('down')
    expect(linkLine(serverMachine(held([], { link: 'ended', asOf })), clock)).toBe('signed out')
    // Up, there is nothing to say of the link: the line says what is on it.
    expect(linkLine(serverMachine(held([], { link: 'live', asOf })), clock)).toBeNull()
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

  it('draws what lines let go of from the front of its window said, as the whole stream would', () => {
    // More said than a screen draws, the words among model calls, and the
    // newest of them older than what the window kept.
    const said = (n: number) =>
      line('said', 'shop/refund', {
        message: {
          conversation: 'agent:shop/refund',
          role: n % 2 === 0 ? 'person' : 'agent',
          author: n % 2 === 0 ? 'u_1' : 'agent',
          surface: 'desk',
          text: n % 3 === 0 ? `step ${n}\r\nand then` : n % 7 === 0 ? null : `step ${n}`,
        },
      })
    const lines = [line('task_created', 'shop/refund')]
    for (let n = 0; n < 90; n++) lines.push(said(n), line('usage', 'shop/refund'))
    lines.push(line('usage', 'shop/refund'), line('usage', 'shop/refund'))
    const whole = serverScreen(held(lines), 'shop/refund')
    expect(whole.lines).toHaveLength(200)
    expect(whole.above).toBeGreaterThan(0)
    for (let cut = 1; cut < lines.length; cut++) {
      const earlier = foldLines(copyFold(), lines.slice(0, cut))
      expect(serverScreen(held(lines.slice(cut), { earlier }), 'shop/refund')).toEqual(whole)
    }
    // Without what was let go of, the window alone draws nothing of it: why it is carried.
    expect(serverScreen(held(lines.slice(-2)), 'shop/refund').lines).toEqual([])
    // A task taken down takes what it said with it.
    const gone = foldLines(copyFold(), [...lines, line('task_removed', 'shop/refund')])
    expect([gone.said.size, gone.saidAbove.size]).toEqual([0, 0])
  })

  it('says why there is nothing to show, and never that nothing was said', () => {
    const live = serverScreen(held([line('task_created', 'shop/refund')]), 'shop/refund')
    expect(live.lines).toEqual([])
    expect(live.why).toBe(
      'no words were said to it on next’s surfaces; its own are in its terminal and its history',
    )
    const down = serverScreen(held([], { link: 'down' }), 'shop/refund')
    expect(down.why).toBe(
      'nothing said to it on next’s surfaces was read before next went; its own words are in its terminal and its history',
    )
    for (const why of [live.why, down.why]) expect(why).not.toMatch(/nothing has been said/i)
  })
})

describe('an agent on a server, opened with no terminal here', () => {
  const words = (said: string) => ({ words: said, more: 0, text: 0 })
  const page = (events: unknown[], more: Record<string, unknown> = {}) =>
    JSON.stringify({ v: 1, harness: 'durable', record: 'R', events, earlier: null, ...more })
  const history = page([
    { n: 1, at: '2026-12-25T10:00:00.000Z', taken: 0, kind: 'sent', text: words('fix the refund') },
    { n: 2, at: '2026-12-25T10:00:05.000Z', taken: 0, kind: 'reply', text: words('on it\nnow') },
    {
      n: 3,
      at: '2026-12-25T10:00:06.000Z',
      taken: 0,
      kind: 'call',
      tool: 'Bash',
      brief: 'pnpm test',
      input: words('{}'),
      words: { name: 'Bash', did: 'Ran pnpm test', doing: 'Running', kind: 'run', arg: '' },
    },
    { n: 4, at: '2026-12-25T10:00:09.000Z', taken: 0, kind: 'result', ok: false, text: words('x') },
  ])

  it('draws its history there, as a local agent’s is drawn, rather than its surfaces’ words', () => {
    const one = held([line('task_created', 'shop/refund')])
    const screen = agentScreen(one, 'shop/refund', { body: history, refused: null })
    expect(screen.why).toBeNull()
    expect(screen.lines).toEqual([
      '› told it',
      '  fix the refund',
      '',
      'it said',
      '  on it',
      '  now',
      '',
      '● Ran pnpm test',
      '  ⎿ it failed',
      '',
    ])
    expect(screen.at).toBe(Date.parse('2026-12-25T10:00:09.000Z'))
    // The same read hands back the same screen, so the pane is kept from the last frame.
    const read = { body: history, refused: null }
    expect(agentScreen(one, 'shop/refund', read)).toBe(agentScreen(one, 'shop/refund', read))
    // A page that is not the whole history says older is there.
    const later = agentScreen(one, 'shop/refund', { body: page([], { earlier: 4 }), refused: null })
    expect(later.lines).toEqual([])
    const older = page(JSON.parse(history).events, { earlier: 1 })
    expect(agentScreen(one, 'shop/refund', { body: older, refused: null }).lines[0]).toBe(
      '… older history there: scroll up to read it',
    )
  })

  it('draws its surfaces’ words where its history has none, and says why the history did not draw', () => {
    const said = held([
      line('said', 'shop/refund', {
        message: {
          conversation: 'agent:shop/refund',
          role: 'person',
          author: 'u_1',
          surface: 'desk',
          text: 'look at the refund',
        },
      }),
    ])
    const off = { body: page([], { why: 'off' }), refused: null }
    expect(agentScreen(said, 'shop/refund', off)).toBe(serverScreen(said, 'shop/refund'))
    const quiet = held([line('task_created', 'shop/refund')])
    expect(agentScreen(quiet, 'shop/refund', off).why).toBe(
      'its history there was not read (that Tade does not read agents’ own records), and no words were said to it on the server’s surfaces',
    )
    expect(
      agentScreen(quiet, 'shop/refund', { body: null, refused: 'next is not linked right now' })
        .why,
    ).toContain('(next is not linked right now)')
    expect(agentScreen(quiet, 'shop/refund', { body: 'not json', refused: null }).why).toContain(
      'not a history this window reads',
    )
    // Not asked yet: its surfaces' words, as before.
    expect(agentScreen(quiet, 'shop/refund', null)).toBe(serverScreen(quiet, 'shop/refund'))
  })
})
