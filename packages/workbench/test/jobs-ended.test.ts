import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { parseConfig } from '@tade/core'
import { readExit } from '@tade/harnesses-durable/calls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { Jobs, type JobsHost } from '../src/jobs.ts'

// A background command's end, read in the order the runner reads it, with no
// race left to chance: each test holds one read at the moment that used to
// lose, paced by what is on disk, and the rest is the real keeper and journal.
//
// 1. A look read `out`, then `exit.json`. A command that printed and ended
//    between the two was written finished with the line before — for good,
//    since nothing reads an ended job's `out` again. CI saw `''` for "two".
// 2. The end was written, and its agent told only after `out` was read again:
//    whoever saw the job ended between the two — a test whose own `beat` came
//    back at once because the timer's was still in that read — found its
//    agent untold.

vi.mock('@tade/harnesses-durable/calls', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tade/harnesses-durable/calls')>()
  return { ...actual, readExit: vi.fn(actual.readExit) }
})
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, open: vi.fn(actual.open) }
})

const WAIT_MS = 20_000
const TASK = 'app/film'

let jobs: Jobs | null = null
let log: EventLog | null = null
let release: () => void = () => {}
afterEach(async () => {
  release()
  release = () => {}
  const real = await vi.importActual<typeof import('@tade/harnesses-durable/calls')>(
    '@tade/harnesses-durable/calls',
  )
  vi.mocked(readExit).mockImplementation(real.readExit)
  const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  vi.mocked(open).mockImplementation(fs.open)
  await jobs?.close()
  await log?.close()
  jobs = null
  log = null
})

async function opened(over: Partial<JobsHost> = {}) {
  const home = tmp('tade-jobs-ended-')
  log = await EventLog.open({ path: join(home, 'events.jsonl') })
  const told: string[] = []
  const parsed = parseConfig('')
  if (!parsed.ok) throw new Error('config')
  const host: JobsHost = {
    home,
    log,
    config: parsed.config,
    startHelper: async () => 'here/k7f2',
    stopHelper: async () => {},
    helperWords: async () => null,
    helperRunning: () => true,
    tell: (text) => told.push(text),
    warn: (text) => told.push(`warn: ${text}`),
    ...over,
  }
  jobs = new Jobs(host)
  await jobs.open()
  return { home, told, jobs }
}

async function until(what: () => boolean, label: string): Promise<void> {
  const by = Date.now() + WAIT_MS
  while (!what()) {
    if (Date.now() > by) throw new Error(`no ${label} within ${WAIT_MS} ms`)
    await jobs?.beat()
    await new Promise((go) => setTimeout(go, 20))
  }
}

describe('a background command that ends', () => {
  it('keeps the last line it printed before its end, though it printed it after the look read its output', async () => {
    const { home, jobs } = await opened()
    const real = await vi.importActual<typeof import('@tade/harnesses-durable/calls')>(
      '@tade/harnesses-durable/calls',
    )
    // The first time its end is asked, the look has read `out` already: only then is the command
    // let go, and its end asked once it has printed its last line and ended.
    let held = true
    vi.mocked(readExit).mockImplementation(async (folder) => {
      if (held && existsSync(join(folder, 'out'))) {
        held = false
        writeFileSync(join(home, 'go'), '')
        const by = Date.now() + WAIT_MS
        while (!existsSync(join(folder, 'exit.json')) && Date.now() < by)
          await new Promise((go) => setTimeout(go, 20))
      }
      return real.readExit(folder)
    })
    const job = await jobs.start({
      kind: 'command',
      what: 'Count to two',
      command:
        'echo one; until [ -e go ]; do sleep 0.05; done; echo "two sk-abcdefghijklmnopqrstuvwx"',
      cwd: home,
      by: 'orchestrator',
    })
    await until(() => jobs.running().length === 0, 'end')
    expect(held).toBe(false)
    expect(readFileSync(join(home, 'runs', 'jobs', job.id, 'out'), 'utf8')).toContain('two')
    const [shown] = jobs.shown(Date.now())
    expect(shown).toMatchObject({ id: job.id, outcome: 'ok' })
    expect(shown?.last).toMatch(/^two /)
    expect(shown?.last).not.toContain('sk-abcdefghijklmnopqrstuvwx')
  })

  it('has told its agent by the time anybody can see it ended', async () => {
    const mine: string[] = []
    const { home, jobs, told } = await opened({
      tellTask: (task, text) => mine.push(`${task}: ${text}`),
    })
    const fs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    // Once its end is in the journal, reading its output never finishes: whatever is told after
    // that read is never told at all.
    let out = ''
    let endSeen = false
    const waiting: (() => void)[] = []
    release = () => {
      for (const go of waiting.splice(0)) go()
    }
    vi.mocked(open).mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      if (endSeen && String(args[0]) === out) await new Promise<void>((go) => waiting.push(go))
      return fs.open(...args)
    })
    jobs.onChange(() => {
      if (out !== '' && jobs.all().some((one) => one.task === TASK && one.ended !== null))
        endSeen = true
    })
    const job = await jobs.start({
      kind: 'command',
      what: 'Rendering',
      command: 'echo "Drawing the film, 40%"; echo done',
      cwd: home,
      by: TASK,
      task: TASK,
    })
    out = join(home, 'runs', 'jobs', job.id, 'out')
    // Beats started as the jobs' own timer starts them, never awaited: the test asks between them.
    const by = Date.now() + WAIT_MS
    while (jobs.ofTask(TASK) !== undefined) {
      if (Date.now() > by) throw new Error(`no end within ${WAIT_MS} ms`)
      void jobs.beat()
      await new Promise((go) => setTimeout(go, 20))
    }
    expect(endSeen).toBe(true)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toContain('exit 0')
    expect(mine[0]).toContain('Drawing the film, 40%')
    expect(told).toEqual([])
    expect(jobs.lastOf(job.id)).toBe('done')
  })
})
