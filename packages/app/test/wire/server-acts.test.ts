import { verbFor } from '@tade/web'
import { describe, expect, it } from 'vitest'
import type { ServerActed, ServerHeld, ServerSource, StandingHeld } from '../../src/servers.ts'
import {
  actOnServer,
  addOnServer,
  noteOnServer,
  pressOnServer,
} from '../../src/wire/server-acts.ts'

// A press carried to a linked Tade Server: what it answered said as text, why
// not thrown, no verb asking for a passkey on the press, and "nothing was done"
// said only where nothing can have been asked.

const NEXT: ServerHeld = { name: 'next', link: 'live', said: null, asOf: 1, lines: [] }

interface Asked {
  verb: string
  body: Record<string, unknown>
}

function source(
  answer: (asked: Asked) => Promise<ServerActed>,
  held: ServerHeld = NEXT,
): ServerSource & { asked: Asked[] } {
  const asked: Asked[] = []
  return {
    asked,
    open() {},
    held: () => [held],
    act(_server, verb, body) {
      const one = { verb, body }
      asked.push(one)
      return answer(one)
    },
    say: () => Promise.reject(new Error('not asked here')),
    interrupt: () => Promise.reject(new Error('not asked here')),
    terminal: () => 'not asked here',
    peek: () => Promise.reject(new Error('not asked here')),
    forget: () => Promise.reject(new Error('not asked here')),
    async forgotten() {},
    async close() {},
  }
}

const did = (said: string): Promise<ServerActed> =>
  Promise.resolve({ outcome: { did: true, rev: 'r2', said }, refused: null })

describe('a press carried to a linked server', () => {
  it('says what it answered, in its words as text', async () => {
    const servers = source(() => did('parked'))
    const said = await actOnServer({ source: servers }, 'next', 'park', {
      task: 'shop/refund',
    })
    expect(said).toBe('next: parked')
    expect(servers.asked[0]?.verb).toBe('park')
  })

  it('throws why where it would not, or did not, and nothing was asked of one that is not linked', async () => {
    const refused = source(() => Promise.resolve({ outcome: null, refused: 'no\u001b[31m way' }))
    const why = await actOnServer({ source: refused }, 'next', 'stop', {}).catch(
      (err: Error) => err.message,
    )
    expect(why).toMatch(/^next: no.* way$/)
    expect(why).not.toContain('\u001b')
    const moved = source(() =>
      Promise.resolve({
        outcome: { did: false, rev: 'r3', said: 'the task moved on since your screen showed it' },
        refused: null,
      }),
    )
    await expect(actOnServer({ source: moved }, 'next', 'park', {})).rejects.toThrow(
      'next: the task moved on since your screen showed it',
    )
    const down = source(() => did('parked'), { ...NEXT, link: 'down' })
    await expect(actOnServer({ source: down }, 'next', 'park', {})).rejects.toThrow(
      'next is not linked right now, so nothing was done there',
    )
    expect(down.asked).toHaveLength(0)
  })

  it('says it may have been done where the server does not answer in time', async () => {
    const silent = source(() => new Promise<ServerActed>(() => {}))
    await expect(actOnServer({ source: silent, within: 20 }, 'next', 'park', {})).rejects.toThrow(
      'it may have been done there',
    )
  })

  it('sends a verb a server once asked the passkey on the press for as it is: no page to press it on', async () => {
    const servers = source(() => did('wrote a comment on a review'))
    expect(await actOnServer({ source: servers }, 'next', 'comment', {})).toBe(
      'next: wrote a comment on a review',
    )
    await actOnServer({ source: servers }, 'next', 'set', {})
    expect(servers.asked.map((one) => one.verb)).toEqual(['comment', 'set'])
  })

  it('puts words in a project’s queue with where the server said the project stands, or says why not', async () => {
    const servers = source(() => did('is in the queue, as shop/refund-twice'))
    const machine = {
      name: 'next',
      rev: 7,
      projects: [{ name: 'shop', rev: 'p1', cannot: [] }],
    }
    const machines = { here: 'this Mac', remotes: [machine] } as unknown as Parameters<
      typeof addOnServer
    >[1]
    const deps = { source: servers }
    expect(await addOnServer(deps, machines, 'next', 'shop', 'refund it twice')).toBe(
      'next: is in the queue, as shop/refund-twice',
    )
    expect(servers.asked[0]).toMatchObject({
      verb: 'add',
      body: { project: 'shop', was: 'p1', rev: 7, words: 'refund it twice' },
    })
    await expect(addOnServer(deps, machines, 'next', 'blog', 'x')).rejects.toThrow(
      'blog is not on next any more',
    )
    machine.projects[0] = {
      name: 'shop',
      rev: null as unknown as string,
      cannot: [{ verb: 'add', why: 'not said' }] as never,
    }
    await expect(addOnServer(deps, machines, 'next', 'shop', 'x')).rejects.toThrow('not said')
  })
})

describe('a note carried to a linked server', () => {
  const machines = (rev: number | null) =>
    ({
      here: 'this Mac',
      remotes: [{ name: 'next', rev, projects: [{ name: 'shop', rev: 'p1', cannot: [] }] }],
    }) as unknown as Parameters<typeof noteOnServer>[1]

  it('is the away view’s note verb, about that project, in a body its own table reads', async () => {
    const servers = source(() => did('Noted.'))
    const deps = { source: servers }
    expect(await noteOnServer(deps, machines(7), 'next', 'shop', 'refunds go to finance')).toBe(
      'next: Noted.',
    )
    const asked = servers.asked[0]
    expect(asked).toMatchObject({
      verb: 'note',
      body: {
        machine: 'here',
        was: 'new',
        rev: 7,
        change: 'add',
        note: '',
        words: 'refunds go to finance',
        scope: 'shop',
      },
    })
    const read = verbFor('note')?.read(asked?.body)
    expect(read?.ok).toBe(true)
  })

  it('says why where the project is gone or the server has said nothing yet, and asks nothing', async () => {
    const servers = source(() => did('Noted.'))
    const deps = { source: servers }
    await expect(noteOnServer(deps, machines(7), 'next', 'blog', 'x')).rejects.toThrow(
      'blog is not on next any more',
    )
    await expect(noteOnServer(deps, machines(null), 'next', 'shop', 'x')).rejects.toThrow(
      'next has not said enough about shop yet',
    )
    expect(servers.asked).toHaveLength(0)
  })
})

describe('a press about what a server says of a project past its tasks', () => {
  const standing: StandingHeld = {
    queued: [{ task: 'shop/later', told: 'refunds', cut: 0, after: [], parked: false, rev: 'w1' }],
    queuedMore: 0,
    schedules: [
      {
        id: 'nightly',
        name: 'nightly',
        kind: 'agent',
        when: 'every night',
        paused: false,
        next: null,
        clock: 's0.n0',
        timer: 't1',
      },
    ],
    schedulesMore: 0,
    checks: { state: 'unknown', running: false, checks: [], rev: 'kabc.ui.0' },
    checksSaid: null,
  }
  const line = {
    seq: 7,
    ts: '2026-12-09T12:00:00.000Z',
    type: 'task_created',
    task: 'shop/later',
    actor: 'you',
    detail: {},
  }
  const held: ServerHeld = { ...NEXT, lines: [line], standing: new Map([['shop', standing]]) }

  it('is the away view’s own verb, with the `was` its newest look said', async () => {
    const servers = source(() => did('done'), held)
    const deps = { source: servers }
    await pressOnServer(deps, 'next', { kind: 'retell', task: 'shop/later', words: 'and receipts' })
    await pressOnServer(deps, 'next', { kind: 'schedule', schedule: 'nightly', change: 'pause' })
    await pressOnServer(deps, 'next', {
      kind: 'schedule',
      schedule: 'nightly',
      change: 'rename',
      name: 'nights',
    })
    await pressOnServer(deps, 'next', { kind: 'schedule', schedule: 'nightly', change: 'run' })
    await pressOnServer(deps, 'next', { kind: 'schedule', schedule: 'nightly', change: 'loud' })
    await pressOnServer(deps, 'next', { kind: 'schedule', schedule: 'nightly', change: 'quiet' })
    await pressOnServer(deps, 'next', { kind: 'checks', project: 'shop' })
    expect(servers.asked.map(({ verb, body: { key: _key, ...rest } }) => [verb, rest])).toEqual([
      [
        'retell',
        {
          project: 'shop',
          was: 'w1',
          task: 'shop/later',
          change: 'told',
          words: 'and receipts',
          rev: 7,
        },
      ],
      ['clock', { project: 'shop', was: 's0.n0', clock: 'nightly', change: 'pause', rev: 7 }],
      [
        'timer',
        { project: 'shop', was: 't1', clock: 'nightly', change: 'rename', name: 'nights', rev: 7 },
      ],
      ['timer', { project: 'shop', was: 't1', clock: 'nightly', change: 'run', name: '', rev: 7 }],
      ['timer', { project: 'shop', was: 't1', clock: 'nightly', change: 'loud', name: '', rev: 7 }],
      [
        'timer',
        { project: 'shop', was: 't1', clock: 'nightly', change: 'quiet', name: '', rev: 7 },
      ],
      ['check', { project: 'shop', was: 'kabc.ui.0', task: '', rev: 7 }],
    ])
    // Each body is one the server's own table reads.
    for (const { verb, body } of servers.asked) expect(verbFor(verb)?.read(body).ok).toBe(true)
  })

  it('says why where the newest look did not name it, and asks nothing', async () => {
    const servers = source(() => did('done'), {
      ...held,
      standing: new Map([['shop', { ...standing, checks: null, checksSaid: 'no checkout' }]]),
    })
    const deps = { source: servers }
    await expect(
      pressOnServer(deps, 'next', { kind: 'retell', task: 'shop/other', words: 'x' }),
    ).rejects.toThrow('has not said that shop/other is queued there')
    await expect(
      pressOnServer(deps, 'next', { kind: 'schedule', schedule: 'gone', change: 'pause' }),
    ).rejects.toThrow('has not said it has a schedule gone')
    await expect(pressOnServer(deps, 'next', { kind: 'checks', project: 'shop' })).rejects.toThrow(
      'next: no checkout',
    )
    expect(servers.asked).toEqual([])
  })
})
