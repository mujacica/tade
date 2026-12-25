import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { documentsDir, producesPath, taskDir } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents, BoxedLine, BoxedStart, BoxedTold } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { READ_FOR_BOX } from '../src/read-for-box.ts'
import { taskFilePath } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'
import { WRITE_FOR_BOX } from '../src/write-for-box.ts'

// A boxed agent's work comes out of its box (design §6.2): its task's branch
// fetched out of its box's checkout into the project's repository — after a
// turn it ends, and before its box is stopped, since the checkout goes with
// it — only ever as a fast-forward, and what could not be done said, with
// where the work still is. And what an agent on the host is given by path is
// carried into its box as files, never a key. The boxes are scripted: a box's
// checkout here is a clone in a folder, as a node on this machine makes one.

const TASK = 'demo/fix'
const BRANCH = 'tade/fix'

let repo: ReturnType<typeof mkrepo>
let box: string
let home: string
let client: Workbench
/** Held by the test, as a server holds it: the workbench leaves a held journal open, so this closes it. */
let journal: EventLog
let settle: ((task: string) => void) | null
let stops: { task: string; branch: string | null }[]
let started: BoxedStart[]
let ran: ({ task: string } & BoxedLine)[]
/** Who the extensions were asked what to give, and whether it was in a box. */
let asked: { task: string; boxed?: boolean }[]

const branchIn = (dir: string, branch = BRANCH): string | null => {
  try {
    return runGit(dir, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`).trim()
  } catch {
    return null
  }
}

const commitInBox = (file: string): string => {
  writeFileSync(join(box, file), `${file}\n`)
  runGit(box, 'add', file)
  runGit(box, 'commit', '-q', '-m', `add ${file}`)
  return runGit(box, 'rev-parse', 'HEAD').trim()
}

const warnings = async () =>
  (await client.events({ types: ['warning'], task: TASK })).map((one) =>
    String((one.detail as { message?: unknown }).message),
  )

beforeEach(async () => {
  repo = mkrepo()
  box = join(tmp('tade-box-'), 'checkout')
  runGit(repo.root, 'clone', '-q', '--no-hardlinks', '--', repo.root, box)
  runGit(box, 'checkout', '-q', '-B', BRANCH)
  home = tmp('tade-bring-back-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
  settle = null
  stops = []
  started = []
  ran = []
  asked = []
  const agents: BoxedAgents = {
    start: async (agent) => {
      started.push(agent)
      return { node: 'n', box: 'b', lane: `${agent.task}/agent` }
    },
    stop: async (task) => {
      // What the project's repository had when the box went.
      stops.push({ task, branch: branchIn(repo.root) })
      return true
    },
    workdirOf: async (task) => (task === TASK ? box : null),
    // A box here is a folder, so a line run in it is a shell in that folder.
    run: async (task, line) => {
      if (task !== TASK) throw new Error(`nothing holds ${task}'s box`)
      ran.push({ task, ...line })
      const said = spawnSync('sh', ['-c', line.line], {
        cwd: line.cwd ? join(box, line.cwd) : box,
        env: { ...process.env, ...line.env },
        encoding: 'utf8',
        timeout: line.ms,
      })
      return {
        code: said.status,
        timedOut: said.error !== undefined,
        output: `${said.stdout}${said.stderr}`,
        cut: 0,
      }
    },
    onSettled: (listener) => {
      settle = listener
      return () => {}
    },
  }
  journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({
    home,
    version: '9.9.9',
    held: { journal, agents },
    extensions: {
      extras: ({ task, boxed }) => {
        asked.push({ task, ...(boxed !== undefined ? { boxed } : {}) })
        return undefined
      },
      call: async () => '',
      caution: async () => ({ caution: null, problems: [] }),
    },
  })
})

afterEach(async () => {
  await client.close().catch(() => {})
  await journal.close()
})

describe('a boxed agent’s work', () => {
  it('is brought back after a turn it ends, and again as it moves on', async () => {
    const first = commitInBox('one.txt')
    settle?.(TASK)
    await client.bringBack(TASK)
    expect(branchIn(repo.root)).toBe(first)
    const second = commitInBox('two.txt')
    await client.bringBack(TASK)
    expect(branchIn(repo.root)).toBe(second)
    // The project's own checkout is never moved: it is on its own branch still.
    expect(runGit(repo.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main')
    expect(await warnings()).toEqual([])
  })

  it('is brought back before its box is stopped, which takes its checkout', async () => {
    const made = commitInBox('one.txt')
    await client.stopAgent(TASK)
    expect(stops).toEqual([{ task: TASK, branch: made }])
  })

  it('only fast-forwards, and says where the work is when it cannot', async () => {
    commitInBox('one.txt')
    await client.bringBack(TASK)
    const kept = branchIn(repo.root)
    // Rewritten in the box: not a fast-forward of what the repository has.
    runGit(box, 'commit', '-q', '--amend', '-m', 'rewritten')
    await client.bringBack(TASK)
    expect(branchIn(repo.root)).toBe(kept)
    const said = await warnings()
    expect(said).toHaveLength(1)
    expect(said[0]).toContain(`${TASK}'s work in its box was not brought back to ${repo.root}`)
    expect(said[0]).toContain(`It is still in its box, at ${box}`)
  })

  it('says why once, not after every turn it stays so, and again once it was brought back between', async () => {
    runGit(repo.root, 'checkout', '-q', '-b', BRANCH)
    commitInBox('one.txt')
    await client.bringBack(TASK)
    await client.bringBack(TASK)
    await client.bringBack(TASK)
    expect(await warnings()).toHaveLength(1)
    // Brought back in between: the same trouble after is news again.
    runGit(repo.root, 'checkout', '-q', 'main')
    await client.bringBack(TASK)
    runGit(repo.root, 'checkout', '-q', BRANCH)
    commitInBox('two.txt')
    await client.bringBack(TASK)
    expect(await warnings()).toHaveLength(2)
  })

  it('follows a branch its agent moved onto other work, where nothing would be lost by it', async () => {
    // The repository moves on, and the task's branch is made there: what it has is main's.
    const main = repo.commit('main moves on')
    runGit(repo.root, 'branch', BRANCH, main)
    // The box's branch, begun before that, is no descendant of it (TADE-1W).
    const made = commitInBox('one.txt')
    await client.bringBack(TASK)
    expect(branchIn(repo.root)).toBe(made)
    expect(branchIn(repo.root, 'main')).toBe(main)
    expect(await warnings()).toEqual([])
  })

  it('follows it in the task’s own worktree too, files and all', async () => {
    const main = repo.commit('main moves on')
    const worktree = join(tmp('tade-wt-'), 'fix')
    runGit(repo.root, 'worktree', 'add', '-q', '-b', BRANCH, worktree, main)
    const made = commitInBox('one.txt')
    await client.bringBack(TASK)
    expect(runGit(worktree, 'rev-parse', 'HEAD').trim()).toBe(made)
    expect(runGit(worktree, 'status', '--porcelain')).toBe('')
    expect(await warnings()).toEqual([])
  })

  it('never follows it where the worktree’s branch has a commit of its own', async () => {
    const worktree = join(tmp('tade-wt-'), 'fix')
    runGit(repo.root, 'worktree', 'add', '-q', '-b', BRANCH, worktree)
    const own = repo.commit('only here', undefined, worktree)
    commitInBox('one.txt')
    await client.bringBack(TASK)
    expect(runGit(worktree, 'rev-parse', 'HEAD').trim()).toBe(own)
    const said = await warnings()
    expect(said).toHaveLength(1)
    expect(said[0]).toContain(`It is still in its box, at ${box}`)
    expect(said[0]).not.toContain('hint:')
  })

  it('says so where its box has no branch of its task', async () => {
    commitInBox('one.txt')
    runGit(box, 'branch', '-q', '-m', BRANCH, 'tade/renamed')
    await client.bringBack(TASK)
    expect(branchIn(repo.root)).toBeNull()
    expect((await warnings())[0]).toContain(`its box has no branch ${BRANCH}`)
  })

  it('says what it could not bring back, to whoever asked as well as in the journal', async () => {
    commitInBox('one.txt')
    await client.bringBack(TASK)
    runGit(box, 'commit', '-q', '--amend', '-m', 'rewritten')
    const why = await client.bringBack(TASK)
    expect(why).toContain(`It is still in its box, at ${box}`)
    // Written down once, and still said to whoever asks again.
    expect(await client.bringBack(TASK)).toBe(why)
    expect(await warnings()).toEqual([why])
  })

  it('moves the task’s own worktree off a commit held elsewhere, and never loses a change made there', async () => {
    writeFileSync(join(repo.root, 'main.txt'), 'main\n')
    runGit(repo.root, 'add', 'main.txt')
    runGit(repo.root, 'commit', '-q', '-m', 'main moves on')
    const worktree = join(tmp('tade-wt-'), 'fix')
    runGit(repo.root, 'worktree', 'add', '-q', '-b', BRANCH, worktree)
    const fix = commitInBox('fix.txt')
    // A change nobody committed there, to a file moving the branch would take, stays.
    writeFileSync(join(worktree, 'main.txt'), 'mine\n')
    expect(await client.bringBack(TASK)).toContain('not brought back')
    expect(readFileSync(join(worktree, 'main.txt'), 'utf8')).toBe('mine\n')
    writeFileSync(join(worktree, 'main.txt'), 'main\n')
    expect(await client.bringBack(TASK)).toBeNull()
    expect(runGit(worktree, 'rev-parse', 'HEAD').trim()).toBe(fix)
    expect(runGit(worktree, 'status', '--porcelain')).toBe('')
  })

  it('moves the task’s own worktree forward where its branch is checked out there', async () => {
    const worktree = join(tmp('tade-wt-'), 'fix')
    runGit(repo.root, 'worktree', 'add', '-q', '-b', BRANCH, worktree)
    const made = commitInBox('one.txt')
    await client.bringBack(TASK)
    expect(runGit(worktree, 'rev-parse', 'HEAD').trim()).toBe(made)
    // Its files follow, so the worktree is what the branch says.
    expect(runGit(worktree, 'status', '--porcelain')).toBe('')
    expect(await warnings()).toEqual([])
  })

  it('never changes the project’s own checkout under anybody', async () => {
    runGit(repo.root, 'checkout', '-q', '-b', BRANCH)
    const was = runGit(repo.root, 'rev-parse', 'HEAD').trim()
    commitInBox('one.txt')
    await client.bringBack(TASK)
    expect(runGit(repo.root, 'rev-parse', 'HEAD').trim()).toBe(was)
    expect((await warnings())[0]).toMatch(/is checked out in .* itself/)
  })

  it('says so where its box’s checkout is not on this machine, or is not a repository', async () => {
    box = join(tmp('tade-box-'), 'elsewhere')
    await client.bringBack(TASK)
    mkdirSync(box, { recursive: true })
    writeFileSync(join(box, '.git'), `gitdir: ${join(repo.root, '.git')}\n`)
    await client.bringBack(TASK)
    const said = await warnings()
    expect(said[0]).toContain('is not on this machine')
    expect(said[1]).toContain('is not a repository')
    expect(branchIn(repo.root)).toBeNull()
  })
})

describe('a line run in a boxed agent’s box', () => {
  it('runs through whatever holds the box, in its checkout, for its task alone', async () => {
    const shell = await client.inBox(TASK)
    expect(shell?.root).toBe(box)
    const head = await shell?.run('git rev-parse HEAD', { ms: 5_000 })
    expect(head).toMatchObject({ code: 0, timedOut: false })
    expect(head?.output.trim()).toBe(runGit(box, 'rev-parse', 'HEAD').trim())
    await shell?.run('echo "$TADE_CHECK"', { cwd: '.', ms: 5_000, env: { TADE_CHECK: 'tests' } })
    expect(ran.at(-1)).toEqual({
      task: TASK,
      line: 'echo "$TADE_CHECK"',
      cwd: '.',
      ms: 5_000,
      env: { TADE_CHECK: 'tests' },
    })
    // A task no box holds has no shell: its tools work where it is, or refuse.
    expect(await client.inBox('demo/elsewhere')).toBeNull()
  })
})

describe('what a boxed agent is given', () => {
  it('is told to run its checks with checks_run, which runs them in its box', async () => {
    mkdirSync(join(repo.root, '.githooks'), { recursive: true })
    writeFileSync(join(repo.root, '.githooks', 'pre-commit'), '#!/bin/sh\nexit 0\n')
    await client.startAgent({ task: TASK as never, cwd: repo.root, prompt: 'go', pastLimit: true })
    const told = (await started[0]?.told?.(box)) as BoxedTold
    expect(told.instructions).toContain("This project's checks are `pre-commit`.")
    expect(told.instructions).toContain('Run them with checks_run')
    expect(told.instructions).not.toContain('Run them yourself')
  })

  it('is lent tade_read for its context and documents, which its box cannot see, and told so', async () => {
    const context = join(taskDir(home, TASK), 'context.md')
    mkdirSync(taskDir(home, TASK), { recursive: true })
    writeFileSync(context, 'The plan is in the documents.\n')
    mkdirSync(documentsDir(home, 'demo'), { recursive: true })
    await client.startAgent({ task: TASK as never, cwd: repo.root, prompt: 'go', pastLimit: true })
    const told = (await started[0]?.told?.(box)) as BoxedTold
    expect(told.instructions).toContain(`left what you need to know in ${context}`)
    expect(told.instructions).toContain('with tade_read.')
    const tools = JSON.parse(told.tools ?? '[]') as { name: string }[]
    expect(tools.map((one) => one.name)).toContain(READ_FOR_BOX)
    // And it is answered here, reading this home.
    expect(
      await client.answerAgentTool({
        run: 'r1',
        task: TASK as never,
        cwd: box,
        tool: READ_FOR_BOX,
        input: { path: context },
        callId: 'c1',
      }),
    ).toBe('The plan is in the documents.\n')
  })

  it('is lent tade_write for the document its task produces, which its box cannot write, and told so', async () => {
    const toldNow = async (): Promise<BoxedTold> => (await started[0]?.told?.(box)) as BoxedTold
    const tools = (told: BoxedTold): string[] =>
      (JSON.parse(told.tools ?? '[]') as { name: string }[]).map((one) => one.name)
    // A task that produces nothing has nothing to write with it.
    await client.startAgent({ task: TASK as never, cwd: repo.root, prompt: 'go', pastLimit: true })
    const plain = await toldNow()
    expect(tools(plain)).not.toContain(WRITE_FOR_BOX)
    expect(plain.instructions).not.toContain('tade_write')
    // What it is told is read from its task file each time it is asked for.
    const file = taskFilePath(home, TASK)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(
      file,
      'project: demo\nintent_spoken: audit it\ncreated: 2026-12-12T09:00:00.000Z\nproduces: AUDIT.md\n',
    )
    const where = producesPath(home, TASK, 'AUDIT.md')
    const told = await toldNow()
    expect(told.instructions).toContain(`a document at ${where}`)
    expect(told.instructions).toContain('write the document with tade_write')
    expect(tools(told)).toContain(WRITE_FOR_BOX)
    // And it is answered here, writing into this home where the handover looks.
    await client.answerAgentTool({
      run: 'r1',
      task: TASK as never,
      cwd: box,
      tool: WRITE_FOR_BOX,
      input: { path: where, content: '# Audit\n' },
      callId: 'c1',
    })
    expect(readFileSync(where, 'utf8')).toBe('# Audit\n')
  })

  it('is asked of the extensions as an agent in a box, whose checkout their tools refuse', async () => {
    await client.startAgent({ task: TASK as never, cwd: repo.root, prompt: 'go', pastLimit: true })
    await started[0]?.told?.(box)
    expect(asked).toEqual([{ task: TASK, boxed: true }])
  })

  it('carries its skills, native extensions and MCP configs, without a key', async () => {
    const pieces = tmp('tade-pieces-')
    const skill = join(pieces, 'greet')
    mkdirSync(join(skill, 'node_modules', 'x'), { recursive: true })
    writeFileSync(join(skill, 'SKILL.md'), '# Greet\n\nSay hello.\n')
    writeFileSync(join(skill, '.env'), 'TOKEN=secret\n')
    writeFileSync(join(skill, 'node_modules', 'x', 'index.js'), 'nothing\n')
    const module = join(pieces, 'ext.ts')
    writeFileSync(module, 'export default () => {}\n')
    const mcp = join(pieces, 'mcp.json')
    writeFileSync(
      mcp,
      JSON.stringify({
        mcpServers: {
          docs: { command: 'docs-server', args: ['--stdio'], env: { DOCS_KEY: 'sk-secret' } },
          plain: { command: 'plain-server' },
        },
      }),
    )
    await client.startAgent({
      task: TASK as never,
      cwd: repo.root,
      prompt: 'go',
      extras: { skills: [skill], extensions: [module], mcp: [mcp] },
      pastLimit: true,
    })
    const told = (await started[0]?.told?.(box)) as BoxedTold
    expect(told.skills).toEqual([
      {
        name: 'greet',
        kind: 'folder',
        files: [{ path: 'SKILL.md', text: '# Greet\n\nSay hello.\n' }],
      },
    ])
    expect(told.extensions).toEqual([
      {
        name: 'ext.ts',
        kind: 'file',
        files: [{ path: 'ext.ts', text: 'export default () => {}\n' }],
      },
    ])
    expect(told.mcp).toHaveLength(1)
    expect(JSON.parse(told.mcp?.[0] ?? '{}')).toEqual({
      mcpServers: {
        docs: { command: 'docs-server', args: ['--stdio'] },
        plain: { command: 'plain-server' },
      },
    })
    expect(JSON.stringify(told)).not.toContain('secret')
    // What it reached the box without is said.
    expect(
      (await warnings()).some(
        (one) => one.includes('docs from') && one.includes('never given a key'),
      ),
    ).toBe(true)
  })
})

// Queued work waiting on a boxed task begins on that task's work, as it does
// in a worktree (`beginFrom`): on a server every task is in the project's
// checkout, so its box's branch was cut at the checkout's HEAD and work queued
// after a finished, unmerged task began without it (ipax, 2026-12-13).
describe('queued work in a box', () => {
  /** A task's branch in the project's repository with one commit on it, as its box's work brought back. */
  const branchWithWork = (name: string, file: string): string => {
    const dir = join(tmp('tade-wt-'), name)
    runGit(repo.root, 'worktree', 'add', '-q', '-b', `tade/${name}`, dir)
    return repo.commit(`add ${file}`, { [file]: `${file}\n` }, dir)
  }
  const queued = (slug: string, after: string[]) =>
    client.createTask({
      project: 'demo',
      slug,
      intent: slug,
      start: { after: after.map((task) => ({ task, why: '' })), prompt: 'go', touches: [] },
    })

  it('begins on what it waited on, which the base does not have', async () => {
    await client.createTask({ project: 'demo', slug: 'first', intent: 'first' })
    const made = branchWithWork('first', 'first.txt')
    await queued('second', ['demo/first'])
    await client.startQueued({ task: 'demo/second', worktree: repo.root, why: 'ready' })
    expect(branchIn(repo.root, 'tade/second')).toBe(made)
    expect(started.at(-1)?.repo?.branch).toBe('tade/second')
    const own = readFileSync(taskFilePath(home, 'demo/second'), 'utf8')
    expect(own).toContain(`base: ${made}`)
    // The project's own checkout is never moved.
    expect(runGit(repo.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main')
  })

  it('begins on both of two it waited on, put together', async () => {
    await client.createTask({ project: 'demo', slug: 'one', intent: 'one' })
    await client.createTask({ project: 'demo', slug: 'two', intent: 'two' })
    const one = branchWithWork('one', 'one.txt')
    const two = branchWithWork('two', 'two.txt')
    await queued('both', ['demo/one', 'demo/two'])
    await client.startQueued({ task: 'demo/both', worktree: repo.root, why: 'ready' })
    const tip = branchIn(repo.root, 'tade/both')
    if (!tip) throw new Error('no branch was made')
    for (const parent of [one, two]) {
      expect(() => runGit(repo.root, 'merge-base', '--is-ancestor', parent, tip)).not.toThrow()
    }
    expect(runGit(repo.root, 'ls-tree', '--name-only', tip)).toMatch(/one\.txt[\s\S]*two\.txt/)
  })

  it('begins from the base where what it waited on is already there, and never moves a branch it has', async () => {
    await client.createTask({ project: 'demo', slug: 'landed', intent: 'landed' })
    runGit(repo.root, 'branch', 'tade/landed')
    await queued('after-landed', ['demo/landed'])
    await client.startQueued({ task: 'demo/after-landed', worktree: repo.root, why: 'ready' })
    expect(branchIn(repo.root, 'tade/after-landed')).toBeNull()

    await client.createTask({ project: 'demo', slug: 'ahead', intent: 'ahead' })
    branchWithWork('ahead', 'ahead.txt')
    const own = branchWithWork('has-own', 'own.txt')
    await queued('has-own', ['demo/ahead'])
    await client.startQueued({ task: 'demo/has-own', worktree: repo.root, why: 'ready' })
    expect(branchIn(repo.root, 'tade/has-own')).toBe(own)
  })

  // A review watch's work says where it begins (`start.from`, the review's
  // branch as fetched): in a box it was cut at the checkout's HEAD all the same.
  it('begins where it says, and on nothing it waited on', async () => {
    await client.createTask({ project: 'demo', slug: 'waited', intent: 'waited' })
    branchWithWork('waited', 'waited.txt')
    const head = branchWithWork('somebodys', 'review.txt')
    runGit(repo.root, 'update-ref', 'refs/remotes/origin/feature', head)
    await client.createTask({
      project: 'demo',
      slug: 'on-review',
      intent: 'on-review',
      start: {
        after: [{ task: 'demo/waited', why: '' }],
        prompt: 'go',
        touches: [],
        from: 'origin/feature',
      },
    })
    await client.startQueued({ task: 'demo/on-review', worktree: repo.root, why: 'ready' })
    expect(branchIn(repo.root, 'tade/on-review')).toBe(head)
    expect(started.at(-1)?.repo?.branch).toBe('tade/on-review')
    expect(readFileSync(taskFilePath(home, 'demo/on-review'), 'utf8')).toContain(`base: ${head}`)

    await client.createTask({
      project: 'demo',
      slug: 'gone-review',
      intent: 'gone-review',
      start: { after: [], prompt: 'go', touches: [], from: 'origin/gone' },
    })
    await expect(
      client.startQueued({ task: 'demo/gone-review', worktree: repo.root, why: 'ready' }),
    ).rejects.toThrow(/begins from origin\/gone/)
    expect(branchIn(repo.root, 'tade/gone-review')).toBeNull()
  })
})
