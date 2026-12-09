import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { fitted, travellingBytes } from '../src/fit.ts'
import { Journal } from '../src/journal.ts'
import { lineOf } from '../src/segments.ts'

const MAX = 4_096

function event(detail: Record<string, unknown>): TadeEvent {
  return {
    seq: 9,
    ts: '2026-12-09T09:00:00.000Z',
    type: 'warning',
    urgency: 'routine',
    task: 'tade/fit',
    lane: null,
    run: null,
    actor: 'node:ipax',
    detail,
  }
}

describe('a line held to a size', () => {
  it('is itself where it fits', () => {
    const small = event({ message: 'short' })
    expect(fitted(small, MAX)).toBe(small)
  })

  it('cuts the longest strings, says from how long, and keeps every figure', () => {
    const big = event({
      message: 'é'.repeat(20_000),
      quoted: '"'.repeat(3_000),
      short: 'kept as it is',
      tokens: 1_234,
      usd: 0.25,
    })
    const fit = fitted(big, MAX)
    expect(travellingBytes(lineOf(fit))).toBeLessThanOrEqual(MAX)
    expect(fit.seq).toBe(9)
    expect(fit.detail).toMatchObject({ short: 'kept as it is', tokens: 1_234, usd: 0.25 })
    expect(fit.detail.message).toMatch(/^é+… \(cut from 20000 characters, too long for a line\)$/)
    // The event handed in is not changed.
    expect(big.detail.message).toHaveLength(20_000)
  })

  it('cuts inside nested objects and arrays, and never between the halves of a character', () => {
    const fit = fitted(event({ input: { files: ['🦀'.repeat(10_000)] } }), MAX)
    expect(travellingBytes(lineOf(fit))).toBeLessThanOrEqual(MAX)
    const cut = (fit.detail.input as { files: string[] }).files[0]!
    expect(cut).toMatch(/^(🦀)+… \(cut from 20000 characters/)
  })

  it('puts the detail aside, saying so, where no long string is left to cut', () => {
    const many = Object.fromEntries(Array.from({ length: 2_000 }, (_, i) => [`k${i}`, i]))
    const fit = fitted(event(many), MAX)
    expect(travellingBytes(lineOf(fit))).toBeLessThanOrEqual(MAX)
    expect(fit.detail).toEqual({
      cut: expect.stringMatching(/^the line was \d+ bytes as written, more than .* \(4096\)/),
    })
  })

  it('is written cut by a journal given the size, and answered as written', async () => {
    const journal = await Journal.open({
      dir: join(tmp('tade-journal-fit-'), 'journal'),
      index: makeScriptedIndex(),
      maxLineBytes: MAX,
    })
    try {
      const written = await journal.append({
        type: 'warning',
        detail: { message: 'x'.repeat(100_000) },
      })
      expect(written.detail.message).toMatch(/cut from 100000 characters/)
      const [read] = await journal.read({ types: ['warning'] })
      expect(read?.detail).toEqual(written.detail)
      expect(travellingBytes(lineOf(read!))).toBeLessThanOrEqual(MAX)
    } finally {
      await journal.close()
    }
  })
})
