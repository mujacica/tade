import { describe, expect, it } from 'vitest'
import * as saidKeys from '../src/assets/next/said-keys.js'

const { sendsNow, SEND_NOW, DOCK_KEYS } = saidKeys as unknown as {
  sendsNow(event: unknown): boolean
  SEND_NOW: string
  DOCK_KEYS: string
}

// Send now, beside an agent's Send (`sendNowOf`, `pane.js`): its tooltip is the only place that
// says what it does, so what it says is held here — that it stops what is running, a command
// too, where Send waits for the step to end. 29 December: a plain steer sat behind a 25-minute
// test run, and the person had no way to see that Send would wait.
describe('the Desk’s Send now', () => {
  it('says it stops what is running, a command too, and that Send waits for the step', () => {
    expect(SEND_NOW).toContain('Ctrl+Enter')
    expect(SEND_NOW).toContain('a running command too')
    expect(SEND_NOW).toContain('Send waits until its current step ends')
    // The same key the box's own Send tooltip names for reading now.
    expect(DOCK_KEYS).toContain('Ctrl+Enter')
  })
})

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
