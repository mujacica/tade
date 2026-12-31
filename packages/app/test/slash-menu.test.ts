import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import { type Action, matchActions } from '../src/commands.ts'
import {
  type AppState,
  initialState,
  menuPicked,
  scrollBy,
  setDictation,
  withProjects,
} from '../src/model.ts'
import { reachOf } from '../src/scroll.ts'
import { menuMore } from '../src/view/slash-menu.ts'
import { draw } from '../src/view.ts'

// The `/` menu lists every command and then the skills, which are more rows
// than the bottom panel has. It is a window over them that follows the pick —
// moved by the arrows and the wheel — and its last row says what is below,
// so the skills after twenty-odd commands are never simply missing.

const skills: Action[] = Array.from({ length: 12 }, (_, i) => ({
  name: `/skill-${i}`,
  about: `does ${i}`,
  ready: true,
  skill: true,
}))

const opened = (): AppState =>
  setDictation(withProjects(initialState(), ['checkout']), '/') as AppState

const frame = { width: 120, height: 34, screen: '', slashSkills: skills }

const text = (state: AppState) => draw(state, frame).rows.map((row) => stripTerminalSequences(row))

describe('what is out of view in the / menu', () => {
  it('counts what is below by kind, and what went off the top', () => {
    const commands = [{ kind: 'command' as const }]
    const skilled = skills.map(() => ({ kind: 'skill' as const }))
    expect(menuMore(0, [...commands, ...skilled])).toBe('↓ 1 command · 12 skills')
    expect(menuMore(0, skilled.slice(0, 1))).toBe('↓ 1 skill')
    expect(menuMore(4, skilled)).toBe('↑ 4   ↓ 12 skills')
    expect(menuMore(4, [])).toBe('↑ 4')
    expect(menuMore(0, [])).toBe('')
  })

  it('says how many skills are below the commands before anything is typed', () => {
    const rows = text(opened())
    expect(rows.some((row) => /↓ \d+ commands · 12 skills/.test(row))).toBe(true)
    // The first commands are what is in view, as they always were.
    expect(rows.some((row) => row.includes('/new'))).toBe(true)
    expect(rows.some((row) => row.includes('/skill-0'))).toBe(false)
  })

  it('draws no hint and no bar where everything fits', () => {
    const rows = text(setDictation(opened(), '/skill-1') as AppState)
    expect(rows.some((row) => row.includes('/skill-1'))).toBe(true)
    expect(rows.some((row) => /↓ \d/.test(row))).toBe(false)
  })
})

describe('moving through the / menu', () => {
  const total = matchActions(opened(), '/', skills).length

  it('keeps the pick in view, moving the window only as far as it must', () => {
    const shown = 10
    let state = opened()
    state = menuPicked(state, 9, total, shown)
    expect([state.menuPick, state.menuTop]).toEqual([9, 0])
    state = menuPicked(state, 1, total, shown)
    expect([state.menuPick, state.menuTop]).toEqual([10, 1])
    state = menuPicked(state, -5, total, shown)
    expect([state.menuPick, state.menuTop]).toEqual([5, 1])
    // Never past either end.
    expect(menuPicked(state, 999, total, shown).menuPick).toBe(total - 1)
    expect(menuPicked(state, -999, total, shown)).toMatchObject({ menuPick: 0, menuTop: 0 })
  })

  it('reaches the last skill with the arrows, and shows it picked', () => {
    const reach = reachOf(draw(opened(), frame).hits, 'menu')
    const state = menuPicked(opened(), total, total, reach.shown)
    const rows = text(state)
    expect(rows.some((row) => row.startsWith('›/skill-11'))).toBe(true)
    expect(rows.some((row) => /↑ \d/.test(row))).toBe(true)
    expect(rows.some((row) => /↓ \d/.test(row))).toBe(false)
  })

  it('is a region the wheel scrolls, with a bar that says how far', () => {
    const drawn = draw(opened(), frame)
    const reach = reachOf(drawn.hits, 'menu')
    expect(reach.total).toBe(total)
    expect(reach.shown).toBeLessThan(total)
    expect(
      drawn.hits.some((hit) => hit.target.kind === 'scroll' && hit.target.area === 'menu'),
    ).toBe(true)
  })

  it('moves its window with the wheel, and brings the pick along so it stays in view', () => {
    const reach = reachOf(draw(opened(), frame).hits, 'menu')
    const picked = menuPicked(opened(), 2, total, reach.shown)
    const wheeled = scrollBy(picked, 'menu', 6, reach)
    expect(wheeled.menuTop).toBe(6)
    expect(wheeled.menuPick).toBe(6)
    // The drawing follows: what is at the top is the seventh command, and it is picked.
    const listed = matchActions(opened(), '/', skills)
    expect(text(wheeled).some((row) => row.startsWith(`›${listed[6]?.name}`))).toBe(true)
    // Never past the end.
    expect(scrollBy(picked, 'menu', 999, reach).menuTop).toBe(total - reach.shown)
  })

  it('starts again at the top whenever what is typed changes', () => {
    const moved = menuPicked(opened(), 20, total, 10)
    expect(setDictation(moved, '/s')).toMatchObject({ menuPick: 0, menuTop: 0 })
    // The same text again is no change, and keeps where it was.
    expect(setDictation(moved, '/')).toBe(moved)
  })
})
