import { afterEach, describe, expect, it } from 'vitest'
import { PanelOpens } from '../src/panel-opens.ts'
import { plainNone } from '../src/plain.ts'
import { ask, closeAll, pair, start } from './harness.ts'

afterEach(closeAll)

describe('away panel opens', () => {
  it('deduplicates refreshes per device and forgets the oldest device beyond the bound', () => {
    const panels = new PanelOpens()
    expect(panels.opened('one', 'settings')).toBe(true)
    expect(panels.opened('one', 'settings')).toBe(false)
    expect(panels.opened('two', 'settings')).toBe(true)
    expect(panels.opened('one', 'notes')).toBe(true)
    expect(panels.opened('one', 'settings')).toBe(true)
    for (let n = 0; n < 256; n++) panels.opened(`device-${n}`, 'settings')
    expect(panels.opened('two', 'settings')).toBe(true)
  })

  it('tells the window after a page read, not for every refresh', async () => {
    const one = await start(
      { acting: true },
      {
        plain: {
          read: async (page) => ({ ...plainNone(page, null), said: 'read' }),
        },
      },
    )
    const phone = await pair(one)
    const get = (path: string) => ask(one, path, { headers: { cookie: phone.cookie } })

    expect((await get('/api/plain/settings')).status).toBe(200)
    expect((await get('/api/plain/settings')).status).toBe(200)
    expect((await get('/api/plain/notes')).status).toBe(200)
    expect((await get('/api/plain/settings')).status).toBe(200)

    expect(one.told.filter((one) => one.type === 'panel_opened')).toEqual([
      { type: 'panel_opened', detail: { panel: 'settings', surface: 'away' } },
      { type: 'panel_opened', detail: { panel: 'notes', surface: 'away' } },
      { type: 'panel_opened', detail: { panel: 'settings', surface: 'away' } },
    ])
  })

  it('records a Settings section by its safe group name, not by a row path', async () => {
    const one = await start(
      { acting: true },
      { plain: { read: async (page) => plainNone(page, null) } },
    )
    const phone = await pair(one)
    const get = (path: string) => ask(one, path, { headers: { cookie: phone.cookie } })
    await get('/api/plain/settings?at=voice')
    await get('/api/plain/settings?at=voice')
    await get('/api/plain/settings?at=away')
    await get('/api/plain/settings?at=row/surfaces.web.push_details')

    expect(one.told.filter((one) => one.type === 'panel_opened')).toEqual([
      {
        type: 'panel_opened',
        detail: { panel: 'settings', surface: 'away', category: 'voice' },
      },
      {
        type: 'panel_opened',
        detail: { panel: 'settings', surface: 'away', category: 'away' },
      },
      { type: 'panel_opened', detail: { panel: 'settings', surface: 'away' } },
    ])
  })
})
