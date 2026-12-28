import { describe, expect, it } from 'vitest'
import type { ExecOptions, Executed, Sandbox } from '../src/port.ts'
import { execStoppable } from '../src/stoppable.ts'

// How `execStoppable` stops what it started: by the box's own means where it
// has them (`Sandbox.stopMarked`), for a signal and a deadline alike, and from
// inside the box, as before, where it has none.

interface Ran {
  argv: readonly string[]
  options: ExecOptions
}

/** A box whose `exec` answers `run` for the marked program, and records every call. */
function fakeBox(
  run: (stop: () => void) => Promise<Executed>,
  stopMarked?: (mark: string) => Promise<void>,
) {
  const execs: Ran[] = []
  const box = {
    info: { id: 'b' },
    exec: (argv: readonly string[], options: ExecOptions = {}) => {
      execs.push({ argv, options })
      if (argv[3] === 'stop')
        return Promise.resolve({ code: 0, stdout: '', stderr: '', timedOut: false })
      return run(() => {})
    },
    ...(stopMarked ? { stopMarked } : {}),
  } as unknown as Sandbox
  return { box, execs }
}

const ended: Executed = { code: null, stdout: '', stderr: '', timedOut: false }

describe('execStoppable', () => {
  it('stops by the box’s own means when asked, and runs no stop inside it', async () => {
    const stops: string[] = []
    let finish!: () => void
    const { box, execs } = fakeBox(
      () => new Promise((resolve) => (finish = () => resolve(ended))),
      async (mark) => {
        stops.push(mark)
        finish()
      },
    )
    const stopping = new AbortController()
    const ran = execStoppable(box, ['sleep', '600'], { mark: 'm-1', signal: stopping.signal })
    stopping.abort()
    expect(await ran).toMatchObject({ stopped: true, timedOut: false })
    expect(stops).toEqual(['m-1'])
    expect(execs.map((one) => one.argv[3])).not.toContain('stop')
  })

  it('stops by the box’s own means past a deadline, too', async () => {
    const stops: string[] = []
    const { box, execs } = fakeBox(
      async () => ({ ...ended, timedOut: true }),
      async (mark) => {
        stops.push(mark)
      },
    )
    const ran = await execStoppable(box, ['sleep', '600'], { mark: 'm-2', timeoutMs: 10 })
    expect(ran).toMatchObject({ timedOut: true, stopped: false, code: null })
    expect(stops).toEqual(['m-2'])
    expect(execs.map((one) => one.argv[3])).not.toContain('stop')
  })

  it('says, in the box’s words, where its own stop could not stop them all', async () => {
    let finish!: () => void
    const { box } = fakeBox(
      () => new Promise((resolve) => (finish = () => resolve(ended))),
      async () => {
        finish()
        throw new Error('jail: kill: errno 1')
      },
    )
    const stopping = new AbortController()
    const ran = execStoppable(box, ['sleep', '600'], { mark: 'm-3', signal: stopping.signal })
    stopping.abort()
    await expect(ran).rejects.toThrow(
      'what was running in b could not all be stopped: jail: kill: errno 1',
    )
  })

  it('stops from inside the box, as before, where it has no means of its own', async () => {
    const { box, execs } = fakeBox(async () => ({ ...ended, timedOut: true }))
    const ran = await execStoppable(box, ['sleep', '600'], { mark: 'm-4', timeoutMs: 10 })
    expect(ran).toMatchObject({ timedOut: true })
    const stop = execs.find((one) => one.argv[3] === 'stop')
    expect(stop?.options.env).toMatchObject({ TADE_STOP_ENV: 'TADE_LINE=m-4' })
  })
})
