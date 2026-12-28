import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Config, ConfigSchema, projectDir, type TadeEvent } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stringify } from 'yaml'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { budgetFrom, busyFrom, type StartReads } from '../src/start-reads.ts'

// The reads made before work starts: a project's budget is resolved through
// its group, and the task files say what work is already in the way. These
// are real files and journal-shaped events, not a second implementation of
// either fold.

const NOW = Date.parse('2026-12-28T12:00:00Z')
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
})
afterEach(() => {
  vi.restoreAllMocks()
})

let seq = 0
const line = (type: string, task: string | null, detail: Record<string, unknown> = {}): TadeEvent =>
  ({
    seq: ++seq,
    ts: new Date(NOW).toISOString(),
    type,
    task,
    lane: null,
    run: null,
    urgency: 'trace',
    detail,
  }) as TadeEvent

const usage = (task: string, usd: number, tokens = 0) =>
  line('usage', task, { usd, tokens, priced: 'exact' })

function configOf(projects: Record<string, unknown>, groups?: Record<string, unknown>): Config {
  return ConfigSchema.parse({ projects, ...(groups === undefined ? {} : { groups }) })
}

function reads(home: string, config: Config, lines: readonly TadeEvent[] | Error): StartReads {
  return {
    home,
    config,
    events: async (filter) => {
      if (lines instanceof Error) throw lines
      return lines.filter((one) => filter.types?.some((type) => String(type) === one.type) ?? true)
    },
  }
}

function task(home: string, project: string, name: string, over: Record<string, unknown> = {}) {
  const id = `${project}/${name}`
  const dir = join(projectDir(home, project), 'tasks', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'task.yaml'),
    stringify({
      id,
      project,
      intent_spoken: `do ${name}`,
      created: '2026-12-28T00:00:00Z',
      ...over,
    }),
  )
}

describe('the budget read before a start', () => {
  it("uses a project's own budget", async () => {
    const home = tmp('tade-start-reads-')
    const config = configOf({ app: { root: '/a', budget: { usd_per_day: 5 } } })
    const result = await budgetFrom(reads(home, config, [usage('app/one', 6)]), ['app'], () => {})
    expect(result).toEqual({
      budget: [{ project: 'app', said: '$6.00 of $5.00 today — a start would be refused' }],
      machine: null,
    })
  })

  it("uses a group's budget, including its token limit", async () => {
    const home = tmp('tade-start-reads-')
    const config = configOf(
      { app: { root: '/a', group: 'client' } },
      { client: { budget: { tokens_per_day: 100 } } },
    )
    const result = await budgetFrom(
      reads(home, config, [usage('app/one', 0, 120)]),
      ['app'],
      () => {},
    )
    expect(result.budget).toEqual([
      { project: 'app', said: '120 of 100 tokens today — a start would be refused' },
    ])
  })

  it('leaves a project with neither its own nor a group budget out', async () => {
    const home = tmp('tade-start-reads-')
    const config = configOf({ app: { root: '/a', group: 'client' } }, { client: {} })
    const result = await budgetFrom(reads(home, config, []), ['app'], () => {})
    expect(result).toEqual({ budget: [], machine: null })
  })

  it("lets a project's own budget win over its group's", async () => {
    const home = tmp('tade-start-reads-')
    const config = configOf(
      { app: { root: '/a', group: 'client', budget: { usd_per_day: 5 } } },
      { client: { budget: { usd_per_day: 50, tokens_per_day: 1_000 } } },
    )
    const result = await budgetFrom(reads(home, config, [usage('app/one', 6)]), ['app'], () => {})
    expect(result.budget).toEqual([
      { project: 'app', said: '$6.00 of $5.00 today — a start would be refused' },
    ])
  })

  it('reads the machine budget over every project and says when the journal cannot be read', async () => {
    const home = tmp('tade-start-reads-')
    const config = ConfigSchema.parse({
      budget: { usd_per_day: 10 },
      projects: { app: { root: '/a' }, web: { root: '/w' } },
    })
    const warned: string[] = []
    const result = await budgetFrom(
      reads(home, config, [usage('app/one', 5), usage('web/two', 3)]),
      ['app', 'web'],
      (said) => warned.push(said),
    )
    expect(result.machine).toBe('$8.00 of $10.00 today — near its budget')
    expect(warned).toEqual([])

    const unread: string[] = []
    const failed = await budgetFrom(reads(home, config, new Error('EIO')), ['app'], (said) =>
      unread.push(said),
    )
    expect(failed).toEqual({ budget: [], machine: null })
    expect(unread).toHaveLength(1)
    expect(unread[0]).toContain('Could not read the journal (EIO)')
    expect(unread[0]).toContain('unknown — not nought')
  })
})

describe('the work already in the way', () => {
  it('reads queued task files in order and leaves finished, parked, empty and out-of-scope work out', async () => {
    const home = tmp('tade-start-reads-')
    task(home, 'app', 'beta', { start: { after: [], touches: ['src/b.ts'] } })
    task(home, 'app', 'alpha', {
      start: { after: [{ task: 'app/base', why: 'first' }], touches: ['src/a.ts'] },
    })
    task(home, 'app', 'done', { start: { after: [], touches: ['src/done.ts'] } })
    task(home, 'app', 'parked', {
      parked: true,
      start: { after: [], touches: ['src/parked.ts'] },
    })
    task(home, 'app', 'empty', { start: { after: [], touches: [] } })
    task(home, 'app', 'other-user', {
      for: 'u_other',
      start: { after: [], touches: ['src/other.ts'] },
    })
    writeFileSync(join(projectDir(home, 'app'), 'tasks', 'not-a-folder'), 'x')
    const config = configOf({ app: { root: '/a' } })
    const deps = {
      ...reads(home, config, [line('task_done', 'app/done'), line('task_done', null)]),
      scope: { user: 'u_me', owner: true },
    }
    expect(await busyFrom(deps, ['app', 'missing'])).toEqual([
      {
        task: 'app/alpha',
        said: 'queued',
        touches: ['src/a.ts'],
        after: ['app/base'],
      },
      { task: 'app/beta', said: 'queued', touches: ['src/b.ts'], after: [] },
    ])
  })

  it('says when the finished-work journal cannot be read, rather than calling the work done', async () => {
    const home = tmp('tade-start-reads-')
    task(home, 'app', 'queued', { start: { after: [], touches: ['src/a.ts'] } })
    const config = configOf({ app: { root: '/a' } })
    const unread: string[] = []
    const busy = await busyFrom(reads(home, config, new Error('EIO')), ['app'], (said) =>
      unread.push(said),
    )
    expect(busy.map((one) => one.task)).toEqual(['app/queued'])
    expect(unread).toHaveLength(1)
    expect(unread[0]).toContain('work that has already finished may be listed')
  })
})
