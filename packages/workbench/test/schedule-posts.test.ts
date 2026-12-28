import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { placesFrom, type Schedule, threadsFrom } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { readSchedules } from '../src/schedules.ts'
import { Workbench } from '../src/workbench.ts'

// Where a schedule's runs land (THREADS.md §3.7, §8 row 2.1), from the runner:
// the workbench writes where a schedule said onto the run's own line, and the
// threads fold reads it back from there. A schedule that says nothing writes
// the line it always did, byte for byte, so nothing that read it before moves.

const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  id: 'release-notes',
  name: 'Release notes',
  project: 'app',
  said: 'every Friday, post merged PRs in #releases',
  when: { every: 'week', on: ['fri'], times: ['16:00'] },
  does: { kind: 'ask', prompt: 'Summarise the PRs merged this week' },
  missed: 'once',
  by: 'you',
  created: '2026-12-01T08:00:00.000Z',
  ...over,
})

const FRIDAY = Date.parse('2026-12-25T16:00:00.000Z')
const NEXT_FRIDAY = Date.parse('2027-01-01T16:00:00.000Z')

describe('a schedule that says where it posts', () => {
  let home: string
  let client: Workbench

  beforeEach(async () => {
    const repo = mkrepo()
    home = tmp('tade-schedule-posts-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home, version: '9.9.9' })
  })

  afterEach(async () => {
    await client.close().catch(() => {})
    vi.useRealTimers()
  })

  /** The threads as the window folds them, over every line written so far. */
  const threads = async () => {
    const events = await client.events({})
    const places = placesFrom(events)
    return threadsFrom(events, {
      places,
      projects: ['app'],
      schedules: client.schedules().map((one) => ({
        id: one.id,
        project: one.project,
        name: one.name,
        does: one.does.kind,
        ...(one.posts ? { posts: one.posts } : {}),
      })),
      now: NEXT_FRIDAY,
    })
  }

  it('keeps posts with the schedule, and keeps a schedule with none exactly as it was', async () => {
    await client.setSchedule(
      schedule({ posts: { place: 'channel:releases', thread: 'new' } }),
      'you',
    )
    expect(readSchedules(home)[0]?.posts).toEqual({ place: 'channel:releases', thread: 'new' })
    await client.setSchedule(schedule({ id: 'plain', name: 'Plain' }), 'you')
    expect(readSchedules(home).find((one) => one.id === 'plain')).not.toHaveProperty('posts')
  })

  it('refuses a place or a thread that is neither', async () => {
    await expect(
      client.setSchedule(schedule({ posts: { place: '#releases' } }), 'you'),
    ).rejects.toThrow(/project:<name> or channel:<id>/)
    await expect(
      client.setSchedule(schedule({ posts: { thread: 'somewhere' } }), 'you'),
    ).rejects.toThrow(/a thread is new/)
  })

  it('gives each run its own thread in the place, with thread: new', async () => {
    await client.setSchedule(
      schedule({ posts: { place: 'channel:releases', thread: 'new' } }),
      'you',
    )
    // Threads are ordered by their last line's `ts`, the wall clock at append,
    // and two fires in one millisecond by their line's seq, newest first.
    // Each fire is stamped at its own due time, as the runner does.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FRIDAY)
    await client.fireSchedule('release-notes', { run: true, due: FRIDAY, missed: 0 }, FRIDAY)
    vi.setSystemTime(NEXT_FRIDAY)
    await client.fireSchedule(
      'release-notes',
      { run: true, due: NEXT_FRIDAY, missed: 0 },
      NEXT_FRIDAY,
    )
    vi.useRealTimers()
    const fired = await client.events({ types: ['schedule_fired'] })
    expect(fired.map((one) => one.detail)).toMatchObject([
      { thread: 'run:release-notes:2026-12-25T16:00:00Z', home: 'channel:releases' },
      { thread: 'run:release-notes:2027-01-01T16:00:00Z', home: 'channel:releases' },
    ])
    const fold = await threads()
    const runs = fold.threads.filter((one) => one.kind === 'run')
    expect(runs.map((one) => [one.home, one.title])).toEqual([
      ['channel:releases', 'Release notes · 2027-01-01'],
      ['channel:releases', 'Release notes · 2026-12-25'],
    ])
  })

  it('posts every run into the one thread it names', async () => {
    await client.setSchedule(schedule({ posts: { thread: 'topic:r060' } }), 'you')
    await client.fireSchedule('release-notes', { run: true, due: FRIDAY, missed: 0 }, FRIDAY)
    await client.fireSchedule(
      'release-notes',
      { run: true, due: NEXT_FRIDAY, missed: 0 },
      NEXT_FRIDAY,
    )
    const topic = (await threads()).byKey.get('topic:r060')
    expect(topic?.lines.filter((one) => one.type === 'schedule_fired')).toHaveLength(2)
  })

  it('lands an agent’s run, and the work it made, in the thread it names', async () => {
    await client.setSchedule(
      schedule({
        does: { kind: 'agent', prompt: 'Write the release notes' },
        posts: { place: 'channel:releases', thread: 'new' },
      }),
      'you',
    )
    const { task } = await client.fireSchedule(
      'release-notes',
      { run: true, due: FRIDAY, missed: 0 },
      FRIDAY,
    )
    const fold = await threads()
    const run = 'run:release-notes:2026-12-25T16:00:00Z'
    // One conversation: the task's own lines are drawn in its run's thread, not a second one.
    expect(fold.threadOfTask(task ?? '')).toBe(run)
    expect(fold.byKey.get(run)?.task).toBe(task)
    expect(fold.byKey.has(`task:${task}`)).toBe(false)
  })

  it('homes what its watch finds in the place it names, or tells it in the thread it names', async () => {
    const watch = { kind: 'watch' as const, watch: 'sentry.new-errors', input: {} }
    await client.setSchedule(
      schedule({
        id: 'sentry',
        does: { ...watch, found: 'ask', most: 2 },
        posts: { place: 'channel:incidents' },
      }),
      'you',
    )
    await client.setSchedule(
      schedule({
        id: 'pr-watch',
        does: { ...watch, found: 'ask', most: 2 },
        posts: { thread: 'task:app/fix-login' },
      }),
      'you',
    )
    await client.watchFound('sentry', { key: 'APP-1', title: 'TypeError' }, { told: 'you' })
    await client.watchFound('pr-watch', { key: 'pr-9', title: 'checks failed' }, { told: 'you' })
    const fold = await threads()
    expect(fold.byKey.get('finding:sentry:APP-1')?.home).toBe('channel:incidents')
    expect(fold.byKey.get('task:app/fix-login')?.lines.at(-1)).toMatchObject({
      type: 'watch_found',
      says: 'checks failed',
    })
    expect(fold.byKey.has('finding:pr-watch:pr-9')).toBe(false)
  })

  it('writes the line it always did where it says nothing, and lands where it always did', async () => {
    await client.setSchedule(schedule(), 'you')
    await client.fireSchedule('release-notes', { run: true, due: FRIDAY, missed: 0 }, FRIDAY)
    const [fired] = await client.events({ types: ['schedule_fired'] })
    expect(Object.keys(fired?.detail ?? {}).sort()).toEqual(['due', 'missed', 'ran', 'schedule'])
    // Channels only: a project has no general thread, so a run that says nowhere makes no row.
    expect((await threads()).byKey.has('general:app')).toBe(false)
    expect((await threads()).threads.some((one) => one.kind === 'run')).toBe(false)
  })

  it('writes nowhere for a run it skipped, since a skipped run says nothing', async () => {
    await client.setSchedule(
      schedule({ posts: { place: 'channel:releases', thread: 'new' } }),
      'you',
    )
    await client.fireSchedule('release-notes', { run: false, due: FRIDAY, missed: 2 }, FRIDAY)
    const [fired] = await client.events({ types: ['schedule_fired'] })
    expect(fired?.detail).not.toHaveProperty('thread')
  })
})
