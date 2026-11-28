import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type IPty, spawn } from '@lydell/node-pty'
import type { LaneId } from '@tade/core'
import { ECHO_CHILD, until } from '@tade/drivers-core/conformance'
import { heldBy, Workbench } from '@tade/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

/**
 * How long a cold `tade attach` may take to say it attached: a fresh node
 * stripping the CLI's types, opening the home and reaching tmux. At a load
 * of 44–60 that was past `until`'s own five seconds with the terminal still
 * showing nothing, so each test's own timeout leaves room for this and more.
 */
const BANNER_MS = 20_000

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
 * holding the home's lock, and then the window that would stop the lanes is
 * refused — so the lane's tmux server ran on after the test.
 */
async function letGo(home: string): Promise<void> {
  const free = async () => (await heldBy(home)) === null
  if (await until(free, { timeout: 5_000 }).catch(() => false)) return
  const holder = await heldBy(home)
  if (holder !== null && holder !== process.pid) process.kill(holder, 'SIGKILL')
  await until(free)
}

// `tade attach` puts the user's terminal in raw mode. If it ever fails to put
// it back, people are left with a broken terminal, so this runs the real
// command inside a real pty and compares `stty -g` before and after.
//
// It runs under tmux because attaching from another terminal is the thing tmux
// is for: the lane is opened here, this window closes, and a separate process
// walks back into it. Under pty there would be nothing for it to find.

describe('tade attach', () => {
  let home: string
  /** The terminal a test runs `tade attach` in, ended whether the test passed or not. */
  let term: IPty | undefined
  const lane = 'app/t/shell' as LaneId

  beforeEach(async () => {
    home = tmp('tade-attach-')
    writeFileSync(join(home, 'config.yaml'), 'workspace:\n  driver: tmux\n')
    const tade = await Workbench.open({ home })
    await tade.spawn({
      id: lane,
      task: 'app/t',
      kind: 'shell',
      cwd: home,
      command: process.execPath,
      args: [ECHO_CHILD],
      cols: 80,
      rows: 24,
    })
    // Close, so the lane is running with nobody holding it — which is exactly
    // the state `tade attach` exists for, and frees the home for the CLI.
    await tade.close()
  })

  afterEach(async () => {
    // Whatever is left, stop it: these are real processes in a real session.
    // The terminal first, since the attach in it holds the home, and then a
    // window that cannot open is said rather than passed over: it is the
    // lane's tmux server left running.
    term?.kill()
    term = undefined
    await letGo(home)
    const tade = await Workbench.open({ home })
    await tade.stopEverything()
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
        env: { ...process.env, TADE_HOME: home } as Record<string, string>,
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
  }, 45_000)

  it('passes input through to the lane and detaches on Ctrl-\\ twice', async () => {
    const output: string[] = []
    term = spawn('/bin/sh', ['-c', `${process.execPath} ${bin} attach ${lane}`], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: home,
      env: { ...process.env, TADE_HOME: home } as Record<string, string>,
    })
    term.onData((d) => output.push(d))
    let exited = false
    term.onExit(() => {
      exited = true
    })

    await awaitBanner(output)
    term.write('hello\n')
    // The keystrokes reached the lane and its answer came back, which no
    // amount of local echo would produce: the child prints `got:`.
    await until(() => output.join('').includes('got:hello'))

    term.write('\x1c\x1c')
    await until(() => exited)
    expect(output.join('')).toContain('[detached]')

    // The lane is still running: detaching is not killing, and a window opened
    // afterwards walks straight back into it.
    const tade = await Workbench.open({ home })
    try {
      expect(tade.lane(lane)?.alive).toBe(true)
    } finally {
      await tade.close()
    }
  }, 45_000)
})
