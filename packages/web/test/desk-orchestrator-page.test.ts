import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stillsOf, type Visit } from '../scripts/still.ts'

// ⤢ still gives the conversation the whole page. Its top bar keeps the orchestrator tabs at the
// left and Find at the right: no project row, To-do or Documents. A tile press opens the panel
// instead, leaving the page behind (Amir, 1 Jan). The page is the real `boot.js`.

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

describe('the orchestrator’s whole page and its tile', () => {
  it('has the whole page when ⤢ is pressed', async () => {
    const [before, tade, northwind, inbox] = await stillsOf(AT, [
      DESK,
      { ...DESK, presses: ['Tade on the whole page'] },
      {
        ...DESK,
        // Select Northwind in the panel; ⤢, not that tile press, makes its page whole.
        presses: [{ link: 'Northwind ' }, 'Northwind on the whole page'],
      },
      { ...DESK, paths: ['/'], presses: ['Tade on the whole page'] },
    ])
    expect(before?.bodyClass.split(' ')).not.toContain('on-talk')
    for (const one of [tade, northwind, inbox])
      expect(one?.bodyClass.split(' ')).toContain('on-talk')
  })

  it('keeps the page behind when an orchestrator tile is pressed', async () => {
    const [agents, inbox, agentsPressed, inboxPressed] = await stillsOf(AT, [
      DESK,
      { ...DESK, paths: ['/'] },
      { ...DESK, presses: [{ link: 'Tade ' }] },
      { ...DESK, paths: ['/'], presses: [{ link: 'Tade ' }] },
    ])
    for (const [before, after, mark] of [
      [agents, agentsPressed, 'on-agents'],
      [inbox, inboxPressed, 'on-inbox'],
    ] as const) {
      expect(after?.bodyClass.split(' ')).toContain(mark)
      expect(after?.bodyClass.split(' ')).not.toContain('on-talk')
      expect(projectsOn(after?.body ?? '')).toEqual(projectsOn(before?.body ?? ''))
    }
  })

  it('keeps the project row, To-do and Documents out of the orchestrator bar', () => {
    const css = readFileSync(new URL('../src/assets/next/team.css', import.meta.url), 'utf8')
    const hiding = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((one) => one[2]?.includes('display: none'))
      .map((one) => one[1]?.trim() ?? '')
    const bar = 'body.on-talk:has(.top-team:not([hidden])) :is(.top-tabs, .top-team .team-todos)'
    // One rule, without an `on-tades` exception or a width exception, hides the project row and
    // both top-bar lists. Narrow layouts move the lists into the panel instead (`team-screen.js`).
    expect(hiding.filter((one) => one.includes('.top-tabs'))).toEqual([bar])
    expect(hiding.filter((one) => one.includes('.top-team .team-todos'))).toEqual([bar])
    expect(css).not.toContain('on-tades')
  })
})
