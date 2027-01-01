import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stillsOf, type Visit } from '../scripts/still.ts'

// An orchestrator pressed on a desk's rail is its conversation on the whole page, with its own
// projects along the top (Kenan, 2 Jan: "when clicked in sidebar only opens part of the window",
// "I do not see projects we have for that orchestrator anymore", "we do not see ToDos or Documents
// anywhere"). The page is the real `boot.js`.

const AT = { module: new URL('./still-world.ts', import.meta.url).href, name: 'TALKS_WORLD' }
const DESK: Visit = {
  device: 'dev_7f3a9c21',
  width: 1440,
  height: 900,
  pointer: 'fine',
  paths: ['/?v=agents'],
}

/** The names on the project row along the top. */
const projectsOn = (body: string) => {
  const row = /class="top-tabs"[\s\S]*?<\/nav>/.exec(body)?.[0] ?? ''
  return [...row.matchAll(/class="ptab-name"[^>]*>([^<]*)</g)].map((one) => one[1])
}

describe('an orchestrator pressed on a desk’s rail', () => {
  it('has the whole page, with its own projects and no other’s along the top', async () => {
    const [before, tade, northwind, inbox] = await stillsOf(AT, [
      DESK,
      { ...DESK, presses: [{ link: 'Tade ' }] },
      { ...DESK, presses: [{ link: 'Northwind ' }] },
      { ...DESK, paths: ['/'], presses: [{ link: 'Tade ' }] },
    ])
    expect(before?.bodyClass.split(' ')).not.toContain('on-talk')
    expect(projectsOn(before?.body ?? '').length).toBeGreaterThan(4)
    for (const one of [tade, northwind, inbox])
      expect(one?.bodyClass.split(' ')).toEqual(expect.arrayContaining(['on-talk', 'on-tades']))
    for (const one of [tade, inbox])
      expect(projectsOn(one?.body ?? '').sort()).toEqual(['fieldnotes-ios', 'lumen-cli'])
    expect(projectsOn(northwind?.body ?? '').sort()).toEqual(['harbor-web', 'parcel-api'])
  })

  it('draws its projects where there are several, and its To-do and Documents always', () => {
    const css = readFileSync(new URL('../src/assets/next/team.css', import.meta.url), 'utf8')
    const hiding = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((one) => one[2]?.includes('display: none'))
      .map((one) => one[1]?.trim() ?? '')
    const projects = hiding.filter((one) => one.includes('.top-tabs'))
    expect(projects).toHaveLength(1)
    expect(projects[0]).toContain(':not(.on-tades)')
    // Only `hidden`, which another machine's lists have, takes the two links away.
    expect(hiding.filter((one) => one.includes('.team-todos'))).toEqual(['.team-todos[hidden]'])
  })
})
