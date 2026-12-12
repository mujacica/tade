import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LaneId } from '@tade/core'
import { terminal, until } from '@tade/drivers-core/conformance'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { TmuxDriver } from '../src/index.ts'
import { sessionGone } from '../src/session.ts'

// What `open` asks of tmux, held against tmux itself: each driver here is on a
// server of its own that nothing has started yet, which is the driver a
// machine has when it starts its agents.

describe('opening lanes on tmux', () => {
  const drivers: TmuxDriver[] = []
  let n = 0
  const fresh = (session: string) => {
    const socket = `tade-open-${process.pid}-${++n}`
    const driver = new TmuxDriver({ socket, session })
    drivers.push(driver)
    return { driver, socket }
  }
  afterEach(async () => {
    for (const driver of drivers.splice(0)) await driver.shutdown()
  })

  // Every open that found no session made one, and tmux refused all but the
  // first with `duplicate session`: four lanes opened together were one lane
  // and three errors, every time.
  it('opens every lane asked for at once, though no session has been made yet', async () => {
    const { driver } = fresh('cold')
    const cwd = tmp('tade-tmux-cold-')
    const ids = Array.from({ length: 8 }, (_, i) => `cold/l${i}` as LaneId)
    const opened = await Promise.allSettled(
      ids.map((id) => driver.open({ id, cwd, command: 'cat', args: [] })),
    )
    const said = opened.map((o) => (o.status === 'fulfilled' ? 'opened' : String(o.reason)))
    expect(said).toEqual(ids.map(() => 'opened'))
    expect((await driver.list()).map((lane) => lane.id).sort()).toEqual(ids)
  })

  // tmux reads an argument that ends in `;` as the end of a command, so a value
  // ending in one split the call that opens the lane, and what followed it was
  // read as a command of its own: `unknown command`, and no lane.
  it('hands a lane a directory, an environment and an id ending in `;` as given', async () => {
    const { driver, socket } = fresh('semi')
    const cwd = join(tmp('tade-tmux-semi-'), 'ends;')
    mkdirSync(cwd)
    const id = 'semi/ends;' as LaneId
    await driver.open({
      id,
      cwd,
      command: '/bin/sh',
      args: ['-c', 'printf "[%s][%s]" "$TADE_X" "$(pwd -P)"; exec cat'],
      env: { TADE_X: 'a;b;' },
    })
    let heard = ''
    driver.onOutput(id, (c) => (heard += Buffer.from(c).toString()), { replay: true })
    await until(() => heard.includes(`[a;b;][${cwd}]`))
    // The id the window carries for whoever looks at the server by hand.
    const asked = ['-L', socket, 'list-windows', '-t', '=semi', '-F', '#{@tade-lane}']
    const kept = spawnSync('tmux', asked, { encoding: 'utf8' })
    expect(kept.stdout.split('\n')).toContain(id)
  })

  // A paste is an argument too: `set-buffer` is handed the text, so one
  // ending in `;` lost it to the same split.
  it('pastes text ending in `;` whole', async () => {
    const { driver } = fresh('pasted')
    const id = 'pasted/semi' as LaneId
    await driver.open({ id, cwd: tmp('tade-tmux-paste-'), command: 'cat', args: [] })
    let heard = ''
    driver.onOutput(id, (c) => (heard += Buffer.from(c).toString()), { replay: true })
    await driver.paste(id, 'a;b;')
    await until(() => heard.includes('a;b;'))
  })

  // A write was one `send-keys -H` with an argument per byte, and tmux takes
  // at most 1,000 arguments: a steer of 997 bytes or more was `command too
  // long`, and none of it arrived. Multi-byte, so a part ending inside a
  // character must still come out whole.
  it('writes 6 KB in one write, every byte in order', async () => {
    const { driver } = fresh('long')
    const dir = tmp('tade-tmux-long-')
    const out = join(dir, 'got')
    const sent = Buffer.from('steer ✓ — '.repeat(450))
    expect(sent.length).toBeGreaterThan(6000)
    const id = 'long/w' as LaneId
    // Raw, so the terminal's line discipline neither echoes nor caps a line.
    const take = `stty raw -echo; echo ready; head -c ${sent.length} > got; echo took`
    await driver.open({ id, cwd: dir, command: '/bin/sh', args: ['-c', `${take}; exec cat`] })
    let heard = ''
    driver.onOutput(id, (c) => (heard += Buffer.from(c).toString()), { replay: true })
    await until(() => heard.includes('ready'))
    await driver.write(id, sent)
    await until(() => heard.includes('took'))
    expect(readFileSync(out).equals(sent)).toBe(true)
  })

  // A server that died took every lane with it, and the driver went on as if
  // it had not: the look that failed read as nothing having changed, so every
  // lane was still alive, and the session it had made was still taken as made,
  // so every lane after it failed with `no server running`.
  it('a server that died ends its lanes, and the next lane starts another', async () => {
    const { driver, socket } = fresh('died')
    const cwd = tmp('tade-tmux-died-')
    const first = 'died/first' as LaneId
    await driver.open({ id: first, cwd, command: 'cat', args: [] })
    const ended: unknown[] = []
    driver.onExit(first, (event) => ended.push(event))
    spawnSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore', timeout: 10_000 })
    await until(() => ended.length > 0)
    // How it ended is not known: it was never waited on by anything that said.
    expect(ended).toEqual([{ code: null, signal: null }])
    expect((await driver.get(first))?.alive).toBe(false)

    const next = 'died/next' as LaneId
    await driver.open({ id: next, cwd, command: '/bin/sh', args: ['-c', 'echo again; exec cat'] })
    let heard = ''
    driver.onOutput(next, (c) => (heard += Buffer.from(c).toString()), { replay: true })
    await until(() => heard.includes('again'))
  })

  // With nothing running there is nothing for the poll to look at, so it is
  // the next lane that finds the server gone.
  it('opens a lane on a server that died while no lane was running', async () => {
    const { driver, socket } = fresh('idle')
    const cwd = tmp('tade-tmux-idle-')
    const first = 'idle/first' as LaneId
    await driver.open({ id: first, cwd, command: '/bin/sh', args: ['-c', 'exit 3'] })
    await until(async () => (await driver.get(first))?.alive === false)
    spawnSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore', timeout: 10_000 })
    const next = 'idle/next' as LaneId
    await driver.open({ id: next, cwd, command: '/bin/sh', args: ['-c', 'echo again; exec cat'] })
    let heard = ''
    driver.onOutput(next, (c) => (heard += Buffer.from(c).toString()), { replay: true })
    await until(() => heard.includes('again'))
  })

  // tmux keeps a status line for a person at a terminal of their own, so a lane
  // as tall as that terminal had its last row, the agent's, below the bottom.
  it('a lane in a terminal of a person’s own leaves tmux’s status line its row', async () => {
    const { driver, socket } = fresh('status')
    const id = 'status/l' as LaneId
    await driver.open({ id, cwd: tmp('tade-tmux-status-'), command: 'cat', args: [] })
    const size = () =>
      spawnSync(
        'tmux',
        [
          '-L',
          socket,
          'list-windows',
          '-a',
          '-F',
          '#{window_name} #{window_width}x#{window_height}',
        ],
        { encoding: 'utf8' },
      ).stdout
    const person = terminal(driver.attachCommand(id), 100, 30)
    try {
      await until(() => size().includes('status-l 100x29'))
      // And the driver's own look agrees with what tmux was told.
      await until(async () => (await driver.get(id))?.rows === 29)
      expect(size()).toContain('status-l 100x29')
    } finally {
      person.term.kill()
    }
  })
})

// A look that could not be answered is not one that found the server gone:
// only what tmux says when there is no session to ask ends the lanes.
describe('a session that is gone', () => {
  it('is what tmux says with no server, no socket or no session, and nothing else', () => {
    const gone = [
      'no server running on /tmp/tmux-1001/tade',
      'error connecting to /tmp/tmux-1001/tade (No such file or directory)',
      "can't find session: tade",
    ]
    const not = [
      'tmux exited 1',
      'error connecting to /tmp/tmux-1001/tade (Permission denied)',
      'tmux did not answer within 10000 ms',
      "can't find window: @3",
    ]
    expect(gone.map((m) => sessionGone(new Error(m)))).toEqual(gone.map(() => true))
    expect(not.map((m) => sessionGone(new Error(m)))).toEqual(not.map(() => false))
  })
})
