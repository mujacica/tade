import { doorbellRings } from '@tade/core'
import { ExtensionHost, type ExtensionWorkbench } from '@tade/extensions-core'
import { beforeEach, describe, expect, it } from 'vitest'
import { githubReplay } from '../../../../test/fixtures/forge/github.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { reviewExtension } from '../src/extension.ts'
import { forget } from '../src/forge.ts'
import { NOW, project, reallyExec } from './repo.ts'

// Whether the review a task opened was merged or closed (design §8.3), asked of
// the GitHub replay and written down through a window that is scripted: which
// tasks wait on their review, and what it was told. It finishes nothing itself.

const env = { GITHUB_TOKEN: 'ghp_pretend', PATH: '/usr/bin' }

type Settled = { task: string; state: string; url: string; number?: number }

/** A window whose `api` tasks waiting on their review are `waiting`, keeping what it is told. */
function window(
  waiting: string[],
  reviewing: { task: string; branch: string }[] = [],
): { tade: ExtensionWorkbench; told: Settled[]; asked: string[] } {
  const told: Settled[] = []
  const asked: string[] = []
  return {
    told,
    asked,
    tade: {
      pid: 1,
      lanes: () => [],
      agents: () => [],
      startAgent: async () => {
        throw new Error('this watch starts nothing')
      },
      settling: async (project) => {
        asked.push(project)
        return project === 'api' ? waiting : []
      },
      reviewing: async (project) => (project === 'api' ? reviewing : []),
      settled: async (task, review) => {
        told.push({ task, ...review })
      },
    },
  }
}

/** #412 on `tade/refunds-retry`, the review `api/refunds-retry` opened, in GitHub's `state`. */
function ours(replay: ReturnType<typeof githubReplay>, state: string, task = 'api/refunds-retry') {
  const node = replay.pulls.find((one) => one.number === 412) as Record<string, unknown>
  node.state = state
  node.headRefName = 'tade/refunds-retry'
  node.body = `Retries a refund once.\n\nTade-Task: ${task}\n`
}

function load(replay: ReturnType<typeof githubReplay>) {
  return ExtensionHost.load({
    builtin: [reviewExtension],
    config: { extensions: { review: {} }, projects: { api: { root: project().repo.root } } },
    home: tmp('tade-settled-home-'),
    env,
    fetch: replay.fetch,
    exec: async (command: string, args: readonly string[]) =>
      command === 'gh' ? replay.exec(command, args) : reallyExec(command, args),
    now: () => NOW,
  })
}

async function look(replay: ReturnType<typeof githubReplay>, tade: ExtensionWorkbench | null) {
  return (await load(replay)).look('review.settled', {
    project: 'api',
    input: {},
    since: null,
    turnedOn: '2026-09-01T00:00:00Z',
    tade,
  })
}

const graphql = (replay: ReturnType<typeof githubReplay>) =>
  replay.calls.filter((call) => call.includes('graphql')).length

beforeEach(() => forget())

describe('a review merged or closed, written down for the task that opened it', () => {
  it('writes down a review closed without merging, and finds nothing to start', async () => {
    const replay = githubReplay({ clock: () => NOW })
    ours(replay, 'CLOSED')
    const { tade, told } = window(['api/refunds-retry'])
    const looked = await look(replay, tade)
    expect(looked.found).toEqual([])
    expect(told).toEqual([
      {
        task: 'api/refunds-retry',
        state: 'closed',
        url: 'https://github.com/acme/api/pull/412',
        number: 412,
      },
    ])
  })

  it('writes down a review merged', async () => {
    const replay = githubReplay({ clock: () => NOW })
    ours(replay, 'MERGED')
    const { tade, told } = window(['api/refunds-retry'])
    await look(replay, tade)
    expect(told.map((one) => one.state)).toEqual(['merged'])
  })

  it('writes down a review merged for a task nothing waits on, by the branch it was opened from', async () => {
    const replay = githubReplay({ clock: () => NOW })
    ours(replay, 'MERGED', 'api/refunds')
    const { tade, told } = window([], [{ task: 'api/refunds', branch: 'tade/refunds-retry' }])
    expect((await look(replay, tade)).found).toEqual([])
    expect(told.map((one) => [one.task, one.state])).toEqual([['api/refunds', 'merged']])
  })

  it('says nothing of a review still open, or of one naming another task', async () => {
    const open = githubReplay({ clock: () => NOW })
    ours(open, 'OPEN')
    const first = window(['api/refunds-retry'])
    await look(open, first.tade)
    expect(first.told).toEqual([])

    forget()
    const theirs = githubReplay({ clock: () => NOW })
    ours(theirs, 'CLOSED', 'api/somebody-else')
    const second = window(['api/refunds-retry'])
    await look(theirs, second.tade)
    expect(second.told).toEqual([])
  })

  it('asks the forge nothing when no task here waits on its review', async () => {
    const replay = githubReplay({ clock: () => NOW })
    ours(replay, 'CLOSED')
    const { tade, told, asked } = window([])
    const before = graphql(replay)
    expect((await look(replay, tade)).found).toEqual([])
    expect(asked).toEqual(['api'])
    expect(graphql(replay)).toBe(before)
    expect(told).toEqual([])
  })

  it('says it cannot tell which tasks wait, with no window to ask', async () => {
    const replay = githubReplay({ clock: () => NOW })
    const looked = await look(replay, null)
    expect(looked.found).toEqual([])
    expect(looked.said).toMatch(/cannot say which tasks wait/)
  })

  it('is on without anybody turning it on, and rings for a review on its repository', async () => {
    const host = await load(githubReplay({ clock: () => NOW }))
    const watch = host.watches().find((one) => one.id === 'review.settled')
    expect(watch?.standing).toBe(true)
    const bell = watch?.doorbell
    if (!bell) throw new Error('review.settled declares no doorbell')
    const here = { input: {}, repository: 'github.com/acme/api' }
    const rings = (event: string) =>
      doorbellRings(bell, { source: 'github', event, where: 'github.com/acme/api' }, here)
    expect(rings('pull_request')).toBe(true)
    expect(rings('issue_comment')).toBe(false)
  })
})
