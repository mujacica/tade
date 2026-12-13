import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PlannedAgent } from '@tade/core'
import { socketPath } from '@tade/server/home'
import { listen } from '@tade/server/socket'
import { lockHome, readTaskFile, Workbench } from '@tade/workbench'
import { readJournal } from '@tade/workbench/events'
import { beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { changeAsYou, parkAsYou } from '../src/change-queued.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// `tade queue`, spawned for real: it opens the workbench, writes the choice
// through `changeQueued` — the operation the window and the orchestrator's
// tool call — and closes it. The work is planned in-process first and the
// workbench closed again, because the child has to be able to take the home.

interface Result {
  code: number | null
  stdout: string
  stderr: string
}

const agent = (name: string, over: Partial<PlannedAgent> = {}): PlannedAgent => ({
  name,
  said: `do ${name}`,
  prompt: `please do ${name}`,
  after: [],
  touches: [],
  ...over,
})

describe('tade queue', () => {
  let home: string
  let env: Record<string, string>

  const tade = (...args: string[]): Promise<Result> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, ...args], { env: { ...process.env, ...env } })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (d: string) => {
        stdout += d
      })
      child.stderr.on('data', (d: string) => {
        stderr += d
      })
      child.on('exit', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
    })

  const changes = async () =>
    (await readJournal(home, { types: ['queue_changed'] })).map((event) => ({
      task: event.task,
      ...event.detail,
    }))

  beforeEach(async () => {
    const repo = mkrepo()
    home = tmp('tade-cli-queue-')
    writeFileSync(
      join(home, 'config.yaml'),
      `agents:\n  workspace: worktree\nprojects:\n  app:\n    root: ${repo.root}\n`,
    )
    env = { TADE_HOME: home, TADE_NO_GH: '1', HOME: home }
    const client = await Workbench.open({ home, sessionsRoot: tmp('tade-sessions-') })
    try {
      await client.planTasks({
        project: 'app',
        said: 'charge once, then give refunds back',
        agents: [
          agent('charge-once'),
          agent('refund-back', { after: [{ agent: 'charge-once', why: 'same file' }] }),
        ],
      })
    } finally {
      await client.close()
    }
  }, 60_000)

  it('lets held work wait again, written down as yours', async () => {
    const r = await tade('queue', 'wait', 'app/refund-back')
    expect(r.stderr).toBe('')
    expect(r.code).toBe(0)
    expect(r.stdout).toBe(
      'app/refund-back waits again, past what held it. A window acts on it the next time it looks at the tasks.',
    )
    expect(await changes()).toEqual([
      { task: 'app/refund-back', change: 'wait', by: 'you', door: 'cli' },
    ])
  })

  it('starts, pauses, resumes and orders through the same operation the window uses', async () => {
    expect((await tade('queue', 'start', 'app/refund-back')).code).toBe(0)
    expect((await tade('queue', 'pause', 'app/charge-once')).code).toBe(0)
    expect((await tade('queue', 'resume', '--project', 'app')).code).toBe(0)
    const ordered = await tade('queue', 'order', 'app/refund-back', 'app/charge-once')
    expect(ordered.stdout).toContain('app/refund-back and app/charge-once, in that order')
    expect(await changes()).toEqual([
      // Yours, so it goes past the project's max_parallel — and from here, so
      // what is told when it starts says the CLI started it.
      { task: 'app/refund-back', change: 'start', by: 'you', door: 'cli', past: true },
      { task: 'app/charge-once', change: 'pause', by: 'you', door: 'cli' },
      // A whole project's queue, which is what pausing everything is read from.
      { task: null, change: 'resume', by: 'you', door: 'cli', all: true, project: 'app' },
      {
        task: null,
        change: 'order',
        by: 'you',
        order: ['app/refund-back', 'app/charge-once'],
      },
    ])
  })

  it('writes what queued work waits on and what it is told, checked as the window checks it', async () => {
    const after = await tade('queue', 'after', 'app/charge-once', 'refund-back', '--why', 'x')
    // A loop through what already waits on it is refused, and nothing is written.
    expect(after.code).toBe(1)
    expect(after.stderr).toBe(
      'app/charge-once cannot wait on app/refund-back: app/refund-back already waits on app/charge-once, so neither could start',
    )
    const replaced = await tade('queue', 'after', 'app/refund-back', '--replace')
    expect(replaced.stderr).toBe('')
    expect(replaced.stdout).toBe(
      'app/refund-back waits on nothing. A window acts on it the next time it looks at the tasks.',
    )
    const told = await tade('queue', 'retell', 'app/refund-back', '--prompt', 'only refunds')
    expect(told.stdout).toBe(
      'app/refund-back is told something else when it starts. A window acts on it the next time it looks at the tasks.',
    )
    expect(await changes()).toEqual([
      {
        task: 'app/refund-back',
        change: 'after',
        by: 'you',
        after: [],
        replace: true,
        was: ['app/charge-once'],
      },
      { task: 'app/refund-back', change: 'retell', by: 'you', retold: ['prompt'] },
    ])
  })

  it('refuses a name that is not queued work, and writes nothing', async () => {
    const r = await tade('queue', 'wait', 'app/perf-draw-gate-subjects')
    expect(r.code).toBe(1)
    expect(r.stderr).toBe('there is no queued work called app/perf-draw-gate-subjects')
    expect(await changes()).toEqual([])
  })

  it('wants one piece of work or a whole project, and says so', async () => {
    const neither = await tade('queue', 'pause')
    expect(neither.code).toBe(2)
    expect(neither.stderr).toContain('name one')
    const both = await tade('queue', 'resume', 'app/charge-once', '--project', 'app')
    expect(both.code).toBe(2)
    expect(await changes()).toEqual([])
  })

  it('says where to change it while a window holds the home', async () => {
    const held = await lockHome(home)
    try {
      const r = await tade('queue', 'wait', 'app/refund-back')
      expect(r.code).toBe(1)
      expect(r.stderr).toContain('in its queue, or by asking the orchestrator (tade_queue_change)')
    } finally {
      await held.release()
    }
    expect(await changes()).toEqual([])
  })

  it('asks a Tade Server holding the home over its socket, and its Tade writes it as yours', async () => {
    // What `tade server run` does with the home, in-process: its owner's Tade
    // holds it, and answers the socket's `queue` through the same checks.
    const held = await Workbench.open({ home, sessionsRoot: tmp('tade-sessions-') })
    const path = socketPath(home)
    mkdirSync(dirname(path), { recursive: true })
    const nothing = async () => ({})
    const socket = await listen(path, {
      hello: nothing,
      append: nothing,
      take: nothing,
      enrol: nothing,
      queue: async (ask) => ({ start: await changeAsYou(held, ask) }),
    })
    try {
      const replaced = await tade('queue', 'after', 'app/refund-back', '--replace')
      expect(replaced.stderr).toBe('')
      expect(replaced.code).toBe(0)
      expect(replaced.stdout).toBe(
        'app/refund-back waits on nothing. Your Tade on the server acts on it the next time it looks at the tasks.',
      )
      const waited = await tade('queue', 'wait', 'app/charge-once')
      expect(waited.code).toBe(0)
      // Its checks are the ones made here: a loop, and work that is not queued.
      const loop = await tade('queue', 'after', 'app/charge-once', 'refund-back')
      expect(loop.code).toBe(0)
      const back = await tade('queue', 'after', 'app/refund-back', 'charge-once')
      expect(back.code).toBe(1)
      expect(back.stderr).toContain('so neither could start')
      const gone = await tade('queue', 'start', 'app/perf-draw-gate-subjects')
      expect(gone.code).toBe(1)
      expect(gone.stderr).toBe('there is no queued work called app/perf-draw-gate-subjects')
    } finally {
      await new Promise((resolve) => socket.close(resolve))
      await held.close()
    }
    expect(await changes()).toEqual([
      {
        task: 'app/refund-back',
        change: 'after',
        by: 'you',
        after: [],
        replace: true,
        was: ['app/charge-once'],
      },
      { task: 'app/charge-once', change: 'wait', by: 'you', door: 'cli' },
      {
        task: 'app/charge-once',
        change: 'after',
        by: 'you',
        after: [{ task: 'app/refund-back', why: '' }],
      },
    ])
  })
  // Parking is any task's, not only queued work's: a task started once and then
  // parked is the one no `tade queue` change reaches, so this is how it is
  // picked back up from the shell.
  const parks = async () =>
    (await readJournal(home, { types: ['state_change'] })).map((event) => ({
      task: event.task,
      ...event.detail,
    }))
  const isParked = async (task: string) => (await readTaskFile(home, task))?.parked === true

  it('parks a task and picks it back up as yours, started or not', async () => {
    // Started once: `tade queue` refuses it as not queued any more.
    const client = await Workbench.open({ home, sessionsRoot: tmp('tade-sessions-') })
    try {
      await client.log.append({ type: 'run_started', task: 'app/charge-once', detail: {} })
    } finally {
      await client.close()
    }
    const refused = await tade('queue', 'start', 'app/charge-once')
    expect(refused.stderr).toBe('app/charge-once has started, so it is not queued any more')
    const parked = await tade('task', 'park', 'app/charge-once')
    expect(parked.stderr).toBe('')
    expect(parked.stdout).toBe('app/charge-once is parked.')
    expect(await isParked('app/charge-once')).toBe(true)
    expect((await tade('task', 'park', 'app/charge-once')).stdout).toBe(
      'app/charge-once was parked already.',
    )
    const back = await tade('task', 'unpark', 'app/charge-once')
    expect(back.code).toBe(0)
    expect(back.stdout).toBe('app/charge-once is picked back up.')
    expect(await isParked('app/charge-once')).toBe(false)
    const gone = await tade('task', 'unpark', 'app/nope')
    expect(gone.code).toBe(1)
    expect(gone.stderr).toBe('there is no task called app/nope')
    expect(await parks()).toEqual([
      { task: 'app/charge-once', state: 'parked', by: 'you' },
      { task: 'app/charge-once', state: 'parked', by: 'you' },
      { task: 'app/charge-once', state: 'resumed', by: 'you' },
    ])
  })

  it('says where to park while a window holds the home, and asks a server over its socket', async () => {
    const window = await lockHome(home)
    try {
      const r = await tade('task', 'unpark', 'app/refund-back')
      expect(r.code).toBe(1)
      expect(r.stderr).toContain('by asking the orchestrator (tade_resume)')
    } finally {
      await window.release()
    }
    const held = await Workbench.open({ home, sessionsRoot: tmp('tade-sessions-') })
    const path = socketPath(home)
    mkdirSync(dirname(path), { recursive: true })
    const nothing = async () => ({})
    const socket = await listen(path, {
      hello: nothing,
      append: nothing,
      take: nothing,
      enrol: nothing,
      park: (ask) => parkAsYou(held, ask),
    })
    try {
      const parked = await tade('task', 'park', 'app/refund-back')
      expect(parked.stderr).toBe('')
      expect(parked.stdout).toBe('app/refund-back is parked by your Tade on the server.')
      expect(await isParked('app/refund-back')).toBe(true)
      const back = await tade('task', 'unpark', 'app/refund-back')
      expect(back.stdout).toBe('app/refund-back is picked back up by your Tade on the server.')
      const gone = await tade('task', 'park', 'app/nope')
      expect(gone.code).toBe(1)
      expect(gone.stderr).toBe('there is no task called app/nope')
    } finally {
      await new Promise((resolve) => socket.close(resolve))
      await held.close()
    }
    expect(await isParked('app/refund-back')).toBe(false)
    expect(await parks()).toEqual([
      { task: 'app/refund-back', state: 'parked', by: 'you' },
      { task: 'app/refund-back', state: 'resumed', by: 'you' },
    ])
  })
})
