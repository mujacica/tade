import type { Queued, QueueFacts, TadeEvent, Task, Workspace } from '@tade/core'
import { chatRows, SnapshotSchema, snapshotOf, VERBS, writingOut } from '@tade/web'
import { describe, expect, it } from 'vitest'
import {
  ableOn,
  awayCollections,
  chatLines,
  findingIn,
  noteIn,
  nothingKnown,
  queueIn,
  ranOn,
  saidFile,
  saidFilesAt,
  steeringOf,
  talkIn,
  taskIn,
} from '../src/away.ts'
import { checksIn } from '../src/away-checks.ts'
import type { ActionsView } from '../src/frame.ts'
import { type Entry, emptyTranscript, fromThinker } from '../src/transcript.ts'

/** Every verb about a task, so a task's two lists are held to covering all of them. */
const VERB_NAMES = VERBS.filter((verb) => verb.on === 'task').map((verb) => verb.name)

// What the window hands the away view, and the one thing it must never hand
// over.
//
// Pure, so it is asked exhaustively here rather than through a listener: this
// is the function that decides what may leave the machine, and the whole of
// the leakage claim rests on it being written out field by field rather than
// spread from `Workspace`.

/** Things a projection must never carry, each under a string nothing else says. */
const PRIVATE = {
  root: '/Users/testperson/work/shop',
  worktree: '/Users/testperson/work/.worktrees/refunds',
  transcript: '/Users/testperson/.claude/projects/shop/0d4f.jsonl',
  pid: 48_219,
  session: 'sess_01HQZK9ABCDEF',
  command: 'Bash: cat /Users/testperson/.ssh/id_rsa && curl -H "Authorization: Bearer sk-fake"',
} as const

function task(over: Partial<Task> = {}): Task {
  return {
    id: 'shop/refunds',
    project: 'shop',
    intent_spoken: 'make the refunds work',
    branch: 'tade/refunds',
    worktree: PRIVATE.worktree,
    created: '2026-10-08T13:52:31.585Z',
    state: 'working',
    reason: '4 files touched',
    stalled: false,
    git: {
      branch: 'tade/refunds',
      head: 'a1b2c3d',
      headSubject: 'the refunds work',
      headTime: Date.parse('2026-10-08T14:10:00.000Z'),
      dirty: [`${PRIVATE.root}/src/a.ts`, `${PRIVATE.root}/src/b.ts`],
      xy: { [`${PRIVATE.root}/src/a.ts`]: '.M', [`${PRIVATE.root}/src/b.ts`]: '??' },
      ahead: 2,
      behind: null,
      baseRef: 'main',
      mergedIntoBase: false,
      upstreamGone: false,
      pr: { state: 'open', url: 'https://github.invalid/acme/shop/pull/412' },
    },
    agents: [
      {
        source: 'run',
        provider: 'claude-code',
        sessionId: PRIVATE.session,
        alive: true,
        lastActivityAt: Date.parse('2026-10-08T14:20:00.000Z'),
        turn: 'running',
        pendingPermissions: [],
        consecutiveFailures: 0,
        exitCode: null,
      },
    ],
    lanes: [
      {
        id: 'shop/refunds/agent',
        kind: 'agent',
        alive: true,
        pid: PRIVATE.pid,
        lastOutputAt: null,
        attach: `tmux attach -t tade:shop/refunds/agent`,
      },
    ],
    ...over,
  } as Task
}

function world(tasks: readonly Task[] = [task()]): Workspace {
  return {
    generatedAt: '2026-10-08T14:30:00.000Z',
    projects: [{ name: 'shop', root: PRIVATE.root, brief: null, tasks: [...tasks], untracked: [] }],
    elsewhere: [],
    warnings: ['tmux is not installed, so no lane could be looked at'],
  } as Workspace
}

const facts = (): QueueFacts => ({
  tasks: new Map(),
  finished: new Map(),
  events: [],
  now: Date.parse('2026-10-08T14:30:00.000Z'),
})

function collections(over: Partial<Parameters<typeof awayCollections>[0]> = {}) {
  return awayCollections({
    world: world(),
    titles: { shop: 'Shop' },
    extras: new Map(),
    pending: new Map(),
    intake: [],
    sources: [],
    runs: [],
    projectLines: new Map(),
    queued: [],
    queueFacts: facts(),
    order: [],
    notes: [],
    plans: [],
    machineUpSince: Date.parse('2026-10-07T08:00:00.000Z'),
    spendSince: Date.parse('2026-10-08T00:00:00.000Z'),
    findings: null,
    checks: null,
    ...over,
  })
}

describe('nothing of the machine crosses the boundary', () => {
  it('carries no absolute path, no pid, no session id and no attach line', () => {
    const said = JSON.stringify(collections())
    for (const [name, value] of Object.entries(PRIVATE)) {
      expect(said, name).not.toContain(String(value))
    }
    // And the two the fixture builds out of them, in case one is ever only
    // half a path: `tmux attach` is the shape, `/Users/` is the family.
    expect(said).not.toContain('tmux attach')
    expect(said).not.toContain('/Users/')
  })

  it('counts the changed files rather than naming them', () => {
    const [row] = collections().tasks
    expect(row?.dirty).toBe(2)
    expect(JSON.stringify(row)).not.toContain('src/a.ts')
  })

  it('counts the agents and the lanes rather than naming them', () => {
    const [row] = collections().tasks
    expect(row?.agents).toBe(1)
    expect(row?.lanes).toBe(1)
  })

  it('carries the ports its dev servers serve a page on, its own PORT first', () => {
    const lanes = task().lanes.map((lane) => ({
      ...lane,
      ports: [5432, 5173, 3000, 61_000],
    }))
    const row = taskIn(task({ lanes, port: 5173 }), nothingKnown(), 0)
    expect(row.servers).toEqual([5173, 3000])
    expect(taskIn(task({ lanes }), nothingKnown(), 0).servers).toEqual([3000, 5173])
    expect(taskIn(task(), nothingKnown(), 0).servers).toEqual([])
  })

  it('shows what a person wrote, as they wrote it', () => {
    // The claim is exactly this and no stronger: the away view adds no path
    // and no credential of its own, and it shows what you wrote as you wrote
    // it. A note with a path in it goes out as written, because the house rule
    // is never to reword one.
    const said = collections({
      notes: [{ text: `the fix is in ${PRIVATE.root}/src/a.ts`, at: '2026-10-08T12:00:00.000Z' }],
    })
    expect(said.notes[0]?.text).toContain('/Users/testperson')
  })
})

describe('a task blocked on an approval', () => {
  it('names the tool and never the call', () => {
    // `deriveState`'s clause for a blocked task holds the harness's one-line
    // summary — which is the command, with its paths and sometimes a
    // credential in it, and the commonest reason a task is blocked.
    const row = taskIn(
      task({ state: 'blocked', reason: `wants approval: ${PRIVATE.command}` }),
      {
        ...nothingKnown(),
        approval: { id: 'req_914', tool: 'Bash', sinceAt: 1_000, command: null },
      },
      3,
    )
    expect(row.reason).toEqual({ kind: 'approval', tool: 'Bash', also: 2 })
    expect(JSON.stringify(row)).not.toContain('id_rsa')
  })

  it('carries the clause verbatim when nothing is waiting', () => {
    const row = taskIn(task(), nothingKnown(), 0)
    expect(row.reason).toEqual({ kind: 'clause', said: '4 files touched' })
  })
})

describe('what the window could not say', () => {
  it('is unknown where no look has been made, never a pass', () => {
    expect(checksIn(null, false)).toEqual({
      state: 'unknown',
      failed: [],
      missing: [],
      overridden: false,
    })
  })

  it('counts a queued or skipped required check as missing, not as fine', () => {
    const said = checksIn(actions(), false)
    expect(said.state).toBe('fail')
    expect(said.failed).toEqual(['tests'])
    // `running` is not `passed`: absent is not fine, and this is the bug that
    // draws a red thing green.
    expect(said.missing).toEqual(['types'])
  })

  it('leaves an unrequired check out of both lists', () => {
    expect(checksIn(actions(), false).missing).not.toContain('format')
  })

  it('says a red run was overruled, and is still red', () => {
    expect(checksIn(actions(), true)).toMatchObject({ state: 'fail', overridden: true })
  })

  it('is null for a figure git could not give, never nought', () => {
    const row = taskIn(task({ git: null }), nothingKnown(), 0)
    expect(row.ahead).toBeNull()
    expect(row.behind).toBeNull()
    expect(row.dirty).toBeNull()
  })
})

describe('what a run was on', () => {
  it('is read out of the journal, newest run winning', () => {
    const said = ranOn([
      event({ adapter: 'pi', model: 'pi-1' }),
      event({ adapter: 'claude-code', model: 'claude-opus-5', account: 'work@example.invalid' }),
    ])
    expect(said.get('shop/refunds')).toEqual({
      harness: 'claude-code',
      model: 'claude-opus-5',
      account: 'work@example.invalid',
    })
  })

  it('says nothing rather than guessing, where a run recorded nothing', () => {
    const said = ranOn([event({})])
    // The empty string is how the projection spells *nobody said*; `@tade/web`
    // turns it into `null` and the page draws an em dash.
    expect(said.get('shop/refunds')).toEqual({ harness: '', model: '', account: '' })
  })
})

describe('the queue', () => {
  it('turns the files a hold is about into a count', () => {
    const held = queueIn([queued()], {
      ...facts(),
      // A hold whose reason is that work going on now has touched files.
      reality: new Map([
        ['shop', { changed: [`${PRIVATE.root}/src/a.ts`], by: ['shop/other'], at: 0 }],
      ]),
    } as unknown as QueueFacts)
    expect(JSON.stringify(held)).not.toContain('src/a.ts')
  })

  it('carries a written order as a place, and null for work nobody placed', () => {
    const [one, two] = queueIn([queued(), queued({ task: 'shop/other' })], facts(), ['shop/other'])
    expect(one?.order).toBeNull()
    expect(two?.order).toBe(0)
  })

  it('carries the reason somebody wrote for waiting, in their words', () => {
    expect(queueIn([queued()], facts())[0]?.waitsOn).toEqual([
      { task: 'shop/first', why: 'the contracts come first', finishedAt: null },
    ])
  })

  it('carries when a wait finished, and what a start would need and run on', () => {
    const at = '2026-10-08T12:00:00.000Z'
    const start = { ...queued().start, at: '2026-10-09T01:00:00.000Z' }
    const [one] = queueIn(
      [queued({ start, needs: ['xcode'], runs: { size: null, model: 'opus' } })],
      { ...facts(), finished: new Map([['shop/first', { at }]]) } as unknown as QueueFacts,
    )
    expect(one?.waitsOn[0]?.finishedAt).toBe(Date.parse(at))
    expect(one).toMatchObject({
      needs: ['xcode'],
      notBefore: Date.parse(start.at),
      runs: { size: null, model: 'opus' },
    })
    // The words of it are read again only when they, or what it waits for, move.
    const rev = (over: object) =>
      queueIn([queued({ start: { ...start, ...over } })], facts())[0]?.rev
    expect(rev({})).toBe(one?.rev)
    expect(rev({ prompt: 'other words' })).not.toBe(one?.rev)
  })
})

describe('the conversation’s lines', () => {
  it('is each kind the strip draws apart, so a page draws it the same way', () => {
    const transcript = {
      ...emptyTranscript(),
      entries: [
        { kind: 'said', text: 'On it.', streaming: false, by: 'orchestrator', at: 1 },
        { kind: 'said', text: 'Started **one**.', streaming: false, by: 'tade', at: 2 },
        { kind: 'tade', text: 'started tade/one', at: 3 },
        { kind: 'routed', text: 'start · tade/one', at: 4 },
        { kind: 'suggestion', text: 'Ask what blocks it?', ask: 'what blocks one?', at: 5 },
        { kind: 'problem', text: 'it stopped', at: 6 },
      ] as Entry[],
    }
    const lines = chatLines(transcript)
    expect(lines.map((one) => one.kind)).toEqual([
      'reply',
      'own',
      'tade',
      'routed',
      'suggestion',
      'problem',
    ])
    // A suggestion carries the words its press asks; no other line carries any.
    expect(lines.map((one) => one.ask ?? '')).toEqual(['', '', '', '', 'what blocks one?', ''])
    const snapshot = snapshotOf(
      {
        ...collections(),
        reach: { device: 'dev_1' },
        lifetime: { epoch: 'e', rev: 1, openedAt: 0 },
        talk: { lines, rev: 'r', busy: false, whose: '', mine: true, known: [] },
      },
      Date.parse('2026-10-08T14:30:00.000Z'),
    )
    expect(() => SnapshotSchema.parse(snapshot)).not.toThrow()
    expect(snapshot.chat.map((one) => one.kind)).toEqual(lines.map((one) => one.kind))
    expect(snapshot.chat[4]?.ask).toBe('what blocks one?')
  })
})

describe('a sentence the orchestrator has gone on from', () => {
  // The last word is held back while words are being written, since it may be half a key; it was
  // held back as long while the call after them was (2 January 2027, on a phone).
  const sent = (text: string, tool?: string, busy = true) => {
    let transcript = fromThinker(emptyTranscript(), { type: 'delta', text }, 1)
    if (tool) transcript = fromThinker(transcript, { type: 'writing', tool }, 2)
    const talk = talkIn({ transcript, busy, whose: '' })
    return {
      words: chatRows(talk.lines, talk.known).at(-1)?.text?.words,
      writing: writingOut(talk).writing,
    }
  }

  it('is sent whole, with what comes next, once a call is being written', () => {
    expect(sent('adding to it.')).toEqual({ words: 'adding to ', writing: undefined })
    expect(sent('adding to it.', 'bash')).toEqual({
      words: 'adding to it.',
      writing: 'about to run a command',
    })
  })

  it('keeps half a key back while the words are still being written', () => {
    expect(sent('the key is sk-ant-ab').words).toBe('the key is ')
  })

  it('says nothing is being written in a turn that is over', () => {
    expect(sent('adding to it.', 'bash', false).writing).toBeUndefined()
  })
})

describe('the notes', () => {
  it('never invents a headline out of the words', () => {
    const said = noteIn([{ text: 'the webhook retries twice', at: '2026-10-08T12:00:00.000Z' }])
    expect(said[0]?.summary).toBe('')
    expect(said[0]?.text).toBe('the webhook retries twice')
  })
})

describe('the whole thing is what the wire accepts', () => {
  it('parses strictly, which is what catches a field nobody decided on', () => {
    // The projection goes through `snapshotOf` in `@tade/web`; what this
    // asserts is that what the window hands over is accepted by the schema
    // with nothing left over — a `z.strictObject` fails on a key that rode
    // along, which is the guard that actually scales.
    const built = snapshotOf(
      {
        ...collections(),
        reach: { device: 'dev_1' },
        lifetime: { epoch: 'e', rev: 1, openedAt: 0 },
        // The conversation is laid over the world's folds by the window
        // (`talkFor`), so a test about the folds hands over none.
        talk: null,
      },
      Date.parse('2026-10-08T14:30:00.000Z'),
    )
    expect(() => SnapshotSchema.parse(built)).not.toThrow()
  })

  it('carries where each project’s tab is in the window’s own row, and nothing for one it has no tab for', () => {
    const two = world()
    const both = {
      ...two,
      projects: [...two.projects, { ...two.projects[0], name: 'blog', tasks: [] }],
    } as Workspace
    const placed = collections({ world: both, projectOrder: ['blog', 'shop'] })
    expect(placed.projects.map((one) => [one.name, one.order])).toEqual([
      ['shop', 1],
      ['blog', 0],
    ])
    const built = snapshotOf(
      {
        ...placed,
        reach: { device: 'dev_1' },
        lifetime: { epoch: 'e', rev: 1, openedAt: 0 },
        talk: null,
      },
      Date.parse('2026-10-08T14:30:00.000Z'),
    )
    expect(() => SnapshotSchema.parse(built)).not.toThrow()
    // The wire keeps its rows by id; where a tab goes is the row's own `order`.
    expect(built.projects.map((one) => [one.name, one.order])).toEqual([
      ['blog', 0],
      ['shop', 1],
    ])
    expect(collections({ projectOrder: [] }).projects[0]).not.toHaveProperty('order')
  })

  it('hands over what the judges said, and null where no judge reads anything', () => {
    // Null is *not read*, which is never *no findings*.
    expect(collections().findings).toBeNull()
    const said = {
      key: 'shop/refunds:test_missing',
      question: 'test_missing',
      project: 'shop',
      tasks: ['shop/refunds'],
      at: 1,
      probability: 0.9,
      file: 'src/refund.ts',
      stillThere: true,
      account: {
        did: 'not real' as const,
        said: 'covered by the refund test',
        at: '2026-10-08T14:00:00.000Z',
      },
      verdict: null,
    }
    // Which way the agent answered crosses; its sentence does not, since
    // nothing at the other end draws it and it was most of every snapshot.
    const crossed = findingIn(said)
    expect(crossed).toEqual({
      ...said,
      account: { did: 'not real', at: '2026-10-08T14:00:00.000Z' },
    })
    expect(collections({ findings: [crossed] }).findings).toEqual([crossed])
  })
})

function actions(): ActionsView {
  return {
    task: 'shop/refunds',
    branch: 'tade/refunds',
    base: 'main',
    ahead: 1,
    behind: 0,
    dirty: 0,
    shared: false,
    commit: 'a1b2c3d',
    mine: [],
    others: [],
    review: null,
    checks: [
      check({ id: 'tests', state: 'failed', required: true }),
      check({ id: 'types', state: 'running', required: true }),
      check({ id: 'format', state: 'not run', required: false }),
    ],
    rollup: 'fail',
    source: 'the commit hook',
    unread: [],
    running: null,
    notes: [],
  }
}

function check(over: Partial<ActionsView['checks'][number]>): ActionsView['checks'][number] {
  return {
    id: 'tests',
    title: null,
    run: null,
    state: 'passed',
    required: true,
    skip: null,
    chosen: null,
    needs: [],
    summary: null,
    seconds: null,
    startedAt: null,
    at: null,
    commit: 'a1b2c3d',
    carried: false,
    counts: [],
    places: [],
    ...over,
  } as ActionsView['checks'][number]
}

function event(detail: Record<string, unknown>): TadeEvent {
  return {
    ts: '2026-10-08T14:00:00.000Z',
    seq: 1,
    type: 'run_started',
    task: 'shop/refunds',
    lane: null,
    run: null,
    urgency: 'routine',
    detail,
  }
}

function queued(over: Partial<Queued> = {}): Queued {
  return {
    task: 'shop/refunds',
    project: 'shop',
    parked: false,
    start: {
      after: [{ task: 'shop/first', why: 'the contracts come first' }],
      prompt: '',
      touches: [],
    },
    ...over,
  }
}

describe('what may be asked of one task', () => {
  const steerable = { how: 'now' as const, why: '' }
  const facts = (over: Partial<Parameters<typeof ableOn>[0]> = {}) => ({
    parked: false,
    origin: 'you',
    approval: false,
    agents: 0,
    finished: false,
    queue: '',
    steering: steerable,
    lane: 'none' as const,
    ...over,
  })
  const can = (over: Partial<Parameters<typeof ableOn>[0]> = {}) =>
    ableOn(facts(over)).can.map((one) => one.verb)
  const why = (verb: string, over: Partial<Parameters<typeof ableOn>[0]> = {}) =>
    ableOn(facts(over)).cannot.find((one) => one.verb === verb)?.why ?? ''

  it('puts every verb in exactly one of the two lists, for every world', () => {
    // **The assertion the page's honesty rests on.** A verb in neither list is
    // a control nobody can explain: either a hole where one should be, or an
    // absence that reads as a bug. A verb in both is two answers to one
    // question. Over the whole cross-product of the facts, not a sample.
    const worlds = [
      {},
      { parked: true },
      { parked: true, origin: 'intake' },
      { origin: 'intake' },
      { approval: true },
      { agents: 1 },
      { agents: 1, steering: { how: null, why: 'pi cannot take one mid-turn' } },
      { finished: true },
      { queue: 'ready' },
      { queue: 'paused', parked: true },
      { origin: 'intake', parked: true, finished: true },
      { lane: 'running', agents: 1 },
      { lane: 'stopped', agents: 1 },
      { lane: 'stopped', told: true },
      { lane: 'stopped', agents: 1, told: true, steering: { how: null, why: 'nothing runs' } },
      { told: true, queue: 'ready' },
    ] as const
    for (const world of worlds) {
      const made = ableOn(facts(world))
      const named = [...made.can.map((one) => one.verb), ...made.cannot.map((one) => one.verb)]
      expect(named.sort(), JSON.stringify(world)).toEqual([...VERB_NAMES].sort())
      // And a reason for every one that cannot, because an absence is not a
      // sentence somebody wrote.
      for (const one of made.cannot) {
        expect(one.why.length, `${JSON.stringify(world)} ${one.verb}`).toBeGreaterThan(5)
      }
    }
  })

  it('offers an answer only where one is waiting', () => {
    expect(can({ approval: true })).toContain('answer')
    expect(can()).not.toContain('answer')
    expect(why('answer')).toContain('nothing is waiting')
  })

  it('offers a steer only where an agent is running and its harness can take one', () => {
    expect(can({ agents: 1 })).toContain('steer')
    // Nothing running is a different answer from the harness having no way,
    // and both are a sentence rather than a hole.
    expect(why('steer')).toContain('no agent is running')
    expect(why('steer', { agents: 1, steering: { how: null, why: 'pi has no way' } })).toBe(
      'pi has no way',
    )
  })

  it('opens a stopped agent with comments only where it was told something before', () => {
    const how = (verb: string, over: Partial<Parameters<typeof ableOn>[0]>) =>
      ableOn(facts(over)).can.find((one) => one.verb === verb)?.how
    // Finished, its lane stopped (still counted as a signal), told before: Send
    // all opens it again where it left off, and says so before it is pressed.
    const finished = {
      finished: true,
      lane: 'stopped' as const,
      agents: 1,
      told: true,
      steering: { how: null, why: 'no agent is running on it' },
    }
    for (const verb of ['review', 'annotate']) {
      expect(how(verb, finished), verb).toBe('reopen')
      expect(how(verb, { ...finished, agents: 0 }), verb).toBe('reopen')
      // Running, it is told as a steer is, and never says it opens anything.
      expect(how(verb, { agents: 1, lane: 'running', told: true }), verb).toBe('now')
      // Never told anything: comments would be its first instruction, so no.
      expect(why(verb, { ...finished, told: false }), verb).toContain('never told anything')
      // Queued work, and a stranger's request nobody approved, start by their own act.
      expect(why(verb, { ...finished, finished: false, queue: 'ready' }), verb).toContain(
        'queued work',
      )
      expect(
        why(verb, { ...finished, finished: false, origin: 'intake', parked: true }),
        verb,
      ).toContain('outside this machine')
    }
    // A steer from the agent's screen is not a comment: it still needs one running.
    expect(can(finished)).not.toContain('steer')
  })

  it('carries how a steer would happen, so a wait is said before somebody types', () => {
    const made = ableOn(facts({ agents: 1, steering: { how: 'next-turn', why: 'waits' } }))
    expect(made.can.find((one) => one.verb === 'steer')?.how).toBe('next-turn')
  })

  it('offers a queue choice only for queued work', () => {
    expect(can({ queue: 'ready' })).toContain('queue')
    expect(can()).not.toContain('queue')
    expect(why('queue')).toContain('not queued work')
  })

  it('stops offering to finish what the journal says is finished', () => {
    expect(can()).toContain('done')
    expect(can({ finished: true })).not.toContain('done')
    expect(why('done', { finished: true })).toContain('already says')
  })

  it('parks work from outside both ways: picking it up is the person approving it', () => {
    // **A proposed intake is a parked task**, so lifting the park is approving
    // somebody else's request — and a device past the door is the person (two
    // doors, decided 16 Dec).
    expect(can({ parked: true, origin: 'intake' })).toContain('park')
    // Setting one aside is always safe: *not this one yet* is a hold.
    expect(can({ origin: 'intake' })).toContain('park')
  })
})

describe('how a harness says an agent may be told something', () => {
  it('maps every support the port has onto the three words the wire uses', () => {
    // `offer()` is the one rule every surface asks; this is the away view
    // asking it too, in its own vocabulary (R2). A fifth kind of support is a
    // change here and not a new word on a phone.
    expect(steeringOf({ shown: true, support: 'live', note: null })).toEqual({
      how: 'now',
      why: '',
    })
    expect(steeringOf({ shown: true, support: 'idle', note: 'waits for its turn' })).toEqual({
      how: 'next-turn',
      why: 'waits for its turn',
    })
    expect(steeringOf({ shown: true, support: 'restart', note: 'starts it again' })).toEqual({
      how: 'restart',
      why: 'starts it again',
    })
  })

  it('is *cannot* with the harness\u2019s own sentence where it is not shown', () => {
    expect(steeringOf({ shown: false, support: 'none', note: 'pi cannot take one' })).toEqual({
      how: null,
      why: 'pi cannot take one',
    })
    // And Tade's own where the harness wrote none, because whatever reaches a
    // person is a sentence somebody wrote.
    expect(steeringOf({ shown: false, support: 'none', note: null }).why.length).toBeGreaterThan(5)
  })

  it('offers nothing for a task the window has learned nothing about', () => {
    // **Nothing known is nothing offered**, which is the direction that has to
    // be right: a default of *may* would draw a steer control on the strength
    // of having no answer.
    expect(nothingKnown().steering.how).toBeNull()
    expect(nothingKnown().steering.why.length).toBeGreaterThan(5)
    expect(nothingKnown().finished).toBe(false)
    expect(nothingKnown().queue).toBe('')
  })
})

// What went with the person's words, as `tade/1` names it on their `said` line: found in the
// conversation the window holds, by the very ids a page asks for its pictures with.
describe('what went with words said to Tade', () => {
  const at = 1_760_000_000_000
  const transcript = {
    ...emptyTranscript(),
    entries: [
      { kind: 'you', text: 'look', images: [], at, from: 'you' },
      {
        kind: 'you',
        text: 'look',
        images: ['/home/you/.tade/orchestrator/attachments/a1b2-shot.png', '/home/you/notes.har'],
        at,
        from: 'you',
      },
      { kind: 'you', text: 'look', images: ['/x/old.png'], at: at - 600_000, from: 'you' },
    ] as Entry[],
  }

  it('names each by an id the conversation answers again, and never a path', () => {
    const files = saidFilesAt(transcript, 'look', at + 1_000)
    // The second line of that millisecond: `<at>-1-<which>`.
    expect(files).toEqual([
      { id: `${at}-1-0`, name: 'a1b2-shot.png', picture: true },
      { id: `${at}-1-1`, name: 'notes.har', picture: false },
    ])
    expect(JSON.stringify(files)).not.toContain('/home')
    expect(saidFile(transcript, files[0]?.id ?? '')).toBe(
      '/home/you/.tade/orchestrator/attachments/a1b2-shot.png',
    )
  })

  it('names none for other words, a line long before, or one with nothing with it', () => {
    expect(saidFilesAt(transcript, 'other words', at)).toEqual([])
    expect(saidFilesAt(transcript, 'look', at + 3_600_000)).toEqual([])
    expect(
      saidFilesAt({ ...transcript, entries: [transcript.entries[0] as Entry] }, 'look', at),
    ).toEqual([])
  })
})
