import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents, BoxedStart, BoxedTold } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'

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
let settle: ((task: string) => void) | null
let stops: { task: string; branch: string | null }[]
let started: BoxedStart[]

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
    workdirOf: async () => box,
    onSettled: (listener) => {
      settle = listener
      return () => {}
    },
  }
  const journal = await EventLog.open({ path: join(home, 'events.jsonl') })
  client = await Workbench.open({ home, version: '9.9.9', held: { journal, agents } })
})

afterEach(async () => {
  await client.close().catch(() => {})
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

describe('what a boxed agent is given', () => {
  it('is told its checks are its own to run in its box, since checks_run refuses its checkout', async () => {
    mkdirSync(join(repo.root, '.githooks'), { recursive: true })
    writeFileSync(join(repo.root, '.githooks', 'pre-commit'), '#!/bin/sh\nexit 0\n')
    await client.startAgent({ task: TASK as never, cwd: repo.root, prompt: 'go', pastLimit: true })
    const told = (await started[0]?.told?.(box)) as BoxedTold
    expect(told.instructions).toContain("This project's checks are `pre-commit`.")
    expect(told.instructions).toContain('Run them yourself, in your box')
    expect(told.instructions).not.toContain('Run them with checks_run')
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
