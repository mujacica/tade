import {
  groupOf,
  groupTitle,
  membersOf,
  TODO_READS,
  type Todo,
  todosFrom,
  todosIn,
} from '@tade/core'
import { confirmTodo } from '@tade/workbench'
import type { Frame } from '../frame.ts'
import { type TodosPanel, type TodosView, todoChoices, todosPanel } from '../panels/todos/state.ts'
import type { PanelInputs } from '../panels.ts'
import { type Actions, type Subject, type Submits, type Wiring, why } from './context.ts'

// The to-do list in the window: `/todos` opens it over the project you are in,
// tab widens it to the project's group and then to everything — the union the
// orchestrator answers from too (`tade_todos`).
//
// **Read while somebody looks, and never per frame.** The list is a fold over
// the journal's lines of a few kinds (`TODO_READS`), read off the window's
// thread (`eventsAway`) when the panel opens and again every few seconds while
// it stays open; a frame draws what was read last. A tick is the person's own
// press, written as theirs (`todo_confirmed`), then read again at once.

/** How stale the list may be while it is open before it is read again. */
const REREAD_MS = 5_000

export class Todos implements Subject {
  private readonly wire: Wiring
  private items: readonly Todo[] = []
  private readAt: number | null = null
  private reading: Promise<void> | null = null

  constructor(wire: Wiring) {
    this.wire = wire
  }

  actions(): Actions {
    return {
      '/todos': () => this.show(),
      todos: () => this.show(),
    }
  }

  panel(): Frame['panel'] {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'todos') return {}
    this.freshen()
    return { todos: this.view(panel) }
  }

  inputs(): PanelInputs {
    const panel = this.wire.state.panel
    return panel?.kind === 'todos' ? { todos: this.view(panel).items } : {}
  }

  submits(): Submits {
    return {
      todos: async (panel: TodosPanel, choice) => {
        const at = Number(String(choice ?? '').replace(/^tick:/, ''))
        const item = todoChoices(this.view(panel).items, panel)[at]
        let error: string | null = null
        if (item) {
          try {
            await confirmTodo(this.wire.opts.client.log, {
              task: item.task,
              confirmed: item.confirmed === null,
              by: 'you',
            })
            await this.read()
          } catch (err) {
            error = why(err)
          }
        }
        const now = this.wire.state.panel
        if (now?.kind === 'todos')
          this.wire.put({ ...this.wire.state, panel: { ...now, busy: false, error } })
      },
    }
  }

  private show(): void {
    this.wire.put({
      ...this.wire.state,
      panel: todosPanel(this.wire.state.project ? 'project' : 'all'),
    })
    this.readAt = null
    this.freshen()
    this.wire.draw()
  }

  /** The items in the panel's scope, and what that scope is called. */
  private view(panel: TodosPanel): TodosView {
    const config = this.wire.opts.config
    const project = this.wire.state.project
    const group = groupOf(config, project)
    const scoped =
      panel.scope === 'project' && project
        ? { projects: new Set([project]), over: project }
        : panel.scope === 'group' && group
          ? { projects: new Set(membersOf(config, group)), over: groupTitle(config, group) }
          : panel.scope === 'group' && project
            ? { projects: new Set([project]), over: `${project} (in no group)` }
            : { projects: null, over: null }
    return {
      items: todosIn(this.items, scoped.projects),
      over: scoped.over,
      reading: this.readAt === null,
    }
  }

  /** Read again where what was read is older than `REREAD_MS`; returns at once. */
  private freshen(): void {
    if (this.reading) return
    if (this.readAt !== null && this.wire.now() - this.readAt < REREAD_MS) return
    this.reading = this.read()
      .catch((err: unknown) => this.wire.note(`Could not read the to-do list: ${why(err)}`))
      .finally(() => {
        this.reading = null
      })
  }

  private async read(): Promise<void> {
    const lines = await this.wire.opts.client.eventsAway({ types: [...TODO_READS] })
    this.items = todosFrom(lines)
    this.readAt = this.wire.now()
    this.wire.draw()
  }
}
