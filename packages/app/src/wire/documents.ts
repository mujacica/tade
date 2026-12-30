import type { Document } from '@tade/core'
import { ago } from '@tade/core/history'
import { type MenuItem, menuPanel } from '../panels/menu/state.ts'
import { type Actions, type Menus, notify, type Subject, type Wiring, why } from './context.ts'
import {
  documentName,
  documentScopes,
  documentsHeld,
  HTML,
  looseFiles,
  projectsOf,
} from './web-documents.ts'

// The documents agents wrote, as a menu in the window: `/documents` over the project in front, an
// orchestrator's `≡` over the projects that are its, a project's own menu over that one. The same
// documents the Desk lists (`web-documents.ts`), read when the menu is opened. Markdown and text
// open in the window's own reader; an `.html` one in the browser, since no terminal draws a page.

export interface DocumentsDeps {
  read(path: string): void
  /** Open it in the app that shows it. */
  show(path: string): void
}

/** How many a menu lists: the newest, those still to decide first. */
const MOST = 100

export class Documents implements Subject {
  private readonly wire: Wiring
  private readonly deps: DocumentsDeps
  private shown: readonly Document[] = []

  constructor(wire: Wiring, deps: DocumentsDeps) {
    this.wire = wire
    this.deps = deps
  }

  actions(): Actions {
    return {
      '/documents': () => {
        const { project } = this.wire.state
        return this.open(project === null ? '' : `p:${project}`)
      },
      // Followed by whose: an orchestrator's or a group's id, `p:` and a project, or every one's.
      'documents-of:': (of) => this.open(of),
    }
  }

  menus(): Menus {
    return {
      documents: {
        title: ({ of }) => this.titled(of),
        items: () => this.items(),
        choose: (_subject, path) => {
          this.wire.put({ ...this.wire.state, panel: null })
          if (HTML.test(path)) this.deps.show(path)
          else this.deps.read(path)
        },
      },
    }
  }

  private titled(of: string): string {
    if (of.startsWith('p:')) return `Documents · ${of.slice(2)}`
    const scope = documentScopes(this.wire.opts.config).find((one) => one.id === of)
    return scope === undefined ? 'Documents' : `Documents · ${scope.name}`
  }

  private async open(of: string): Promise<void> {
    const events = this.wire.live?.queueFacts().events ?? null
    if (events === null) {
      notify(this.wire, 'Tade has not read the documents yet.')
      this.wire.draw()
      return
    }
    const { config, home } = this.wire.opts
    const told = documentsHeld(events)
    const its = projectsOf(documentScopes(config), of)
    const mine = (project: string) => its === null || its.includes(project)
    const loose = await looseFiles(home, Object.keys(config.projects).filter(mine), told).catch(
      (err: unknown) => {
        this.wire.note(`Could not read the documents folders: ${why(err)}`)
        return []
      },
    )
    const there = told.filter(
      (one) => one.state === 'written' && mine(one.task.split('/')[0] ?? ''),
    )
    const newest = (all: readonly Document[]) => [...all].sort((a, b) => b.at.localeCompare(a.at))
    this.shown = [
      ...newest(there.filter((one) => one.triaged === null)),
      ...newest([...there.filter((one) => one.triaged !== null), ...loose]),
    ]
    this.wire.put({
      ...this.wire.state,
      panel: menuPanel({ kind: 'documents', of }, this.titled(of)),
    })
    this.wire.draw()
  }

  private items(): readonly MenuItem[] {
    if (this.shown.length === 0)
      return [{ id: '', label: 'No agent has written one yet', off: ' ' }]
    const now = this.wire.now()
    return this.shown.slice(0, MOST).map((one) => ({
      id: one.path,
      label: documentName(this.wire.opts.home, one),
      note: [
        one.task.split('/').slice(1).join('/'),
        one.asked !== '' && one.triaged === null ? 'asks you' : '',
        ago(now - Date.parse(one.at)),
      ]
        .filter(Boolean)
        .join(' · '),
    }))
  }
}
