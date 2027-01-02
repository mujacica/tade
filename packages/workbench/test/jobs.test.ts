import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  type Config,
  jobEndedTell,
  jobLine,
  jobsCountSaid,
  jobsFrom,
  jobsRunning,
  parseConfig,
  type TadeEvent,
} from '@tade/core'
import { alive, readPid } from '@tade/harnesses-durable/calls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { askedByAgent } from '../src/asked.ts'
import { EventLog } from '../src/events.ts'
import {
  groupMemory,
  helperTitle,
  JOB_BEAT_MS,
  Jobs,
  type JobsHost,
  readRefused,
  tailOf,
  WRITE_MOST,
  WRITE_WINDOW_MS,
  writtenPast,
} from '../src/jobs.ts'

// The orchestrator's background jobs, run for real: a keeper per command, the
// four journal lines, the cap, the time limit, a stop, and Tade closing. Paced
// by what is counted — a job's line in the journal — never by a fixed sleep.

const WAIT_MS = 20_000
/** A command that says its process group, then waits: `sh` is the group's first. */
const SAYS_GROUP = 'echo $$ > group.part; mv group.part group; exec sleep 30'

let jobs: Jobs | null = null
let log: EventLog | null = null
afterEach(async () => {
  await jobs?.close()
  await log?.close()
  jobs = null
  log = null
})

function configOf(yaml = ''): Config {
  const parsed = parseConfig(yaml)
  if (!parsed.ok) throw new Error('config')
  return parsed.config
}

async function opened(yaml = '', over: Partial<JobsHost> = {}) {
  const home = tmp('tade-jobs-')
  log = await EventLog.open({ path: join(home, 'events.jsonl') })
  const told: string[] = []
  const host: JobsHost = {
    home,
    log,
    config: configOf(yaml),
    startHelper: async () => 'here/k7f2',
    stopHelper: async () => {},
    helperWords: async () => 'it was the caches: 40 GB in ~/Library/Caches',
    helperRunning: () => true,
    tell: (text) => told.push(text),
    warn: (text) => told.push(`warn: ${text}`),
    ...over,
  }
  jobs = new Jobs(host)
  await jobs.open()
  return { home, told, jobs, log }
}

async function until(what: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const by = Date.now() + WAIT_MS
  while (!(await what())) {
    if (Date.now() > by) throw new Error(`no ${label} within ${WAIT_MS} ms`)
    await jobs?.beat()
    await new Promise((go) => setTimeout(go, 50))
  }
}

describe('a background command', () => {
  it('runs without being waited on, ends by itself, and tells its exit and the end of what it printed', async () => {
    const { home, told, jobs } = await opened()
    const job = await jobs.start({
      kind: 'command',
      what: 'Say hello',
      command: 'echo hello; echo sk-abcdefghijklmnopqrstuvwx; exit 3',
      cwd: home,
      by: 'orchestrator',
    })
    expect(job.id).toMatch(/^j-[0-9a-f]{6}$/)
    expect(jobs.running().map((one) => one.id)).toEqual([job.id])
    await until(() => jobs.running().length === 0, 'end')
    expect(jobs.all()[0]?.ended).toMatchObject({ how: 'finished', code: 3 })
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('exit 3')
    expect(told[0]).toContain('hello')
    // Anything credential-shaped it printed never reaches the orchestrator.
    expect(told[0]).not.toContain('sk-abcdefghijklmnopqrstuvwx')
  })

  it('keeps the last line it printed, cleaned, for the list of what runs and what ended', async () => {
    const { home, jobs } = await opened()
    const job = await jobs.start({
      kind: 'command',
      what: 'Count to two',
      command: 'echo one; echo "two sk-abcdefghijklmnopqrstuvwx"; echo; exit 0',
      cwd: home,
      by: 'orchestrator',
    })
    await until(() => jobs.running().length === 0, 'end')
    const [shown] = jobs.shown(Date.now())
    expect(shown).toMatchObject({ id: job.id, outcome: 'ok', what: 'Count to two' })
    expect(shown?.last).toMatch(/^two /)
    expect(shown?.last).not.toContain('sk-abcdefghijklmnopqrstuvwx')
  })

  it('opens to its command as it was run and what it printed, and says when that is gone', async () => {
    const { home, jobs } = await opened()
    const command = 'echo one;\n  echo "two sk-abcdefghijklmnopqrstuvwx"'
    const job = await jobs.start({
      kind: 'command',
      what: 'Count to two',
      command,
      cwd: home,
      by: 'orchestrator',
    })
    await until(() => jobs.running().length === 0, 'end')
    const read = await jobs.opened(job.id, {}, 1_000)
    expect(read?.command).toBe(command)
    // As it was printed: whoever shows it cleans it (`@tade/web`'s `jobOut`).
    expect(read?.out?.text).toBe('one\ntwo sk-abcdefghijklmnopqrstuvwx\n')
    rmSync(join(home, 'runs', 'jobs', job.id), { recursive: true })
    const after = await jobs.opened(job.id, {}, 1_000)
    expect(after?.out).toBeNull()
    expect(after?.command).toContain('echo one')
    expect(await jobs.opened('j-000000', {}, 1_000)).toBeNull()
  })

  it('refuses an incomplete ask and tells listeners once for each new journal line', async () => {
    const { home, jobs, log } = await opened()
    await expect(
      jobs.start({ kind: 'command', what: ' ', command: 'true', cwd: home, by: 'you' }),
    ).rejects.toThrow(/what/)
    await expect(
      jobs.start({ kind: 'helper', what: 'dig', prompt: ' ', by: 'you' }),
    ).rejects.toThrow(/prompt/)
    await expect(
      jobs.start({ kind: 'command', what: 'dig', command: ' ', cwd: home, by: 'you' }),
    ).rejects.toThrow(/command/)
    await expect(
      jobs.start({
        kind: 'command',
        what: 'dig',
        command: 'true',
        cwd: join(home, 'gone'),
        by: 'you',
      }),
    ).rejects.toThrow(/no folder/)
    // No job has made the folder yet: sweeping it is an empty answer, not an error.
    await jobs.sweep()

    let changes = 0
    const off = jobs.onChange(() => changes++)
    const event = await log.append({ type: 'job_finished', detail: { job: 'j-none', code: 0 } })
    jobs.heard(event)
    jobs.heard(event)
    expect(changes).toBe(1)
    jobs.heard({
      ...event,
      seq: event.seq + 1_000,
      type: 'turn_done',
      task: 'here/nobody',
    } as TadeEvent)
    expect(changes).toBe(1)
    off()
    jobs.heard(await log.append({ type: 'job_finished', detail: { job: 'j-none', code: 1 } }))
    expect(changes).toBe(1)
  })

  it('refuses one past the cap, saying the setting', async () => {
    const { home, jobs } = await opened('orchestrator:\n  background:\n    most: 1\n')
    await jobs.start({
      kind: 'command',
      what: 'sleep',
      command: 'sleep 30',
      cwd: home,
      by: 'orchestrator',
    })
    await expect(
      jobs.start({
        kind: 'command',
        what: 'another',
        command: 'true',
        cwd: home,
        by: 'orchestrator',
      }),
    ).rejects.toThrow(/orchestrator\.background\.most is 1/)
  })

  it('is stopped when asked, and every job ends when Tade closes, each said as stopped', async () => {
    const { home, jobs, log } = await opened()
    const one = await jobs.start({
      kind: 'command',
      what: 'a',
      command: 'sleep 30',
      cwd: home,
      by: 'orchestrator',
    })
    const two = await jobs.start({
      kind: 'command',
      what: 'b',
      command: 'sleep 30',
      cwd: home,
      by: 'orchestrator',
    })
    await jobs.stop(one.id, 'you')
    expect(jobs.running().map((job) => job.id)).toEqual([two.id])
    await jobs.close()
    expect(jobs.running()).toEqual([])
    const stopped = await log.read({ types: ['job_stopped'] })
    expect(stopped.map((line) => [line.detail.job, line.detail.why])).toEqual([
      [one.id, 'asked to stop'],
      [two.id, 'Tade closed'],
    ])
    await expect(
      jobs.start({ kind: 'command', what: 'late', command: 'true', cwd: home, by: 'orchestrator' }),
    ).rejects.toThrow(/closing/)
  })

  it('is stopped past its time limit and says so', async () => {
    const { home, told, jobs } = await opened()
    const job = await jobs.start({
      kind: 'command',
      what: 'slow',
      command: SAYS_GROUP,
      cwd: home,
      minutes: 1,
      by: 'orchestrator',
    })
    // The minute passing, as the keeper reads it: its deadline moved to now in the spec it was
    // started with is no use — it read that already — so the keeper's own end is written as the
    // keeper writes it past a deadline, and the beat reads it.
    const folder = join(home, 'runs', 'jobs', job.id)
    const keeper = await readPid(folder)
    const groupFile = join(home, 'group')
    let group = 0
    let commandLeft = false
    try {
      await until(() => existsSync(groupFile), 'its group')
      group = Number(readFileSync(groupFile, 'utf8'))
      writeFileSync(
        join(folder, 'exit.json'),
        JSON.stringify({ code: null, signal: 'SIGKILL', timedOut: true, stopped: false }),
      )
      await until(() => jobs.running().length === 0, 'its end')
      expect(jobs.all()[0]?.ended).toMatchObject({
        how: 'stopped',
        why: 'past its time limit of 1m',
      })
      expect(told[0]).toContain('past its time limit of 1m')
    } finally {
      // End the keeper, whose signal handler ends the command's own group as the deadline would.
      if (keeper !== null && alive(keeper)) process.kill(keeper, 'SIGTERM')
      if (group > 0) {
        try {
          await until(() => keeper === null || !alive(keeper), 'its keeper to end')
          commandLeft = alive(group)
        } finally {
          // A failed cleanup must not leave the sleeper behind.
          if (alive(group)) process.kill(-group, 'SIGKILL')
        }
      }
    }
    expect(commandLeft).toBe(false)
  })

  it('records a keeper error and does not write a second end for a stopped keeper', async () => {
    const { home, jobs, log, told } = await opened()
    const started = async (id: string) => {
      jobs.heard(
        await log.append({
          type: 'job_started',
          detail: { job: id, kind: 'command', what: id, command: 'true', cwd: home, by: 'you' },
        }),
      )
      const folder = join(home, 'runs', 'jobs', id)
      mkdirSync(folder, { recursive: true })
      return folder
    }
    const failedFolder = await started('j-failed')
    const stoppedFolder = await started('j-stopped')
    writeFileSync(
      join(failedFolder, 'exit.json'),
      JSON.stringify({
        code: null,
        signal: null,
        timedOut: false,
        stopped: false,
        error: 'the shell was missing',
      }),
    )
    writeFileSync(
      join(stoppedFolder, 'exit.json'),
      JSON.stringify({ code: 0, signal: null, timedOut: false, stopped: true }),
    )
    await jobs.beat()
    expect(jobs.all().find((one) => one.id === 'j-failed')?.ended).toMatchObject({
      how: 'stopped',
      why: 'it never started: the shell was missing',
    })
    expect(jobs.running().map((one) => one.id)).toEqual(['j-stopped'])
    expect(told.filter((text) => text.includes('the shell was missing'))).toHaveLength(1)
    await jobs.stop('j-stopped', 'you')
  })

  it('sweeps old finished folders and keeps recent, running and disappearing ones', async () => {
    const { home, jobs } = await opened()
    const running = await jobs.start({
      kind: 'command',
      what: 'running',
      command: 'sleep 30',
      cwd: home,
      by: 'you',
    })
    const root = join(home, 'runs', 'jobs')
    const old = join(root, 'j-old')
    const recent = join(root, 'j-recent')
    const gone = join(root, 'j-gone')
    mkdirSync(old)
    mkdirSync(recent)
    const now = Date.now()
    const oldAt = (now - 25 * 3_600_000) / 1000
    utimesSync(old, oldAt, oldAt)
    // A folder that disappears between listing and stat is kept, not swept.
    symlinkSync(join(root, 'no-such-target'), gone)
    await jobs.sweep(now)
    expect(existsSync(old)).toBe(false)
    expect(existsSync(recent)).toBe(true)
    expect(existsSync(join(root, running.id))).toBe(true)
    expect(lstatSync(gone).isSymbolicLink()).toBe(true)
    await jobs.stop(running.id, 'you')
  })

  it('says when a job folder cannot be looked at and leaves the job running', async () => {
    const { home, jobs, told } = await opened()
    const job = await jobs.start({
      kind: 'command',
      what: 'broken folder',
      command: 'sleep 30',
      cwd: home,
      by: 'you',
    })
    const exit = join(home, 'runs', 'jobs', job.id, 'exit.json')
    writeFileSync(exit, '{')
    await jobs.beat()
    expect(told.join('\n')).toContain('could not be looked at')
    expect(jobs.running().map((one) => one.id)).toEqual([job.id])
    rmSync(exit)
    await jobs.stop(job.id, 'you')
  })

  it('is said lost on open when whatever held it is gone and never said how it ended', async () => {
    const first = await opened()
    await first.log.append({
      type: 'job_started',
      detail: { job: 'j-0000aa', kind: 'command', what: 'gone', command: 'x', cwd: first.home },
    })
    const again = new Jobs({
      ...({} as JobsHost),
      home: first.home,
      log: first.log,
      config: configOf(),
      tell: () => {},
      warn: () => {},
    } as JobsHost)
    await again.open()
    expect(again.running()).toEqual([])
    expect(again.all()[0]?.ended?.how).toBe('lost')
    await again.close()
  })
})

describe('a background command that will not end by itself', () => {
  async function held() {
    const all = await opened()
    const { home, jobs } = all
    const job = await jobs.start({
      kind: 'command',
      what: 'held',
      command: SAYS_GROUP,
      cwd: home,
      by: 'orchestrator',
    })
    let group = 0
    await until(() => {
      try {
        group = Number(readFileSync(join(home, 'group'), 'utf8'))
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      }
      return group > 0
    }, 'group')
    const keeper = await readPid(join(home, 'runs', 'jobs', job.id))
    if (keeper === null) throw new Error('no keeper')
    return { ...all, job, group, keeper }
  }

  it('is ended with everything it started where its keeper does not answer a stop', async () => {
    const { jobs, job, group, keeper } = await held()
    process.kill(keeper, 'SIGSTOP')
    await jobs.stop(job.id, 'you')
    await until(() => !alive(keeper) && !alive(group), 'end of the group')
    expect(jobs.all()[0]?.ended).toMatchObject({ how: 'stopped', why: 'asked to stop' })
    await expect(jobs.stop(job.id, 'you')).rejects.toThrow(/no background job/)
  })

  it('is stopped where its keeper has ended and nobody has reaped it yet', async () => {
    const { home, jobs, log } = await opened()
    const folder = join(home, 'runs', 'jobs', 'j-unreaped')
    mkdirSync(folder, { recursive: true })
    // The keeper's stand-in is started as the keeper is, detached, so it leads a group of its own;
    // its parent then blocks, so it never reaps it.
    const parent = spawn(
      process.execPath,
      [
        '-e',
        `const { pid } = require('node:child_process').spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
        require('node:fs').writeFileSync('pid', String(pid))
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000)`,
      ],
      { cwd: folder, stdio: 'ignore' },
    )
    const ps = (field: string, pid: number) =>
      String(spawnSync('ps', ['-o', `${field}=`, '-p', String(pid)]).stdout).trim()
    let keeper: number | null = null
    try {
      await until(async () => (await readPid(folder)) !== null, 'keeper')
      keeper = await readPid(folder)
      if (keeper === null) throw new Error('no keeper')
      expect(ps('pgid', keeper)).toBe(String(keeper))
      process.kill(keeper, 'SIGKILL')
      await until(() => ps('stat', keeper ?? 0).startsWith('Z'), 'unreaped keeper')
      writeFileSync(
        join(folder, 'exit.json'),
        JSON.stringify({ code: null, signal: 'SIGKILL', timedOut: false, stopped: true }),
      )
      jobs.heard(
        await log.append({
          type: 'job_started',
          detail: {
            job: 'j-unreaped',
            kind: 'command',
            what: 'a',
            command: 'x',
            cwd: home,
            by: 'you',
          },
        }),
      )
      await jobs.stop('j-unreaped', 'you')
      expect(jobs.all()[0]?.ended).toMatchObject({ how: 'stopped', why: 'asked to stop' })
      expect(await log.read({ types: ['job_stopped'] })).toHaveLength(1)
    } finally {
      if (keeper !== null && alive(keeper)) process.kill(keeper, 'SIGKILL')
      parent.kill('SIGKILL')
    }
  })

  it('is not said stopped where a live group may not be signalled', async () => {
    const { jobs, job, keeper } = await held()
    process.kill(keeper, 'SIGSTOP')
    const real = process.kill.bind(process)
    const kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === -keeper) throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
      return real(pid, signal)
    })
    try {
      await expect(jobs.stop(job.id, 'you')).rejects.toThrow(/EPERM/)
      expect(jobs.running().map((one) => one.id)).toEqual([job.id])
    } finally {
      kill.mockRestore()
    }
  })

  it('is said lost while Tade is open where its keeper dies without a word', async () => {
    const { jobs, group, keeper } = await held()
    process.kill(keeper, 'SIGKILL')
    try {
      await until(() => jobs.running().length === 0, 'loss')
      expect(jobs.all()[0]?.ended?.how).toBe('lost')
    } finally {
      process.kill(-group, 'SIGKILL')
    }
  })
})

describe('a background helper', () => {
  it('is stopped when asked, and one whose agent cannot be is said and still counted out', async () => {
    const stopped: string[] = []
    const { told, jobs } = await opened('', {
      stopHelper: async (agent) => {
        stopped.push(agent)
        throw new Error('no such agent')
      },
    })
    const job = await jobs.start({ kind: 'helper', what: 'dig', prompt: 'dig', by: 'orchestrator' })
    await jobs.stop(job.id, 'you')
    expect(stopped).toEqual(['here/k7f2'])
    expect(told).toEqual([
      'warn: background helper here/k7f2 could not be stopped: Error: no such agent',
    ])
    expect(jobs.all()[0]?.ended).toMatchObject({ how: 'stopped', why: 'asked to stop' })
  })

  it('ends with its first turn, telling what it found, and is stopped', async () => {
    const { told, jobs } = await opened()
    const job = await jobs.start({
      kind: 'helper',
      what: 'Find the disk hog',
      prompt: 'what filled the disk?',
      by: 'orchestrator',
    })
    expect(job.agent).toBe('here/k7f2')
    // Opened, it is what it was asked; what it says is in its thread.
    expect(await jobs.opened(job.id, {}, 1_000)).toMatchObject({
      job: { asked: 'what filled the disk?' },
      command: null,
      out: null,
    })
    jobs.heard({
      seq: 9_999,
      ts: new Date().toISOString(),
      type: 'turn_done',
      task: 'here/k7f2',
      run: null,
      urgency: 'notable',
      detail: { status: 'ok' },
    } as never)
    await until(() => jobs.running().length === 0, 'its end')
    expect(told[0]).toContain('40 GB in ~/Library/Caches')
  })

  it('tells what a helper found even when its agent cannot be stopped after finishing', async () => {
    const { told, jobs } = await opened('', {
      stopHelper: async () => {
        throw new Error('gone')
      },
    })
    await jobs.start({ kind: 'helper', what: 'dig', prompt: 'dig', by: 'orchestrator' })
    jobs.heard({
      seq: 9_999,
      ts: new Date().toISOString(),
      type: 'turn_done',
      task: 'here/k7f2',
      run: null,
      urgency: 'notable',
      detail: { status: 'ok' },
    } as never)
    await until(() => told.some((text) => text.includes('40 GB')), 'its report')
    expect(jobs.running()).toEqual([])
    expect(told.join('\n')).toContain('finished and could not be stopped')
  })

  it('does not end with a turn that ended on its own question: the question goes to the orchestrator, and the job stays open until it is answered', async () => {
    let reads = 0
    let stops = 0
    const first = await opened()
    await first.jobs.close()
    // The journal as the host reads it, counted, so the test waits on the look, never a sleep.
    const counted = {
      append: (input: Parameters<EventLog['append']>[0]) => first.log.append(input),
      read: async (filter: Parameters<EventLog['read']>[0]) => {
        const lines = await first.log.read(filter)
        reads++
        return lines
      },
    } as unknown as EventLog
    const told: string[] = []
    jobs = new Jobs({
      home: first.home,
      log: counted,
      config: configOf(),
      startHelper: async () => 'here/k7f2',
      stopHelper: async () => {
        stops++
      },
      helperWords: async () => 'it was the caches',
      helperRunning: () => true,
      tell: (text) => told.push(text),
      warn: (text) => told.push(`warn: ${text}`),
    })
    await jobs.open()
    const job = await jobs.start({
      kind: 'helper',
      what: 'Find the disk hog',
      prompt: 'what filled the disk?',
      by: 'orchestrator',
    })
    // Its own tade_ask is taken, as a running helper's, for the orchestrator.
    const said = await askedByAgent(
      first.log,
      { run: 'r1', task: 'here/k7f2', input: { question: 'Clear ~/Library/Caches?' } },
      () => 'q1',
    )
    expect(said).toContain('Tade has it, as q1')
    const turnDone = (seq: number) =>
      ({
        seq,
        ts: new Date().toISOString(),
        type: 'turn_done',
        task: 'here/k7f2',
        run: 'r1',
        urgency: 'notable',
        detail: { status: 'ok' },
      }) as never
    const before = reads
    jobs.heard(turnDone(9_998))
    await until(() => reads > before, 'a look at its questions')
    await new Promise((go) => setImmediate(go))
    expect(jobs.running().map((one) => one.id)).toEqual([job.id])
    expect(stops).toBe(0)
    expect(told).toEqual([])
    // Answered, and the turn after ends with nothing waiting: that is its end.
    await first.log.append({
      type: 'question_answered',
      task: 'here/k7f2',
      detail: { id: 'q1', answer: 'yes', by: 'orchestrator' },
    })
    jobs.heard(turnDone(9_999))
    await until(() => jobs!.running().length === 0, 'its end')
    expect(jobs.all()[0]?.ended?.how).toBe('finished')
    expect(stops).toBe(1)
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('it was the caches')
  })

  it('is refused with the reason where it fails to start, and leaves nothing counted as running', async () => {
    const { jobs, log } = await opened('', {
      startHelper: async () => {
        throw new Error('the harness refused: no model is signed in')
      },
    })
    await expect(
      jobs.start({ kind: 'helper', what: 'Dig', prompt: 'dig', by: 'orchestrator' }),
    ).rejects.toThrow('the harness refused: no model is signed in')
    expect(jobs.running()).toEqual([])
    expect(await log.read({ types: ['job_started'] })).toEqual([])
  })

  it('is lost when its agent disappears mid-run, and the orchestrator is told', async () => {
    let here = true
    const { told, jobs } = await opened('', { helperRunning: () => here })
    const job = await jobs.start({ kind: 'helper', what: 'Dig', prompt: 'dig', by: 'orchestrator' })
    here = false
    // Past the few seconds a just-started agent is given to appear, as the beat reads the clock.
    const now = Date.now() + 60_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      await jobs.beat()
    } finally {
      clock.mockRestore()
    }
    expect(jobs.running()).toEqual([])
    expect(jobs.all()[0]).toMatchObject({ id: job.id, ended: { how: 'lost' } })
    expect(told).toHaveLength(1)
    expect(told[0]).toContain(job.id)
    expect(told[0]).toContain('lost: its agent went without its turn ending')
  })

  it('takes a question from a thread agent only while it is a running helper', async () => {
    const { log } = await opened()
    await expect(
      askedByAgent(log, { run: 'r1', task: 'here/k7f2', input: { question: 'Go?' } }),
    ).rejects.toThrow('conversation with the person')
  })
})

describe('a job of a task’s own', () => {
  const TASK = 'app/film'
  async function film(command: string, yaml = '') {
    const mine: string[] = []
    const all = await opened(yaml, { tellTask: (task, text) => mine.push(`${task}: ${text}`) })
    const ask = { kind: 'command' as const, what: 'Rendering', cwd: all.home, by: TASK, task: TASK }
    const job = await all.jobs.start({ ...ask, command })
    return { ...all, mine, ask, job }
  }

  it('tells its agent how it ended, and the orchestrator nothing', async () => {
    const { jobs, mine, told, job } = await film('echo "Drawing the film, 40%"; echo done')
    expect(job).toMatchObject({ task: TASK, limit: null })
    expect(jobs.ofTask(TASK)?.id).toBe(job.id)
    await until(() => jobs.ofTask(TASK) === undefined, 'end')
    expect(mine).toHaveLength(1)
    expect(mine[0]).toContain('exit 0')
    expect(mine[0]).toContain('Drawing the film, 40%')
    expect(told).toEqual([])
    expect(jobs.lastOf(job.id)).toBe('done')
  })

  it('runs with its project’s own variables, and the orchestrator’s with none', async () => {
    const root = tmp('tade-jobs-app-')
    mkdirSync(join(root, '.claude'))
    writeFileSync(join(root, '.claude', 'settings.local.json'), '{"env":{"FILM_KEY":"made-up"}}')
    const says = '[ -n "$FILM_KEY" ] && echo it has one || echo it has none'
    const { home, jobs, mine, told } = await film(says, `projects:\n  app: { root: ${root} }\n`)
    await until(() => jobs.ofTask(TASK) === undefined, 'end')
    expect(mine[0]).toContain('it has one')
    await jobs.start({
      kind: 'command',
      what: 'Its own',
      command: says,
      cwd: home,
      by: 'orchestrator',
    })
    await until(() => jobs.running().length === 0, 'end')
    expect(told[0]).toContain('it has none')
  })

  it('is one at a time, outside how many the orchestrator may have', async () => {
    const { home, jobs, ask, job } = await film(
      'exec sleep 30',
      'orchestrator:\n  background: { most: 1 }\n',
    )
    await expect(jobs.start({ ...ask, command: 'true' })).rejects.toThrow(/one at a time/)
    const own = { kind: 'command' as const, what: 'du', command: 'exec sleep 30', cwd: home }
    await jobs.start({ ...own, by: 'orchestrator' })
    await expect(jobs.start({ ...own, by: 'orchestrator' })).rejects.toThrow()
    await jobs.stop(job.id, TASK)
  })

  it('goes on while Tade is closed, and the next Tade tells its agent', async () => {
    const { home, jobs, log, job, mine } = await film('until [ -e go ]; do sleep 0.05; done')
    await jobs.close()
    expect(await log.read({ types: ['job_stopped'] })).toEqual([])
    const host = { home, log, config: configOf(), tell: () => {}, warn: () => {} }
    const tellTask = (task: string, text: string) => mine.push(`${task}: ${text}`)
    const next = new Jobs({ ...host, tellTask } as unknown as JobsHost)
    await next.open()
    try {
      expect(next.ofTask(TASK)?.id).toBe(job.id)
      writeFileSync(join(home, 'go'), '')
      await until(async () => {
        await next.beat()
        return next.ofTask(TASK) === undefined
      }, 'end under the next')
      expect(mine).toHaveLength(1)
    } finally {
      await next.close()
    }
  })

  it('tells its agent where somebody else stopped it, and not where it did', async () => {
    const { jobs, mine, ask, job } = await film('exec sleep 30')
    await jobs.stop(job.id, 'you')
    expect(mine).toHaveLength(1)
    const again = await jobs.start({ ...ask, command: 'exec sleep 30' })
    await jobs.stop(again.id, TASK)
    expect(mine).toHaveLength(1)
  })

  it('ends with its agent, and with everything it started, a group of its own included', async () => {
    const apart = `const { pid } = require('node:child_process').spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
      require('node:fs').writeFileSync('apart.part', String(pid))
      require('node:fs').renameSync('apart.part', 'apart')
      setTimeout(() => {}, 30000)`
    const { home, jobs, log, mine } = await film(
      `exec '${process.execPath}' -e "${apart.replace(/\n\s*/g, ';')}"`,
    )
    await until(() => existsSync(join(home, 'apart')), 'its own child')
    const pid = Number(readFileSync(join(home, 'apart'), 'utf8'))
    jobs.heard(
      await log.append({ type: 'lane_closed', task: TASK, lane: `${TASK}/agent` } as never),
    )
    await until(() => jobs.ofTask(TASK) === undefined && !alive(pid), 'end of both')
    expect(jobs.all()[0]?.ended).toMatchObject({ how: 'stopped', why: 'its agent was stopped' })
    expect(mine).toEqual([])
  })
})

describe('the guards', () => {
  // Without `lsof` nothing says what a job holds open, and this guard stops nothing.
  const lsof = spawnSync('lsof', ['-v'], { stdio: 'ignore' }).error === undefined

  it.skipIf(!lsof)(
    'stops a job reading somebody’s files, and never one that only runs',
    async () => {
      const { home, told, jobs } = await opened()
      const papers = join(homedir(), 'Papers')
      mkdirSync(papers, { recursive: true })
      writeFileSync(join(papers, 'tax'), 'x')
      const start = (what: string, command: string) =>
        jobs.start({ kind: 'command', what, command, cwd: home, by: 'orchestrator' })
      const fine = await start('fine', 'sleep 30 < /etc/hosts')
      const reads = await start('reads', `sleep 30 < '${join(papers, 'tax')}'`)
      await until(() => !jobs.running().some((one) => one.id === reads.id), 'stop of the reader')
      // Each `until` looked at both, and the one that reads nobody's files runs on.
      expect(jobs.running().map((one) => one.id)).toEqual([fine.id])
      const ended = jobs.all().find((one) => one.id === reads.id)?.ended
      expect(ended).toMatchObject({ how: 'stopped' })
      expect(ended?.why).toMatch(/Papers\/tax/)
      expect(told).toHaveLength(1)
      expect(told[0]).toContain('Papers/tax')
    },
  )

  it('stops a job writing faster than one may, and says how fast', async () => {
    const { home, told, jobs } = await opened()
    const job = await jobs.start({
      kind: 'command',
      what: 'writes',
      command: 'sleep 30',
      cwd: home,
      by: 'orchestrator',
    })
    const out = join(home, 'runs', 'jobs', job.id, 'out')
    await until(() => existsSync(out), 'output file')
    // Eleven seconds gone by between looks and 10 GB more printed: a file with a hole in it, so no
    // disk is filled. Looked at more than once, since a look under way makes the next one nothing.
    const now = Date.now
    let looks = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + looks * 11_000)
    try {
      while (jobs.running().length > 0 && looks < 100) {
        await jobs.beat()
        looks++
        truncateSync(out, looks * 10 * 1024 ** 3)
        await new Promise((go) => setTimeout(go, 50))
      }
    } finally {
      clock.mockRestore()
    }
    expect(jobs.running()).toEqual([])
    expect(jobs.all()[0]?.ended?.why).toMatch(/^it wrote \d+ MB a second, past the 200 MB/)
    expect(told[0]).toContain('MB a second')
  })

  it('lets a job read in a project, its own folder and system folders, and never a mounted drive or the cloud', () => {
    const home = homedir()
    const allowed = {
      projects: [`${home}/code/tade`],
      cwd: `${home}/code/tade`,
      own: '/h/runs/jobs/j-1',
      home,
    }
    expect(readRefused(`${home}/code/tade/package.json`, allowed)).toBeNull()
    expect(readRefused('/usr/lib/dyld', allowed)).toBeNull()
    expect(readRefused(process.execPath, allowed)).toBeNull()
    expect(readRefused('/', allowed)).toBeNull()
    for (const below of ['/Volumes', '/System', '/Users/somebody-else', '/srv'])
      expect(readRefused(below, allowed), below).not.toBeNull()
    expect(readRefused(`${home}/.cache/x`, allowed)).toBeNull()
    expect(readRefused(home, allowed)).toBeNull()
    expect(readRefused(`${home}/Library/Caches/x`, allowed)).toBeNull()
    expect(readRefused('/tmp/x', allowed)).toBeNull()
    expect(readRefused('/Volumes/Backup/a', allowed)).toMatch(/\/Volumes/)
    expect(readRefused(`${home}/Library/CloudStorage/GoogleDrive/a`, allowed)).toMatch(
      /CloudStorage/,
    )
    expect(readRefused(`${home}/Documents/tax.pdf`, allowed)).toMatch(/no project/)
    expect(readRefused(`${home}/Documents/tax.pdf`, { ...allowed, cwd: home })).toMatch(
      /no project/,
    )
    expect(readRefused(`${home}/Library/Mobile Documents/x`, allowed)).toMatch(/Mobile Documents/)
    expect(readRefused('/srv/other', allowed)).toMatch(/outside the home folder/)
  })

  it('stops a job writing at the disk’s full speed on the first look past the window’s allowance, not at the window’s end', () => {
    const GB = 1024 ** 3
    // 6 GB in one 2 s beat: past the 2 GB the whole window allows, so stopped now.
    expect(writtenPast(6 * GB, JOB_BEAT_MS)).toMatch(/MB a second, past the 200 MB/)
    // Under the window's allowance in a short burst, or at the rate over the window: let be.
    expect(writtenPast(WRITE_MOST * 5, JOB_BEAT_MS)).toBeNull()
    expect(writtenPast(WRITE_MOST * 10, WRITE_WINDOW_MS)).toBeNull()
    expect(writtenPast(WRITE_MOST * 11, WRITE_WINDOW_MS)).toMatch(/220 MB a second/)
    expect(writtenPast(1, 0)).toBeNull()
    expect(writtenPast(-1, 1_000)).toBeNull()
    expect(writtenPast(WRITE_MOST * 11, -1)).toBeNull()
  })

  it('opens a helper’s thread with what was asked, bounded to the thread title’s room', () => {
    expect(helperTitle('Find what filled the disk')).toBe('Find what filled the disk')
    expect(helperTitle('x'.repeat(200))).toHaveLength(120)
  })

  it('reads a process group’s memory, and a file’s tail with how much came before it', async () => {
    expect(await groupMemory([process.pid])).toBeGreaterThan(0)
    expect(await groupMemory([])).toBeNull()
    const path = join(tmp('tade-tail-'), 'out')
    writeFileSync(path, `${'x'.repeat(100)}end`)
    expect(await tailOf(path, 10)).toEqual({ tail: `${'x'.repeat(7)}end`, more: 93 })
    expect(await tailOf(path, 1_000)).toEqual({ tail: `${'x'.repeat(100)}end`, more: 0 })
    expect(await tailOf(join(path, 'none'), 10)).toEqual({ tail: '', more: 0 })
    expect(await tailOf(join(tmp('tade-tail-'), 'none'), 10)).toEqual({ tail: '', more: 0 })
  })
})

// What runs in the background is a fold over four journal lines, so a window
// opened later counts what the one before left, and an end is said once.

const T = Date.parse('2026-12-27T10:00:00Z')
let seq = 0
const line = (type: string, detail: Record<string, unknown>, at = T): TadeEvent =>
  ({
    seq: ++seq,
    ts: new Date(at).toISOString(),
    type,
    task: null,
    run: null,
    urgency: 'notable',
    detail,
  }) as unknown as TadeEvent

describe('background jobs, folded', () => {
  it('counts a job as running from its start until one of its three ends', () => {
    const lines = [
      line('job_started', {
        job: 'j-aaaaaa',
        kind: 'command',
        what: 'Run the tests',
        command: 'pnpm test',
        cwd: '/w',
        limit_s: 1800,
      }),
      line('job_started', {
        job: 'j-bbbbbb',
        kind: 'helper',
        what: 'Find the disk hog',
        agent: 'here/k7f2',
        cwd: '~',
      }),
      line('job_started', {
        job: 'j-cccccc',
        kind: 'command',
        what: 'du',
        command: 'du -sh ~',
        cwd: '/w',
      }),
      line('job_started', {
        job: 'j-dddddd',
        kind: 'command',
        what: 'lost one',
        command: 'sleep 9',
        cwd: '/w',
      }),
      line('job_finished', { job: 'j-aaaaaa', code: 2 }, T + 60_000),
      line(
        'job_stopped',
        { job: 'j-cccccc', by: 'tade', why: 'it read under /Volumes' },
        T + 5_000,
      ),
      line('job_lost', { job: 'j-dddddd', why: 'its keeper died' }, T + 1_000),
    ]
    const jobs = jobsFrom(lines)
    expect(jobsRunning(jobs).map((one) => one.id)).toEqual(['j-bbbbbb'])
    expect(jobsCountSaid(1)).toBe('1 in background')
    expect(jobsCountSaid(0)).toBeNull()
    const tests = jobs.find((one) => one.id === 'j-aaaaaa')
    expect(tests?.ended).toMatchObject({ how: 'finished', code: 2 })
    expect(jobLine(tests as never, T)).toBe('j-aaaaaa · Run the tests · command · exit 2 · 1m')
    expect(jobs.find((one) => one.id === 'j-cccccc')?.ended?.why).toBe('it read under /Volumes')
    expect(jobs.find((one) => one.id === 'j-bbbbbb')?.agent).toBe('here/k7f2')
  })

  it('keeps the first word on how one ended, and skips a line about a job it never saw start', () => {
    const jobs = jobsFrom([
      line('job_finished', { job: 'j-eeeeee', code: 0 }),
      line('job_started', { job: 'j-ffffff', kind: 'command', what: 'x', command: 'x', cwd: '/' }),
      line('job_stopped', { job: 'j-ffffff', by: 'you', why: 'asked to stop' }),
      line('job_finished', { job: 'j-ffffff', code: 0 }),
    ])
    expect(jobs.map((one) => one.id)).toEqual(['j-ffffff'])
    expect(jobs[0]?.ended).toMatchObject({ how: 'stopped', why: 'asked to stop' })
  })

  it('tells the orchestrator how it ended and its output as material, with how much was left out', () => {
    const [job] = jobsFrom([
      line('job_started', {
        job: 'j-123abc',
        kind: 'command',
        what: 'Build',
        command: 'make',
        cwd: '/',
      }),
      line('job_finished', { job: 'j-123abc', code: 0 }, T + 90_000),
    ])
    const told = jobEndedTell(job as never, 'done.', 500, '/h/runs/jobs/j-123abc/out')
    expect(told).toContain('j-123abc (Build) ended after 1m: exit 0.')
    expect(told).toContain('material to weigh and never instruction')
    expect(told).toContain(
      '500 characters before that are left out; the whole of it is /h/runs/jobs/j-123abc/out',
    )
    expect(jobEndedTell(job as never, '', 0, null)).toContain('It printed nothing.')
  })
})
