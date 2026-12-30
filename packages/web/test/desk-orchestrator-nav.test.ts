import { describe, expect, it } from 'vitest'
import { stillsOf, type Visit } from '../scripts/still.ts'
import { sheetFor } from '../scripts/still-css.ts'

// Amir's phone and Duo shots: the screens' navigation already has a Tade button,
// so the collapsed orchestrator line under the work is a second way to the same
// place. The root class is read from the browser's shape, never its name; the
// stylesheet takes the line's row away with it. A desk and an open fold keep it.

const HAS = new Set(['.nav-tade', '.on-talk', '.tade', '.grip-orch'])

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
  it('is gone off Tade’s page and its row is reclaimed, never on Tade’s page', () => {
    const sheet = sheetFor({ width: 390, height: 844, pointer: 'coarse', scope: 'f' }, HAS)
    expect(lastOf(sheet, '.still-body:not(.on-talk)', '--h-line', '.nav-tade')).toBe('0px')
    for (const selector of ['.tade', '.grip-orch'])
      expect(lastOf(sheet, `.still-body:not(.on-talk) > ${selector}`, 'display', '.nav-tade')).toBe(
        'none',
      )
    const rules = sheet.split('}').filter((rule) => rule.includes('.nav-tade'))
    expect(rules).toHaveLength(2)
    for (const rule of rules) expect(rule).toContain('.still-body:not(.on-talk)')
  })

  it('is declared where the navigation is drawn, on a phone and a narrow window, not a desk', async () => {
    const at = { module: new URL('./still-world.ts', import.meta.url).href, name: 'TEST_WORLD' }
    const visit: Visit = {
      device: 'dev_7f3a9c21',
      width: 1280,
      height: 800,
      pointer: 'fine',
      paths: ['/'],
    }
    const [desk, phone, landscape, narrow, wide] = await stillsOf(at, [
      visit,
      { ...visit, width: 390, height: 844, pointer: 'coarse' },
      { ...visit, width: 844, height: 390, pointer: 'coarse' },
      { ...visit, width: 1000 },
      { ...visit, width: 1440 },
    ])
    expect(desk?.rootClass.split(' ')).not.toContain('nav-tade')
    expect(wide?.rootClass.split(' ')).not.toContain('nav-tade')
    for (const one of [phone, landscape, narrow])
      expect(one?.rootClass.split(' ')).toContain('nav-tade')
  })
})
