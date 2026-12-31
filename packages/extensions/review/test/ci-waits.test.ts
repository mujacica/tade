import { ExtensionHost, type ExtensionWorkbench } from '@tade/extensions-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { githubReplay } from '../../../../test/fixtures/forge/github.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { reviewExtension } from '../src/extension.ts'
import { forget } from '../src/forge.ts'
import { NOW, project, reallyExec, worktree } from './repo.ts'

// CI finishing for an agent that waits on it (`tade_wait` for `ci`): the
// forge is asked about the waiting task's own commit and what it said is
// written down through a window that is scripted. git is real (`repo.ts`); the
// forge is the GitHub replay. Green has to wake it too: red alone was never
// the whole of what a wait on CI is for.

const env = { GITHUB_TOKEN: 'ghp_pretend', PATH: '/usr/bin' }

const checkRuns = (...each: [string, string, string | null][]) => ({
  check_runs: each.map(([name, status, conclusion], n) => ({
    id: 700 + n,
    name,
    status,
    conclusion,
    started_at: '2026-09-19T07:00:00Z',
    completed_at: conclusion === null ? null : '2026-09-19T07:04:00Z',
    html_url: `https://github.com/acme/api/runs/${700 + n}`,
    output: { title: null },
  })),
})

type Told = { task: string; wait: string; state: string; commit: string; failed: readonly string[] }

function window(waiting: { task: string; wait: string; branch: string | null }[]) {
  const told: Told[] = []
  const tade: ExtensionWorkbench = {
    pid: 1,
    lanes: () => [],
    agents: () => [],
    startAgent: async () => {
      throw new Error('this watch starts nothing')
    },
    ciWaiting: async (name) => (name === 'api' ? waiting : []),
    ciSettled: async (task, ci) => {
      told.push({ task, wait: ci.wait, state: ci.state, commit: ci.commit, failed: ci.failed })
    },
  }
  return { tade, told }
}

async function look(
  root: string,
  runs: Record<string, ReturnType<typeof checkRuns>>,
  tade: ExtensionWorkbench | null,
): Promise<{ said?: string; asked: number }> {
  const replay = githubReplay({ clock: () => NOW, runs })
  const host = await ExtensionHost.load({
    builtin: [reviewExtension],
    config: { extensions: { review: {} }, projects: { api: { root } } },
    home: tmp('tade-ci-waits-home-'),
    env,
    fetch: replay.fetch,
    exec: async (command: string, args: readonly string[]) =>
      command === 'gh' ? replay.exec(command, args) : reallyExec(command, args),
    now: () => NOW,
  })
  const looked = await host.look('review.ci-waits', {
    project: 'api',
    input: {},
    since: null,
    turnedOn: '2026-09-01T00:00:00Z',
    tade,
  })
  expect(looked.found).toEqual([])
  return {
    ...(looked.said ? { said: looked.said } : {}),
    asked: replay.calls.filter((call) => call.includes('/check-runs')).length,
  }
}

beforeEach(() => forget())

describe('CI finishing for an agent waiting on it', () => {
  it('declares that both standing CI watches need a project remote', () => {
    const watches = Object.fromEntries(
      (reviewExtension.watches ?? []).map((one) => [one.id, one.needsRemote]),
    )
    expect(watches['branch-checks']).toBe(true)
    expect(watches['ci-waits']).toBe(true)
  })

  it('writes down CI passing on the waiting task’s own branch', async () => {
    const { repo } = project()
    const mine = worktree(repo, 'parser-fix')
    const { tade, told } = window([{ task: 'api/parser-fix', wait: 'w1', branch: mine.branch }])
    await look(repo.root, { [mine.commit]: checkRuns(['tests', 'completed', 'success']) }, tade)
    expect(told).toEqual([
      { task: 'api/parser-fix', wait: 'w1', state: 'passed', commit: mine.commit, failed: [] },
    ])
  })

  it('writes down CI failing, with what failed, on the project’s own checkout', async () => {
    const { repo, commit } = project()
    const { tade, told } = window([{ task: 'api/shared', wait: 'w2', branch: null }])
    await look(
      repo.root,
      {
        [commit]: checkRuns(['types', 'completed', 'success'], ['tests', 'completed', 'failure']),
      },
      tade,
    )
    expect(told).toEqual([
      { task: 'api/shared', wait: 'w2', state: 'failed', commit, failed: ['tests'] },
    ])
  })

  it('says nothing while CI is still running, or of a commit not pushed yet', async () => {
    const { repo } = project()
    const running = worktree(repo, 'running')
    const local = worktree(repo, 'local', { pushed: false })
    const { tade, told } = window([
      { task: 'api/running', wait: 'w3', branch: running.branch },
      { task: 'api/local', wait: 'w4', branch: local.branch },
    ])
    await look(repo.root, { [running.commit]: checkRuns(['tests', 'in_progress', null]) }, tade)
    expect(told).toEqual([])
  })

  // tade/land-kenan-prs-98-100 on 2026-12-30: it pushed 5db21e4b0 to main from the
  // shared checkout and waited; another agent committed b680b71ea on main three
  // minutes later and did not push it for an hour. CI on 5db21e4b0 went green at
  // 09:37:56, and every look read the checkout's HEAD — the other agent's local
  // commit — got the pushed tip's green as a `fallback`, and dropped it. Woken
  // by its deadline at 10:24:46.
  it('writes down CI on the pushed tip when the shared checkout has a commit nobody pushed on top', async () => {
    const { repo, commit: pushed } = project({ subject: 'Main green again' })
    repo.commit('Away’s Usage and money says its name once')
    for (const branch of [null, 'main']) {
      const { tade, told } = window([{ task: 'api/land', wait: 'w5', branch }])
      await look(repo.root, { [pushed]: checkRuns(['tests', 'completed', 'success']) }, tade)
      expect(told).toEqual([
        { task: 'api/land', wait: 'w5', state: 'passed', commit: pushed, failed: [] },
      ])
    }
  })

  it('wakes nobody on an older commit’s CI while the pushed tip has nothing yet', async () => {
    const { repo, commit: older } = project()
    const tip = repo.commit('the push CI has not picked up yet')
    repo.git('push', '-q', 'origin', 'main')
    repo.commit('a local commit on top')
    const { tade, told } = window([{ task: 'api/land', wait: 'w6', branch: null }])
    await look(repo.root, { [older]: checkRuns(['tests', 'completed', 'success']) }, tade)
    expect(told).toEqual([])
    await look(repo.root, { [tip]: checkRuns(['tests', 'in_progress', null]) }, tade)
    expect(told).toEqual([])
  })

  // tade/pr-119-merge-conflicts on 2026-12-31: it pushed 271e893d5 with
  // `git push origin HEAD:<branch>` from a detached HEAD, so the local branch
  // stayed on f99a36f39, and two waits were woken at once by that one's pass.
  it('waits for the commit pushed from a detached HEAD, not the one the local branch is still on', async () => {
    const { repo } = project()
    const { path, branch, commit: before } = worktree(repo, 'merge')
    repo.git('-C', path, 'checkout', '-q', '--detach')
    const pushed = repo.commit('merge main into it', undefined, path)
    repo.git('-C', path, 'push', '-q', 'origin', `HEAD:${branch}`)
    expect(repo.git('rev-parse', branch).trim()).toBe(before)
    const { tade, told } = window([{ task: 'api/merge', wait: 'w7', branch }])
    const passed = checkRuns(['tests', 'completed', 'success'])
    const running = checkRuns(['tests', 'in_progress', null])
    await look(repo.root, { [before]: passed, [pushed]: running }, tade)
    expect(told).toEqual([])
    forget()
    await look(repo.root, { [before]: passed, [pushed]: passed }, tade)
    expect(told).toEqual([
      { task: 'api/merge', wait: 'w7', state: 'passed', commit: pushed, failed: [] },
    ])
  })

  it('asks the forge nothing when no task waits on CI', async () => {
    const { repo, commit } = project()
    const { tade, told } = window([])
    const looked = await look(
      repo.root,
      { [commit]: checkRuns(['tests', 'completed', 'success']) },
      tade,
    )
    expect(looked.asked).toBe(0)
    expect(told).toEqual([])
  })

  it('says it cannot tell which tasks wait, with no window to ask', async () => {
    const { repo } = project()
    expect((await look(repo.root, {}, null)).said).toMatch(/cannot say which tasks wait on CI/)
  })
})
