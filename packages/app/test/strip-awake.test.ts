import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import type { Target } from '../src/hits.ts'
import { RAIL } from '../src/layout.ts'
import { initialState, type TaskSnapshot, withProjects, withTasks } from '../src/model.ts'
import { BUTTONS, GLYPHS, glyphed, labelled } from '../src/view/foot.ts'
import { keyShown } from '../src/view/rail.ts'
import { draw, renderApp } from '../src/view.ts'
import { widthOf } from '../src/width.ts'

// The anti-sleep hold, in the strip beside the sound.
//
// What is held here is that the button says the *state* and not the wish: on a
// machine with nothing to hold sleep off with, the setting can say yes and the
// machine still sleeps, and a button that read the setting would be claiming
// the laptop is awake because somebody asked for it to be.

/** The same row without its colour, so a label can be looked for in it. */
const plain = (row: string) =>
  row.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')

const tasks: TaskSnapshot[] = [
  { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
]

const state = () => withTasks(withProjects(initialState(), ['checkout']), tasks)

/**
 * The bottom row of a window too narrow for the rail (`RAIL.always`), which is
 * where the buttons are drawn as words; on a wider one they are at the rail's
 * foot as glyphs (`glyphed`, below).
 */
const strip = (awake: Frame['awake']): string => {
  const rows = renderApp(state(), { width: 90, height: 24, screen: '', awake })
  return plain(rows[rows.length - 1] ?? '')
}

const button = (action: string) => BUTTONS.find((one) => one.action === action)

describe('the hold, in the strip', () => {
  it('offers to hold sleep off, quietly, while nothing is held', () => {
    // Grey and not green: `go` is the press the window would like next, and an
    // anti-sleep hold is deliberately not one Tade asks anybody for.
    expect(
      labelled(button('awake') ?? BUTTONS[0]!, { awake: { held: false, problem: null } }),
    ).toEqual({ label: 'Keep awake', look: 'rest' })
    expect(strip({ held: false, problem: null })).toContain('Keep awake')
  })

  it('goes loud while sleep is being held off, and offers the way out', () => {
    // The state worth seeing from across the room, and the red is the press:
    // it stops something, exactly as the red beside it does.
    expect(
      labelled(button('awake') ?? BUTTONS[0]!, { awake: { held: true, problem: null } }),
    ).toEqual({ label: 'Let it sleep', look: 'danger' })
    const row = strip({ held: true, problem: null })
    expect(row).toContain('Let it sleep')
    expect(row).not.toContain('Keep awake')
  })

  it('says what is missing where there is nothing to hold it with', () => {
    // Rather than a grey button that looks exactly like one that works. Still
    // grey and still something to press: pressing it is how the reason is read.
    const frame: Pick<Frame, 'awake'> = {
      awake: { held: false, problem: 'nothing here holds sleep off' },
    }
    expect(labelled(button('awake') ?? BUTTONS[0]!, frame)).toEqual({
      label: 'No caffeinate',
      look: 'rest',
    })
    expect(strip(frame.awake)).toContain('No caffeinate')
  })

  it('draws the plain offer in a frame nothing looked for it in', () => {
    // The goldens and the README's pictures are drawn from made-up frames, and
    // what they must not do is differ by which machine drew them.
    expect(labelled(button('awake') ?? BUTTONS[0]!, {})).toEqual({
      label: 'Keep awake',
      look: 'rest',
    })
  })

  it('is something to click, like everything else in the strip', () => {
    const { hits } = draw(state(), { width: 100, height: 24, screen: '' })
    const pressable = hits.filter(
      (hit) => hit.target.kind === 'action' && hit.target.name === 'awake',
    )
    expect(pressable.length).toBeGreaterThan(0)
  })
})

describe('the buttons at the rail’s foot', () => {
  const wide = (over: Partial<Frame> = {}, hover: Target | null = null) =>
    draw({ ...state(), hover }, { width: 120, height: 30, screen: '', ...over })

  it('leaves the bottom row to the figures, and puts each button at the foot of the rail', () => {
    const { rows, hits } = wide()
    expect(plain(rows.at(-1) ?? '')).not.toContain('Settings')
    for (const button of BUTTONS) {
      const at = hits.filter(
        (hit) => hit.target.kind === 'action' && hit.target.name === button.action,
      )
      expect(at.length, button.action).toBeGreaterThan(0)
      // On the rail, in the rows just above the bottom panel's tabs.
      for (const hit of at) expect(hit.from).toBeLessThan(RAIL.boxes)
    }
  })

  it('draws a glyph each, one cell wide, the hold red and filled while it is held', () => {
    expect(glyphed(button('settings') ?? BUTTONS[0]!, {}).glyph).toBe('≡')
    expect(glyphed(button('extensions') ?? BUTTONS[0]!, {}).glyph).toBe('▦')
    expect(glyphed(button('awake') ?? BUTTONS[0]!, {}).glyph).toBe('○')
    expect(
      glyphed(button('awake') ?? BUTTONS[0]!, { awake: { held: true, problem: null } }),
    ).toMatchObject({ glyph: '●', look: 'danger' })
    expect(
      glyphed(button('awake') ?? BUTTONS[0]!, { awake: { held: false, problem: 'no caffeinate' } }),
    ).toMatchObject({ glyph: '⊘', says: 'no caffeinate' })
    // One terminal cell each, in the width table: a glyph a font draws wider breaks the column.
    for (const glyph of Object.values(GLYPHS)) expect(widthOf(glyph), glyph).toBe(1)
  })

  it('opens no card under the pointer: its key is said dim at the row’s edge instead', () => {
    const settings: Target = { kind: 'action', name: 'settings' }
    const pointed = plain(wide({}, settings).rows.join('\n'))
    expect(pointed).not.toContain('see and change what Tade has been told')
    expect(pointed).not.toContain('[ ctrl ] + [ , ]')
    // Nothing is laid over the window: the rows drawn are the rows drawn without the pointer,
    // but for the row under it being lit.
    expect(wide({}, settings).rows.length).toBe(wide().rows.length)
    const open = draw(
      { ...state(), sizes: { railWidth: RAIL.most } },
      { width: 140, height: 30, screen: '' },
    )
    const text = plain(open.rows.join('\n'))
    expect(text).toMatch(/Extensions +⌃⇧E/)
    expect(text).toMatch(/Settings +⌃,/)
    expect(keyShown('ctrl+shift+e')).toBe('⌃⇧E')
    expect(keyShown('Settings › This machine')).toBe('')
    expect(keyShown(null)).toBe('')
  })

  it('names them beside their boxes where the rail is open, with a row of room above and below', () => {
    const open = draw(
      { ...state(), sizes: { railWidth: RAIL.most } },
      { width: 140, height: 30, screen: '', extensionsNeedYou: 2 },
    )
    const rows = open.rows.map(plain)
    const text = rows.join('\n')
    expect(text).toMatch(/\[ ▦ \] Extensions \(2\)/)
    expect(text).toMatch(/\[ ≡ \] Settings/)
    expect(text).toMatch(/\[ ○ \] Keep awake/)
    // A blank row between the rule and Extensions, and between Keep awake and the bottom tabs.
    const first = rows.findIndex((row) => row.includes('Extensions'))
    const last = rows.findIndex((row) => row.includes('Keep awake'))
    const rail = (row: string | undefined) => (row ?? '').slice(0, RAIL.most).trim()
    expect(rail(rows[first - 1])).toBe('')
    expect(rail(rows[first - 2])).toMatch(/^─+$/)
    expect(rail(rows[last + 1])).toBe('')
  })
})
