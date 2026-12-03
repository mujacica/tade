import { spawnSync } from 'node:child_process'
import diagnostics from 'node:diagnostics_channel'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type LaneId, located } from '@tade/core'
import { until } from '@tade/drivers-core/conformance'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { Control } from '../src/control.ts'
import { TmuxDriver } from '../src/index.ts'

// The client the poll asks through, against tmux itself: what it saves, and
// that a lane's end is seen whatever becomes of it.

const TMUX = located('tmux')
let n = 0
const sockets: string[] = []
const drivers: TmuxDriver[] = []
const controls: Control[] = []

function socketFor(): string {
  const socket = `tade-control-${process.pid}-${++n}`
  sockets.push(socket)
  return socket
}

function driverOn(socket: string, env?: NodeJS.ProcessEnv, said: string[] = []): TmuxDriver {
  const trouble = (problem: Error) => said.push(problem.message)
  const driver = new TmuxDriver({ socket, session: 'control', trouble, ...(env && { env }) })
  drivers.push(driver)
  return driver
}

function controlOn(socket: string, answerMs = 10_000, env: NodeJS.ProcessEnv = process.env) {
  const control = new Control({ socket, session: 'control', env, answerMs, trouble: () => {} })
  controls.push(control)
  return control
}

const tmux = (socket: string, ...args: string[]) =>
  spawnSync(TMUX, ['-L', socket, ...args], { encoding: 'utf8' }).stdout.trim()

/** The pids of the clients in control mode on a server. */
const clients = (socket: string) =>
  tmux(socket, 'list-clients', '-F', '#{client_pid} #{client_flags}')
    .split('\n')
    .filter((row) => row.includes('control-mode'))
    .map((row) => Number(row.split(' ')[0]))

afterEach(async () => {
  for (const control of controls.splice(0)) control.close()
  for (const driver of drivers.splice(0)) await driver.shutdown()
  for (const socket of sockets.splice(0)) tmux(socket, 'kill-server')
})

const cat = (id: string) => ({
  id: id as LaneId,
  cwd: tmp('tade-tmux-control-'),
  command: 'cat',
  args: [],
})

/** A PATH whose tmux does `body` where a client in control mode is asked for. */
function pathWith(body: string): NodeJS.ProcessEnv {
  const dir = tmp('tade-tmux-path-')
  const file = join(dir, 'tmux')
  const lines = ['#!/bin/sh', `for one in "$@"; do [ "$one" = -C ] && { ${body}; }; done`]
  writeFileSync(file, `${lines.join('\n')}\nexec ${TMUX} "$@"\n`)
  chmodSync(file, 0o755)
  return { ...process.env, PATH: `${dir}:${process.env.PATH}` }
}

/** A lane ended, and what it was seen to end with. */
async function seenToEnd(driver: TmuxDriver, id: LaneId): Promise<number | null | undefined> {
  const exits: (number | null)[] = []
  driver.onExit(id, (event) => exits.push(event.code))
  await driver.write(id, Uint8Array.of(4))
  await until(() => exits.length > 0)
  return exits[0]
}

describe('the tmux client the poll asks through', () => {
  // Forty looks a second, and a tmux started for each holds the thread that draws.
  it('starts no program for a look, however many are made', async () => {
    const socket = socketFor()
    const driver = driverOn(socket)
    await Promise.all(['a', 'b', 'c'].map((id) => driver.open(cat(id))))
    await until(() => clients(socket).length === 1)
    let asked = 0
    const ask = Control.prototype.ask
    Control.prototype.ask = function (this: Control, command) {
      asked += 1
      return ask.call(this, command)
    }
    const started: unknown[] = []
    const heard = (one: unknown) => started.push(one)
    diagnostics.subscribe('child_process', heard)
    try {
      await until(() => asked >= 80)
    } finally {
      diagnostics.unsubscribe('child_process', heard)
      Control.prototype.ask = ask
    }
    expect(started).toHaveLength(0)
    expect(await seenToEnd(driver, 'a' as LaneId)).toBe(0)
  })

  it('sees a lane end after its client was killed, and has another', async () => {
    const socket = socketFor()
    const said: string[] = []
    const driver = driverOn(socket, undefined, said)
    await driver.open(cat('a'))
    await driver.open(cat('b'))
    await until(() => clients(socket).length === 1)
    const first = clients(socket)[0] as number
    process.kill(first, 'SIGKILL')
    expect(await seenToEnd(driver, 'a' as LaneId)).toBe(0)
    await until(() => clients(socket).some((pid) => pid !== first))
    expect(await seenToEnd(driver, 'b' as LaneId)).toBe(0)
    expect(said).toEqual([])
  })

  it('sees a lane end where no client can be had, and says so once', async () => {
    const said: string[] = []
    const driver = driverOn(socketFor(), pathWith('exit 1'), said)
    await driver.open(cat('a'))
    await driver.open(cat('b'))
    expect(await seenToEnd(driver, 'a' as LaneId)).toBe(0)
    expect(await seenToEnd(driver, 'b' as LaneId)).toBe(0)
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('no tmux client could be kept')
  })

  it('leaves no client behind when Tade closes, and every lane running', async () => {
    const socket = socketFor()
    const driver = driverOn(socket)
    const { pid } = await driver.open(cat('a'))
    await until(() => clients(socket).length === 1)
    await driver.detach()
    await until(() => clients(socket).length === 0)
    expect(() => process.kill(pid as number, 0)).not.toThrow()
    const again = driverOn(socket)
    expect((await again.adopt({})).map((lane) => lane.id)).toEqual(['a'])
    expect(await seenToEnd(again, 'a' as LaneId)).toBe(0)
  })

  it('starts no server where there is none', async () => {
    const socket = socketFor()
    await expect(controlOn(socket).ask('list-sessions')).rejects.toThrow()
    expect(tmux(socket, '-N', 'list-sessions')).toBe('')
  })

  it('gives up on a client that never answers, and starts no other at once', async () => {
    const control = controlOn(socketFor(), 50, pathWith('exec sleep 60'))
    await expect(control.ask('list-sessions')).rejects.toThrow('did not answer within 50 ms')
    expect(control.ready()).toBe(false)
    await expect(control.ask('list-sessions')).rejects.toThrow('no tmux client to ask')
  })

  it('throws what tmux says of a command it does not know, and answers the next', async () => {
    const socket = socketFor()
    await driverOn(socket).open(cat('a'))
    const control = controlOn(socket)
    const [bad, good] = await Promise.allSettled([
      control.ask('no-such-command'),
      control.ask("display-message -p 'a;b'"),
    ])
    expect(String((bad as PromiseRejectedResult).reason)).toContain('unknown command')
    expect((good as PromiseFulfilledResult<string>).value).toBe('a;b')
  })
})
