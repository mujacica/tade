import { describe, expect, it } from 'vitest'
import type { PanelOutcome } from '../src/panels/outcome.ts'
import {
  type KeysPanel,
  keysClick,
  keysKey,
  keysPanel,
  keyWrite,
  SHEET_KEYS,
} from '../src/panels/small/state.ts'

// The keys sheet (F1) is where Tade's keys are changed: Settings has no page
// of them. Walking it, choosing a key by pressing it, and what it writes.

const sheet = (out: PanelOutcome): KeysPanel => {
  if (out.panel?.kind !== 'keys') throw new Error('the sheet closed')
  return out.panel
}
const at = (path: string) => SHEET_KEYS.findIndex((one) => one.path === path)
const SEARCH = 'surfaces.window.keys.search'

describe('the keys sheet', () => {
  it('lists every key the window keeps, the number keys first', () => {
    expect(SHEET_KEYS[0]?.path).toBe('surfaces.window.keys.agent_by_number')
    expect(SHEET_KEYS.map((one) => one.path)).toContain(SEARCH)
    expect(SHEET_KEYS.map((one) => one.path)).toContain('surfaces.window.keys.agent_by_number')
  })

  it('opens on the key search found, and on the first otherwise', () => {
    expect(keysPanel(SEARCH).row).toBe(at(SEARCH))
    expect(keysPanel().row).toBe(0)
  })

  it('walks with the arrows and stops at either end', () => {
    expect(sheet(keysKey(keysPanel(), 'up')).row).toBe(0)
    expect(sheet(keysKey(keysPanel(), 'down')).row).toBe(1)
    const last = { ...keysPanel(), row: SHEET_KEYS.length - 1 }
    expect(sheet(keysKey(last, 'down')).row).toBe(SHEET_KEYS.length - 1)
  })

  it('waits for a key on enter, and writes the one pressed on enter again', () => {
    const asking = sheet(keysKey(keysPanel(SEARCH), 'enter'))
    expect(asking.capture).toEqual({ path: SEARCH, key: null })
    const pressed = sheet(keysKey(asking, 'ctrl+g'))
    expect(pressed.capture?.key).toBe('ctrl+g')
    const out = keysKey(pressed, 'enter')
    expect(out).toMatchObject({ submit: true, choice: keyWrite(SEARCH, 'ctrl+g') })
    expect(sheet(out).capture).toBeNull()
  })

  it('puts back a key half chosen on escape, and closes on the next', () => {
    const asking = sheet(keysKey(keysPanel(SEARCH), 'enter'))
    const back = sheet(keysKey(asking, 'escape'))
    expect(back.capture).toBeNull()
    expect(keysKey(back, 'escape').panel).toBeNull()
  })

  it('walks a number key’s modifier rather than waiting for a key', () => {
    const path = 'surfaces.window.keys.agent_by_number'
    const out = keysKey(keysPanel(path), 'right', { agent_by_number: 'ctrl' })
    expect(out).toMatchObject({ submit: true, choice: keyWrite(path, 'alt') })
    const back = keysKey(keysPanel(path), 'left', { agent_by_number: 'ctrl' })
    expect(back.choice).toBe(keyWrite(path, 'off'))
  })

  it('asks for a key when its caps are clicked, and uses a suggestion', () => {
    const asking = sheet(keysClick(keysPanel(), `capture:${SEARCH}`))
    expect(asking.row).toBe(at(SEARCH))
    expect(asking.capture).toEqual({ path: SEARCH, key: null })
    const suggested = sheet(keysClick(asking, 'capture-suggest:f5'))
    expect(keysClick(suggested, 'capture-use').choice).toBe(keyWrite(SEARCH, 'f5'))
    expect(sheet(keysClick(suggested, 'capture-cancel')).capture).toBeNull()
  })

  it('still reads on with the page keys', () => {
    expect(keysKey(keysPanel(), 'pageDown').scroll).toBe(10)
  })
})
