import { describe, expect, it } from 'vitest'
import { stillsOf, type Visit } from '../scripts/still.ts'
import { sheetFor } from '../scripts/still-css.ts'

// Amir's phone and Duo shots: the screens' navigation already has a Tade button,
// so the collapsed orchestrator line under the work is a second way to the same
// place. The root class is read from the browser's shape, never its name; the
// stylesheet takes the line's row away with it. A desk keeps its head; an open fold does not.

const HAS = new Set(['.nav-tade', '.terminals-tablet', '.on-talk', '.tade', '.grip-orch', '.mh'])
const DESK = new Set(['.on-talk', '.tade', '.grip-orch', '.mh'])
const HEAD = '.still-body.on-talk > .tade > .mh'
const REPLACED = '.nav-tade:not(.terminals-tablet)'

/** The last value a property is given for one selector, as the pictures scope it. */
function lastOf(sheet: string, selector: string, property: string, root = ''): string | null {
  const wanted = `.still-html.f${root} ${selector}`
  let found: string | null = null
  for (const rule of sheet.split('}')) {
    const at = rule.indexOf('{')
    if (at === -1) continue
    if (
      !rule
        .slice(0, at)
        .split(',')
        .some((one) => one.trim() === wanted)
    )
      continue
    for (const declaration of rule.slice(at + 1).split(';')) {
      const [name, ...value] = declaration.split(':')
      if (name?.trim() === property) found = value.join(':').trim()
    }
  }
  return found
}

describe('the orchestrator line beside the screens’ own navigation', () => {
  it('is gone off Tade’s page and its duplicate head is gone on it, with the row reclaimed', () => {
    const sheet = sheetFor({ width: 390, height: 844, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(sheet, '.still-body:not(.on-talk)', '--h-line', REPLACED)).toBe('0px')
    for (const selector of ['.tade', '.grip-orch'])
      expect(lastOf(sheet, `.still-body:not(.on-talk) > ${selector}`, 'display', REPLACED)).toBe(
        'none',
      )
    expect(lastOf(sheet, HEAD, 'display', REPLACED)).toBe('none')
    const rules = sheet.split('}').filter((rule) => rule.includes(REPLACED))
    expect(rules).toHaveLength(2)
    for (const rule of rules) {
      expect(rule).toContain(REPLACED)
      expect(rule).toContain('.still-body:not(.on-talk)')
    }
  })

  it('keeps the conversation head on a desk, where the navigation has no Tade button', () => {
    const desk = sheetFor({ width: 1440, height: 900, pointer: 'fine', scope: 'f' }, DESK)
    expect(desk).toMatch(/\.f \.mh\{[^}]*display: flex/)
    expect(lastOf(desk, HEAD, 'display')).toBeNull()
  })

  it('is declared where the navigation is drawn, with the tablet shape kept beside it', async () => {
    const at = { module: new URL('./still-world.ts', import.meta.url).href, name: 'TEST_WORLD' }
    const visit: Visit = {
      device: 'dev_7f3a9c21',
      width: 1280,
      height: 800,
      pointer: 'fine',
      paths: ['/'],
    }
    const [desk, phone, landscape, narrow, tablet, wide] = await stillsOf(at, [
      visit,
      { ...visit, width: 390, height: 844, pointer: 'coarse' },
      { ...visit, width: 844, height: 390, pointer: 'coarse' },
      { ...visit, width: 1000 },
      { ...visit, width: 820, height: 1180, pointer: 'coarse' },
      { ...visit, width: 1440 },
    ])
    expect(desk?.rootClass.split(' ')).not.toContain('nav-tade')
    expect(wide?.rootClass.split(' ')).not.toContain('nav-tade')
    for (const one of [phone, landscape, narrow, tablet])
      expect(one?.rootClass.split(' ')).toContain('nav-tade')
    expect(tablet?.rootClass.split(' ')).toContain('terminals-tablet')
    for (const one of [phone, landscape, narrow])
      expect(one?.rootClass.split(' ')).not.toContain('terminals-tablet')
  })
})
