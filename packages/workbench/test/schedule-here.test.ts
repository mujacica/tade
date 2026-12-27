import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { placesFrom, type Schedule, threadsFrom } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { durableLaunchOf, endDurableHost } from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { threadAgentsFrom } from '../src/chats.ts'
import { Workbench } from '../src/workbench.ts'

// A schedule that is nobody's project (THREADS-FLOW.md §4.6, §8 row B.1):
// "check my disk every morning" has no repository to work in, so it says
// `project: 'here'` — an ask runs with no project, and an agent each run is a
// thread agent in the run's own thread, never a task.

const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  id: 'disk',
  name: 'Disk check',
  project: 'here',
  said: 'check my disk every morning and tell me if it is below 50 GB',
  when: { every: 'day', times: ['08:00'] },
  does: { kind: 'ask', prompt: 'How much free disk is there? Say so if it is below 50 GB.' },
  posts: { place: 'channel:disk', thread: 'new' },
  missed: 'once',
  by: 'orchestrator',
  created: '2026-12-01T08:00:00.000Z',
  ...over,
})

const MORNING = Date.parse('2026-12-28T08:00:00.000Z')

describe('a schedule with no project', () => {
  let home: string
  let client: Workbench
  /** Where a thread agent stands when nobody said: the test's own home, never the developer's. */
  let homeFolder: string
  const was = process.env.HOME

  beforeEach(async () => {
    const repo = mkrepo()
    home = tmp('tade-schedule-here-')
    homeFolder = tmp('tade-schedule-here-home-')
    process.env.HOME = homeFolder
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home, version: '9.9.9' })
  })

  afterEach(async () => {
    await client.stopEverything().catch(() => {})
    await client.close().catch(() => {})
    endDurableHost(home)
    process.env.HOME = was
  })

  /** The threads as the window folds them, over every line written so far. */
  const threads = async () => {
    const events = await client.events({})
    return threadsFrom(events, {
      places: placesFrom(events),
      projects: ['app'],
      schedules: client.schedules().map((one) => ({
        id: one.id,
        project: one.project,
        name: one.name,
        does: one.does.kind,
        ...(one.posts ? { posts: one.posts } : {}),
      })),
      now: MORNING,
    })
  }

  it('asks with no project, and its run lands in its channel', async () => {
    await client.setSchedule(schedule(), 'orchestrator')
    const { task } = await client.fireSchedule('disk', { run: true, due: MORNING, missed: 0 })
    expect(task).toBeNull()
    const fold = await threads()
    const run = fold.byKey.get('run:disk:2026-12-28T08:00:00Z')
    expect(run).toMatchObject({ home: 'channel:disk', project: null })
    expect(run?.title).toBe('Disk check · 2026-12-28')
  })

  it('posts in #tade-here where it says nowhere, never a project called here', async () => {
    const { posts: _, ...plain } = schedule()
    await client.setSchedule(plain, 'orchestrator')
    await client.fireSchedule('disk', { run: true, due: MORNING, missed: 0 })
    const fold = await threads()
    expect(fold.byKey.get('run:disk')).toMatchObject({ home: 'channel:tade-here', project: null })
    expect(fold.byKey.has('general:here')).toBe(false)
  })

  it('refuses what nobody’s project cannot do: a watch, a done rule, a size, one thread every run', async () => {
    await expect(
      client.setSchedule(
        schedule({
          does: { kind: 'watch', watch: 'sentry.new-errors', input: {}, found: 'ask', most: 2 },
        }),
        'you',
      ),
    ).rejects.toThrow(/a watch looks at a project/)
    for (const extra of [{ done: 'said' as const }, { size: 'small' as const }]) {
      await expect(
        client.setSchedule(schedule({ does: { kind: 'agent', prompt: 'df -h', ...extra } }), 'you'),
      ).rejects.toThrow(/no done rule and no size/)
    }
    await expect(
      client.setSchedule(
        schedule({ does: { kind: 'agent', prompt: 'df -h' }, posts: { thread: 'topic:k7f2' } }),
        'you',
      ),
    ).rejects.toThrow(/a thread of its own with its own agent/)
    // Any other name still has to be a project Tade has.
    await expect(client.setSchedule(schedule({ project: 'nowhere' }), 'you')).rejects.toThrow(
      /unknown project "nowhere"/,
    )
  })

  it('runs an agent as a thread agent in the run’s own thread, never a task', async () => {
    await client.setSchedule(
      schedule({
        does: { kind: 'agent', prompt: 'Run df -h and say what is low', decides: 'itself' },
      }),
      'orchestrator',
    )
    const fired = await client.fireSchedule('disk', { run: true, due: MORNING, missed: 0 })
    expect(fired.agent).toMatch(/^here\/[0-9a-f]{8}$/)
    expect(fired.task).toBe(fired.agent)
    expect(fired.thread).toBe(`topic:${fired.agent?.slice('here/'.length)}`)
    // No task file, no branch: a thread agent standing in the home folder, told the run's prompt.
    expect(await client.events({ types: ['task_created'] })).toEqual([])
    const [agent] = threadAgentsFrom(client.lanes())
    expect(agent).toMatchObject({ task: fired.agent, topic: fired.thread, cwd: homeFolder })
    expect(
      durableLaunchOf(client.lane(agent?.id as never)?.spec.args ?? []).instructions,
    ).toContain('You have no task and no project')
    // Its run, and the agent's own lines, are one thread in the channel it posts to.
    const fold = await threads()
    const topic = fold.byKey.get(fired.thread ?? '')
    expect(topic).toMatchObject({ home: 'channel:disk', title: 'Disk check · 2026-12-28' })
    expect(topic?.lines.map((one) => one.type)).toContain('schedule_fired')
    expect(fold.threadOfTask(fired.agent ?? '')).toBe(fired.thread)
  })

  it('stops the run’s agent when its turn ends, keeping its thread to bring it back in', async () => {
    // Every morning's run would otherwise leave one more agent running (THREADS-FLOW.md §3.4, B.2).
    const disk = { kind: 'agent', prompt: 'Run df -h', decides: 'itself' } as const
    await client.setSchedule(schedule({ does: disk }), 'orchestrator')
    const fired = await client.fireSchedule('disk', { run: true, due: MORNING, missed: 0 })
    const running = () => threadAgentsFrom(client.lanes()).map((one) => one.task)
    expect(running()).toEqual([fired.agent])
    await client.log.append({ type: 'turn_done', task: fired.agent, detail: { status: 'ok' } })
    await vi.waitFor(() => expect(running()).toEqual([]), { timeout: 10_000, interval: 50 })
    expect((await threads()).byKey.get(fired.thread ?? '')?.home).toBe('channel:disk')
    expect(await client.events({ types: ['warning'] })).toEqual([])
  })

  it('leaves a run’s agent running once the person talks to it in its thread', async () => {
    const disk = { kind: 'agent', prompt: 'Run df -h', decides: 'itself' } as const
    await client.setSchedule(schedule({ does: disk }), 'orchestrator')
    const fired = await client.fireSchedule('disk', { run: true, due: MORNING, missed: 0 })
    await client.log.append({
      type: 'said',
      detail: { text: 'which folder is biggest?', thread: fired.thread },
    })
    const ended = await client.log.append({
      type: 'turn_done',
      task: fired.agent,
      detail: { status: 'ok' },
    })
    // Paced by the line after it: subscribers are told in order, so one later line has seen it.
    const seen = new Promise<void>((done) => {
      const stop = client.subscribe((one) => {
        if (one.seq > ended.seq) {
          stop()
          done()
        }
      })
    })
    await client.log.append({ type: 'tade_opened', detail: {} })
    await seen
    expect(threadAgentsFrom(client.lanes()).map((one) => one.task)).toEqual([fired.agent])
  })

  it('leaves the agent for the orchestrator to start where the schedule does not decide itself', async () => {
    await client.setSchedule(schedule({ does: { kind: 'agent', prompt: 'Run df -h' } }), 'you')
    const fired = await client.fireSchedule(
      'disk',
      { run: true, due: MORNING, missed: 0 },
      MORNING,
      true,
    )
    expect(fired.task).toBeNull()
    expect(fired.agent).toMatch(/^here\//)
    expect(threadAgentsFrom(client.lanes())).toEqual([])
    // The thread is there for it to start in.
    expect((await threads()).byKey.get(fired.thread ?? '')?.home).toBe('channel:disk')
  })
})
