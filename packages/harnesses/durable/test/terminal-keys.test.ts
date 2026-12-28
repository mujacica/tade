import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { drawn, emptyScreen } from '../src/draw.ts'
import { LaneTerminal } from '../src/terminal.ts'

// The keys the lane takes before pi's editor sees them (`LaneTerminal.listen`): what is held is
// where each one goes — the box or the turn — not how the box edits (`input.test.ts`).

function lane() {
  const stdin = Object.assign(new EventEmitter(), {
    isTTY: true,
    setRawMode: () => stdin,
  })
  const out = Object.assign(new EventEmitter(), {
    isTTY: true,
    columns: 80,
    rows: 24,
    write: () => true,
  })
  const terminal = new LaneTerminal(emptyScreen('/w'), out as never)
  const calls: string[] = []
  terminal.listen(
    {
      send: (text) => calls.push(`send ${text}`),
      now: (text) => calls.push(`now ${text}`),
      hurry: () => calls.push('hurry'),
      stop: () => calls.push('stop'),
    },
    stdin as never,
  )
  const press = (data: string) => stdin.emit('data', Buffer.from(data))
  return { terminal, calls, press }
}

const ESC = '\x1b'

describe('escape in a lane', () => {
  it('clears what is typed first, and only an empty box stops the turn', async () => {
    const { terminal, calls, press } = lane()
    press('half a steer')
    press(ESC)
    await vi.waitFor(() => expect(terminal.screen.typed.rows.join('')).toBe(''))
    expect(calls).toEqual([])
    press(ESC)
    await vi.waitFor(() => expect(calls).toEqual(['stop']))
    press('\r')
    expect(calls).toEqual(['stop'])
    terminal.close()
  })
})

describe('ctrl+enter in a lane', () => {
  const CTRL_ENTER = '\x1b[13;5u'
  const CTRL_S = '\x13'

  it('sends what is typed now, and with the box empty hurries what is not read yet', async () => {
    const { terminal, calls, press } = lane()
    // Nothing typed and nothing waiting: nothing happens.
    press(CTRL_ENTER)
    press(CTRL_S)
    expect(calls).toEqual([])
    press('read this')
    press(CTRL_ENTER)
    await vi.waitFor(() => expect(calls).toEqual(['now read this']))
    // Sent with enter, still not read: ctrl+enter (or ctrl+s) on the empty box hurries it.
    terminal.set(drawn(terminal.screen, { kind: 'typed', text: 'just push' }))
    press(CTRL_ENTER)
    await vi.waitFor(() => expect(calls).toEqual(['now read this', 'hurry']))
    press(CTRL_S)
    await vi.waitFor(() => expect(calls).toEqual(['now read this', 'hurry', 'hurry']))
    // Typed text still goes alone, as it always did.
    press('more')
    press(CTRL_ENTER)
    await vi.waitFor(() => expect(calls.at(-1)).toBe('now more'))
    // Read now: nothing waits, and the key does nothing again.
    terminal.set(drawn(terminal.screen, { kind: 'you', text: 'just push' }))
    const before = calls.length
    press(CTRL_ENTER)
    expect(calls.length).toBe(before)
    terminal.close()
  })
})
