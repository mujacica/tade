import type { EventInput } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  type FaceCapabilities,
  NOBODY_LOOKING,
  ON_ANOTHER_MACHINE,
  ON_THIS_MACHINE,
} from '../src/faces.ts'
import { initialState } from '../src/model.ts'
import { openedPanel, panelOpenEvent } from '../src/panel-opened.ts'
import { evaluationsPanel } from '../src/panels/evaluations/state.ts'
import { settingsPanel } from '../src/panels/settings/state.ts'
import type { Panel } from '../src/panels.ts'
import { type AppOptions, wiringFor } from '../src/wire/context.ts'

describe('recording a TUI panel open', () => {
  it('distinguishes an open from a refresh, and a settings page from its category', () => {
    const evaluations = evaluationsPanel()
    expect(openedPanel(null, evaluations)).toEqual({ panel: 'evaluations' })
    expect(openedPanel(evaluations, { ...evaluations, scroll: 4 })).toBeNull()
    expect(openedPanel(evaluations, null)).toBeNull()

    const agents = settingsPanel('agents')
    const voice = settingsPanel('voice')
    const away = settingsPanel('away')
    // Both old section names draw in the same group, but they are different
    // pages for the usage ledger; `requested` keeps that distinction.
    expect(voice.category).toBe(away.category)
    expect(openedPanel(agents, { ...agents, row: 3 })).toBeNull()
    expect(openedPanel(agents, voice)).toEqual({ panel: 'settings', category: 'voice' })
    expect(openedPanel(voice, away)).toEqual({ panel: 'settings', category: 'away' })
    expect(panelOpenEvent(agents, voice)).toEqual({
      type: 'panel_opened',
      detail: { panel: 'settings', category: 'voice', surface: 'tui' },
    })
  })

  it('does not count coming back from a menu as opening the underlying panel', () => {
    const settings = settingsPanel()
    const menu = {
      kind: 'menu',
      subject: { kind: 'task', task: 'app/refunds' },
      title: 'Refunds',
      index: 0,
      scroll: 0,
      following: true,
      anchor: null,
      busy: false,
      back: settings,
    } as Panel
    expect(openedPanel(settings, menu)).toEqual({ panel: 'menu' })
    expect(openedPanel(menu, settings)).toBeNull()
  })

  it('appends after the state write, once for each real open', () => {
    let state = initialState()
    const appended: EventInput[] = []
    const client = {
      log: {
        append: async (event: EventInput) => {
          appended.push(event)
          return {}
        },
      },
      used: async () => {},
    }
    const wire = wiringFor({ client, now: () => 1 } as unknown as AppOptions, {
      state: () => state,
      put: (next) => {
        state = next
      },
      live: () => null,
      now: () => 1,
      layout: () => ({}),
      draw: () => {},
      typed: () => {},
      face: () => ON_THIS_MACHINE,
    })
    const evaluations = evaluationsPanel()
    wire.put({ ...state, panel: evaluations })
    expect(state.panel).toBe(evaluations)
    expect(appended).toEqual([
      { type: 'panel_opened', detail: { panel: 'evaluations', surface: 'tui' } },
    ])

    wire.put({ ...state, panel: { ...evaluations, scroll: 2 } })
    expect(appended).toHaveLength(1)
    wire.put({ ...state, panel: null })
    wire.put({ ...state, panel: evaluations })
    expect(appended).toHaveLength(2)
  })

  it('marks an attached face as away and records nothing where nobody is looking', () => {
    const make = (face: FaceCapabilities) => {
      let state = initialState()
      const appended: EventInput[] = []
      const wire = wiringFor(
        {
          client: {
            log: {
              append: async (event: EventInput) => {
                appended.push(event)
                return {}
              },
            },
            used: async () => {},
          },
          now: () => 1,
        } as unknown as AppOptions,
        {
          state: () => state,
          put: (next) => {
            state = next
          },
          live: () => null,
          now: () => 1,
          layout: () => ({}),
          draw: () => {},
          typed: () => {},
          face: () => face,
        },
      )
      return { wire, appended, state: () => state }
    }
    const evaluations = evaluationsPanel()
    const away = make(ON_ANOTHER_MACHINE)
    away.wire.put({ ...away.state(), panel: evaluations })
    expect(away.appended).toEqual([
      { type: 'panel_opened', detail: { panel: 'evaluations', surface: 'away' } },
    ])

    const nobody = make(NOBODY_LOOKING)
    nobody.wire.put({ ...nobody.state(), panel: evaluations })
    expect(nobody.appended).toEqual([])
  })

  it('says when the trace cannot be written, without losing the panel', async () => {
    const make = (append: (event: EventInput) => unknown) => {
      let state = initialState()
      const wire = wiringFor(
        {
          client: { log: { append }, used: async () => {} },
          now: () => 1,
        } as unknown as AppOptions,
        {
          state: () => state,
          put: (next) => {
            state = next
          },
          live: () => null,
          now: () => 1,
          layout: () => ({}),
          draw: () => {},
          typed: () => {},
          face: () => ON_THIS_MACHINE,
        },
      )
      return { wire, state: () => state }
    }
    const evaluations = evaluationsPanel()
    for (const append of [
      () => Promise.reject(new Error('disk full')),
      () => {
        throw new Error('disk full')
      },
    ]) {
      const { wire, state } = make(append)
      wire.put({ ...state(), panel: evaluations })
      await Promise.resolve()
      expect(state().panel).toBe(evaluations)
      expect(state().notice).toContain('disk full')
    }
  })
})
