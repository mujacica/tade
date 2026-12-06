import { describe, expect, it } from 'vitest'
import { ANSWER_MS, askInTime, LATE, readSaid } from '../src/assets/next/in-time.js'

/** A clock that runs only when told: what was set, and a way to make it ring. */
function clock() {
  const set: { does: () => void; ms: number }[] = []
  return {
    set,
    later: (does: () => void, ms: number) => {
      set.push({ does, ms })
      return set.length
    },
    unlater: () => {},
    ring: () => {
      for (const one of set) one.does()
    },
  }
}

describe('a read the Desk waits on', () => {
  it('is the machine’s answer where it comes in time, asked with a way to stop it', async () => {
    const time = clock()
    const asked: unknown[][] = []
    const ask = async (...args: unknown[]) => {
      asked.push(args)
      return { status: 200, body: { items: [] } }
    }
    const got = await askInTime(ask, '/api/x', ANSWER_MS, time.later, time.unlater)
    expect(got).toEqual({ status: 200, body: { items: [] } })
    expect(asked[0]?.slice(0, 3)).toEqual(['GET', '/api/x', undefined])
    expect(asked[0]?.[3]).toBeInstanceOf(AbortSignal)
    expect(time.set[0]?.ms).toBe(ANSWER_MS)
  })

  it('gives up at its deadline, stops the ask, and says why', async () => {
    const time = clock()
    let signal: AbortSignal | undefined
    const ask = (_m: unknown, _p: unknown, _b: unknown, quit: unknown) => {
      signal = quit as AbortSignal
      return new Promise<never>(() => {})
    }
    const waiting = askInTime(ask, '/api/x', 5, time.later, time.unlater)
    time.ring()
    const got = await waiting
    expect(got).toEqual({ status: 0, body: null, late: true })
    expect(signal?.aborted).toBe(true)
    expect(readSaid(got, () => 'other')).toBe(LATE)
    expect(readSaid({ status: 0, body: null }, () => 'The machine is not answering.')).toBe(
      'The machine is not answering.',
    )
  })
})
