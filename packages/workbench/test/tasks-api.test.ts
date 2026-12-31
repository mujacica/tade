import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_THINKING,
  documentsIn,
  givesWay,
  lastingNode,
  producedClause,
  producesPath,
  taskDir,
  taskDocumentsDir,
  waitingDocuments,
} from '@tade/core'
import { until } from '@tade/drivers-core/conformance'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { durableConversation, durableLaunchOf } from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { triageDocument } from '../src/documents.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// Tasks and runs over the socket: the path the CLI and the orchestrator both
// take. Uses a real repository and a real workbench; only the agent's model is
// absent, so runs start but are never prompted.

const INTENT = 'the refund flow double-charges when the webhook retries'

describe('task and run RPC', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let _socket: string
  let client: Workbench

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-rpc-')
    // Two agents allowed, so the per-task rule is reachable: with the default
    // of one, `max_parallel` would answer first and the narrower guard would
    // never be exercised.
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\n    max_parallel: 2\n`,
    )
    _socket = join(home, 'w.sock')
    client = await Workbench.open({ home, version: '9.9.9' })
  })

  afterEach(async () => {
    // Stopped, not let go of: a window that closes hands its agents to their agent host.
    await client.stopEverything().catch(() => {})
  })

  it('creates a task in the configured project and records the intent verbatim', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      workspace: 'worktree',
    })

    expect(task).toMatchObject({ id: 'app/refunds', branch: 'tade/refunds' })
    expect(existsSync(join(taskDir(home, 'app/refunds'), 'task.yaml'))).toBe(true)
    expect(existsSync(join(task.worktree, '.tade'))).toBe(false)

    const [event] = await client.events({ types: ['task_created'] })
    expect(event?.task).toBe('app/refunds')
    expect(event?.detail.intent_spoken).toBe(INTENT)
  })

  it("puts the document in the project's documents folder, and tells the orchestrator that path", async () => {
    // The point of the whole mechanism: whoever hears that a research task
    // finished hears where the document is, and the journal is what remembers
    // — a window shut when the agent finished still knows on its way back up.
    // Where it is, is the project's documents folder in Tade's home: nothing
    // of this is the project's, so nothing of it is in the checkout or on the
    // branch, and it is not the task's folder, which goes with the task.
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'notes/scope-audit.md',
    })
    const where = producesPath(home, task.id, 'notes/scope-audit.md')
    expect(where).toBe(join(taskDocumentsDir(home, 'app/scope-audit'), 'notes', 'scope-audit.md'))
    mkdirSync(join(taskDocumentsDir(home, 'app/scope-audit'), 'notes'), { recursive: true })
    writeFileSync(where, '# what I found\n')
    // No lane and no agent: where the document is does not depend on knowing
    // where the agent worked, which is the other half of taking it out of the
    // repository.
    await client.markDone(task.id, { by: 'you', summary: 'audit written up' })

    const [done] = await client.events({ types: ['task_done'] })
    expect(done?.detail).toMatchObject({
      by: 'you',
      summary: 'audit written up',
      produces: where,
    })
    expect(done?.detail.missing).toBeUndefined()
    // Nothing was written into the project: no file, and nothing to commit.
    expect(existsSync(join(task.worktree, 'notes', 'scope-audit.md'))).toBe(false)
    // And what the orchestrator is told is that same path, read back out of the
    // journal the way a briefing reads it.
    const [doc] = documentsIn(await client.events({ types: ['task_done'] }))
    expect(doc?.path).toBe(where)
    expect(producedClause(doc!)).toContain(where)
  })

  it('says a task named a document and did not write it, rather than sending anybody to it', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'notes/scope-audit.md',
    })
    await client.markDone(task.id, { by: 'you' })

    const [done] = await client.events({ types: ['task_done'] })
    expect(done?.detail).toMatchObject({
      produces: producesPath(home, task.id, 'notes/scope-audit.md'),
      missing: true,
    })
  })

  it('reports a symlink that leaves the task folder as leaving it, and sends nobody to it', async () => {
    // `producesProblem` refuses a *name* that climbs out, but a symlink
    // written inside the folder is a name that passes and a path that does
    // not — and the receipt is handed to whoever reads next as a thing to go
    // and open. So the resolved path is checked against the folder it has to
    // be in, and a receipt never points at somebody's key.
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'AUDIT.md',
    })
    const secret = join(home, 'secret.txt')
    writeFileSync(secret, 'not a document\n')
    symlinkSync(secret, producesPath(home, task.id, 'AUDIT.md'))
    await client.markDone(task.id, { by: 'you' })

    const [done] = await client.events({ types: ['task_done'] })
    expect(done?.detail).toMatchObject({ missing: true, outside: true })
    expect(done?.detail.bytes).toBeUndefined()
    // Read back as a task that named a document and wrote none, which is what
    // it is: there is nothing of its own there to read.
    const [doc] = documentsIn(await client.events({}))
    expect(doc?.state).toBe('missing')
  })

  it('says how big a document is, so a huge one can be declined before it is opened', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'AUDIT.md',
    })
    writeFileSync(producesPath(home, task.id, 'AUDIT.md'), 'x'.repeat(4096))
    await client.markDone(task.id, { by: 'you' })
    const [done] = await client.events({ types: ['task_done'] })
    expect(done?.detail.bytes).toBe(4096)
    expect(producedClause(documentsIn(await client.events({}))[0]!)).toContain('(4096 bytes)')
  })

  it('keeps the document when its task is removed, and says so on the removal', async () => {
    // The whole of what went wrong: removing a task was `rm -rf` of the only
    // copy of what it produced — thirteen of sixteen documents on one machine
    // went that way. The document is not in the task's folder now, so the
    // removal takes the bookkeeping and leaves what somebody reads.
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'AUDIT.md',
    })
    const where = producesPath(home, task.id, 'AUDIT.md')
    writeFileSync(where, '# what I found\n')
    await client.markDone(task.id, { by: 'you', summary: 'audit written up' })
    await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      task: task.id,
      force: true,
    })

    const [gone] = await client.events({ types: ['task_removed'] })
    expect(gone?.detail).toMatchObject({ produces: where, written: true, kept: true })
    expect(existsSync(taskDir(home, task.id))).toBe(false)
    expect(existsSync(where)).toBe(true)
    const [doc] = documentsIn(await client.events({}))
    expect(doc).toMatchObject({ task: task.id, path: where, state: 'written', triaged: null })
    // Still waiting on somebody: removing the agent decided nothing about it.
    expect(waitingDocuments([doc!], Date.now())).toHaveLength(1)
  })

  it("moves a document an older agent left in its task's folder out before the folder goes", async () => {
    // An agent started before documents outlived their tasks was told the old
    // path once, at its start, and writes there. Its receipt says so, and the
    // removal moves the file rather than destroying it.
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'AUDIT.md',
    })
    const before = join(taskDir(home, task.id), 'AUDIT.md')
    writeFileSync(before, '# what I found\n')
    await client.markDone(task.id, { by: 'you' })
    const [done] = await client.events({ types: ['task_done'] })
    expect(done?.detail).toMatchObject({ produces: before, bytes: 15 })
    await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      task: task.id,
      force: true,
    })
    const where = producesPath(home, task.id, 'AUDIT.md')
    const [moved] = await client.events({ types: ['document_moved'] })
    expect(moved?.detail).toEqual({ from: before, into: where })
    expect(existsSync(where)).toBe(true)
    const [doc] = documentsIn(await client.events({}))
    expect(doc).toMatchObject({ path: where, state: 'written' })
  })

  it('speaks for an agent killed before it finished, which never got a receipt', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'AUDIT.md',
    })
    writeFileSync(producesPath(home, task.id, 'AUDIT.md'), '# half of what I found\n')
    // No markDone at all: the agent went before it could say anything.
    await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      task: task.id,
      force: true,
    })
    const [doc] = documentsIn(await client.events({}))
    expect(doc).toMatchObject({ state: 'written', task: task.id })
  })

  it('writes down what somebody decided, and refuses to write a second answer over it', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'AUDIT.md',
    })
    const where = producesPath(home, task.id, 'AUDIT.md')
    writeFileSync(where, '# what I found\n')
    await client.markDone(task.id, { by: 'you', summary: 'audit written up' })

    const decided = 'nothing follows: the two call sites it names are already guarded'
    const one = await triageDocument(client, { task: task.id, path: where, decided, by: 'person' })
    expect(one.triaged).toMatchObject({ by: 'person', decided })

    // Written down, verbatim, and nothing else happened: no task created, no
    // run started, no setting changed. The only effect is that it stops being
    // listed as waiting.
    const [said] = await client.events({ types: ['document_triaged'] })
    expect(said?.detail).toMatchObject({ path: where, by: 'person', decided })
    expect(await client.events({ types: ['task_created'] })).toHaveLength(1)
    expect(await client.events({ types: ['run_started'] })).toEqual([])
    expect(await client.events({ types: ['config_changed'] })).toEqual([])
    expect(waitingDocuments(documentsIn(await client.events({})), Date.now())).toEqual([])

    // A second one is refused with what the first said: the first is somebody's.
    await expect(
      triageDocument(client, { task: task.id, path: where, decided: 'actually, queue it' }),
    ).rejects.toThrow(decided)
  })

  it('refuses a document no task produced, and one with nothing said about it', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'scope-audit',
      intent: 'work out where the token gets taken twice',
      workspace: 'worktree',
      produces: 'AUDIT.md',
    })
    const where = producesPath(home, task.id, 'AUDIT.md')
    writeFileSync(where, '# what I found\n')
    await client.markDone(task.id, { by: 'you' })
    // A path reconstructed from memory rather than read off the list.
    await expect(
      triageDocument(client, { task: task.id, path: '/h/guessed.md', decided: 'fine' }),
    ).rejects.toThrow('is not a document')
    await expect(
      triageDocument(client, { task: task.id, path: where, decided: '   ' }),
    ).rejects.toThrow('say what you decided')
  })

  it('writes no ignore rule into a project, and takes back the one it used to', async () => {
    const path = join(repo.root, '.gitignore')
    await client.createTask({ project: 'app', slug: 'refunds', intent: INTENT })
    // Nothing of Tade's is under the project, so there is nothing to ignore
    // and no file to write: a project Tade has worked in looks untouched.
    expect(existsSync(path)).toBe(false)
    expect(await client.events({ types: ['ignore_removed'] })).toEqual([])

    // And where an older Tade did write one, the next task takes it back out.
    writeFileSync(path, `dist/\n\n# Added by Tade the first time it worked here.\n/.tade/*\n`)
    await client.createTask({ project: 'app', slug: 'search', intent: 'faster search' })
    expect(readFileSync(path, 'utf8')).toBe('dist/\n')
    const [said] = await client.events({ types: ['ignore_removed'] })
    expect(said?.detail.project).toBe('app')
    expect(said?.detail.removed).toEqual(['/.tade/*'])

    // Once, and never again: the third task reads the file and writes nothing.
    await client.createTask({ project: 'app', slug: 'ledger', intent: 'ledger' })
    expect(readFileSync(path, 'utf8')).toBe('dist/\n')
    expect(await client.events({ types: ['ignore_removed'] })).toHaveLength(1)
  })

  it('creates tasks side by side in the checkout, and removing one leaves the checkout alone', async () => {
    const one = await client.createTask({ project: 'app', slug: 'refunds', intent: INTENT })
    const two = await client.createTask({ project: 'app', slug: 'search', intent: 'faster search' })
    expect(one).toMatchObject({ workspace: 'checkout', worktree: repo.root, branch: 'main' })
    expect(two.worktree).toBe(repo.root)
    expect(existsSync(join(taskDir(home, 'app/refunds'), 'task.yaml'))).toBe(true)
    await expect(
      client.createTask({ project: 'app', slug: 'refunds', intent: 'again' }),
    ).rejects.toThrow(/used before/)
    const removed = await client.removeTask({
      root: repo.root,
      worktree: one.worktree,
      branch: one.branch,
      task: one.id,
      force: true,
    })
    expect(removed).toEqual({ removed: true, branchDeleted: false })
    expect(existsSync(taskDir(home, 'app/refunds'))).toBe(false)
    expect(existsSync(join(taskDir(home, 'app/search'), 'task.yaml'))).toBe(true)
    expect(existsSync(repo.root)).toBe(true)
  })

  it('never gives a name out twice, even once its task is gone', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      by: 'orchestrator',
    })
    await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      task: task.id,
      force: true,
    })
    // Nothing on disk remembers it, and its store would still carry on its conversation.
    await expect(
      client.createTask({ project: 'app', slug: 'refunds', intent: 'again' }),
    ).rejects.toThrow(/app\/refunds was used before/)
  })

  it('never gives out a name its harness would file under another’s conversation', async () => {
    // A harness names a task's conversation its own way (`conversationKey`), and one that folds
    // `.` into `-` — as pi once did — makes `a-b` carry on `a.b`'s. Pi Durable's key is a hash of
    // the whole name, so this is asked of a harness that folds.
    await client.close()
    class Folding extends FakeAdapter {
      override conversationKey(task: string) {
        return task.replace(/[^a-zA-Z0-9/-]+/g, '-')
      }
    }
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnesses: { durable: () => new Folding() },
    })
    await client.createTask({ project: 'app', slug: 'a.b', intent: INTENT })
    await expect(
      client.createTask({ project: 'app', slug: 'a-b', intent: INTENT }),
    ).rejects.toThrow(/carry on app\/a\.b's conversation/)
  })

  it('keeps who asked for a task, in its file and in the journal', async () => {
    await client.createTask({
      project: 'app',
      slug: 'fix',
      intent: INTENT,
      by: 'extension:sentry',
    })
    expect(readFileSync(join(taskDir(home, 'app/fix'), 'task.yaml'), 'utf8')).toContain(
      'by: extension:sentry',
    )
    const [created] = await client.events({ types: ['task_created'] })
    expect(created?.detail.by).toBe('extension:sentry')
  })

  it('offers the models of the harness a task runs in, and nobody else’s', async () => {
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: INTENT })
    const offered = await client.agentModels(task.id)
    expect(offered.harness).toBe('durable')
    // Either a list, or the harness's own words for why there is none —
    // never a fallback to what some other harness runs.
    expect(offered.why === null).toBe(offered.models.length > 0)
    // Pi Durable names its families and the model lines each plan reaches.
    expect(offered.models.some((model) => model.provider === 'family')).toBe(true)

    // Exactly what the harness itself offers, on the account its new agents use.
    expect(await client.harnessModels('durable')).toEqual(offered)
    // And nobody's for a harness Tade does not run, in words rather than an empty list.
    expect(await client.harnessModels('claude-code')).toEqual({
      harness: 'claude-code',
      models: [],
      why: 'is not a harness Tade runs',
    })
  })

  it('says a harness it does not run has no models, rather than offering someone’s', async () => {
    expect(await client.harnessModels('nope')).toEqual({
      harness: 'nope',
      models: [],
      why: 'is not a harness Tade runs',
    })
  })

  it('refuses a project it has never heard of', async () => {
    await expect(client.createTask({ project: 'nope', slug: 'x', intent: 'y' })).rejects.toThrow(
      /unknown project/,
    )
  })

  it('removes a finished task and records that too', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      workspace: 'worktree',
    })
    const result = await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
    })

    expect(result).toMatchObject({ removed: true })
    expect(existsSync(task.worktree)).toBe(false)
    expect((await client.events({ types: ['task_removed'] })).length).toBe(1)
  })

  it('writes who removed a task, and through what, on its line', async () => {
    // On 25 Dec finished tasks went in batches, every line `forced`, and nothing
    // on them said whether a person, the orchestrator or a device had asked.
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      workspace: 'worktree',
    })
    await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      task: task.id,
      force: true,
      by: 'orchestrator',
      why: 'proposal decided leave',
    })
    const [gone] = await client.events({ types: ['task_removed'] })
    expect(gone?.detail).toMatchObject({
      forced: true,
      by: 'orchestrator',
      why: 'proposal decided leave',
    })
  })

  it('refuses to remove work nobody has merged', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      workspace: 'worktree',
    })
    repo.commit('unmerged work', { 'a.ts': '1' }, task.worktree)

    const result = await client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
    })
    expect(result).toMatchObject({ removed: false, reason: expect.stringContaining('not merged') })
    expect(existsSync(task.worktree)).toBe(true)
    expect(await client.events({ types: ['task_removed'] })).toEqual([])
  })

  it('reports the default posture and no work in flight', async () => {
    expect(await client.runs()).toEqual([])
    expect(await client.pendingApprovals()).toEqual([])
    expect(await client.info()).toMatchObject({ runs: 0, approvals: 'bypass' })
  })

  it('keeps what a task needs of a machine, refuses a label spelled with a colon, and refuses a start where it is not met', async () => {
    await expect(
      client.createTask({ project: 'app', slug: 'ios', intent: INTENT, needs: ['os:macos'] }),
    ).rejects.toThrow(/os-macos/)
    expect(await client.events({ types: ['task_created'] })).toEqual([])
    const task = await client.createTask({
      project: 'app',
      slug: 'ios',
      intent: INTENT,
      workspace: 'worktree',
      needs: ['no-machine-has-this', 'no-machine-has-this'],
    })
    expect(readFileSync(join(taskDir(home, task.id), 'task.yaml'), 'utf8')).toContain(
      'needs:\n  - no-machine-has-this\n',
    )
    const [made] = await client.events({ types: ['task_created'] })
    expect(made?.detail.needs).toEqual(['no-machine-has-this'])
    // A rule, whoever asks: nothing starts, and why names the label.
    await expect(
      client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'build it' }),
    ).rejects.toThrow(/cannot start here: it needs no-machine-has-this, and .* is not labelled/)
    expect(await client.runs()).toEqual([])
    expect(client.needsUnmet(['no-machine-has-this'])).toMatch(
      /is not labelled no-machine-has-this/,
    )
    expect(client.needsUnmet([])).toBeNull()
  })

  it('starts an agent in a lane in the task worktree, then stops it', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      workspace: 'worktree',
    })
    // No prompt: the agent starts and waits, so this needs no model.
    const lane = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })

    // The lane, the run and the task are one thing under one name.
    expect(lane).toMatchObject({ id: 'app/refunds/agent', task: 'app/refunds', alive: true })
    // Kept, so a window that finds it again supervises it in the same harness.
    expect(lane.harness).toBe('durable')
    expect((await client.runs()).map((r) => r.run)).toEqual(['app/refunds/agent'])
    expect((await client.info()).runs).toBe(1)

    const [started] = await client.events({ types: ['run_started'] })
    expect(started?.task).toBe('app/refunds')
    expect(started?.detail).toMatchObject({ adapter: 'durable', approvals: 'bypass' })

    await client.stopAgent('app/refunds')
    expect(await client.runs()).toEqual([])
    expect(client.lane('app/refunds/agent' as never)?.alive).toBe(false)
  }, 60_000)

  it('passes a steer to be read now to its supervisor with `now`, and a plain one without', async () => {
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: INTENT })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    // Only the supervisor is stood in for: what reaches it is the question.
    const steered = vi.spyOn(client.workers, 'steer').mockResolvedValue(null)
    try {
      await client.steerAgent(task.id, 'stop that', { now: true })
      await client.steerAgent(task.id, 'and then this')
      expect(steered.mock.calls).toEqual([
        ['app/refunds/agent', 'stop that', { now: true }],
        ['app/refunds/agent', 'and then this', {}],
      ])
    } finally {
      vi.restoreAllMocks()
    }
  }, 60_000)

  it('passes a hurry to its supervisor, and refuses one where no agent is running', async () => {
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: INTENT })
    await expect(client.hurryAgent(task.id)).rejects.toThrow(/no agent running/)
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    const hurried = vi.spyOn(client.workers, 'hurry').mockResolvedValue()
    try {
      await client.hurryAgent(task.id)
      expect(hurried.mock.calls).toEqual([['app/refunds/agent']])
    } finally {
      vi.restoreAllMocks()
    }
  }, 60_000)

  it('tells a worktree agent to open a review and a checkout agent nothing of the kind', async () => {
    // What a project with nothing configured gets, which is the person's own
    // answer: a worktree is a branch of the agent's own that nobody else is on,
    // so finished work goes up for review, published; a shared checkout has no
    // such branch, so pushing stays a person's and the prompt says nothing
    // about it at all. Here rather than only over `pushFor`, because the answer
    // has to be read off the *task's* workspace — the config says `checkout`
    // for this project either way, and reading it here instead would tell the
    // worktree agent the shared checkout's answer.
    //
    // The prompt and not the whole command line. `spec.args` carries absolute
    // paths into this checkout, so `not.toContain('push')` over the join read
    // the directory Tade itself lives in: it failed in a worktree called
    // `tade-push-machinery-...` and passed in the one beside it, which is the
    // machine answering a question about a prompt. A durable lane is told it
    // in its launch file, which its line names. Empty is asserted rather than
    // tolerated, so a field that gets renamed fails here loudly instead of
    // making every negative below vacuously true.
    const promptOf = (task: string): string =>
      durableLaunchOf(client.lane(`${task}/agent` as never)?.spec.args ?? []).instructions

    const apart = await client.createTask({
      project: 'app',
      slug: 'apart',
      intent: INTENT,
      workspace: 'worktree',
    })
    await client.startAgent({ task: apart.id, cwd: apart.worktree, prompt: '' })
    const toldApart = promptOf(apart.id)
    expect(toldApart).not.toBe('')
    expect(toldApart).toContain('push your own branch and open a review for it')
    expect(toldApart).toContain('not a draft')

    const together = await client.createTask({
      project: 'app',
      slug: 'together',
      intent: INTENT,
      workspace: 'checkout',
    })
    await client.startAgent({ task: together.id, cwd: together.worktree, prompt: '' })
    const toldTogether = promptOf(together.id)
    expect(toldTogether).not.toBe('')
    expect(toldTogether).not.toContain('open a review')
    expect(toldTogether).not.toContain('push')
  }, 60_000)

  it('starts an agent below the window where the config says to, and writes down the plain line', async () => {
    // The config reaching the spawn, which is the half the registry's own
    // tests cannot see: `startAgent` reads `agents.give_way` at the moment it
    // launches, so turning it on applies to the next agent started and not to
    // the next window.
    await client.close()
    writeFileSync(
      join(home, 'config.yaml'),
      `agents:\n  give_way: 3\nprojects:\n  app:\n    root: ${repo.root}\n    max_parallel: 2\n`,
    )
    client = await Workbench.open({ home, version: '9.9.9' })
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      workspace: 'worktree',
    })
    const lane = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })

    // What was actually launched: the wrapper, with the agent's own line
    // behind it, so the whole process tree under it gives way too.
    const launched = (await client.driver.list()).find((one) => one.id === lane.id)
    // `nice -n 3` first, then the QoS clamp or the I/O class where this
    // machine has them (`givesWay`), then the agent.
    const { wrap } = givesWay('agent', 3)
    expect(wrap.slice(0, 3)).toEqual(['nice', '-n', '3'])
    const line = launched ? [launched.spec.command, ...launched.spec.args] : []
    // The agent's own line names the Node that outlives a keg upgrade
    // (`lastingNode`), which is `process.execPath` only where none does.
    expect(line.slice(0, wrap.length + 1)).toEqual([...wrap, lastingNode()])
    // And what is written down: the line that says what is running. A stored
    // `nice` would be read as the harness's name by anything that has none
    // (`laneSignal`), and would survive the setting being turned off.
    expect(lane.spec.command).toBe(lastingNode())
    expect(readFileSync(join(home, 'lanes.json'), 'utf8')).not.toContain('"command":"nice"')
  }, 60_000)

  it('says the opening instruction once: reopening an agent says nothing to it', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      workspace: 'worktree',
    })
    const lane = await client.startAgent({
      task: task.id,
      cwd: task.worktree,
      prompt: 'start with the webhook',
    })
    // Said to the agent once, when it started...
    const launched = (await client.driver.list()).find((one) => one.id === lane.id)
    expect(launched?.spec.args).toContain('start with the webhook')
    // ...and left out of what is written down, which is how it comes back.
    expect(lane.spec.args).not.toContain('start with the webhook')
    expect(readFileSync(join(home, 'lanes.json'), 'utf8')).not.toContain('start with the webhook')

    // The window closed on it, and opens it again where it left off.
    await client.stopAgent(task.id)
    // As far as it got: told something and with no record, it is not opened at all.
    await expect(client.reopenAgent({ task: task.id, cwd: task.worktree })).rejects.toThrow(
      /keeps no record of its conversation/,
    )
    // With the conversation its store kept, it is.
    const store = await durableConversation(home, task.id, task.worktree)
    const back = await client.reopenAgent({ task: task.id, cwd: task.worktree })
    const again = (await client.driver.list()).find((one) => one.id === back.id)
    expect(again?.spec.args).not.toContain('start with the webhook')
    // The same conversation, not a new one: the store is the task's.
    expect(durableLaunchOf(again?.spec.args ?? []).store).toBe(store)
  }, 60_000)

  it('moves one agent alone, and starts new agents on the project’s default', async () => {
    const text = `projects:\n  app:\n    root: ${repo.root}\n    max_parallel: 3\nworkers:\n  routes:\n    default:\n      model: anthropic/claude-opus-5\n`
    writeFileSync(join(home, 'config.yaml'), text)
    await client.close()
    client = await Workbench.open({ home, version: '9.9.9' })
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: INTENT })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    // Only what the harness itself would answer is stood in for — its catalog,
    // and its channel, which needs a model to connect back.
    const adapter = client.workers.adapterOf('app/refunds/agent' as never)
    vi.spyOn(adapter, 'resolveModel').mockResolvedValue({
      ok: true,
      provider: 'openai',
      id: 'gpt-5',
    })
    const moved = vi.spyOn(client.workers, 'setModel').mockResolvedValue()
    const thinks = vi.spyOn(client.workers, 'setThinking').mockResolvedValue()
    try {
      expect(await client.setAgentModel(task.id, 'gpt 5')).toEqual({
        provider: 'openai',
        id: 'gpt-5',
      })
      expect(await client.setAgentThinking(task.id, 'high')).toEqual({ level: 'high' })
      expect(moved).toHaveBeenCalledWith('app/refunds/agent', { provider: 'openai', id: 'gpt-5' })
      expect(thinks).toHaveBeenCalledWith('app/refunds/agent', 'high')
    } finally {
      vi.restoreAllMocks()
    }
    // That agent alone: nothing under `workers.routes` is written, and no
    // change to the config is written down, because none was made.
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toBe(text)
    expect(client.config.workers.routes.default).toEqual({
      harness: 'durable',
      model: 'anthropic/claude-opus-5',
    })
    expect(await client.events({ types: ['config_changed'] })).toEqual([])

    // A new agent starts on the default the config says, not on the last switch.
    const fresh = await client.createTask({ project: 'app', slug: 'fresh', intent: INTENT })
    const lane = await client.startAgent({ task: fresh.id, cwd: fresh.worktree, prompt: '' })
    const launched = durableLaunchOf(lane.spec.args)
    expect(launched.model).toEqual({ provider: 'anthropic', modelId: 'claude-opus-5' })
    // Nobody chose a level for new agents, so they start on Tade's: the switch above was that agent's alone.
    expect(launched.thinking).toBe(DEFAULT_THINKING)

    // A conversation to come back to keeps the model it was on: its store remembers it.
    const back = await client.createTask({ project: 'app', slug: 'back', intent: INTENT })
    await durableConversation(home, back.id, back.worktree)
    const returning = await client.startAgent({ task: back.id, cwd: back.worktree, prompt: '' })
    // Told none, so the conversation's own stands — the default family's is
    // only what a conversation with none starts on (`wanted`).
    expect(durableLaunchOf(returning.spec.args).model).not.toEqual(launched.model)
    expect(durableLaunchOf(returning.spec.args).family).toBe('default')
  }, 60_000)

  it('starts new agents as hard-thinking as their route says, and refuses a level there is not', async () => {
    await expect(client.setAgentThinking('app/refunds', 'ludicrous')).rejects.toThrow(
      /not a thinking level/,
    )
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\n    max_parallel: 2\nworkers:\n  routes:\n    default:\n      thinking: low\n`,
    )
    await client.close()
    client = await Workbench.open({ home, version: '9.9.9' })
    const task = await client.createTask({ project: 'app', slug: 'deep', intent: INTENT })
    const lane = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    expect(durableLaunchOf(lane.spec.args).thinking).toBe('low')
  }, 60_000)

  it('refuses a second agent on the same task, even when the project allows two', async () => {
    const task = await client.createTask({ project: 'app', slug: 'search', intent: INTENT })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    // Two agents in one worktree is two agents editing the same files.
    await expect(
      client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' }),
    ).rejects.toThrow(/already has an agent/)
  }, 60_000)

  it('forgets an agent whose process ended on its own, so it neither counts nor blocks a restart', async () => {
    const one = await client.createTask({ project: 'app', slug: 'one', intent: INTENT })
    const two = await client.createTask({ project: 'app', slug: 'two', intent: INTENT })
    const lane = await client.startAgent({ task: one.id, cwd: one.worktree, prompt: '' })
    await client.startAgent({ task: two.id, cwd: two.worktree, prompt: '' })
    expect(client.runs()).toHaveLength(2)

    // Nobody stopped it: the process just went, the way a crash or `/quit` does.
    process.kill(lane.pid ?? 0, 'SIGKILL')
    await until(() => client.runs().length === 1)
    expect(client.runs().map((run) => run.task)).toEqual([two.id])
    const exited = await until(
      async () => (await client.events({ types: ['run_exited'], task: one.id }))[0],
    )
    expect(exited?.detail).toHaveProperty('code')

    // Its slot is free, and the same task starts again rather than "run already exists".
    await expect(
      client.startAgent({ task: one.id, cwd: one.worktree, prompt: '' }),
    ).resolves.toMatchObject({ id: `${one.id}/agent` })
  }, 90_000)

  it('refuses more agents than the project allows', async () => {
    for (const slug of ['one', 'two']) {
      const task = await client.createTask({ project: 'app', slug, intent: INTENT })
      await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    }
    const third = await client.createTask({ project: 'app', slug: 'three', intent: INTENT })
    await expect(
      client.startAgent({ task: third.id, cwd: third.worktree, prompt: '' }),
    ).rejects.toThrow(/max_parallel is 2/)
  }, 90_000)

  it('writes down that Tade brought an agent back, and nothing of the kind for any other start', async () => {
    const task = await client.createTask({ project: 'app', slug: 'back', intent: INTENT })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    await client.stopAgent(task.id)
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '', back: true })
    const starts = await client.events({ types: ['run_started'], task: task.id })
    expect(starts.map((one) => one.detail.back)).toEqual([undefined, true])
  }, 90_000)

  it('starts past the limit when a person asked for it, and writes by how much', async () => {
    for (const slug of ['one', 'two']) {
      const task = await client.createTask({ project: 'app', slug, intent: INTENT })
      await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    }
    const third = await client.createTask({ project: 'app', slug: 'three', intent: INTENT })
    const lane = await client.startAgent({
      task: third.id,
      cwd: third.worktree,
      prompt: '',
      pastLimit: true,
    })
    expect(lane.over).toEqual({ limit: 2, running: 3 })
    expect(client.runs()).toHaveLength(3)
    const [started] = await client.events({ types: ['run_started'], task: third.id })
    expect(started?.detail.over).toEqual({ limit: 2, running: 3 })
    // Under the limit it is an ordinary start, and nothing says it went over.
    const [first] = await client.events({ types: ['run_started'], task: 'app/one' })
    expect(first?.detail).not.toHaveProperty('over')
  }, 90_000)

  it('counts starts made at once against each other', async () => {
    // A window bringing back everything it left does this: no run is listed
    // until a harness has been asked about, so each would see an empty project.
    const tasks = await Promise.all(
      ['one', 'two', 'three', 'four'].map((slug) =>
        client.createTask({ project: 'app', slug, intent: INTENT }),
      ),
    )
    const lanes = await Promise.all(
      tasks.map((task) =>
        client.startAgent({ task: task.id, cwd: task.worktree, prompt: '', pastLimit: true }),
      ),
    )
    expect(lanes.map((lane) => lane.over?.running ?? null).sort()).toEqual([3, 4, null, null])
    // And at the limit one nobody asked for is still refused.
    const fifth = await client.createTask({ project: 'app', slug: 'five', intent: INTENT })
    await expect(
      client.startAgent({ task: fifth.id, cwd: fifth.worktree, prompt: '' }),
    ).rejects.toThrow(/max_parallel is 2/)
  }, 90_000)

  it('frees a finished task’s slot while its agent’s lane is still open', async () => {
    const one = await client.createTask({ project: 'app', slug: 'one', intent: INTENT })
    const two = await client.createTask({ project: 'app', slug: 'two', intent: INTENT })
    for (const task of [one, two]) {
      await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    }
    const third = await client.createTask({ project: 'app', slug: 'three', intent: INTENT })
    await client.markDone(one.id, { by: 'you', summary: 'did it' })
    // Still there to read, and no longer taking a slot.
    expect(client.runs().map((run) => run.task)).toContain(one.id)
    await expect(
      client.startAgent({ task: third.id, cwd: third.worktree, prompt: '' }),
    ).resolves.toMatchObject({ id: `${third.id}/agent` })
    // Two unfinished agents again: the next is refused.
    const fourth = await client.createTask({ project: 'app', slug: 'four', intent: INTENT })
    await expect(
      client.startAgent({ task: fourth.id, cwd: fourth.worktree, prompt: '' }),
    ).rejects.toThrow(/2 unfinished agents running, and max_parallel is 2/)
  }, 90_000)
})

describe('a config that names a setting Tade no longer has', () => {
  let home: string
  let client: Workbench

  afterEach(async () => {
    await client?.close().catch(() => {})
  })

  it('opens on it and says which key is ignored, rather than refusing the file', async () => {
    const repo = mkrepo()
    home = tmp('tade-gone-')
    writeFileSync(
      join(home, 'config.yaml'),
      `workers:\n  routes:\n    default: { model: claude-opus-5, sandbox: seatbelt }\nprojects:\n  app:\n    root: ${repo.root}\n`,
    )
    client = await Workbench.open({ home, version: '9.9.9' })
    // Everything beside it still applies: refusing the file would have taken
    // the project and the model with it.
    expect(client.config.projects.app?.root).toBe(repo.root)
    expect(client.config.workers.routes.default?.model).toBe('claude-opus-5')
    const said = (await client.events({ types: ['warning'] })).map((e) =>
      String(e.detail.message ?? ''),
    )
    // And the person is told, because a key that quietly does nothing is one
    // somebody goes on believing in.
    expect(said.some((line) => line.includes('workers.routes.default.sandbox is ignored'))).toBe(
      true,
    )
    expect(said.some((line) => line.includes('sandboxes are gone from Tade'))).toBe(true)
  })
})
