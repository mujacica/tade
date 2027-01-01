import { type Document, waitingDocuments } from '@tade/core'
import { PICTURE_NAME } from '@tade/web'
import { type MenuItem, menuPanel } from '../panels/menu/state.ts'
import { type Actions, type Menus, notify, type Subject, type Wiring, why } from './context.ts'
import {
  documentName,
  documentScopes,
  documentsHeld,
  HTML,
  inSets,
  looseFiles,
  type PictureSet,
  projectsOf,
} from './web-documents.ts'

// The documents agents wrote, as a menu in the window: `/documents` over the project in front, an
// orchestrator's `≡` over the projects that are its, a project's own menu over that one. The same
// documents the Desk lists (`web-documents.ts`), by the day they were written as it does, read when the
// menu is opened. Words and tables open in the window's own reader; a picture and a PDF in their app and
// an `.html` one in the browser, since no terminal draws them.

export interface DocumentsDeps {
  read(path: string): void
  /** Open it in the app that shows it. */
  show(path: string): void
}

/** How many a menu lists: the newest. */
const MOST = 100

/** What no terminal draws, and where it opens instead; empty for one that is read here. */
export function elsewhere(path: string): string {
  if (HTML.test(path) || /\.svg$/i.test(path)) return 'opens in the browser'
  return PICTURE_NAME.test(path) || /\.pdf$/i.test(path) ? 'opens in its app' : ''
}

/** The day one was written, as the heading over it says it. */
function dayOf(at: number, now: number): string {
  const day = (when: number) => new Date(when).setHours(0, 0, 0, 0)
  const days = Math.round((day(now) - day(at)) / (24 * 60 * 60_000))
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const date = new Date(at)
  const said = `${date.toLocaleDateString('en-GB', { weekday: 'long' })} ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`
  return date.getFullYear() === new Date(now).getFullYear() ? said : `${said} ${date.getFullYear()}`
}

export class Documents implements Subject {
  private readonly wire: Wiring
  private readonly deps: DocumentsDeps
  private shown: readonly { one: Document; set: PictureSet | null; waits: boolean }[] = []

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
          if (elsewhere(path) !== '') this.deps.show(path)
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

  private of = ''

  private async open(of: string): Promise<void> {
    this.of = of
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
    const waiting = new Set(waitingDocuments(there, this.wire.now()))
    const sets = inSets(home, loose)
    this.shown = [...there, ...sets.keys()]
      .sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path))
      .slice(0, MOST)
      .map((one) => ({ one, set: sets.get(one) ?? null, waits: waiting.has(one) }))
    this.wire.put({
      ...this.wire.state,
      // The first line is a day, which is no document.
      panel: {
        ...menuPanel({ kind: 'documents', of }, this.titled(of)),
        index: this.shown.length === 0 ? 0 : 1,
      },
    })
    this.wire.draw()
  }

  private items(): readonly MenuItem[] {
    if (this.shown.length === 0)
      return [{ id: '', label: 'No agent has written one yet', off: ' ' }]
    const now = this.wire.now()
    const items: MenuItem[] = []
    let day = ''
    for (const { one, set, waits } of this.shown) {
      const its = dayOf(Date.parse(one.at), now)
      if (its !== day) items.push({ id: `day:${its}`, label: its, off: ' ', divider: day !== '' })
      day = its
      const [project, ...task] = one.task.split('/')
      const at = new Date(one.at)
      items.push({
        id: one.path,
        label: set?.name ?? documentName(this.wire.opts.home, one),
        note: [
          waits ? 'to decide' : '',
          set === null ? '' : `${set.pictures.length} pictures`,
          this.of.startsWith('p:') ? task.join('/') : project,
          elsewhere(one.path),
          [at.getHours(), at.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':'),
        ]
          .filter(Boolean)
          .join(' · '),
      })
    }
    return items
  }
}
