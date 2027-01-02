import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, type LaneId, looksFile, type Task, type Workspace } from '@tade/core'
import {
  git,
  gitLoad,
  makeCollector,
  parseStatusV2,
  type StatusAnswer,
  type StatusCollector,
} from '@tade/status'
import { Workbench } from '@tade/workbench'
import type { LaneRecord } from '@tade/workbench/registry'
import type { PendingApproval } from '@tade/workbench/workers'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Live } from '../src/live.ts'
import {
  approvalId,
  CHANGED_FORMAT,
  changedFrom,
  changesFrom,
  commitsFrom,
  diffFrom,
  knownTasks,
  snapshotsFrom,
  tabsFrom,
  withUntracked,
} from '../src/reality.ts'

// What the window shows is a fold of three sources that each know part of the
// truth: status knows the states, the registry knows the screens, the approval
// queue knows what is waiting.

const task = (id: string, state: Task['state']): Task => ({
  id,
  project: id.split('/')[0] ?? id,
  intent_spoken: 'something',
  branch: `tade/${id.split('/').at(-1)}`,
  worktree: `/wt/${id.split('/').at(-1)}`,
  created: '2026-09-11T09:00:00.000Z',
  state,
  reason: 'because',
  stalled: false,
  git: null,
  agents: [],
  lanes: [],
})

const workspace = (tasks: Task[]): Workspace => ({
  generatedAt: '2026-09-11T14:00:00.000Z',
  projects: [{ name: 'checkout', root: '/src/checkout', brief: null, tasks, untracked: [] }],
  elsewhere: [],
  warnings: [],
})

const lane = (over: Partial<LaneRecord>): LaneRecord =>
  ({
    id: 'checkout/refunds/agent',
    task: 'checkout/refunds',
    kind: 'agent',
    spec: { id: 'checkout/refunds/agent', cwd: '/wt/refunds', command: 'pi', args: [] },
    pid: 1,
    startedAt: 1,
    title: 'agent',
    alive: true,
    exitCode: null,
    lastOutputAt: null,
    ...over,
  }) as LaneRecord

const approval = (task: string): PendingApproval => ({
  run: 'r1',
  task,
  requestId: 'q1',
  tool: 'bash',
  summary: 'bash: npm test',
  tier: 'soft',
  rule: 'shell',
  reason: 'runs a command',
  at: 1,
})

describe('snapshotsFrom', () => {
  it('carries each task and its state', () => {
    const snapshots = snapshotsFrom(
      workspace([task('checkout/refunds', 'working'), task('checkout/stripe-v15', 'blocked')]),
      [],
      [],
    )
    expect(snapshots).toEqual([
      {
        task: 'checkout/refunds',
        state: 'working',
        // Why, as status says it: what tells an idle agent from one waiting on a decision.
        reason: 'because',
        title: null,
        // What was asked for, verbatim: what search matches a sentence against.
        intent: 'something',
        branch: expect.any(String),
        lane: null,
        waiting: false,
        approval: null,
        lanes: [],
      },
      {
        task: 'checkout/stripe-v15',
        state: 'blocked',
        reason: 'because',
        title: null,
        intent: 'something',
        branch: expect.any(String),
        lane: null,
        waiting: false,
        approval: null,
        lanes: [],
      },
    ])
  })

  it('attaches the lane whose screen the pane should draw', () => {
    const [snapshot] = snapshotsFrom(
      workspace([task('checkout/refunds', 'working')]),
      [],
      [lane({})],
    )
    expect(snapshot?.lane).toBe('checkout/refunds/agent')
  })

  it('prefers the agent lane over the others', () => {
    const [snapshot] = snapshotsFrom(
      workspace([task('checkout/refunds', 'working')]),
      [],
      [
        lane({ id: 'checkout/refunds/tests', kind: 'tests' }),
        lane({ id: 'checkout/refunds/agent', kind: 'agent' }),
      ],
    )
    expect(snapshot?.lane).toBe('checkout/refunds/agent')
  })

  it('ignores a lane that has exited', () => {
    const [snapshot] = snapshotsFrom(
      workspace([task('checkout/refunds', 'working')]),
      [],
      [lane({ alive: false })],
    )
    expect(snapshot?.lane).toBeNull()
  })

  it('marks the task an approval is waiting on', () => {
    const snapshots = snapshotsFrom(
      workspace([task('checkout/refunds', 'working'), task('checkout/stripe-v15', 'working')]),
      [approval('checkout/stripe-v15')],
      [],
    )
    expect(snapshots.find((s) => s.task === 'checkout/stripe-v15')?.waiting).toBe(true)
    expect(snapshots.find((s) => s.task === 'checkout/refunds')?.waiting).toBe(false)
  })

  // Which request it is, so an answer from the window answers the card that was
  // on screen and never whichever has become the oldest by the time it lands.
  it('names the request the card is, the oldest first', () => {
    const [snapshot] = snapshotsFrom(
      workspace([task('checkout/refunds', 'working')]),
      [
        { ...approval('checkout/refunds'), requestId: 'q2', summary: 'bash: rm -rf dist', at: 2 },
        approval('checkout/refunds'),
      ],
      [],
    )
    expect(snapshot?.approval).toEqual({ tool: 'bash', summary: 'bash: npm test', id: 'r1:q1' })
    expect(approvalId({ run: 'r1', requestId: 'q1' } as PendingApproval)).toBe('r1:q1')
  })

  it('keeps a stable order, so the sidebar does not jump around', () => {
    const tasks = [task('checkout/zebra', 'working'), task('checkout/alpha', 'working')]
    expect(snapshotsFrom(workspace(tasks), [], []).map((s) => s.task)).toEqual([
      'checkout/alpha',
      'checkout/zebra',
    ])
  })

  it('names the task’s own PORT before its other dev servers', () => {
    const served: Task = {
      ...task('checkout/refunds', 'working'),
      port: 5173,
      lanes: [
        {
          id: 'checkout/refunds/agent' as LaneId,
          kind: 'agent',
          alive: true,
          pid: 1,
          lastOutputAt: null,
          attach: '',
          ports: [3000, 5173, 8080],
        },
      ],
    }
    const [snapshot] = snapshotsFrom(workspace([served]), [], [])
    expect(snapshot?.servers).toEqual([5173, 3000, 8080])
  })

  it('has nothing to show when there is nothing', () => {
    expect(snapshotsFrom(workspace([]), [], [])).toEqual([])
  })
})

describe('tabsFrom', () => {
  // The lower pane's tabs, read by every look and by the window the moment it
  // opens one: the two must agree, or a new tab moves when the look lands.
  it('puts the chats first, then the terminals, and leaves out what has gone', () => {
    const tabs = tabsFrom([
      lane({
        id: 'checkout/terminals/1',
        task: 'checkout/terminals',
        kind: 'terminal',
        title: 'tests',
        startedAt: 1,
      }),
      lane({ id: 'chats/1/agent', task: 'chats/1', kind: 'agent', title: 'pi', startedAt: 2 }),
      // A task's agent has its own pane, never a terminal tab below.
      lane({ id: 'checkout/fix/agent', task: 'checkout/fix', kind: 'agent', startedAt: 3 }),
      lane({
        id: 'checkout/terminals/2',
        task: 'checkout/terminals',
        kind: 'terminal',
        alive: false,
      }),
      lane({}),
    ])
    expect(tabs.map((tab) => tab.id)).toEqual(['chats/1/agent', 'checkout/terminals/1'])
    expect(tabs[1]).toEqual({ id: 'checkout/terminals/1', project: 'checkout', name: 'tests' })
  })
})

describe('knownTasks', () => {
  it('hands the resolver what it needs to work out which one you meant', () => {
    expect(
      knownTasks([{ task: 'checkout/refunds', state: 'blocked', lane: null, waiting: true }]),
    ).toEqual([{ id: 'checkout/refunds', project: 'checkout', state: 'blocked' }])
  })
})

describe('changesFrom', () => {
  it('reads everything a task changed since it branched, committed or not', async () => {
    const repo = mkrepo()
    repo.commit('first', { 'keep.ts': 'a\nb\nc\n', 'gone.ts': 'x\n', 'old name.ts': 'same\n' })
    const base = repo.head()

    // Committed on the task's branch: plain `git status` would show none of this.
    repo.commit('agent work', { 'committed.ts': 'one\ntwo\n' })
    repo.write({
      'keep.ts': 'a\nB\nc\nd\n',
      'new file.ts': 'hello\n',
      '.tade/task.yaml': 'id: x\n',
    })
    rmSync(join(repo.root, 'gone.ts'))
    renameSync(join(repo.root, 'old name.ts'), join(repo.root, 'new name.ts'))
    repo.git('add', '-A', 'new name.ts', 'old name.ts')

    const run = async (args: string[]) => (await git(repo.root, args)).stdout
    const changes = changesFrom(
      await run(['diff', '--name-status', '-z', base]),
      await run(['diff', '--numstat', '-z', base]),
      await run(['status', '--porcelain=v2', '-z', '--untracked-files=all']),
    )
    const at = (path: string) => changes.find((change) => change.path === path)

    expect(at('committed.ts')).toEqual({ path: 'committed.ts', mark: 'A', added: 2, removed: 0 })
    expect(at('keep.ts')).toEqual({ path: 'keep.ts', mark: 'M', added: 2, removed: 1 })
    expect(at('gone.ts')?.mark).toBe('D')
    // Paths with spaces survive, because the output is NUL-separated.
    expect(at('new file.ts')?.mark).toBe('?')
    expect(at('new name.ts')?.mark).toBe('R')

    // Where status has looked at the tree, CHANGES is the diff alone and the
    // files status says git does not track: the same answer, without the
    // window's own `git status`.
    const said = parseStatusV2(
      await run(['status', '--porcelain=v2', '-z', '--untracked-files=all']),
    )
    const untracked = Object.keys(said.xy).filter((path) => said.xy[path] === '??')
    const diff = diffFrom(
      await run(['diff', '--name-status', '-z', base]),
      await run(['diff', '--numstat', '-z', base]),
    )
    expect(diff.map((one) => one.path)).not.toContain('new file.ts')
    expect(withUntracked(diff, untracked)).toEqual(changes)
  })
})

describe('changedFrom', () => {
  it('reads what each agent at work has committed, out of real git', async () => {
    const repo = mkrepo()
    repo.commit('first', { 'charge.ts': 'a\n', 'mail.ts': 'a\n' })
    repo.write({ 'charge.ts': 'b\n' })
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'charge once\n\nTade-Task: shop/fix-charge')
    repo.write({ 'a file with spaces.ts': 'new\n' })
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'nobody signed this one')

    const log = await git(repo.root, ['log', `--format=${CHANGED_FORMAT}`, '--name-only'])
    const out = changedFrom(log.stdout)
    // A commit with no trailer belongs to nobody, and is left out rather
    // than guessed at.
    expect(out).toEqual([
      { commit: expect.any(String), task: 'shop/fix-charge', paths: ['charge.ts'] },
    ])
    expect(changedFrom('')).toEqual([])
  })
})

describe('commitsFrom', () => {
  // As `git log --format=%x01… --shortstat` writes it: a record mark, the
  // fields, then what the commit touched.
  const entry = (sha: string, at: number, subject: string, trailers = '', stat = '') =>
    `\u0001${sha}\u0000${at}\u0000${subject}\u0000${trailers}\u0000\n${stat ? `\n ${stat}\n` : ''}`

  it('reads each commit, the task its trailer names, and what it touched', () => {
    const out = commitsFrom(
      [
        entry(
          'a1b2c3d',
          1_789_000_000,
          'move to stripe v15',
          'checkout/stripe-v15',
          '6 files changed, 148 insertions(+), 62 deletions(-)',
        ),
        entry(
          '9f0e1d2',
          1_788_000_000,
          'a commit nobody signed',
          '',
          '1 file changed, 3 insertions(+)',
        ),
      ].join(''),
    )
    expect(out).toEqual([
      {
        sha: 'a1b2c3d',
        at: 1_789_000_000_000,
        subject: 'move to stripe v15',
        task: 'checkout/stripe-v15',
        files: 6,
        added: 148,
        removed: 62,
      },
      // Unattributed is an answer, not a guess: nothing says whose this is.
      // A commit that deleted nothing says nothing about deletions.
      {
        sha: '9f0e1d2',
        at: 1_788_000_000_000,
        subject: 'a commit nobody signed',
        task: null,
        files: 1,
        added: 3,
        removed: null,
      },
    ])
  })

  it('keeps a subject with anything in it, and survives an empty log', () => {
    const out = commitsFrom(entry('a1b2c3d', 1, 'fix: a "quoted", 3 files changed | subject'))
    expect(out[0]?.subject).toBe('fix: a "quoted", 3 files changed | subject')
    // A merge has no stat line, and what it touched is unknown rather than nothing.
    expect(out[0]?.files).toBeNull()
    expect(commitsFrom('')).toEqual([])
  })

  it('takes the first trailer when a message carries two', () => {
    const out = commitsFrom(entry('a1b2c3d', 1, 'copied message', 'shop/one,shop/two'))
    expect(out[0]?.task).toBe('shop/one')
  })
})

describe('the last look at a task, read without starting one', () => {
  const opened: { live: Live; client: Workbench }[] = []

  afterEach(async () => {
    for (const one of opened.splice(0)) {
      await one.live.stop().catch(() => {})
      await one.client.close().catch(() => {})
    }
  })

  const fileLive = async (
    root: string,
    now: () => number = Date.now,
    tadeHome?: string,
  ): Promise<Live> => {
    const home = tmp('tade-live-files-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${root}\n`)
    const client = await Workbench.open({ home })
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root } } }),
      home,
      tadeHome: tadeHome ?? home,
      pollMs: 600_000,
      now,
    })
    opened.push({ live, client })
    await live.refresh()
    return live
  }

  it('answers what the last look said, and never goes looking itself', async () => {
    // Search composes what is happening for every task on every keystroke, so
    // the checks have to be readable without a look — a look is git, and one
    // per task per letter is the window shelling out while somebody types.
    const repo = mkrepo()
    repo.addTask('refunds', { project: 'app', intent: 'refunds double-charge' })
    const home = tmp('tade-live-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    let changed = 0
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      // Far longer than this test: the beat's own looks are not what is measured.
      pollMs: 600_000,
      onChange: () => {
        changed++
      },
    })
    opened.push({ live, client })

    // Nothing has looked, so there is nothing to say — and asking again and
    // again says nothing and starts nothing, which is the whole point of it.
    const settled = changed
    for (let i = 0; i < 50; i++) expect(live.seenActions('app/refunds')).toBeNull()
    // The first look at status landing, then a second more: neither one is a
    // look at the task's work, and asking along the way started none.
    await live.looked
    for (let i = 0; i < 50; i++) expect(live.seenActions('app/refunds')).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    // Still nothing: a look that had run would have filled this and said so.
    // Both halves, because the cache is the fact and the callback is the clue.
    expect(live.seenActions('app/refunds')).toBeNull()
    expect(changed).toBe(settled)

    // `actions` is the one that finds a look due — only once status has said
    // where the task works, which is why the wait above is on `looked` and not
    // a second: under load the first look took longer, `actions` found no
    // worktree and queued nothing, and no deadline was long enough. The
    // window's next look starts it, and what it finds is what this reads.
    expect(live.actions('app/refunds')).toBeNull()
    await live.lookAgain()
    expect(live.seenActions('app/refunds')).toEqual(live.actions('app/refunds'))
    expect(live.seenActions('app/refunds')?.task).toBe('app/refunds')
  }, 30_000)

  it('reads a finished task a gate holds as not finished, its row saying it is checked or red', async () => {
    const repo = mkrepo()
    repo.addTask('plans', { project: 'app', intent: 'order the plans' })
    const warnings: string[] = []
    const home = tmp('tade-live-gate-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
      gated: () => 'done-gate',
      onWarning: (warning) => warnings.push(warning),
    })
    opened.push({ live, client })
    await live.looked
    await client.log.append({ type: 'task_done', task: 'app/plans', detail: { by: 'agent' } })
    // Finished, in a gated project: waiting for its gate's word, never done.
    expect(live.queueFacts().finished.has('app/plans')).toBe(false)
    expect(live.queueFacts().gated?.has('app/plans')).toBe(true)
    // Asked several times a frame, so copied once and handed back until it changes.
    expect(live.queueFacts().finished).toBe(live.queueFacts().finished)
    expect(live.queueFacts().gated).toBe(live.queueFacts().gated)
    // Steps that cannot be read leave it checking, and why is said once however often it is looked at.
    mkdirSync(looksFile(repo.home, 'app/plans'), { recursive: true })
    await live.refresh()
    await live.refresh()
    expect(live.gateWords.get('app/plans')).toEqual(['done-gate · checking', 'checking'])
    expect(warnings.filter((one) => one.includes('is doing on app/plans'))).toHaveLength(1)
    await client.log.append({
      type: 'gate_judged',
      task: 'app/plans',
      detail: { gate: 'done-gate', run: 'r1', state: 'failed', summary: '1 not done', points: [] },
    })
    await live.refresh()
    const row = live.tasks.find((one) => one.task === 'app/plans')
    expect(row).toMatchObject({
      state: 'blocked',
      reason: expect.stringMatching(/^held · done-gate/),
    })
    expect(row?.finished).toBeUndefined()
    // Overruled by a person: finished again, everywhere it is read.
    await client.log.append({
      type: 'gate_settled',
      task: 'app/plans',
      detail: { gate: 'done-gate', run: 'r1', how: 'overruled', said: 'on purpose' },
    })
    await live.refresh()
    expect(live.queueFacts().finished.has('app/plans')).toBe(true)
    expect(live.tasks.find((one) => one.task === 'app/plans')?.finished).toBeDefined()
  }, 30_000)

  it('says a held finish once, across a restart, and lets go of one whose look never came', async () => {
    const repo = mkrepo()
    for (const name of ['plans', 'late']) repo.addTask(name, { project: 'app', intent: name })
    const home = tmp('tade-live-held-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    let client = await Workbench.open({ home })
    let ahead = 0
    const said: string[] = []
    const open = async () => {
      const live = await Live.start({
        client,
        config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
        home,
        tadeHome: repo.home,
        pollMs: 600_000,
        gated: () => 'done-gate',
        now: () => Date.now() + ahead,
        onFinished: (event) => said.push(`${event.task}: ${event.detail.summary}`),
      })
      opened.push({ live, client })
      await live.looked
      return live
    }
    const first = await open()
    const done = (task: string) =>
      client.log.append({ type: 'task_done', task, detail: { by: 'agent', summary: 'did it' } })
    await done('app/plans')
    await done('app/late')
    await first.refresh()
    expect(said).toEqual([])
    expect(first.holdsFinish('app/plans')).toBe(true)
    opened.pop()
    await first.stop()
    await client.close()
    client = await Workbench.open({ home })

    const second = await open()
    expect(second.holdsFinish('app/plans')).toBe(true)
    await client.log.append({
      type: 'gate_judged',
      task: 'app/plans',
      detail: { gate: 'done-gate', run: 'r1', state: 'passed', summary: 'as asked', points: [] },
    })
    expect(said).toEqual(['app/plans: did it'])

    // Nothing ever looked at the other: past its time it counts, with why on it.
    ahead = 11 * 60_000
    await second.refresh()
    await expect
      .poll(() => said, { timeout: 5000 })
      .toEqual(['app/plans: did it', 'app/late: did it'])
    const [line] = await client.events({ types: ['gate_judged'], task: 'app/late' })
    expect(line?.detail).toMatchObject({
      state: 'skipped',
      summary: expect.stringContaining('did not come in time'),
    })
    await second.refresh()
    expect(said).toHaveLength(2)
  }, 30_000)

  it('counts what is not committed from what status said, rather than saying none', async () => {
    // The ACTIONS tab looked its count up under the task's name in a map kept
    // by checkout, never found it, and said "Nothing uncommitted." of every
    // agent. Status has just counted them, so the count is status's.
    const repo = mkrepo()
    const worktree = repo.addTask('refunds', { project: 'app', intent: 'refunds double-charge' })
    repo.write({ 'ledger.ts': 'changed\n', 'teapot.yaml': 'new\n' }, worktree)
    const home = tmp('tade-live-dirty-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
    })
    opened.push({ live, client })
    await live.refresh()
    live.actions('app/refunds')
    await live.lookAgain()
    expect(live.actions('app/refunds')?.dirty).toBe(2)
  }, 30_000)

  it('starts no git while it answers, and starts what it found due on the next look', async () => {
    // The readers are read inside a frame — the FILES tree, its marks, the
    // branch, CHANGES, the ACTIONS tab — and a fork is synchronous on the
    // thread that draws. They used to start their own looks, so every couple
    // of seconds one frame paid for three or four `git`s on its way to the
    // screen. Now a read only says a look is due, and the window's next look
    // starts it.
    const repo = mkrepo()
    repo.addTask('refunds', { project: 'app', intent: 'refunds double-charge' })
    const home = tmp('tade-live-due-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    let due = 0
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
      onDue: () => {
        due++
      },
    })
    opened.push({ live, client })
    await live.refresh()

    // Thirty frames' worth of reading, and nothing started.
    const before = gitLoad().started
    const read = () => {
      live.files(repo.root, [])
      live.marksAt(repo.root)
      live.changesAt(repo.root, null)
      live.branchAt(repo.root)
      live.actions('app/refunds')
    }
    for (let frame = 0; frame < 30; frame++) read()
    expect(gitLoad().started - before, 'a read started git').toBe(0)
    // And what has not been looked at says so, rather than being nothing.
    expect(live.files(repo.root, []), 'a read went to the disk').toBeNull()
    expect(live.changesAt(repo.root, null), 'not looked, drawn as nothing changed').toBeNull()
    // Asked for once, however often it was read: one look soon, not thirty.
    expect(due).toBe(1)

    // The look starts all of it, and the listing is there at once.
    const revision = live.revision
    const looking = live.lookAgain()
    expect(live.files(repo.root, [])?.length).toBeGreaterThan(0)
    await looking
    expect(live.changesAt(repo.root, null), 'a clean checkout, looked at').toEqual([])
    expect(gitLoad().started - before).toBeGreaterThan(0)
    expect(live.revision, 'what changed was not counted').toBeGreaterThan(revision)
    // And nothing more is due until something goes stale: reading again
    // straight after a look starts nothing on the look after it.
    const looked = gitLoad().started
    read()
    await live.lookAgain()
    expect(gitLoad().started).toBe(looked)
  }, 30_000)

  it('says why a missing checkout could not be read, with its list null', async () => {
    const missing = join(tmp('tade-live-missing-'), 'gone')
    const live = await fileLive(missing)

    expect(live.files(missing, [])).toBeNull()
    await live.lookAgain()

    expect(live.files(missing, [])).toBeNull()
    expect(live.filesUnread(missing, [])).toContain('this checkout could not be read')
    expect(live.filesUnread(missing, [])).toContain('ENOENT')
  })

  it('says why an opened folder could not be read, by name', async () => {
    const repo = mkrepo()
    const live = await fileLive(repo.root)
    const locked = join(repo.root, 'locked')
    mkdirSync(locked)
    writeFileSync(join(locked, 'secret.ts'), 'export {}\n')
    chmodSync(locked, 0o000)
    try {
      expect(live.files(repo.root, ['locked'])).toBeNull()
      await live.lookAgain()
      // Only a tree walk with the root's answer can ask for the opened child.
      live.files(repo.root, ['locked'])
      await live.lookAgain()

      const paths = live.files(repo.root, ['locked'])?.map((one) => one.path)
      expect(paths).toContain('locked')
      const unread = live.filesUnread(repo.root, ['locked'])
      expect(live.filesUnread(repo.root, [])).toBeNull()
      if (unread === null) {
        // Root reads through a locked folder, so the lock held nowhere here.
        expect(paths).toContain('locked/secret.ts')
      } else {
        expect(paths).not.toContain('locked/secret.ts')
        expect(unread).toContain('locked could not be read')
        expect(unread).toContain('EACCES')
      }
    } finally {
      chmodSync(locked, 0o755)
    }
  })

  it('clears the reason and lists the folder once it can be read again', async () => {
    const repo = mkrepo()
    let clock = Date.now()
    const live = await fileLive(repo.root, () => clock)
    const locked = join(repo.root, 'locked')
    mkdirSync(locked)
    writeFileSync(join(locked, 'secret.ts'), 'export {}\n')
    chmodSync(locked, 0o000)
    try {
      live.files(repo.root, ['locked'])
      await live.lookAgain()
      live.files(repo.root, ['locked'])
      await live.lookAgain()
      const unread = live.filesUnread(repo.root, ['locked'])
      // Root reads through mode 000; where the lock held, this is the reason.
      if (unread !== null) expect(unread).toContain('EACCES')

      chmodSync(locked, 0o755)
      clock += 2_000
      live.files(repo.root, ['locked'])
      await live.lookAgain()

      expect(live.filesUnread(repo.root, ['locked'])).toBeNull()
      expect(live.files(repo.root, ['locked'])?.map((one) => one.path)).toContain(
        'locked/secret.ts',
      )
    } finally {
      chmodSync(locked, 0o755)
    }
  })

  it('answers an empty list, with no reason, for a folder that is truly empty', async () => {
    const empty = tmp('tade-live-empty-')
    const live = await fileLive(empty)

    live.files(empty, [])
    await live.lookAgain()

    expect(live.files(empty, [])).toEqual([])
    expect(live.filesUnread(empty, [])).toBeNull()
  })

  it('keeps a worktree removed while it is looked at quiet', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('refunds', { project: 'app' })
    const live = await fileLive(repo.root, Date.now, repo.home)
    expect(live.worktreeOf('app/refunds')).toBe(worktree)
    rmSync(worktree, { recursive: true, force: true })

    live.files(worktree, [])
    await live.lookAgain()

    expect(live.files(worktree, [])).toBeNull()
    expect(live.filesUnread(worktree, [])).toBeNull()
  })

  it('counts a first look that found nothing changed as news, because `…` was drawn before it', async () => {
    // An idle window draws only on news, so a clean checkout's first answer
    // that went uncounted would leave CHANGES saying `…` until something else
    // happened to be drawn.
    const repo = mkrepo()
    const home = tmp('tade-live-clean-')
    const client = await Workbench.open({ home })
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
    })
    opened.push({ live, client })
    await live.refresh()

    expect(live.changesAt(repo.root, null)).toBeNull()
    const revision = live.revision
    await live.lookAgain()
    expect(live.changesAt(repo.root, null)).toEqual([])
    expect(live.revision, 'nothing changed was not told').toBeGreaterThan(revision)
  }, 30_000)

  it('keeps the whole of the last look, and says unknown before there has been one', async () => {
    // The away view needs the shapes themselves — every project, every task,
    // every warning, and an approval's id, which the drawing drops — and it
    // may not go and ask: `collectStatus` again per page refresh would double
    // the `git` and `ps` work the beat already did and give two answers to one
    // question. Null before the first look is `unknown`, and is **not** an
    // empty workspace, which everything above would read as "nothing is
    // running".
    const repo = mkrepo()
    repo.addTask('refunds', { project: 'app', intent: 'refunds double-charge' })
    const home = tmp('tade-live-world-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
    })
    opened.push({ live, client })
    await live.refresh()
    const world = live.world
    expect(world).not.toBeNull()
    expect(world?.projects.map((one) => one.name)).toEqual(['app'])
    expect(world?.projects[0]?.tasks.map((one) => one.id)).toEqual(['app/refunds'])
    // Nothing is waiting on anybody, which is a list and not a null: `pending`
    // is what the supervisor found, and finding none is an answer.
    expect(live.pending).toEqual([])
  }, 30_000)

  it('keeps the last look that could when status cannot look, and says why', async () => {
    // A child that died, or a machine too busy to answer in time, is
    // `unknown`: the window says so and goes on drawing the last world it
    // saw — never an empty one, which reads as every agent having gone.
    const repo = mkrepo()
    const home = tmp('tade-live-unknown-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    const seen = workspace([task('checkout/refunds', 'working')])
    const answers: StatusAnswer[] = [
      { known: true, workspace: seen, spent: { spawns: 0, rss: 0, pid: 0 } },
      { known: false, why: "status's process exited 1" },
    ]
    const asked: string[] = []
    const status: StatusCollector = {
      id: 'scripted',
      collect: async (ask) => {
        asked.push(Object.keys(ask.lanes).join(','))
        return answers.shift() ?? { known: false, why: 'nothing left' }
      },
      close: async () => {},
    }
    const warnings: string[] = []
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
      status,
      onWarning: (warning) => warnings.push(warning),
    })
    opened.push({ live, client })
    await live.looked
    expect(live.world).toBe(seen)
    await live.refresh()
    expect(warnings).toContain("status's process exited 1")
    expect(live.world).toBe(seen)
    expect(live.tasks.map((one) => one.task)).toEqual(['checkout/refunds'])
    // The lanes went with each ask, read by the window; there are none here.
    expect(asked).toEqual(['', ''])
  }, 30_000)

  it('stays unknown, not empty, when status has never been able to look', async () => {
    const repo = mkrepo()
    const home = tmp('tade-live-never-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    const warnings: string[] = []
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
      status: {
        id: 'scripted',
        collect: async () => ({ known: false, why: 'busy' }),
        close: async () => {},
      },
      onWarning: (warning) => warnings.push(warning),
    })
    opened.push({ live, client })
    // The first look, which `start` does not wait for: the window draws first.
    // An asked look begins after it was asked, so it may be a second look
    // after start's: each one says why it could not look.
    await live.refresh()
    expect(live.hasLooked).toBe(false)
    expect(live.world).toBeNull()
    expect(live.tasks).toEqual([])
    expect(warnings).toContain('busy')
    expect(new Set(warnings)).toEqual(new Set(['busy']))
  }, 30_000)

  it('looks in a child it was given, which starts every git of the look and leaves the window none', async () => {
    const repo = mkrepo()
    repo.addTask('refunds', { project: 'app', intent: 'refunds double-charge' })
    const home = tmp('tade-live-child-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    const status = makeCollector('child')
    const before = gitLoad().started
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
      status,
    })
    opened.push({ live, client })
    try {
      await live.looked
      expect(live.world?.projects[0]?.tasks.map((one) => one.id)).toEqual(['app/refunds'])
      expect(gitLoad().started - before).toBe(0)
      // Stopping the window's look is not closing a child it was handed:
      // that is whoever made it's, on the way out.
      await live.stop()
      const after = await status.collect({
        config: ConfigSchema.parse({}),
        now: Date.now(),
        home,
        tadeHome: repo.home,
        pr: false,
        lanes: {},
      })
      expect(after.known).toBe(true)
    } finally {
      await status.close()
    }
  }, 30_000)
})

describe('opening before looking', () => {
  const opened: { live: Live; client: Workbench }[] = []
  afterEach(async () => {
    for (const one of opened.splice(0)) {
      await one.live.stop().catch(() => {})
      await one.client.close().catch(() => {})
    }
  })

  /** A turn of the event loop, which is what the journal's lists are read a query at a time on. */
  const aTurn = () => new Promise<void>((resolve) => setImmediate(resolve))

  it('starts before its first look and before the journal is read, and says neither is known', async () => {
    const repo = mkrepo()
    const home = tmp('tade-live-first-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    await client.log.append({
      type: 'usage',
      task: 'checkout/refunds',
      detail: { input: 10, output: 0, tokens: 10, usd: 1, priced: 'exact' },
    })
    let answer: (answer: StatusAnswer) => void = () => {}
    const seen = workspace([task('checkout/refunds', 'working')])
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
      status: {
        id: 'scripted',
        collect: () => new Promise((resolve) => (answer = resolve)),
        close: async () => {},
      },
    })
    opened.push({ live, client })
    // What the first frame is drawn from: nothing looked at, nothing read.
    expect(live.hasLooked).toBe(false)
    expect(live.tasks).toEqual([])
    expect(live.spendToday()).toBeNull()
    expect(live.runtimeToday()).toBeNull()
    // The journal is read a query a turn, whether or not status has answered.
    for (let turn = 0; turn < 500 && live.spendToday() === null; turn++) await aTurn()
    expect(live.spendToday()?.total.usd).toBe(1)
    expect(live.hasLooked).toBe(false)
    answer({ known: true, workspace: seen, spent: { spawns: 0, rss: 0, pid: 0 } })
    await live.looked
    expect(live.hasLooked).toBe(true)
    expect(live.tasks.map((one) => one.task)).toEqual(['checkout/refunds'])
  }, 30_000)

  it('starts no look at what landed while the last one is still going', async () => {
    // On a stalled machine a look at what landed took longer than its minute,
    // and every minute started another beside it: looks piled up, each reading
    // the journal before the others wrote.
    const repo = mkrepo()
    const home = tmp('tade-live-landed-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    let looks = 0
    let finish: () => void = () => {}
    client.lookAtCommits = () => {
      looks++
      return new Promise((resolve) => (finish = resolve))
    }
    let checked = 0
    client.lookAtChecks = async () => {
      checked++
    }
    let clock = Date.now()
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
      now: () => clock,
    })
    opened.push({ live, client })
    await live.refresh()
    expect(looks).toBe(0)
    clock += 61_000
    await live.refresh()
    expect(looks).toBe(1)
    // Minutes go by and the look is still going: none begins beside it.
    for (let minute = 0; minute < 5; minute++) {
      clock += 61_000
      await live.refresh()
    }
    expect(looks).toBe(1)
    finish()
    // Paced by the look's own last step, and a few turns for it to be let go of.
    for (let turn = 0; turn < 50 && checked === 0; turn++) await aTurn()
    for (let turn = 0; turn < 5; turn++) await aTurn()
    expect(checked).toBe(1)
    // The minute is counted from when it finished, not from when it began.
    await live.refresh()
    expect(looks).toBe(1)
    clock += 61_000
    await live.refresh()
    expect(looks).toBe(2)
    finish()
  }, 30_000)

  it('counts an event appended while the journal is being read exactly once', async () => {
    const repo = mkrepo()
    const home = tmp('tade-live-once-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const client = await Workbench.open({ home })
    const live = await Live.start({
      client,
      config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
      home,
      tadeHome: repo.home,
      pollMs: 600_000,
    })
    opened.push({ live, client })
    // One before each query and a few after the last, so whichever side of the
    // tail's moment each lands on, it is the lists or the subscription that
    // counts it, and never both.
    const appended: number[] = []
    for (let turn = 0; turn < 10; turn++) {
      const event = await client.log.append({
        type: 'usage',
        task: 'app/refunds',
        detail: { input: 1, output: 0, tokens: 1, usd: 0, priced: 'exact' },
      })
      appended.push(event.seq)
      await aTurn()
    }
    await live.refresh()
    for (const seq of appended) {
      expect(live.events.filter((event) => event.seq === seq)).toHaveLength(1)
    }
    // Handed to the usage fold once each, and so counted once each — the ten
    // of them merged into one line, being one agent's in one quarter hour.
    expect(live.spending.size).toBe(appended.length)
    expect(live.spendToday()?.total.tokens).toBe(appended.length)
  }, 30_000)
})
