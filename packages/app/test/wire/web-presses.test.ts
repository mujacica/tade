import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, type TadeEvent } from '@tade/core'
import {
  FINISHED,
  type From,
  HUSH,
  Moved,
  NotOffered,
  NotThere,
  PROPOSAL,
  PUSH,
  RUN,
  SCHEDULE,
  SERVER,
  type Verb,
} from '@tade/web'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AgentPane, type AppState, initialState, type ScheduleView } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import type { ActingDeps } from '../../src/wire/web-acting.ts'
import {
  actionsPart,
  finishedPage,
  hushPress,
  newSchedulePart,
  newServerPart,
  proposalsPage,
} from '../../src/wire/web-plain-presses.ts'
import {
  actionRev,
  branchOf,
  finishedRev,
  hushRev,
  type PressDoors,
  pressActing,
  pushRev,
  schedulesRev,
  serversRev,
  whenOf,
} from '../../src/wire/web-presses.ts'
import { revOf, sayRevOf } from '../../src/wire/web-reviews.ts'

// The presses a device was missing, carried out by the window: each refused
// where the screen it was pressed on has moved, each through the door the
// window's own press goes through, and each naming the device that asked.

const PHONE: From = { how: 'remote', device: '00112233445566aa' }
const BY = 'device 00112233445566aa'

const pane = (task: string, over: Partial<AgentPane> = {}): AgentPane => ({
  task,
  project: task.slice(0, task.indexOf('/')),
  name: task.slice(task.indexOf('/') + 1),
  title: null,
  branch: '',
  lane: null,
  state: 'review',
  waiting: false,
  approval: null,
  lanes: [],
  ...over,
})

const watch = (problem: string | null): ScheduleView =>
  ({
    id: 'sentry-new-errors',
    name: 'Sentry, new errors',
    project: 'shop',
    kind: 'watch',
    watch: { looks: problem === null ? [] : [{ problem }] },
  }) as unknown as ScheduleView

/** One window, held in memory, with whatever a test hands it. */
function world(
  over: Partial<PressDoors> & { panes?: AgentPane[]; home?: string; events?: TadeEvent[] } = {},
) {
  let state: AppState = { ...initialState(), panes: over.panes ?? [] }
  const config = ConfigSchema.parse({ projects: { shop: { root: '/nowhere' } } })
  const wire = {
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    draw: () => {},
    now: () => 1_000,
    note: () => {},
    opts: { config, home: over.home ?? tmp('tade-home-') },
    live: over.events ? { queueFacts: () => ({ events: over.events }) } : null,
  } as unknown as Wiring
  const removed: [string, string][] = []
  const wrote: [string, unknown][] = []
  const doors: PressDoors = {
    wire,
    removeExactly: async (task, by) => {
      removed.push([task, by])
      return 'Removed.'
    },
    writeKey: async (key, value) => {
      wrote.push([key, value])
    },
    schedules: () => [],
    finish: { held: {} as never, reviews: {} as never, run: async () => ({}) },
    ...over,
  }
  const acting = pressActing({ ...({} as ActingDeps), presses: doors })
  return { acting, wire, removed, wrote, state: () => state }
}

describe('handing an Inbox item from away', () => {
  it('uses the DECISIONS door with the device, and never runs two at once', async () => {
    const calls: { call: unknown; from: From }[] = []
    let finish: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      finish = resolve
    })
    const one = world({
      hand: async (call, from) => {
        calls.push({ call, from })
        await gate
        return { did: true, rev: 'r1', said: 'Handed.' }
      },
    })
    const first = one.acting.hand({ was: 'r1', item: 'asked:q1' }, PHONE)
    await expect(one.acting.hand({ was: 'r1', item: 'asked:q1' }, PHONE)).rejects.toThrow(Moved)
    finish?.()
    await first
    expect(calls).toEqual([{ call: { was: 'r1', item: 'asked:q1' }, from: PHONE }])
  })
})

describe('what a schedule’s rule is, as a person types one', () => {
  it('reads every so often, at times and on days, a moment, and cron', () => {
    expect(whenOf('30m')).toEqual({ every: '30m' })
    expect(whenOf('every 2h')).toEqual({ every: '2h' })
    expect(whenOf('day 09:00')).toEqual({ every: 'day', times: ['09:00'] })
    expect(whenOf('week at 09:00, 17:30 on mon fri')).toEqual({
      every: 'week',
      times: ['09:00', '17:30'],
      on: ['mon', 'fri'],
    })
    expect(whenOf('month 08:00 1 15')).toEqual({ every: 'month', times: ['08:00'], on: [1, 15] })
    expect(whenOf('cron 0 9 * * 1')).toEqual({ cron: '0 9 * * 1' })
    expect(whenOf('2026-12-24T09:00:00+01:00')).toEqual({ at: '2026-12-24T09:00:00+01:00' })
    expect(typeof whenOf('2026-13-45T99:00')).toBe('string')
    expect(typeof whenOf('  ')).toBe('string')
  })
})

describe('closing every finished agent from away', () => {
  const done = pane('shop/one', { finished: { by: 'rule', summary: '' } })
  const working = pane('shop/two', { state: 'working' })

  it('closes the ones the screen showed, one after another, as the device', async () => {
    const one = world({ panes: [done, working] })
    const got = await one.acting.finished({ was: finishedRev(['shop/one']) }, PHONE)
    expect(got).toMatchObject({ did: true, said: 'Closed 1 finished agent.' })
    expect(one.removed).toEqual([['shop/one', BY]])
  })

  it('refuses a screen from before another one finished', async () => {
    const one = world({
      panes: [done, pane('shop/three', { finished: { by: 'you', summary: '' } })],
    })
    await expect(one.acting.finished({ was: finishedRev(['shop/one']) }, PHONE)).rejects.toThrow(
      Moved,
    )
    expect(one.removed).toEqual([])
  })

  it('says which could not be closed, and closes the rest', async () => {
    const one = world({
      panes: [done, pane('shop/three', { finished: { by: 'you', summary: '' } })],
      removeExactly: async (task) => {
        if (task === 'shop/one') throw new Error('its worktree is busy')
        return 'Removed.'
      },
    })
    const got = await one.acting.finished({ was: finishedRev(['shop/one', 'shop/three']) }, PHONE)
    expect(got.did).toBe(true)
    expect(got.said).toContain('Closed 1 of 2')
    expect(got.said).toContain('its worktree is busy')
  })

  it('says how many had work kept, and where it comes back from', async () => {
    const one = world({
      panes: [done, pane('shop/three', { finished: { by: 'you', summary: '' } })],
      removeExactly: async (task) =>
        task === 'shop/one'
          ? 'Removed. 1 file kept: bring it back from the to-do list.'
          : 'Removed.',
    })
    const got = await one.acting.finished({ was: finishedRev(['shop/one', 'shop/three']) }, PHONE)
    expect(got.said).toBe(
      'Closed 2 finished agents. · 1 had work main lacks, kept: bring it back from the to-do list',
    )
  })

  it('keeps one whose commits local main lacks, and names them', async () => {
    const off = "local main doesn't have 1a2b3c4d5 (Fix the door)"
    const one = world({
      panes: [done, pane('shop/three', { finished: { by: 'you', summary: '' } })],
      offMain: async (task) => (task === 'shop/one' ? off : null),
    })
    const got = await one.acting.finished({ was: finishedRev(['shop/one', 'shop/three']) }, PHONE)
    expect(one.removed.map(([task]) => task)).toEqual(['shop/three'])
    expect(got.said).toContain(`shop/one: kept: ${off}`)
  })
})

describe('a watch’s trouble hushed from away', () => {
  it('hushes the trouble that is there now, and only that', async () => {
    const one = world({ schedules: () => [watch('the token ran out')] })
    const call = { project: 'shop', clock: 'sentry-new-errors' }
    const got = await one.acting.hush(
      { ...call, was: hushRev('sentry-new-errors', 'the token ran out') },
      PHONE,
    )
    expect(got.did).toBe(true)
    expect(one.state().hushed).toEqual(['sentry-new-errors\u0000the token ran out'])
    // Once hushed, the row has no press; and pressed again it is an answer, not a change.
    expect(hushPress(watch('the token ran out'), true)).toEqual([])
    const again = await one.acting.hush(
      { ...call, was: hushRev('sentry-new-errors', 'the token ran out') },
      PHONE,
    )
    expect(again.did).toBe(false)
  })

  it('refuses one that fails another way now, or looks fine again', async () => {
    const other = world({ schedules: () => [watch('rate limited')] })
    const call = {
      project: 'shop',
      clock: 'sentry-new-errors',
      was: hushRev('sentry-new-errors', 'the token ran out'),
    }
    await expect(other.acting.hush(call, PHONE)).rejects.toThrow(Moved)
    const fine = world({ schedules: () => [watch(null)] })
    await expect(fine.acting.hush(call, PHONE)).rejects.toThrow(Moved)
    await expect(world().acting.hush({ ...call, clock: 'nothing' }, PHONE)).rejects.toThrow(
      NotThere,
    )
  })
})

describe('a schedule made from away', () => {
  it('goes through the schedules’ own door, as the device, with its rule read', async () => {
    const asked: unknown[] = []
    const one = world({
      schedule: async (req) => {
        asked.push(req)
        return 'nightly (nightly): every day at 03:00.'
      },
    })
    const got = await one.acting.schedule(
      {
        project: 'shop',
        was: schedulesRev([], 'shop'),
        name: 'nightly',
        does: 'agent',
        words: 'tidy the docs',
        when: 'day 03:00',
      },
      PHONE,
    )
    expect(got.did).toBe(true)
    expect(asked).toEqual([
      {
        name: 'nightly',
        project: 'shop',
        said: `made on ${BY}`,
        when: { every: 'day', times: ['03:00'] },
        agent: 'tidy the docs',
        by: BY,
      },
    ])
  })

  it('is not offered where nothing holds the schedules, and says the door’s refusal', async () => {
    const call = {
      project: 'shop',
      was: schedulesRev([], 'shop'),
      name: 'x',
      does: 'ask' as const,
      words: 'how is it',
      when: '1h',
    }
    await expect(world().acting.schedule(call, PHONE)).rejects.toThrow(NotOffered)
    const refused = world({
      schedule: async () => {
        throw new Error('say when it runs: at, every or cron')
      },
    })
    expect(await refused.acting.schedule(call, PHONE)).toMatchObject({ did: false })
    await expect(refused.acting.schedule({ ...call, project: 'elsewhere' }, PHONE)).rejects.toThrow(
      NotThere,
    )
  })
})

describe('proposed work decided from away', () => {
  it('is decided at the revision its Inbox row was drawn at, as well as its screen’s', async () => {
    // Proposed work is decided in the Inbox (`inbox-press.js`'s `propose`), whose row names it by
    // the moment it was proposed (`waitingItems`' rev); a press from before it moved is refused.
    const at = '2026-12-30T01:00:00.000Z'
    const events: TadeEvent[] = [
      {
        seq: 1,
        ts: at,
        type: 'watch_found',
        urgency: 'notable',
        task: 'shop/fix',
        lane: null,
        run: null,
        detail: { schedule: 'sentry', key: 'k1', title: 'Fix it', proposed: true, links: [] },
      },
    ]
    const decided: string[] = []
    const one = world({
      events,
      decide: async (call) => {
        decided.push(`${call.task} ${call.decision} ${call.because}`)
        return 'started'
      },
    })
    const call = {
      project: 'shop',
      task: 'shop/fix',
      decision: 'start' as const,
      because: 'started from the Inbox',
      on: '',
      message: '',
    }
    await expect(
      one.acting.proposal({ ...call, was: String(Date.parse(at)) }, PHONE),
    ).resolves.toMatchObject({
      did: true,
    })
    expect(decided).toEqual(['shop/fix start started from the Inbox'])
    await expect(one.acting.proposal({ ...call, was: '12345' }, PHONE)).rejects.toThrow(Moved)
  })

  it('is refused where nothing put that work to the person', async () => {
    const one = world({ decide: async () => 'started' })
    await expect(
      one.acting.proposal(
        {
          project: 'shop',
          task: 'shop/fix',
          was: 'p0',
          decision: 'start',
          because: 'it is next',
          on: '',
          message: '',
        },
        PHONE,
      ),
    ).rejects.toThrow(NotThere)
    await expect(
      world().acting.proposal(
        {
          project: 'shop',
          task: 'shop/fix',
          was: 'p0',
          decision: 'start',
          because: 'x',
          on: '',
          message: '',
        },
        PHONE,
      ),
    ).rejects.toThrow(NotOffered)
  })
})

describe('a tool server written down from away', () => {
  it('is written through the one door, off, and a name taken is refused', async () => {
    const one = world()
    const call = {
      name: 'linear',
      transport: 'stdio' as const,
      command: 'npx',
      args: '-y  linear-mcp',
      url: '',
      about: 'the tickets',
      was: serversRev([]),
    }
    const got = await one.acting.server(call, PHONE)
    expect(got.did).toBe(true)
    expect(one.wrote).toEqual([
      [
        'mcp.servers.linear',
        { transport: 'stdio', command: 'npx', args: ['-y', 'linear-mcp'], about: 'the tickets' },
      ],
    ])
    await expect(
      one.acting.server({ ...call, was: serversRev(['github']) }, PHONE),
    ).rejects.toThrow(Moved)
  })
})

describe('an extension’s action run from away', () => {
  it('runs the action the machine offers now, as the person’s own call', async () => {
    const calls: unknown[] = []
    const one = world()
    ;(one.wire.opts as { extensions?: unknown }).extensions = {
      actions: () => [
        {
          extension: { name: 'deps' },
          action: { id: 'check', title: 'Check dependencies', tool: 'deps_check', project: true },
        },
      ],
      call: async (tool: string, input: unknown, ctx: { caller: unknown }) => {
        calls.push([tool, input, ctx.caller])
        return { said: 'Two are behind.' }
      },
    }
    const was = actionRev({ extension: 'deps', id: 'check', title: 'Check dependencies' })
    const got = await one.acting.run(
      { extension: 'deps', action: 'check', project: 'shop', was },
      PHONE,
    )
    expect(got).toMatchObject({ did: true, said: 'Two are behind.' })
    expect(calls).toEqual([['deps_check', { project: 'shop' }, { kind: 'you' }]])
    await expect(
      one.acting.run({ extension: 'deps', action: 'check', project: '', was }, PHONE),
    ).rejects.toThrow(NotOffered)
    await expect(
      one.acting.run({ extension: 'deps', action: 'gone', project: '', was }, PHONE),
    ).rejects.toThrow(NotThere)
  })
})

describe('a branch pushed from away', () => {
  it('pushes its own branch, never forced, and refuses a head that moved', async () => {
    const repo = mkrepo({ remote: true })
    const worktree = repo.addTask('refunds', { project: 'shop' })
    writeFileSync(join(worktree, 'note.txt'), 'one\n')
    runGit(worktree, 'add', 'note.txt')
    runGit(worktree, 'commit', '-qm', 'one')
    const one = world()
    ;(one.wire as { live: unknown }).live = { worktreeOf: () => worktree }
    const at = await branchOf(worktree)
    if (at === null) throw new Error('the task is on no branch')
    await expect(
      one.acting.push(
        { project: 'shop', task: 'shop/refunds', was: pushRev('0'.repeat(40)) },
        PHONE,
      ),
    ).rejects.toThrow(Moved)
    const got = await one.acting.push(
      { project: 'shop', task: 'shop/refunds', was: pushRev(at.head) },
      PHONE,
    )
    expect(got).toMatchObject({ did: true })
    const there = runGit(worktree, 'ls-remote', 'origin', `refs/heads/${at.branch}`)
    expect(there.split('\t')[0]).toBe(at.head)
  })
})

describe('a review approved and a conversation resolved from away', () => {
  const review = (over: object = {}) => ({
    ref: { host: 'github.com', repo: 'acme/api', number: 412 },
    state: 'open',
    title: 'Refunds',
    updatedAt: '2026-12-16T09:00:00Z',
    decision: 'none',
    head: { sha: 'a'.repeat(40) },
    account: { login: 'mona', can: 'write' },
    threads: [{ id: 'PRRT_1', resolved: false, comments: [] }],
    ...over,
  })
  const made = (one: object) => {
    const ran: unknown[] = []
    const world2 = world({
      finish: {
        held: {} as never,
        reviews: { detail: async () => one, forget: () => {} } as never,
        run: async (tool, input, caller) => {
          ran.push([tool, input, caller])
          return {}
        },
      },
    })
    return { ...world2, ran }
  }

  it('approves the head that was read, through the review tool as the person', async () => {
    const one = made(review())
    const was = revOf(review() as never)
    await expect(
      one.acting.approve({ project: 'shop', review: 412, was: 'old' }, PHONE),
    ).rejects.toThrow(Moved)
    const got = await one.acting.approve({ project: 'shop', review: 412, was }, PHONE)
    expect(got.did).toBe(true)
    expect(one.ran).toEqual([
      [
        'review_approve',
        { review: '#412', project: 'shop', head: 'a'.repeat(40) },
        { kind: 'you' },
      ],
    ])
    const closed = made(review({ state: 'merged' }))
    await expect(
      closed.acting.approve(
        { project: 'shop', review: 412, was: revOf(review({ state: 'merged' }) as never) },
        PHONE,
      ),
    ).rejects.toThrow(NotOffered)
  })

  it('resolves a conversation the review has, as the screen showed it', async () => {
    const one = made(review())
    const was = sayRevOf(review() as never, 'PRRT_1')
    await expect(
      one.acting.resolve({ project: 'shop', review: 412, thread: 'PRRT_9', was }, PHONE),
    ).rejects.toThrow(NotThere)
    const got = await one.acting.resolve(
      { project: 'shop', review: 412, thread: 'PRRT_1', was },
      PHONE,
    )
    expect(got.did).toBe(true)
    expect(one.ran).toEqual([
      ['review_resolve', { review: '#412', project: 'shop', thread: 'PRRT_1' }, { kind: 'you' }],
    ])
  })
})

/** What a page's press sends, as `plain.js`'s `bodyOf` makes it, with the asks filled in. */
function sent(press: { about: string; was: string; typed: object }, filled: object = {}) {
  const said = { ...press.typed, ...filled, was: press.was, key: 'abcdefgh12345678', rev: 1 }
  return press.about === '' ? { ...said, machine: 'here' } : { ...said, project: press.about }
}

describe('the pages’ presses', () => {
  it('send bodies their verbs take', () => {
    const ok = (verb: Verb, body: object) => expect(verb.read(body).ok, verb.name).toBe(true)
    const finished = finishedPage(['shop/one'], [], { at: '', find: '', from: 0 } as never)
    const close = finished.parts[0]?.presses[0]
    if (close === undefined) throw new Error('no press')
    ok(FINISHED, sent(close))
    const schedule = newSchedulePart([], 'shop', ['shop']).presses[0]
    if (schedule === undefined) throw new Error('no press')
    ok(SCHEDULE, sent(schedule, { name: 'n', does: 'agent', words: 'w', when: 'day 09:00' }))
    const hush = hushPress(watch('down'), false)[0]
    if (hush === undefined) throw new Error('no press')
    ok(HUSH, sent(hush))
    const server = newServerPart([]).presses[0]
    if (server === undefined) throw new Error('no press')
    ok(
      SERVER,
      sent(server, {
        name: 'linear',
        transport: 'http',
        command: '',
        args: '',
        url: 'https://x.example/mcp',
        about: '',
      }),
    )
    const run = actionsPart(
      [{ extension: 'deps', id: 'check', title: 'Check', project: false }],
      [],
    ).rows[0]?.presses[0]
    if (run === undefined) throw new Error('no press')
    ok(RUN, sent(run))
    const proposals = proposalsPage(
      [
        {
          proposal: {
            task: 'shop/fix',
            schedule: null,
            key: null,
            title: 'Fix it',
            links: [],
            at: 1,
          },
          settled: null,
        },
      ],
      { at: '', find: '', from: 0 } as never,
    )
    const presses = proposals.parts[0]?.rows[0]?.presses ?? []
    expect(presses.map((one) => one.words)).toEqual([
      'Start it',
      'Wait on…',
      'Hand to an agent…',
      'Leave it',
    ])
    const fill = { because: 'it is next', on: 'shop/other', message: 'take it' }
    for (const press of presses) {
      const asked = Object.fromEntries(
        press.asks.map((ask) => [ask.name, fill[ask.name as keyof typeof fill]]),
      )
      ok(PROPOSAL, sent(press, asked))
    }
    ok(
      PUSH,
      sent({
        about: 'shop',
        was: pushRev('a'.repeat(40)),
        typed: { task: 'shop/x', confirm: true },
      }),
    )
  })
})
