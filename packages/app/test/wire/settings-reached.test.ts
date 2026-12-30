import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState } from '../../src/model.ts'
import { settingsPanel } from '../../src/panels/settings/state.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Settings } from '../../src/wire/settings.ts'
import { until } from './harness.ts'

// What a linked project's agents reached for, on Settings › Projects in the window: read out of the
// journal while the page is open (`folder-reports.ts`), and Allow and Block written through the
// one write every row goes through. Built by hand, as `settings-harness.test.ts` is: what is under
// test is what the page is handed and what a press writes, not a terminal.

const PROJECT = {
  accounts: { northwind: { harness: 'durable' } },
  projects: { ledger: { root: '/src/ledger', links: [{ account: 'northwind' }] } },
}

function world() {
  const home = tmp('tade-reached-')
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'config.yaml'), stringify(PROJECT))
  const reached = [
    {
      type: 'folder_reached',
      task: 'ledger/fix',
      at: 5,
      detail: {
        place: 'project',
        name: 'tides',
        program: 'cat',
        path: '/src/tides/a',
        blocked: false,
      },
    },
  ]
  const asked: unknown[] = []
  const linkPresses: string[] = []
  let state: AppState = initialState()
  const wire = {
    opts: {
      home,
      config: ConfigSchema.parse(PROJECT),
      client: {
        config: null as unknown,
        capabilitiesOf: () => null,
        boxes: null,
        driver: { capabilities: { detach: true } },
        log: { append: async () => {} },
        events: async (filter: unknown) => {
          asked.push(filter)
          return reached
        },
      },
      extensions: null,
    },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => 1_000,
    openedAt: 0,
    draw: () => {},
    journal: null,
    note: () => {},
  } as unknown as Wiring
  const settings = new Settings(wire, {
    loadAccounts: () => {},
    refreshModels: async () => {},
    lookAtWhatIsInstalled: () => {},
    tellThinking: async () => null,
    moveThinker: () => {},
    setupChanged: () => {},
    openSetup: () => false,
    silence: () => {},
    holdSleep: () => {},
    away: () => ({ follow: () => {}, carry: async () => {} }),
    // A project's links under its name (`project-links.ts`), as the window's heart hands them over.
    links: () => ({
      shown: (project: string) => ({ project, links: [], offers: [{ account: 'spare', off: '' }] }),
      group: () => null,
      press: async (control: string) => {
        linkPresses.push(control)
        return true
      },
    }),
  } as never)
  const open = () => wire.put({ ...state, panel: settingsPanel('projects', '', 'ledger') })
  return {
    wire,
    settings,
    asked,
    linkPresses,
    open,
    config: () => readFileSync(join(home, 'config.yaml'), 'utf8'),
  }
}

describe('a project’s links, in the window’s Settings', () => {
  it('are handed the Projects page for the project it is on, and its presses go to them', async () => {
    const it_ = world()
    expect(it_.settings.panel()).not.toHaveProperty('projectLinks')
    it_.open()
    expect(it_.settings.panel()?.projectLinks?.project).toBe('ledger')
    const panel = settingsPanel('projects', '', 'ledger')
    await it_.settings.submits().settings?.(panel, 'link-add:ledger:spare')
    expect(it_.linkPresses).toEqual(['link-add:ledger:spare'])
  })
})

describe('what a linked project’s agents reached for, in the window’s Settings', () => {
  it('is read only for its Projects page, and handed the page once it is', async () => {
    const it_ = world()
    expect(it_.settings.panel()).not.toHaveProperty('folderReports')
    it_.open()
    // The first look starts the read; the answer is the page's at the next.
    expect(it_.settings.panel()).not.toHaveProperty('folderReports')
    await until('read', () => it_.asked.length > 0)
    expect(it_.asked).toEqual([{ types: ['folder_reached'] }])
    await until('handed', () => 'folderReports' in (it_.settings.panel() ?? {}))
    const shown = it_.settings.panel()?.folderReports
    expect(Array.isArray(shown) && shown.map((one) => one.path)).toEqual(['/src/tides/a'])
  })

  it('writes Allow into the project’s allowed folders, and Block into what becomes of them', async () => {
    const it_ = world()
    it_.open()
    const panel = settingsPanel('projects', '', 'ledger')
    await it_.settings.submits().settings?.(panel, 'reached-allow:ledger:/src/tides/a')
    expect(it_.config()).toContain('/src/tides/a')
    expect(it_.wire.opts.config.projects.ledger?.allow?.folders).toEqual(['/src/tides/a'])
    await it_.settings.submits().settings?.(panel, 'reached-block:ledger:')
    expect(it_.wire.opts.config.projects.ledger?.other_folders).toBe('block')
    // Let through, it is listed no more.
    await until('read again', () => {
      const shown = it_.settings.panel()?.folderReports
      return Array.isArray(shown) && shown.length === 0
    })
  })
})
