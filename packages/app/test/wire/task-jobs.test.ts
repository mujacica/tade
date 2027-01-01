import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { EventLog } from '@tade/workbench'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { BackgroundJobs, type JobsWiring } from '../../src/wire/jobs.ts'

// A job an extension leaves running for a task's agent: how the window says how far it is, ends it,
// and tells that agent, opened again where its lane has gone.

const TASK = 'shop/film'
let home: string
let log: EventLog
let jobs: BackgroundJobs
let runs: { task: string }[]
let where: string | null
const reopened = vi.fn(async () => {})
const steered = vi.fn(async (_task: string, _text: string) => {})
const noted: unknown[] = []

beforeEach(async () => {
  home = tmp('tade-task-jobs-')
  log = await EventLog.open({ path: join(home, 'events.jsonl') })
  runs = [{ task: TASK }]
  where = home
  noted.length = 0
  reopened.mockClear()
  steered.mockReset().mockResolvedValue(undefined)
  const client = { log, runs: () => runs, reopenAgent: reopened, steerAgent: steered }
  const wire = {
    opts: { home, client, config: ConfigSchema.parse({}) },
    live: { tasks: [], worktreeOf: () => where },
    draw: () => {},
    now: () => Date.now(),
    note: (err: unknown) => noted.push(err),
  }
  jobs = new BackgroundJobs({
    wire,
    told: () => ({ started: true, tell: async () => {}, note: () => {} }),
  } as unknown as JobsWiring)
  await jobs.jobs.open()
})
afterEach(async () => {
  const left = jobs.jobs.ofTask(TASK)
  if (left) await jobs.jobs.stop(left.id, TASK)
  await jobs.jobs.close()
  await log.close()
})

const start = (command: string) =>
  jobs.forExtensions().startJob(TASK, { what: 'Rendering', command, cwd: home })
async function ended() {
  await vi.waitFor(
    async () => {
      await jobs.jobs.beat()
      expect(jobs.jobs.ofTask(TASK)).toBeUndefined()
    },
    { timeout: 20_000, interval: 50 },
  )
}

it('says how far it is, is not among what ends with Tade, and is stopped by name', async () => {
  await start('echo "Drawing the film, 40%"; exec sleep 30')
  await vi.waitFor(
    async () => {
      await jobs.jobs.beat()
      expect(jobs.doingOf(TASK)).toBe('Rendering: Drawing the film, 40%')
    },
    { timeout: 20_000, interval: 50 },
  )
  expect(jobs.doingOf('shop/other')).toBeNull()
  expect(jobs.endsWithTade()).toEqual([])
  expect(await jobs.forExtensions().stopJob(TASK)).toBe(true)
  expect(await jobs.forExtensions().stopJob(TASK)).toBe(false)
  jobs.beat()
  expect(steered).not.toHaveBeenCalled()
})

it('tells its agent once how it ended', async () => {
  await start('echo made')
  await ended()
  jobs.beat()
  await vi.waitFor(() => expect(steered).toHaveBeenCalledTimes(1))
  expect(steered.mock.calls[0]?.[0]).toBe(TASK)
  expect(steered.mock.calls[0]?.[1]).toContain('made')
  expect(reopened).not.toHaveBeenCalled()
})

it('opens its agent again first, and tells nobody where its task has gone', async () => {
  runs = []
  await start('echo made')
  await ended()
  jobs.beat()
  await vi.waitFor(() => expect(steered).toHaveBeenCalledTimes(1))
  expect(reopened).toHaveBeenCalledWith({ task: TASK, cwd: home, pastLimit: false })
  where = null
  reopened.mockClear()
  await start('echo again')
  await ended()
  jobs.beat()
  await new Promise((done) => setImmediate(done))
  expect(reopened).not.toHaveBeenCalled()
  expect(steered).toHaveBeenCalledTimes(1)
})

it('says where an agent could not be told', async () => {
  steered.mockRejectedValueOnce(new Error('no lane'))
  await start('echo made')
  await ended()
  jobs.beat()
  await vi.waitFor(() => expect(String(noted[0])).toContain('no lane'))
})
