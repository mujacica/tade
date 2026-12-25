import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { emptyScreen } from '../src/draw.ts'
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
