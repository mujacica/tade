import { ConfigSchema } from '@tade/core'
import { oweSetup, putSetupAway, setupLater } from '@tade/workbench/setup-later'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  type AppState,
  initialState,
  type TaskSnapshot,
  withProjects,
  withTasks,
} from '../../src/model.ts'
import { draw } from '../../src/view.ts'
import { widthOf } from '../../src/width.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { SetupRest } from '../../src/wire/setup-rest.ts'

// What the first run left out, offered once in the window: only where it is
// owed, only once an agent works, and never again once it is put away.

const at = (state: TaskSnapshot['state']): AppState =>
  withTasks(withProjects(initialState(), ['shop']), [
    { task: 'shop/refunds', state, lane: 'shop/refunds/agent' },
  ])

function windowOn(home: string, state: AppState = at('working')) {
  let now = state
  const opened: string[] = []
  const wire = {
    opts: { home, config: ConfigSchema.parse({}) },
    get state() {
      return now
    },
    put: (next: AppState) => {
      now = next
    },
    now: () => 1_000,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const rest = new SetupRest(wire, {
    run: async (action) => void opened.push(action),
    openSettings: async (page) => void opened.push(page),
  })
  rest.recall()
  return { rest, opened, state: () => now, put: wire.put }
}

const choose = (rest: SetupRest, item: string) =>
  rest.menus()['setup-rest']?.choose({ kind: 'setup-rest' }, item)

describe('whether the rest is offered', () => {
  it('waits for an agent to work, and then stays', () => {
    const home = tmp('tade-setup-rest-')
    oweSetup(home)
    const win = windowOn(home, at('review'))
    expect(win.rest.facts()).toEqual({})
    win.put(at('working'))
    expect(win.rest.facts()).toEqual({ setupRest: true })
    win.put(at('review'))
    expect(win.rest.facts()).toEqual({ setupRest: true })
  })

  it('is never offered to somebody who set up before', () => {
    expect(windowOn(tmp('tade-setup-rest-')).rest.facts()).toEqual({})
  })

  it('stays away once put away, in this window and the next', () => {
    const home = tmp('tade-setup-rest-')
    oweSetup(home)
    const win = windowOn(home)
    expect(win.rest.facts()).toEqual({ setupRest: true })
    win.rest.actions()['setup-rest-away']?.('')
    expect(win.rest.facts()).toEqual({})
    // Nor does a later setup owe it again.
    oweSetup(home)
    expect(setupLater(home)).toBe('away')
    expect(windowOn(home).rest.facts()).toEqual({})
  })

  it('is put away by going through the rest in `tade setup`', () => {
    const home = tmp('tade-setup-rest-')
    oweSetup(home)
    putSetupAway(home)
    expect(windowOn(home).rest.facts()).toEqual({})
  })
})

describe('what it opens', () => {
  it('is a menu of the pages that hold the rest', async () => {
    const home = tmp('tade-setup-rest-')
    oweSetup(home)
    const win = windowOn(home)
    win.rest.actions()['setup-rest']?.('', { row: 3, col: 1 })
    expect(win.state().panel).toMatchObject({ kind: 'menu', subject: { kind: 'setup-rest' } })
    await choose(win.rest, 'where')
    await choose(win.rest, 'judge')
    expect(win.opened).toEqual(['agents', 'extensions'])
    expect(win.state().panel).toMatchObject({ kind: 'extensions', chosen: 'jev' })
  })
})

describe('the line', () => {
  const drawn = (width: number, setupRest?: boolean) =>
    draw(at('working'), { width, height: 24, screen: '', setupRest })
  const presses = (width: number, name: string) =>
    drawn(width, true).hits.filter(
      (hit) => hit.target.kind === 'action' && hit.target.name === name,
    )

  it('is drawn and pressed at any width, and moves nothing', () => {
    for (const width of [40, 80, 140]) {
      const { rows } = drawn(width, true)
      const without = drawn(width).rows
      expect(rows.join('\n'), String(width)).toContain('Set up the rest')
      expect(rows.filter((row, i) => row !== without[i]).length, String(width)).toBe(1)
      expect(rows.map(widthOf)).toEqual(without.map(widthOf))
      expect(presses(width, 'setup-rest')).toHaveLength(1)
      expect(presses(width, 'setup-rest-away')).toHaveLength(1)
    }
  })

  it('is not there where nothing is owed', () => {
    expect(drawn(80).rows.join('\n')).not.toContain('Set up the rest')
  })
})
