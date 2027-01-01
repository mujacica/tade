import { describe, expect, it } from 'vitest'
import { HOME } from '../src/assets/next/place.js'
import { glanceOf, glanceSplit, projectView } from '../src/assets/next/work.js'
import { only, ready, waits } from './desk-plan-world.ts'
import { NOW } from './fixtures.ts'

// What a project's page says at its top, over rows put through the projection a phone gets.

describe('a project at a glance', () => {
  it('counts what needs you, who works, what is queued and what starts next', () => {
    const { store, rows } = only(
      [ready('first'), waits('second', ['first'])],
      [{ id: 'app/busy', state: 'working', mark: 'working', lane: 'running' }],
    )
    const view = projectView(store, rows, 'app', HOME, NOW)
    const tiles = new Map(glanceOf(view, NOW).map((one) => [one.key, one]))
    expect(tiles.get('work')?.n).toBe(1)
    expect(tiles.get('queue')?.n).toBe(2)
    expect(tiles.get('queue')?.said).toBe('Next: first')
    expect(tiles.get('need')?.n).toBe(0)
    // Before the list of checks is read, nothing is said green.
    expect(tiles.get('checks')?.shown).toBe('—')
  })

  it('draws a tile only where there is something to say, and the rest as one line', () => {
    const { store, rows } = only(
      [ready('first')],
      [{ id: 'app/busy', state: 'working', mark: 'working', lane: 'running' }],
    )
    const split = glanceSplit(glanceOf(projectView(store, rows, 'app', HOME, NOW), NOW))
    // The fixture's desk finished something today, so that is a tile too.
    expect(split.tiles.map((one) => one.key)).toEqual(['work', 'queue', 'done'])
    // A known nought is left out; a figure nobody could say is still said.
    expect(split.rest).toBe('Checks: —')
  })

  it('says the checks as the list under it says them', () => {
    const { store, rows } = only([])
    const view = projectView(store, rows, 'app', HOME, NOW)
    const red = { word: 'Red', said: 'tests, lint.', group: 'fail' }
    const checks = glanceOf(view, NOW, [red]).find((one) => one.key === 'checks')
    expect(checks).toMatchObject({ shown: 'Red', said: 'tests, lint', tone: 'fail' })
  })
})
