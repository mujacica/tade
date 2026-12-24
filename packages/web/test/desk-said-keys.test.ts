import { describe, expect, it } from 'vitest'
import * as saidKeys from '../src/assets/next/said-keys.js'

const { sendsNow } = saidKeys as unknown as { sendsNow(event: unknown): boolean }

describe('the Desk’s read-now key', () => {
  it('is ctrl+enter or ctrl+s, and leaves other keys alone', () => {
    expect(sendsNow({ key: 'Enter', ctrlKey: true })).toBe(true)
    expect(sendsNow({ key: 's', ctrlKey: true })).toBe(true)
    for (const event of [
      { key: 'Enter' },
      { key: 's', metaKey: true },
      { key: 'Enter', altKey: true },
      { key: 'Enter', shiftKey: true },
      { key: 'Enter', ctrlKey: true, isComposing: true },
    ]) {
      expect(sendsNow(event), JSON.stringify(event)).toBe(false)
    }
  })
})
