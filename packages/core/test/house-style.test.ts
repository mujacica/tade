import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { HouseStyleSchema, houseLook, TADE_STYLE } from '../src/house-style.ts'
import {
  approveHouseDraft,
  dropHouseDraft,
  houseDraftOf,
  houseDraftPath,
  houseStyleOf,
  houseStylePath,
  parseHouseStyle,
  writeHouseDraft,
} from '../src/house-style-file.ts'

const ACME = HouseStyleSchema.parse({
  name: 'Acme',
  colours: { light: { paper: '#ffffff', ink: '#111111', accent: '#d6249f' } },
})

describe('a house style', () => {
  it('is refused where its words could not be read, and says which and by how much', () => {
    const made = HouseStyleSchema.safeParse({
      name: 'Faint',
      colours: { light: { paper: '#fff', ink: '#111', accent: '#ffd400' } },
    })
    expect(made.error?.issues.map((one) => [one.path.join('.'), one.message])).toEqual([
      ['colours.light.link', expect.stringMatching(/is 1\.\d:1, and words need 4\.5:1.*`link`/)],
    ])
  })

  it('takes nothing a stylesheet could be broken out of with', () => {
    for (const bad of [
      { ...ACME, type: { body: 'Inter"; } body { display: none' } },
      { ...ACME, colours: { light: { ...ACME.colours.light, paper: 'url(//evil)' } } },
      { ...ACME, logo: 'https://example.com/logo.png' },
    ])
      expect(HouseStyleSchema.safeParse(bad).success).toBe(false)
  })

  it('makes the colours a style left out from the ones it gave', () => {
    const look = houseLook(ACME)
    expect(look.light).toMatchObject({ link: '#d6249f', line: '#dedede' })
    expect(look).toMatchObject({ dark: null, body: null, logo: null })
  })

  it('is Tade’s own colours as the Desk has them', async () => {
    const css = await readFile(
      new URL('../../web/src/assets/next/desk.css', import.meta.url),
      'utf8',
    )
    for (const shade of [TADE_STYLE.colours.light, TADE_STYLE.colours.dark])
      for (const colour of Object.values(shade ?? {})) expect(css).toContain(colour)
  })
})

describe('a project’s house style file', () => {
  it('is Tade’s own where there is none, or where its own does not read, and says so', async () => {
    const home = await tmp('tade-house-')
    expect(await houseStyleOf(home, 'shop')).toEqual({
      style: TADE_STYLE,
      own: false,
      problem: null,
    })
    await mkdir(dirname(houseStylePath(home, 'shop')), { recursive: true })
    await writeFile(houseStylePath(home, 'shop'), 'name: [')
    expect((await houseStyleOf(home, 'shop')).problem).toBeTruthy()
    expect(parseHouseStyle('3')).toMatchObject({ problem: expect.stringMatching(/^the style: /) })
  })

  it('is a draft drawn by nothing until the one they saw is approved', async () => {
    const home = await tmp('tade-house-')
    const first = await writeHouseDraft(home, 'shop', ACME)
    expect((await houseStyleOf(home, 'shop')).own).toBe(false)
    const second = await writeHouseDraft(home, 'shop', { ...ACME, name: 'Acme again' })
    await expect(approveHouseDraft(home, 'shop', first.mark)).rejects.toThrow('ask again')
    await approveHouseDraft(home, 'shop', second.mark)
    expect(await houseStyleOf(home, 'shop')).toMatchObject({
      own: true,
      style: { name: 'Acme again' },
    })
    expect(await houseDraftOf(home, 'shop')).toBeNull()
    const third = await writeHouseDraft(home, 'shop', ACME)
    await writeFile(houseDraftPath(home, 'shop'), 'name: 1')
    await expect(approveHouseDraft(home, 'shop', third.mark)).rejects.toThrow()
    await dropHouseDraft(home, 'shop')
    expect(await houseDraftOf(home, 'shop')).toBeNull()
  })
})
