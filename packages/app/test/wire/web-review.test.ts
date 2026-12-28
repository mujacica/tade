import {
  Moved,
  NotOffered,
  NotThere,
  noFacts,
  type ReviewCall,
  type TaskFacts,
  taskRev,
} from '@tade/web'
import { beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo } from '../../../../test/fixtures/mkrepo.ts'
import type { Steering } from '../../src/away.ts'
import { forAgent } from '../../src/comments.ts'
import { reviewActing, withHunks } from '../../src/wire/web-review.ts'
import type { TreesHeld } from '../../src/wire/web-trees.ts'
import {
  agentDoor,
  type DoorSaid,
  type DoorWorld,
  doorWorld,
  heardLine,
  refusedOver,
} from './agent-door.ts'
import { configOf, held as nothingHeld } from './trees-held.ts'

// Send all on a page: every comment on a task's change said to its agent as
// one message, by `comments.ts`, with the hunk each was written on read out of
// git again here — never a line the device sent.

const TASK = 'app/fix-totals'
const FROM = { how: 'remote', device: '00112233445566aa' } as const
let repo: Repo
let held: TreesHeld
/** The task's own tree, made by `begin` after what it branches from is committed. */
let tree: string | null
let told: { task: string; message: string }[]
let facts: TaskFacts = { ...noFacts(), agents: 1, lane: 'running', starts: 1 }
let steering: Steering
let refuse: Error | null
/** The journal and lanes the door decides by (`agent-door.ts`), and what it took. */
let world: DoorWorld
let reopened: DoorSaid[]
/** What the test says of the task beside the journal, for the rule the act asks (`refusedOver`). */
let about: Parameters<typeof refusedOver>[1]

beforeEach(() => {
  world = doorWorld({ worktrees: new Set([TASK]) })
  reopened = []
  about = {}
  repo = mkrepo()
  told = []
  facts = { ...noFacts(), agents: 1, lane: 'running', starts: 1 }
  steering = { how: 'now', why: '' }
  refuse = null
  tree = null
  held = nothingHeld(repo.home, {
    config: () => configOf(repo.root),
    live: () => ({
      worktreeOf: (task) => (task === TASK ? tree : null),
      baseOf: () => 'main',
      overrideLines: [],
    }),
  })
})

/** The task's own tree, branched from main as it stands. */
function begin(): string {
  tree = repo.addTask('fix-totals', { project: 'app' })
  return tree
}

const acting = () =>
  reviewActing({
    held,
    seen: (task) => (task === TASK ? facts : null),
    steering: () => steering,
    tade: {
      async steerAgent(task, message) {
        if (refuse !== null) throw refuse
        told.push({ task, message })
      },
      lanes: () => [{ id: `${TASK}/agent`, alive: facts.lane === 'running' }],
      events: async () => [],
    },
    lifecycle: { agents: () => agentDoor(world, reopened) as never },
    refused: (task) => refusedOver(world, about)(task),
  })
const call = (comments: ReviewCall['comments'], over: Partial<ReviewCall> = {}): ReviewCall => ({
  task: TASK,
  was: taskRev(facts),
  comments,
  ...over,
})
const line = (over: Partial<ReviewCall['comments'][number]>) => ({
  path: 'totals.ts',
  line: 2,
  side: 'new' as const,
  commit: '',
  words: 'Why round here?',
  ...over,
})

describe('comments sent from a page', () => {
  it('go to the agent as one message, with git’s hunk round each and the words as typed', async () => {
    repo.commit('start', { 'totals.ts': 'const a = 1\nconst b = 2\nconst c = 3\n' })
    const at = begin()
    repo.write({ 'totals.ts': 'const a = 1\nconst b = Math.round(2.4)\nconst c = 3\n' }, at)
    repo.write({ 'fresh.ts': 'export const fresh = true\n' }, at)
    const comments = [
      line({ words: '  Why round here?\n  Say.' }),
      line({ side: 'old', line: 2, words: 'This was fine' }),
      line({ path: 'fresh.ts', line: 1, words: 'Needed?' }),
    ]
    const got = await acting().review(call(comments), FROM)
    expect(got).toEqual({ did: true, rev: taskRev(facts), said: 'sent its agent 3 comments' })
    expect(told).toHaveLength(1)
    const message = told[0]?.message ?? ''
    expect(told[0]?.task).toBe(TASK)
    expect(message).toContain('on Tade’s Desk')
    expect(message).toContain('+const b = Math.round(2.4)')
    expect(message).toContain('-const b = 2')
    expect(message).toContain('@@ -1,3 +1,3 @@')
    expect(message).toContain('totals.ts:2 (a line taken out)')
    expect(message).toContain('+export const fresh = true')
    // The words exactly as typed: nothing trimmed and nothing reworded.
    expect(message).toContain('\n  Why round here?\n  Say.')
    // And it is `comments.ts`'s message, the window's own Send's, and nothing else.
    expect(message).toBe(forAgent(await withHunks({ held }, call(comments)), TASK, 'desk'))
  })

  it('read a commit’s own hunk for a comment on one of its lines', async () => {
    repo.commit('start', { 'totals.ts': 'one\ntwo\n' })
    const at = begin()
    const sha = repo.commit('second', { 'totals.ts': 'one\n2\n' }, at)
    repo.write({ 'totals.ts': 'one\n2\nthree\n' }, at)
    const [one] = await withHunks(
      { held },
      call([line({ line: 2, commit: sha.slice(0, 7), words: 'Why?' })]),
    )
    expect(one?.commit).toBe(sha.slice(0, 7))
    expect(one?.hunk).toContain('+2')
    expect(one?.hunk).not.toContain('+three')
    expect(forAgent(one ? [one] : [], TASK)).toContain(`totals.ts:2 in ${sha.slice(0, 7)}`)
  })

  it('keep a comment git draws no hunk for now: its place and words, and nothing fenced', async () => {
    repo.commit('start', { 'totals.ts': 'one\n' })
    begin()
    const comments = [line({ path: 'gone.ts', line: 4, words: 'Where did it go?' })]
    const [one] = await withHunks({ held }, call(comments))
    expect(one?.hunk).toEqual([])
    await acting().review(call(comments), FROM)
    expect(told[0]?.message).toContain('gone.ts:4\nWhere did it go?')
    expect(told[0]?.message).not.toContain('```')
  })

  it('are refused where a message would be, and said where the agent went', async () => {
    repo.commit('start', { 'totals.ts': 'one\n' })
    begin()
    const one = [line({})]
    await expect(acting().review(call(one, { was: 'old' }), FROM)).rejects.toBeInstanceOf(Moved)
    await expect(acting().review(call(one, { task: 'app/other' }), FROM)).rejects.toBeInstanceOf(
      NotThere,
    )
    steering = { how: null, why: 'this harness takes no message' }
    await expect(acting().review(call(one), FROM)).rejects.toThrow('this harness takes no message')
    steering = { how: 'next-turn', why: '' }
    expect((await acting().review(call(one), FROM)).said).toBe(
      'sent its agent 1 comment, next-turn',
    )
    refuse = new Error('the agent stopped')
    await expect(acting().review(call(one), FROM)).rejects.toBeInstanceOf(Moved)
    expect(told).toHaveLength(1)
  })

  it('never start an agent that was never told anything: nothing is opened and nothing goes', async () => {
    repo.commit('start', { 'totals.ts': 'one\n' })
    begin()
    const one = [line({ line: 1 })]
    facts = { ...facts, agents: 0, lane: 'stopped' }
    steering = { how: null, why: 'no agent is running on it' }
    await expect(acting().review(call(one), FROM)).rejects.toThrow('never told anything')
    // Started with nothing said is not told either.
    world.heard.push(heardLine('run_started', TASK, { adapter: 'durable' }))
    await expect(acting().review(call(one), FROM)).rejects.toBeInstanceOf(NotOffered)
    expect(reopened).toEqual([])
    expect(told).toEqual([])
  })

  it('open nothing where the window does not know where it works, or it is being opened', async () => {
    repo.commit('start', { 'totals.ts': 'one\n' })
    begin()
    const one = [line({ line: 1 })]
    facts = { ...facts, agents: 0, lane: 'stopped' }
    steering = { how: null, why: 'no agent is running on it' }
    world.heard.push(heardLine('turn_started', TASK))
    world.worktrees.clear()
    await expect(acting().review(call(one), FROM)).rejects.toBeInstanceOf(NotThere)
    world.worktrees.add(TASK)
    world.opening.add(TASK)
    await expect(acting().review(call(one), FROM)).rejects.toBeInstanceOf(Moved)
    expect(reopened).toEqual([])
  })

  it('refuse a crafted call that would open what another act starts, whatever the page drew', async () => {
    repo.commit('start', { 'totals.ts': 'one\n' })
    begin()
    const one = [line({ line: 1 })]
    // Stopped, told before and somewhere to work: the door alone would open it.
    facts = { ...facts, agents: 1, lane: 'stopped' }
    steering = { how: null, why: 'no agent is running on it' }
    world.heard.push(heardLine('run_started', TASK, { adapter: 'durable', told: true }))
    // A request from outside nobody approved: the row's revision does not say
    // where the work came from, so the call echoes it and passes `was`.
    about = { origin: 'intake', parked: true }
    await expect(acting().review(call(one), FROM)).rejects.toThrow(
      new NotOffered(
        'it came from outside this machine: approving it is its own act, with its own checks',
      ),
    )
    // Queued work, whose own Start now starts it.
    about = { queue: 'ready' }
    facts = { ...facts, queue: 'ready' }
    await expect(acting().review(call(one), FROM)).rejects.toThrow('it is queued work')
    expect(reopened).toEqual([])
    expect(told).toEqual([])
  })

  it('open a stopped agent that was told before again, with them as its message', async () => {
    repo.commit('start', { 'totals.ts': 'one\n' })
    begin()
    const one = [line({ line: 1 })]
    // Its run finished and its lane stopped, which still counts as one signal.
    facts = { ...facts, agents: 1, finished: true, lane: 'stopped' }
    steering = { how: null, why: 'no agent is running on it' }
    world.heard.push(heardLine('run_started', TASK, { adapter: 'durable', told: true }))
    const got = await acting().review(call(one), FROM)
    expect(got.said).toBe('opened its agent where it left off, and sent it 1 comment')
    expect(reopened).toEqual([
      {
        task: TASK,
        message: forAgent(await withHunks({ held }, call(one)), TASK, 'desk'),
        by: `device ${FROM.device}`,
        came: 'reopened',
      },
    ])
    expect(told).toEqual([])
  })
})
