import { readFileSync } from 'node:fs'
import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it, vi } from 'vitest'

// The goldens are drawn on a Mac and checked on Linux in CI, so a screen that
// reads the platform — an unnamed machine is `laptop` on one and `server` on
// the other (`machineNameByDefault`) — is red on whichever it was not drawn
// on. This draws every screen as the other platform would and holds it to the
// same plain goldens, so that is found on the machine that drew them.

const OTHER = process.platform === 'darwin' ? 'linux' : 'darwin'

describe('the screens', () => {
  it(`draw the same as on ${OTHER}`, async () => {
    // Loaded once as this platform, so what is chosen at import by the real
    // one (a native module's binary) is already chosen.
    await import('./screens/scenarios.ts')
    const real = process.platform
    Object.defineProperty(process, 'platform', { value: OTHER })
    vi.resetModules()
    try {
      const { SCENARIOS } = await import('./screens/scenarios.ts')
      const { draw } = await import('../src/view.ts')
      const differ = SCENARIOS.filter((scenario) => {
        const rows = draw(scenario.state, scenario.frame).rows
        const plain = `${rows.map((row) => stripTerminalSequences(row)).join('\n')}\n`
        const golden = new URL(`screens/__screens__/${scenario.name}.txt`, import.meta.url)
        return plain !== readFileSync(golden, 'utf8')
      }).map((scenario) => scenario.name)
      expect(differ, `screens drawn differently on ${OTHER}`).toEqual([])
    } finally {
      Object.defineProperty(process, 'platform', { value: real })
    }
  })
})
