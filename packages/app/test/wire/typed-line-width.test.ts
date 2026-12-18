import { describe, expect, it } from 'vitest'
import { RAIL } from '../../src/layout.ts'
import type { ServerHeld, ServerSource } from '../../src/servers.ts'
import { type FakeTerminal, screenOf, until, windowUnderTest } from './harness.ts'

// What you type to Tade is all on screen, with the machine rail down the left.
//
// The rail used to run down beside the bottom panel too, so the line was drawn
// ten columns narrower than the editor had wrapped it: two rows of text came
// out as one too long, and the last characters typed were off the right edge.
// The rail now stops above the bottom panel, and the editor wraps at the
// width the panel is drawn at (`Layout.stripWidth`).

/** A linked server, which is what puts the rail down the left. Nothing here dials it. */
const NEXT: ServerHeld = { name: 'next', link: 'live', said: null, asOf: 0, lines: [] }

function linked(): ServerSource {
  let shown: readonly ServerHeld[] = []
  return {
    open(changed) {
      shown = [NEXT]
      changed()
    },
    held: () => shown,
    act: async () => ({ outcome: { did: true, rev: 'r1', said: '' }, refused: null }),
    say: async () => {},
    interrupt: async () => {},
    forget: async (server) => ({ server, url: '', device: '', letGo: 'left' }),
    forgotten: async () => {},
    terminal: () => 'no terminals here',
    peek: async () => {
      throw new Error('nothing to peek at')
    },
    close: async () => {},
  }
}

/** Two rows' worth at eighty columns, each word its own so a cut one is missed. */
const TYPED = Array.from({ length: 18 }, (_, i) => `word${i}`).join(' ')

describe('the line you type to Tade, beside the machine rail', () => {
  let terminal: FakeTerminal
  const wired = windowUnderTest((one) => {
    terminal = one.terminal
  })
  const rows = () => screenOf(terminal.written)
  /** The box's rows between its rule and the buttons, as one run of words. */
  const typedOnScreen = () =>
    rows()
      .map((row) => row.trim())
      .join(' ')
  /** A row with the rail's edge in it, where the rail folded to its boxes puts it. */
  const besideRail = (row: string) => /[│┃]/.test(row[RAIL.boxes] ?? '')
  const railDrawn = () => rows().some((row, i) => i >= 2 && besideRail(row))

  it('wraps onto a second row and keeps every character on screen after switching tabs', async () => {
    await wired.client.openTerminal({ project: 'app' })
    terminal.rows = 40
    await wired.start({ linkedServers: linked() })
    await until('the rail down the left', railDrawn, 20_000)
    await until('the terminal tab', () => rows().some((row) => row.includes('terminal 1')))

    const line = wired.find('Ask Tade anything')
    wired.click(line.col, line.row)
    await until('the line open', () => rows().some((row) => row.includes('enter sends')))
    for (const char of TYPED) terminal.press(char)
    await until('the last word typed', () => typedOnScreen().includes('word17'))

    // Another tab in front, and back to the orchestrator's, as Amir did.
    const tab = wired.find('terminal 1')
    wired.click(tab.col + 1, tab.row)
    await until('the terminal in front', () => !rows().some((row) => row.includes('enter sends')))
    const back = wired.find('orchestrator')
    wired.click(back.col + 1, back.row)
    await until('the orchestrator in front', () =>
      rows().some((row) => row.includes('[ orchestrator ]')),
    )
    if (!rows().some((row) => row.includes('enter sends'))) {
      const again = wired.find('word0')
      wired.click(again.col, again.row)
    }
    await until('the line open again', () => rows().some((row) => row.includes('enter sends')))
    await until('every word still on screen', () => typedOnScreen().includes(TYPED))

    // Two rows of it, neither wider than the window, and the rail drawn above it all along.
    const holding = rows().filter((row) => row.includes('word'))
    expect(holding.length).toBe(2)
    for (const row of holding) expect(row.length).toBeLessThanOrEqual(terminal.columns)
    expect(holding.some(besideRail)).toBe(false)
    expect(railDrawn()).toBe(true)
  })
})
