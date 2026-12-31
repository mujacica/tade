import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RunResult } from '@tade/core'
import { until } from '@tade/drivers-core/conformance'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  LONGEST_WAIT_S,
  lockfileOf,
  readyToStart,
  TRY,
  triedFrom,
  triedSays,
  WAITING,
  waitAfter,
  whyOf,
} from '../src/serve-again.ts'

const FIXTURE = join(import.meta.dirname, 'fixtures', 'serve-again.ts')
const ROOM_MS = 30_000
const OK: RunResult = { code: 0, stdout: '', stderr: '', timedOut: false, missing: false }

describe('a start tried again', () => {
  it('waits twice as long each time, up to five minutes', () => {
    expect([1, 2, 3].map(waitAfter)).toEqual([5, 10, 20])
    expect(waitAfter(50)).toBe(LONGEST_WAIT_S)
  })

  it('reads what the tries before it came to, and says it once up', () => {
    expect(triedFrom(undefined)).toBeNull()
    expect(triedFrom('nonsense')).toBeNull()
    expect(triedSays(triedFrom('0'))).toBeNull()
    expect(triedSays(triedFrom('2 the port was taken'))).toBe(
      'Tade is back, but 2 starts after the reload failed. The last said: the port was taken',
    )
  })

  it.skipIf(!process.execve)(
    'becomes the same process again until it is up, asking the code first and telling every exit listener',
    async () => {
      const log = join(tmp('tade-serve-again-'), 'said')
      const said = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])
      const child = spawn(process.execPath, [FIXTURE, log], {
        env: { ...process.env, [TRY]: '0' },
        stdio: 'ignore',
      })
      try {
        await until(() => said().some((line) => line.startsWith('up ')), { timeout: ROOM_MS })
        // The code asked is not itself a try; one refusal of it counts as a failed start.
        expect(said()).toEqual([
          `start ${child.pid} 0 `,
          'let go',
          'asked untold',
          'asked untold',
          `up ${child.pid} 2 boom`,
        ])
      } finally {
        child.kill('SIGKILL')
      }
    },
    ROOM_MS * 2,
  )

  it('ends on ctrl+c while it waits', async () => {
    const child = spawn('/bin/sh', ['-c', WAITING, 'tade', '600', '600', 'false'], {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let err = ''
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString()
    })
    const ended = new Promise((resolve) => child.on('exit', resolve))
    await until(() => err.includes('trying again in 600 seconds'), { timeout: ROOM_MS })
    child.kill('SIGINT')
    expect(await ended).toBe(130)
  })
})

describe('making the next Tade ready while this one goes on', () => {
  const proc = {
    argv0: process.execPath,
    execPath: process.execPath,
    execArgv: ['--no-warnings'],
    argv: ['node', '/tade/bin.ts', 'serve', '-c', 'c.yaml'],
    env: { PATH: '/bin' },
  }

  it('installs only where the lockfile moved, then asks the same command whether it starts', async () => {
    const checkout = tmp('tade-ready-')
    const ran: string[] = []
    writeFileSync(join(checkout, 'pnpm-lock.yaml'), 'one\n')
    const ready = readyToStart({
      checkout,
      lockfile: await lockfileOf(checkout),
      proc,
      run: async (command, args, options) => {
        ran.push(`${command} ${args.join(' ')} ${options.cwd ?? ''}`.trim())
        return OK
      },
    })
    const asks = `${process.execPath} --no-warnings /tade/bin.ts serve -c c.yaml --starts`
    // Both who ask at once are answered by one look.
    await Promise.all([ready(), ready()])
    expect(ran).toEqual([asks])
    writeFileSync(join(checkout, 'pnpm-lock.yaml'), 'two\n')
    await ready()
    await ready()
    expect(ran.slice(1)).toEqual([`pnpm install --frozen-lockfile ${checkout}`, asks, asks])
  })

  it('throws why the install or the new code failed, and lets a Tade from before the question by', async () => {
    const checkout = tmp('tade-ready-')
    writeFileSync(join(checkout, 'pnpm-lock.yaml'), 'one\n')
    const failing = readyToStart({
      checkout,
      lockfile: 'other',
      proc,
      run: async () => ({ ...OK, code: 1, stderr: 'no network' }),
    })
    await expect(failing()).rejects.toThrow(/`pnpm install` failed.*no network/)
    const saying = (stderr: string) =>
      readyToStart({
        checkout: null,
        lockfile: null,
        proc,
        run: async () => ({ ...OK, code: 1, stderr }),
      })()
    await expect(saying('file:///a.ts:3\nconst\n\nSyntaxError: Unexpected token')).rejects.toThrow(
      'would not start, so this one goes on: SyntaxError: Unexpected token (file:///a.ts:3)',
    )
    await saying("error: unknown option '--starts'")
  })

  it('says a program that never ran or never ended as that', () => {
    expect(whyOf({ ...OK, code: 127, missing: true })).toBe('it is not on PATH')
    expect(whyOf({ ...OK, code: 137, timedOut: true })).toBe('it did not finish in time')
    expect(whyOf({ ...OK, code: 3 })).toBe('it exited 3')
  })
})
