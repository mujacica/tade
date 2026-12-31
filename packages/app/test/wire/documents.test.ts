import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ConfigSchema, type TadeEvent, taskDocumentsDir } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { type AppState, initialState, withProjects } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Documents } from '../../src/wire/documents.ts'

// The documents in the window: a menu of what agents wrote, over whose it was opened from, each
// opening where it can be read. Real files; every project here is made up.

const NOW = Date.parse('2026-12-31T10:00:00Z')

async function made() {
  const home = await tmp('tade-documents-menu')
  const events: TadeEvent[] = []
  const write = async (task: string, name: string, ready = true) => {
    const path = join(taskDocumentsDir(home, task), name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, name)
    if (ready)
      events.push({
        seq: events.length,
        ts: new Date(NOW - 60_000 * (10 - events.length)).toISOString(),
        type: 'document_ready',
        task,
        detail: { produces: path, bytes: 4, asked: 'Which?' },
      } as unknown as TadeEvent)
    return path
  }
  let state: AppState = { ...withProjects(initialState(), ['app', 'site']), project: 'app' }
  const wire = {
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    draw: () => {},
    note: () => {},
    now: () => NOW,
    live: { queueFacts: () => ({ events }) },
    opts: {
      home,
      config: ConfigSchema.parse({ projects: { app: { root: '/app' }, site: { root: '/site' } } }),
    },
  } as unknown as Wiring
  const opened: string[][] = []
  const documents = new Documents(wire, {
    read: (path) => opened.push(['read', path]),
    show: (path) => opened.push(['show', path]),
  })
  const menu = documents.menus().documents
  if (menu === undefined) throw new Error('no menu')
  const subject = () => {
    const panel = state.panel
    if (panel?.kind !== 'menu' || panel.subject.kind !== 'documents') throw new Error('no menu up')
    return panel.subject
  }
  return { write, documents, menu, subject, opened, state: () => state }
}

describe('the documents menu', () => {
  it('lists the project in front’s, those to decide first, and files beside them', async () => {
    const one = await made()
    await one.write('app/plan', 'plan.md')
    await one.write('app/plan', 'mock.html', false)
    await one.write('site/home', 'home.md')
    await one.documents.actions()['/documents']?.('')
    expect(one.menu.title(one.subject())).toBe('Documents · app')
    const items = one.menu.items(one.subject())
    expect(items.map((each) => each.label)).toEqual(['plan.md', 'mock.html'])
    expect(items[0]?.note).toBe('plan · asks you · 10m ago')
  })

  it('reads words here, and opens a page in the app that draws one', async () => {
    const one = await made()
    const plan = await one.write('app/plan', 'plan.md')
    const mock = await one.write('app/plan', 'mock.html')
    await one.documents.actions()['documents-of:']?.('p:app')
    const subject = one.subject()
    one.menu.choose(subject, plan)
    one.menu.choose(subject, mock)
    expect(one.opened).toEqual([
      ['read', plan],
      ['show', mock],
    ])
    expect(one.state().panel).toBeNull()
  })

  it('says so where nobody wrote one', async () => {
    const one = await made()
    await one.documents.actions()['documents-of:']?.('p:site')
    expect(one.menu.items(one.subject())).toEqual([
      { id: '', label: 'No agent has written one yet', off: ' ' },
    ])
  })
})
