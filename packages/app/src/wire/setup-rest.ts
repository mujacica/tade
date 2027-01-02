import { unattendedHere } from '@tade/workbench/machine'
import { putSetupAway, type SetupLater, setupLater } from '@tade/workbench/setup-later'
import type { Frame } from '../frame.ts'
import { markOf } from '../model.ts'
import { extensionsPanel } from '../panels/extensions/state.ts'
import { type MenuItem, menuPanel } from '../panels/menu/state.ts'
import {
  type Actions,
  flash,
  type Menus,
  notify,
  type Subject,
  type Wiring,
  why,
} from './context.ts'

// The rest of setting up, which the first run no longer asks about.
//
// One quiet line under the orchestrator's tabs (`view/strip.ts`), on a machine
// that owes it (`setup-later.ts`), from the moment an agent is first seen
// working. It opens a menu onto the pages that already hold each of these, and
// its `×` puts it away for good. `/setup` opens the same menu at any time.

export interface SetupRestDeps {
  run(action: string): Promise<void>
  openSettings(page: string): Promise<unknown>
}

const ITEMS: readonly MenuItem[] = [
  { id: 'where', label: 'Where agents work' },
  { id: 'judge', label: 'A second opinion' },
  { id: 'extensions', label: 'Extensions and keys' },
  { id: 'watches', label: 'What to watch' },
  { id: 'unattended', label: 'Working unattended' },
]

export class SetupRest implements Subject {
  private readonly wire: Wiring
  private readonly deps: SetupRestDeps
  private standing: SetupLater = null
  /** An agent has worked while this window was open, so the line stays once it is there. */
  private worked = false

  constructor(wire: Wiring, deps: SetupRestDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** Read once, as the window opens. */
  recall(): void {
    try {
      this.standing = setupLater(this.wire.opts.home)
    } catch (err) {
      this.wire.note(`Could not read whether the rest of setup was put away: ${why(err)}`)
    }
  }

  facts(): Partial<Frame> {
    if (this.standing !== 'owed') return {}
    this.worked ||= this.wire.state.panes.some((pane) => markOf(pane) === 'working')
    return this.worked ? { setupRest: true } : {}
  }

  actions(): Actions {
    return {
      '/setup': () => this.open(null),
      'setup-rest': (_rest, from) =>
        this.open(from ? { row: from.row, col: from.col, control: true } : null),
      'setup-rest-away': () => this.putAway(),
    }
  }

  menus(): Menus {
    return {
      'setup-rest': {
        title: () => 'Set up the rest',
        items: () =>
          this.standing === 'owed'
            ? [...ITEMS, { id: 'away', label: "Don't show this again", divider: true }]
            : ITEMS,
        choose: (_subject, item) => this.choose(item),
      },
    }
  }

  private open(anchor: Parameters<typeof menuPanel>[2]): void {
    const panel = menuPanel({ kind: 'setup-rest' }, 'Set up the rest', anchor)
    this.wire.put({ ...this.wire.state, panel })
    this.wire.draw()
  }

  private async choose(item: string): Promise<void> {
    switch (item) {
      case 'where':
        await this.deps.openSettings('agents')
        return
      case 'judge':
        return this.extension('jev')
      case 'extensions':
        return this.extension(null)
      case 'watches':
        // A watch is turned on from its extension's own page: the first that has one.
        return this.extension(this.wire.opts.extensions?.watches()[0]?.extension ?? null)
      case 'unattended':
        // On a server it is a service, which only a shell there can make.
        if (unattendedHere() === null) await this.deps.openSettings('this-machine')
        else {
          notify(this.wire, 'Run `tade host service` in a shell here: it keeps Tade running.')
          this.wire.draw()
        }
        return
      case 'away':
        this.putAway()
    }
  }

  private async extension(name: string | null): Promise<void> {
    await this.deps.run('extensions')
    if (name === null) return
    this.wire.put({ ...this.wire.state, panel: extensionsPanel(name) })
    this.wire.draw()
  }

  private putAway(): void {
    try {
      putSetupAway(this.wire.opts.home)
      this.standing = 'away'
      flash(this.wire, 'Put away. /setup opens it again.')
    } catch (err) {
      notify(this.wire, `Could not put it away: ${why(err)}`)
    }
    this.wire.draw()
  }
}
