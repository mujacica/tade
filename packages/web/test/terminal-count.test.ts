import { describe, expect, it } from 'vitest'
import { terminalsHeld } from '../src/assets/next/terminal-count.js'

type Answer = { status: number; body: { shells: unknown[] } | null }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const settled = async () => {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve()
}

describe('the terminals open on the machine in view', () => {
  it('counts what the machine listed and keeps the last good count when a look fails', async () => {
    const asks: ReturnType<typeof deferred<Answer>>[] = []
    let painted = 0
    const held = terminalsHeld({
      ask: () => {
        const one = deferred<Answer>()
        asks.push(one)
        return one.promise
      },
      place: () => 'here',
      paint: () => {
        painted += 1
      },
    })
    const count = (now: number) => held.now(now).shells.length
    expect(count(10_000)).toBe(0)
    expect(asks).toHaveLength(1)
    asks[0]?.resolve({ status: 200, body: { shells: [{}, { agent: true }, {}] } })
    await settled()
    expect(count(10_001)).toBe(2)
    expect(painted).toBe(1)
    expect(asks).toHaveLength(1)
    held.now(15_001)
    expect(asks).toHaveLength(2)
    asks[1]?.resolve({ status: 0, body: null })
    await settled()
    expect(count(15_002)).toBe(2)
    expect(painted).toBe(1)
  })

  it('never paints a slower answer from the machine just left', async () => {
    const asks: ReturnType<typeof deferred<Answer>>[] = []
    let here = 'here'
    let painted = 0
    const held = terminalsHeld({
      ask: () => {
        const one = deferred<Answer>()
        asks.push(one)
        return one.promise
      },
      place: () => here,
      paint: () => {
        painted += 1
      },
    })
    const count = (now: number) => held.now(now).shells.length
    held.now(10_000)
    here = 'build-box'
    expect(count(20_000)).toBe(0)
    expect(asks).toHaveLength(2)
    asks[1]?.resolve({ status: 200, body: { shells: [{}, {}, {}] } })
    await settled()
    expect(count(20_001)).toBe(3)
    expect(painted).toBe(1)
    asks[0]?.resolve({ status: 200, body: { shells: Array(9).fill({}) } })
    await settled()
    expect(count(20_002)).toBe(3)
    expect(painted).toBe(1)
  })

  it('takes what the terminal’s own screen read, over a look that was on its way', async () => {
    const late = deferred<Answer>()
    const held = terminalsHeld({ ask: () => late.promise, place: () => 'here', paint: () => {} })
    held.now(10_000)
    const body = { shells: [{}], acts: true, opens: true }
    held.took({ status: 200, body }, 'here')
    late.resolve({ status: 200, body: { shells: [] } })
    await settled()
    expect(held.now(10_001)).toEqual({ ...body, read: true })
    held.took({ status: 200, body: { shells: [] } }, 'build-box')
    expect(held.now(10_002).shells).toHaveLength(1)
  })
})
