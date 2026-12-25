import { spawn as spawnChild, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { type IPty, spawn } from '@lydell/node-pty'
import type { LaneId, TaskId } from '@tade/core'
import { until } from '@tade/drivers-core/conformance'
import { heldBy, lockHome, Workbench } from '@tade/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { endDurableHost } from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { attachToLane } from '../src/attach.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

/**
 * How long a cold `tade attach` may take to say it attached: a fresh node
 * stripping the CLI's types, opening the home, asking the agent host what it
 * holds and opening a lane onto it. Under load that was past `until`'s own
 * five seconds, so each test's own timeout leaves room for this and more.
 */
const BANNER_MS = 30_000

/** Wait for the attach banner, reporting what the terminal actually showed. */
async function awaitBanner(output: string[]): Promise<void> {
  try {
    await until(() => output.join('').includes('[attached'), { timeout: BANNER_MS })
  } catch {
    throw new Error(`never attached. Terminal showed: ${JSON.stringify(output.join(''))}`)
  }
}

/**
 * Wait for whoever has `home` open to let go of it, and end it if it will not.
 * A test that failed before its `tade attach` exited leaves that process
 * holding the home's lock, and then the window that would stop the agent is
 * refused — so its agent host ran on after the test.
 */
async function letGo(home: string): Promise<void> {
  const free = async () => (await heldBy(home)) === null
  if (await until(free, { timeout: 5_000 }).catch(() => false)) return
  const holder = await heldBy(home)
  if (holder !== null && holder !== process.pid) process.kill(holder, 'SIGKILL')
  await until(free)
}

/** Whether the home's agent host still holds the task's agent: `run list`'s own look. */
async function held(home: string, lane: LaneId): Promise<boolean> {
  const tade = await Workbench.open({ home })
  try {
    return (await tade.workingAgents()).lanes.some((one) => one.id === lane)
  } finally {
    await tade.close()
  }
}

// `tade attach` puts the user's terminal in raw mode. If it ever fails to put
// it back, people are left with a broken terminal, so this runs the real
// command inside a real pty and compares `stty -g` before and after.
//
// What it attaches to is an agent that outlived the window that started it:
// an agent is its agent host's, and a lane under `pty` only a view of it that
// ends with its window. So the agent is started here, this window closes and
// its lane with it, and a separate process opens a new lane onto the agent its
// host still holds.

describe('tade attach', () => {
  let home: string
  /** The terminal a test runs `tade attach` in, ended whether the test passed or not. */
  let term: IPty | undefined
  const lane = 'app/t/agent' as LaneId
  // The same HOME as this process, whose window started the agent and its host.
  const env = () => ({ ...process.env, TADE_HOME: home, TADE_NO_GH: '1' })

  beforeEach(async () => {
    const repo = mkrepo()
    home = tmp('tade-attach-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const tade = await Workbench.open({ home })
    const task = await tade.createTask({ project: 'app', slug: 't', intent: 'look around' })
    await tade.startAgent({ task: task.id as TaskId, cwd: task.worktree, prompt: '' })
    // Close, so the agent is working with no window and no lane on it — which
    // is exactly the state `tade attach` exists for, and frees the home.
    await tade.close()
    await until(() => held(home, lane), { timeout: 20_000 })
  }, 40_000)

  afterEach(async () => {
    // Whatever is left, stop it: these are real processes, the agent host
    // among them. The terminal first, since the attach in it holds the home.
    term?.kill()
    term = undefined
    await letGo(home)
    const tade = await Workbench.open({ home })
    await tade.stopEverything()
    endDurableHost(home)
  })

  it('restores terminal settings when the client is killed', async () => {
    const before = join(home, 'stty-before')
    const after = join(home, 'stty-after')
    const output: string[] = []
    // The attach runs in the foreground of this pty, so it may touch the tty.
    term = spawn(
      '/bin/sh',
      ['-c', `stty -g > ${before}; ${process.execPath} ${bin} attach ${lane}; stty -g > ${after}`],
      {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd: home,
        env: env() as Record<string, string>,
      },
    )
    term.onData((d) => output.push(d))

    await awaitBanner(output)
    // pgrep -f matches the shell too (its argv contains the command), so pick
    // the node process explicitly.
    const pid = await until(() => {
      const r = spawnSync('pgrep', ['-f', `bin.ts attach ${lane}`], { encoding: 'utf8' })
      for (const candidate of r.stdout.trim().split('\n').filter(Boolean)) {
        const comm = spawnSync('ps', ['-p', candidate, '-o', 'comm='], {
          encoding: 'utf8',
        }).stdout.trim()
        if (comm.endsWith('node')) return Number(candidate)
      }
      return 0
    })
    process.kill(pid, 'SIGTERM')

    // The shell creates this file the moment it redirects, before `stty` has
    // written into it, so wait for content rather than existence.
    await until(() => existsSync(after) && readFileSync(after, 'utf8').trim().length > 0)
    expect(readFileSync(after, 'utf8')).toBe(readFileSync(before, 'utf8'))
  }, 60_000)

  it('opens a lane onto the agent its host still holds, and detaches on Ctrl-\\ twice', async () => {
    const output: string[] = []
    term = spawn('/bin/sh', ['-c', `${process.execPath} ${bin} attach ${lane}`], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: home,
      env: env() as Record<string, string>,
    })
    term.onData((d) => output.push(d))
    let exited = false
    term.onExit(() => {
      exited = true
    })

    await awaitBanner(output)
    term.write('\x1c\x1c')
    await until(() => exited, { timeout: 20_000 })
    expect(output.join('')).toContain('[detached]')

    // The agent is still its host's: detaching is not stopping, and the lane
    // this attach opened going with it leaves the agent working.
    expect(await held(home, lane)).toBe(true)
  }, 60_000)

  it('is refused while a window has the home open', async () => {
    const window = await lockHome(home)
    try {
      const r = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
        const child = spawnChild(process.execPath, [bin, 'attach', lane], { env: env() })
        let stderr = ''
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (d: string) => {
          stderr += d
        })
        child.on('exit', (code) => resolve({ code, stderr }))
      })
      expect(r.code).toBe(1)
      expect(r.stderr).toContain('already open')
      expect(r.stderr).toContain(String(process.pid))
    } finally {
      await window.release()
    }
  }, 30_000)
})

describe('the attach hint', () => {
  it('is said only when the attach is interactive', async () => {
    const hint = '[attached — press Ctrl-\\ twice to detach]'
    for (const interactive of [true, false]) {
      const errors: string[] = []
      const stdin = Object.assign(new PassThrough(), {
        isTTY: interactive,
        setRawMode: () => {},
      })
      const stdout = Object.assign(new PassThrough(), { isTTY: interactive })
      const client = {
        watch: async (
          _lane: LaneId,
          _onData: (chunk: Uint8Array) => void,
          opts: { onExit: (exit: { code: number | null }) => void },
        ) => {
          setImmediate(() => opts.onExit({ code: 0 }))
          return { snapshot: '', cols: 80, rows: 24, stop: () => {} }
        },
        resize: async () => {},
      } as unknown as Workbench
      await attachToLane(
        client,
        'app/t/agent' as LaneId,
        { out: () => {}, err: (line) => errors.push(line) },
        {
          stdin: stdin as unknown as NodeJS.ReadStream,
          stdout: stdout as unknown as NodeJS.WriteStream,
        },
      )
      expect(errors.includes(hint), String(interactive)).toBe(interactive)
    }
  })
})
