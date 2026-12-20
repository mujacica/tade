import type { KeyReading } from '@tade/core'
import { describe, expect, it, vi } from 'vitest'
import { KeyReadings } from '../src/key-readings.ts'

// A provider is asked on a slow clock, never on a draw, and a failed ask
// leaves the last good figure standing.

const reading = (usage: number): KeyReading => ({
  provider: 'openrouter',
  credential: { kind: 'env-key', variable: 'OPENROUTER_API_KEY' },
  reportedUsd: usage,
  creditRemaining: null,
  limit: null,
  limitRemaining: null,
  reportedAt: 1,
  problem: null,
})

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('cached provider key readings', () => {
  it('asks once when due, never twice in flight or on every beat', async () => {
    let answer!: (rows: readonly KeyReading[]) => void
    const read = vi.fn(
      () =>
        new Promise<readonly KeyReading[]>((resolve) => {
          answer = resolve
        }),
    )
    const changed = vi.fn()
    const held = new KeyReadings(read, { everyMs: 1_000, changed })
    held.beat(0)
    held.beat(0)
    held.beat(500)
    expect(read).toHaveBeenCalledTimes(1)
    answer([reading(1)])
    await flush()
    expect(held.readings[0]?.reportedUsd).toBe(1)
    expect(changed).toHaveBeenCalledTimes(1)
    held.beat(999)
    expect(read).toHaveBeenCalledTimes(1)
    read.mockResolvedValueOnce([reading(2)])
    held.beat(1_000)
    await flush()
    expect(read).toHaveBeenCalledTimes(2)
    expect(held.readings[0]?.reportedUsd).toBe(2)
  })

  it('keeps the last good reading and says when a later ask failed', async () => {
    const warned = vi.fn()
    const read = vi
      .fn()
      .mockResolvedValueOnce([reading(3)])
      .mockRejectedValueOnce(new Error('provider offline'))
    const held = new KeyReadings(read, { everyMs: 1_000, warned })
    held.beat(0)
    await flush()
    held.beat(1_000)
    await flush()
    expect(held.readings[0]?.reportedUsd).toBe(3)
    expect(warned).toHaveBeenCalledWith('provider offline')
  })
})
