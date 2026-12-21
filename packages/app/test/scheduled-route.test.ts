import { ConfigSchema, resolveRoute, routeIn, type Schedule, startingModel, Task } from '@tade/core'
import { expect, it } from 'vitest'
import { focusTask, initialState, openSchedule, withProjects, withTasks } from '../src/model.ts'
import { scheduleViews } from '../src/queue.ts'
import { queuedRoute } from '../src/queued-route.ts'
import type { ModelPreview } from '../src/start-size.ts'
import { draw } from '../src/view.ts'
import { scheduleModel } from '../src/wire/schedule-size.ts'
import { queuedPage, schedulesPage } from '../src/wire/web-plain-work.ts'
import { frame } from './screens/scenarios/fixtures.ts'

const config = ConfigSchema.parse({
  projects: { app: { root: '/app' } },
  workers: {
    routes: { default: { harness: 'durable', model: 'claude-code/claude-opus-5-5' } },
    sizes: { small: { model: 'openrouter/vendor/small' } },
  },
})
const wanted = { at: '', find: '', from: 0 }
const preview: ModelPreview = (query) => {
  const route = resolveRoute(config, query)
  return startingModel(routeIn(route, route.harness), []).model
}

it('shows an unsized schedule’s inherited model and the saved size of already queued work', () => {
  const schedule: Schedule & { paused: boolean } = {
    id: 'daily',
    name: 'Daily',
    project: 'app',
    said: '',
    by: 'you',
    paused: true,
    created: '2026-12-20T00:00:00Z',
    missed: 'skip',
    when: { every: '1d' },
    does: { kind: 'agent', prompt: 'Report.' },
  }
  const time = Date.parse(schedule.created)
  const views = scheduleViews([schedule], null, time, (one) =>
    scheduleModel({ plannedAgentModel: preview }, one),
  )
  expect(views[0]).toMatchObject({ size: null, model: 'claude-code/claude-opus-5-5' })
  const state = withProjects(initialState(), ['app'])
  const terminal = draw(
    openSchedule(state, 'daily'),
    frame({ width: 120, height: 45, schedules: views }),
  ).rows.join('\n')
  expect(terminal).toContain('Route default')
  expect(terminal).toContain('claude-code/claude-opus-5-5')
  const away = schedulesPage(views, ['app'], wanted, (at) => new Date(at).toISOString())
  expect(away.parts.flatMap((part) => part.rows).find((row) => row.key === 'daily')?.facts).toEqual(
    expect.arrayContaining([
      { name: 'Size', words: 'Route default', tone: '' },
      { name: 'Model', words: 'claude-code/claude-opus-5-5', tone: '' },
    ]),
  )

  const start = { after: [], prompt: 'Report.', touches: [] }
  const task = Task.parse({
    id: 'app/daily-1',
    project: 'app',
    intent_spoken: 'Report.',
    branch: 'main',
    worktree: '/app',
    by: 'schedule:daily',
    size: 'small',
    start,
    created: schedule.created,
    state: 'queued',
    reason: '',
    stalled: false,
    git: null,
    agents: [],
    lanes: [],
  })
  const planned = queuedRoute(task, preview)
  expect(planned).toBe('Small · openrouter/vendor/small')
  const queue = withTasks(state, [
    {
      task: task.id,
      state: 'queued',
      queued: {
        state: { kind: 'held', on: null, because: 'try again' },
        after: [],
        prompt: start.prompt,
        touches: [],
        at: null,
        ...(planned ? { planned } : {}),
      },
    },
  ])
  expect(
    draw(focusTask(queue, task.id), frame({ width: 120, height: 45 })).rows.join('\n'),
  ).toContain('Small · openrouter/vendor/small')
  const page = queuedPage(
    [{ task: task.id, project: 'app', parked: false, start, ...(planned ? { planned } : {}) }],
    ['app'],
    wanted,
  )
  expect(page.parts[0]?.rows[0]?.facts).toContainEqual({
    name: 'Planned route',
    words: planned,
    tone: '',
  })
})
