import { writeRun } from '@tade/checks-core'
import { type EventInput, overrideFor, recordsDir, type TadeEvent } from '@tade/core'
import type { ReviewDetail } from '@tade/status'
import { Moved, NotOffered, NotThere, Unsure } from '@tade/web'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, type Repo } from '../../../../test/fixtures/mkrepo.ts'
import { RunsAsked } from '../../src/wire/runs-asked.ts'
import { type FinishDeps, finishActing } from '../../src/wire/web-finish.ts'
import { type Account, ReviewReads, revOf, sayRevOf } from '../../src/wire/web-reviews.ts'
import { checksOf, type TreesHeld, treeAt } from '../../src/wire/web-trees.ts'
import { configOf, held as nothingHeld } from './trees-held.ts'

// How work is finished from a page: its checks run by the door everybody's are,
// a red one overruled as a line with a reason that leaves it red, and a review
// merged only where the person's setting, the forge and the screen all agree.

const FROM = { how: 'remote', device: '00112233445566aa' } as const
let repo: Repo
let held: TreesHeld
let ran: { tool: string; input: Record<string, unknown>; caller: unknown }[]
let lines: TadeEvent[]
let hurried: string[]
let troubles: unknown[]
let run: FinishDeps['run']
let merge: string
let detail: ReviewDetail & { account?: Account }
let unread: string | null

beforeEach(() => {
  repo = mkrepo()
  ran = []
  lines = []
  hurried = []
  troubles = []
  unread = null
  merge = 'when green and approved'
  run = async () => {}
  held = nothingHeld(repo.home, {
    config: () => configOf(repo.root, { extensions: { review: { merge } } }),
    live: () => ({
      worktreeOf: (task) => (task === 'app/mine' ? own : task === 'app/shared' ? repo.root : null),
      baseOf: () => 'main',
      overrideLines: lines,
    }),
    asked: new RunsAsked(() => 0),
  })
  detail = {
    ref: { repo: 'acme/app', number: 412, host: 'github.com' },
    title: 'Retry refunds',
    url: 'https://github.com/acme/app/pull/412',
    state: 'open',
    author: 'mona',
    mine: true,
    waitingOnYou: false,
    head: { branch: 'retry', sha: 'a'.repeat(40) },
    base: { branch: 'main', sha: null },
    updatedAt: '',
    openedAt: null,
    checks: 'passed',
    decision: 'approved',
    conflicts: false,
    blocked: null,
    task: null,
    checksRan: [],
    verdicts: [],
    threads: [],
    remarks: null,
    files: [],
  }
})

let own = ''
const reviews = () =>
  new ReviewReads({
    config: () => held.config() as { extensions: Record<string, unknown> },
    call: async () => {
      if (unread !== null) throw new Error(unread)
      return { data: detail }
    },
    known: () => [],
    now: () => 0,
  })

const acting = () =>
  finishActing({
    held,
    reviews: reviews(),
    run: async (tool, input, caller, progress) => {
      ran.push({ tool, input, caller })
      return run(tool, input, caller, progress)
    },
    append: async (event: EventInput) => {
      lines.push({ seq: lines.length, ts: '2026-12-03T09:59:00.000Z', ...event } as TadeEvent)
    },
    hurry: (task) => void hurried.push(task),
    trouble: (err) => void troubles.push(err),
  })

const treeOf = async (task = '') => {
  const tree = await treeAt(held, { project: 'app', task })
  if (tree === null) throw new Error('no tree')
  return tree
}
const rev = async (task = '') => (await checksOf(held, await treeOf(task))).page.rev
const red = (task: string | null = null, root = repo.root) =>
  writeRun(recordsDir(repo.home, 'app', task), {
    id: 'x:tests:here:1',
    check: 'tests',
    commit: repo.head(root),
    state: 'failed',
    where: { kind: 'here', runner: 'local', host: 'here' },
    required: true,
    startedAt: '2026-12-03T09:00:00.000Z',
    finishedAt: '2026-12-03T09:01:00.000Z',
    code: 1,
    summary: '3 failed',
    by: 'you',
    tail: 'boom',
  })

describe('running the checks', () => {
  const check = async (task = '') =>
    acting().check({ project: 'app', task, was: await rev(task) }, FROM)

  it('goes through the tool everybody’s go through, as you in the checkout', async () => {
    const got = await check()
    expect(got).toMatchObject({ did: true })
    expect(ran).toEqual([
      { tool: 'checks_run', input: { project: 'app', wait: 600 }, caller: { kind: 'you' } },
    ])
    expect(hurried).toEqual([])
  })

  it('runs in a task’s own tree as that task’s, and in a shared one as the checkout’s', async () => {
    own = repo.addTask('mine', { project: 'app' })
    await check('app/mine')
    expect(ran[0]?.caller).toEqual({
      kind: 'agent',
      task: 'app/mine',
      project: 'app',
      cwd: own,
      pressed: true,
    })
    expect(hurried).toEqual(['app/mine'])
    await check('app/shared')
    expect(ran[1]?.caller).toEqual({ kind: 'you' })
  })

  it('says it started while it waits, and never starts a second beside it', async () => {
    let end = () => {}
    run = (_tool, _input, _caller, progress) => {
      progress('waiting for the machine')
      return new Promise<void>((done) => {
        end = done
      })
    }
    const was = await rev()
    const first = acting().check({ project: 'app', task: '', was }, FROM)
    expect((await first).did).toBe(true)
    const records = recordsDir(repo.home, 'app')
    expect(held.asked.at(records)).toEqual({ waiting: 'waiting for the machine', trouble: '' })
    await expect(acting().check({ project: 'app', task: '', was }, FROM)).rejects.toThrow(
      NotOffered,
    )
    end()
    await expect.poll(() => held.asked.going(records)).toBe(false)
    expect(ran).toHaveLength(1)
  })

  it('says why one did not happen, here and at the machine, and claims nothing', async () => {
    run = async () => {
      throw new Error('this machine runs one suite at a time')
    }
    expect(await check()).toMatchObject({
      did: false,
      said: 'this machine runs one suite at a time',
    })
    expect(troubles).toHaveLength(1)
    expect((await checksOf(held, await treeOf())).page.trouble).toContain('one suite')
  })

  it('is refused where the checks moved on, and where there is nothing to run', async () => {
    const was = await rev()
    await red()
    await expect(acting().check({ project: 'app', task: '', was }, FROM)).rejects.toThrow(Moved)
    await expect(acting().check({ project: 'nobody', task: '', was }, FROM)).rejects.toThrow(
      NotThere,
    )
    held.config = () => configOf(repo.root, { projects: { app: { root: repo.root } } })
    const none = await rev()
    await expect(acting().check({ project: 'app', task: '', was: none }, FROM)).rejects.toThrow(
      NotOffered,
    )
    expect(ran).toEqual([])
  })
})

describe('overruling a red check', () => {
  const overrule = async (over: object = {}, task = '') =>
    acting().overrule(
      {
        project: 'app',
        task,
        was: await rev(task),
        scope: 'this project',
        hours: 4,
        reason: 'the network test is down everywhere',
        ...over,
      },
      FROM,
    )

  it('is a line the gate reads back, under the device, and the check stays red', async () => {
    await red()
    const got = await overrule()
    expect(got).toMatchObject({
      did: true,
      said: 'Pushes for 4 hours go through anyway. The check stays red.',
    })
    const now = Date.parse('2026-12-03T10:00:00Z')
    const one = overrideFor(lines, { task: 'app/any', project: 'app', now })
    expect(one).toMatchObject({
      scope: 'this project',
      reason: 'the network test is down everywhere',
      by: `device ${FROM.device}`,
      until: Date.parse('2026-12-03T13:59:00Z'),
    })
    expect(overrideFor(lines, { task: 'other/any', project: 'other', now })).toBeNull()
    const { page } = await checksOf(held, await treeOf())
    expect(page.state).toBe('fail')
    expect(page.overruled).toMatchObject({ reason: 'the network test is down everywhere' })
  })

  it('covers one task’s next push and nobody else’s', async () => {
    own = repo.addTask('mine', { project: 'app' })
    await red('app/mine', own)
    const got = await overrule({ scope: 'next push', hours: 0 }, 'app/mine')
    expect(got.said).toContain('The next push goes through anyway')
    const at = (task: string) => overrideFor(lines, { task, project: 'app', now: 0 })
    expect(at('app/mine')).toMatchObject({ scope: 'next push', task: 'app/mine', until: null })
    expect(at('app/other')).toBeNull()
  })

  it('is refused where nothing is red, and where it would last too long', async () => {
    await expect(overrule()).rejects.toThrow(NotOffered)
    await red()
    await expect(overrule({ hours: 5 })).rejects.toThrow(/four hours/)
    await expect(overrule({ reason: '  ' })).rejects.toThrow(/say why/)
    await expect(overrule({ was: 'k' })).rejects.toThrow(Moved)
    expect(lines).toEqual([])
  })
})

describe('merging', () => {
  const ask = (was = revOf(detail)) => acting().merge({ project: 'app', review: 412, was }, FROM)

  it('tells the forge the commit that was read', async () => {
    expect(await ask()).toMatchObject({ did: true, said: '#412 is merged.' })
    expect(ran).toEqual([
      {
        tool: 'review_merge',
        input: { review: '#412', project: 'app', head: 'a'.repeat(40) },
        caller: { kind: 'you' },
      },
    ])
  })

  it('is never done where the setting is off, whatever the review says', async () => {
    merge = 'never'
    await expect(ask()).rejects.toThrow(NotOffered)
    expect(ran).toEqual([])
  })

  it('is refused where it moved on, or is not green and approved', async () => {
    const was = revOf(detail)
    detail = { ...detail, head: { ...detail.head, sha: 'b'.repeat(40) } }
    await expect(ask(was)).rejects.toThrow(Moved)
    for (const over of [
      { checks: 'failed' },
      { checks: 'none' },
      { decision: 'none' },
      { state: 'draft' },
      { conflicts: true },
    ]) {
      const kept = detail
      detail = { ...detail, ...over } as ReviewDetail
      await expect(ask(), JSON.stringify(over)).rejects.toThrow(NotOffered)
      detail = kept
    }
    expect(ran).toEqual([])
  })

  it('says what the forge said where it refused, and is made once', async () => {
    run = async () => {
      throw new Error('GitHub refused: the branch is protected')
    }
    expect(await ask()).toMatchObject({
      did: false,
      said: 'GitHub refused: the branch is protected',
    })
    let end = () => {}
    run = () =>
      new Promise<void>((done) => {
        end = done
      })
    const both = acting()
    const was = revOf(detail)
    const call = { project: 'app', review: 412, was }
    const first = both.merge(call, FROM)
    await expect(both.merge(call, FROM)).rejects.toThrow(Moved)
    await expect.poll(() => ran.length).toBe(2)
    end()
    expect((await first).did).toBe(true)
  })
})

describe('writing on a review', () => {
  const said = (id: string) => ({ id, by: 'sam', bot: false, at: '', body: 'why?' })
  /** As a forge fails (`ForgeError`), through the extensions' own host. */
  const failed = (trouble: string, words: string) => Object.assign(new Error(words), { trouble })
  const THREAD = {
    id: 'PRRT_1',
    path: 'src/a.ts',
    line: 3,
    resolved: false,
    outdated: false,
    comments: [said('c1')],
  }
  beforeEach(() => {
    detail.updatedAt = '2026-12-03T09:00:00Z'
    detail.threads = [THREAD]
    detail.account = { login: 'mona', can: 'write' }
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  const callOf = (over: object = {}) => ({
    project: 'app',
    review: 412,
    thread: '',
    as: 'mona',
    words: ' Exactly *this*\n',
    was: sayRevOf(detail, ''),
    ...over,
  })
  const ask = (over: object = {}, on = acting()) => on.comment(callOf(over), FROM)
  const inThread = () => ({ thread: 'PRRT_1', was: sayRevOf(detail, 'PRRT_1') })

  it('sends exactly the words, as the account that was shown, once', async () => {
    expect(await ask()).toMatchObject({ did: true, said: 'Posted on #412 as mona.' })
    expect(ran).toEqual([
      {
        tool: 'review_say',
        input: { review: '#412', project: 'app', body: ' Exactly *this*\n', as: 'mona' },
        caller: { kind: 'you' },
      },
    ])
  })

  it('replies inside the conversation that was shown', async () => {
    expect(await ask(inThread())).toMatchObject({ did: true })
    expect(ran[0]?.input).toMatchObject({ thread: 'PRRT_1', review: '#412' })
  })

  it('is refused where the review, the conversation or the account moved', async () => {
    const was = callOf()
    const reply = callOf(inThread())
    const moves: [string, () => void, object][] = [
      ['pushed to or written on', () => (detail.updatedAt = '2026-12-03T10:00:00Z'), was],
      ['renamed', () => (detail.title = 'Another'), was],
      ['merged', () => (detail.state = 'merged'), was],
      ['another account', () => (detail.account = { login: 'lee', can: 'write' }), was],
      [
        'answered',
        () => (detail.threads = [{ ...THREAD, comments: [said('c1'), said('c2')] }]),
        reply,
      ],
      ['resolved', () => (detail.threads = [{ ...THREAD, resolved: true }]), reply],
    ]
    const before = { ...detail }
    for (const [name, move, call] of moves) {
      Object.assign(detail, before)
      move()
      await expect(ask(call), name).rejects.toThrow(Moved)
    }
    Object.assign(detail, before)
    // The account in the body is its own word too, and is not taken over the forge's.
    await expect(ask({ as: 'lee' })).rejects.toThrow(Moved)
    // What was shown for all of it is no good inside a conversation.
    await expect(ask({ thread: 'PRRT_1' })).rejects.toThrow(Moved)
    expect(ran).toEqual([])
  })

  it('is refused for a conversation of another review, and where nothing may be written', async () => {
    await expect(ask({ thread: 'PRRT_other' })).rejects.toThrow(NotThere)
    for (const account of [
      undefined,
      { problem: 'gh is not signed in' },
      { login: 'mona', can: 'read' as const },
    ]) {
      detail.account = account
      await expect(ask()).rejects.toThrow(NotOffered)
    }
    expect(ran).toEqual([])
  })

  it('says it was not posted where the review could not be read, or the forge said no', async () => {
    unread = 'github.com answered 502'
    expect(await ask()).toMatchObject({ did: false, said: 'github.com answered 502' })
    expect(ran).toEqual([])
    unread = null
    for (const trouble of ['auth', 'rate', 'missing', 'unsupported', 'refused'] as const) {
      run = async () => {
        throw failed(trouble, `no: ${trouble}`)
      }
      expect(await ask()).toMatchObject({ did: false, said: `no: ${trouble}` })
    }
  })

  it('says nobody knows where the forge said neither, and never tries again', async () => {
    for (const err of [
      failed('server', 'github.com answered 502'),
      failed('network', 'could not reach github.com'),
      new Error('terminated'),
      'odd',
    ]) {
      run = async () => {
        throw err
      }
      await expect(ask()).rejects.toThrow(Unsure)
    }
    expect(ran).toHaveLength(4)
  })

  it('says nobody knows where the forge takes too long, and starts no other meanwhile', async () => {
    let end = () => {}
    run = () =>
      new Promise<void>((done) => {
        end = done
      })
    const on = acting()
    vi.useFakeTimers()
    const first = expect(ask({}, on)).rejects.toThrow(Unsure)
    await vi.advanceTimersByTimeAsync(31_000)
    await first
    await expect(ask({}, on)).rejects.toThrow(Moved)
    expect(ran).toHaveLength(1)
    end()
    await vi.advanceTimersByTimeAsync(1)
    run = async () => {}
    expect((await ask({}, on)).did).toBe(true)
  })

  it('is one at a time on a review, whoever presses', async () => {
    let end = () => {}
    run = () =>
      new Promise<void>((done) => {
        end = done
      })
    const on = acting()
    const first = ask({}, on)
    await expect(ask({}, on)).rejects.toThrow(Moved)
    await expect.poll(() => ran.length).toBe(1)
    end()
    expect((await first).did).toBe(true)
  })
})
