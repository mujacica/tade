import { afterEach, describe, expect, it, vi } from 'vitest'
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
  stopAnswer: () => Promise<Executed> = async () => ({
    code: 0,
    stdout: '',
    stderr: '',
    timedOut: false,
  }),
) {
  const execs: Ran[] = []
  const box = {
    info: { id: 'b' },
    exec: (argv: readonly string[], options: ExecOptions = {}) => {
      execs.push({ argv, options })
      if (argv[3] === 'stop') return stopAnswer()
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

  describe('past its deadline and not answered', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('is stopped a moment after, and is the deadline’s', async () => {
      vi.useFakeTimers()
      const stops: string[] = []
      let finish!: () => void
      // Its `exec` never answers on its own: what it started holds the output open.
      const { box } = fakeBox(
        () => new Promise((resolve) => (finish = () => resolve(ended))),
        async (mark) => {
          stops.push(mark)
          finish()
        },
      )
      const ran = execStoppable(box, ['sleep', '600'], { mark: 'm-5', timeoutMs: 10 })
      await vi.advanceTimersByTimeAsync(1_000)
      expect(stops).toEqual([])
      await vi.advanceTimersByTimeAsync(2_000)
      expect(stops).toEqual(['m-5'])
      expect(await ran).toMatchObject({ code: null, timedOut: true, stopped: false })
    })

    it('is not stopped twice when a signal already stopped it', async () => {
      vi.useFakeTimers()
      const stops: string[] = []
      let finish!: () => void
      const { box } = fakeBox(
        () => new Promise((resolve) => (finish = () => resolve(ended))),
        async (mark) => {
          stops.push(mark)
        },
      )
      const stopping = new AbortController()
      const ran = execStoppable(box, ['sleep', '600'], {
        mark: 'm-6',
        timeoutMs: 10,
        signal: stopping.signal,
      })
      stopping.abort()
      await vi.advanceTimersByTimeAsync(3_000)
      expect(stops).toEqual(['m-6'])
      finish()
      expect(await ran).toMatchObject({ stopped: true, timedOut: false })
    })
  })

  it('is stopped at once when its signal was aborted before it started', async () => {
    const stops: string[] = []
    let finish!: () => void
    const { box } = fakeBox(
      () => new Promise((resolve) => (finish = () => resolve(ended))),
      async (mark) => {
        stops.push(mark)
        finish()
      },
    )
    const ran = await execStoppable(box, ['sleep', '600'], {
      mark: 'm-7',
      signal: AbortSignal.abort(),
    })
    expect(ran).toMatchObject({ stopped: true })
    expect(stops).toEqual(['m-7'])
  })

  describe('a stop from inside the box that fails', () => {
    const timedOutRun = async (): Promise<Executed> => ({ ...ended, timedOut: true })
    const stopping = (answer: () => Promise<Executed>) =>
      execStoppable(fakeBox(timedOutRun, undefined, answer).box, ['sleep', '600'], {
        mark: 'm-8',
        timeoutMs: 10,
      })

    it('says what the stop said', async () => {
      await expect(
        stopping(async () => ({ code: 2, stdout: '', stderr: 'no ps here\n', timedOut: false })),
      ).rejects.toThrow('what was running in b could not all be stopped: no ps here')
    })

    it('says some were left where the stop said nothing', async () => {
      await expect(
        stopping(async () => ({ code: 1, stdout: '', stderr: '', timedOut: false })),
      ).rejects.toThrow(
        'what was running in b could not all be stopped: some were still there after five tries',
      )
    })

    it('says it ran out of time looking', async () => {
      await expect(
        stopping(async () => ({ code: null, stdout: '', stderr: '', timedOut: true })),
      ).rejects.toThrow(
        'what was running in b could not all be stopped: it ran out of time looking',
      )
    })

    it('says why where the stop could not be run at all', async () => {
      await expect(
        stopping(async () => {
          throw new Error('the box is gone')
        }),
      ).rejects.toThrow('what was running in b could not be stopped: the box is gone')
    })
  })
})
