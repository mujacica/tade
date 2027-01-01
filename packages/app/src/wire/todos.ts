import {
  groupOf,
  groupTitle,
  membersOf,
  openProjectsOf,
  orchestratorFor,
  orchestratorName,
  TADE,
  TODO_READS,
  type Todo,
  todoKept,
  todoOpen,
  todoPart,
  todosFrom,
  todosIn,
  todosInOrder,
  todosVisible,
} from '@tade/core'
import { addTodo, confirmTodo, stillWorking } from '@tade/workbench'
import { acknowledge } from '../flash.ts'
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
/** And while only the side's TO-DO shows it. */
const SIDE_MS = 30_000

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
      // From an orchestrator's `≡`: the list over the projects that are its.
      'todos-of:': (id) => this.show(id),
      'todo-tick:': (id) => this.tick(id),
    }
  }

  /**
   * What is open of what was asked for in the project in front; null before a first read, so its
   * heading is there from the first frame and never moves the queue under it as it arrives.
   */
  facts(): Partial<Frame> {
    const { project, side } = this.wire.state
    if (project === null || side !== 'agents' || !this.wire.live) return {}
    this.freshen(SIDE_MS)
    if (this.readAt === null) return { todos: null }
    const now = this.wire.now()
    const open = todosIn(this.items, new Set([project])).filter(todoOpen)
    // What was left until a time is out of the way until then.
    return { todos: todosInOrder(open, now).filter((one) => todoPart(one, now) !== 'later') }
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
        const adds = choice === 'add'
        const backs = String(choice ?? '').startsWith('back:')
        const at = Number(String(choice ?? '').replace(/^(tick|back):/, ''))
        const item = adds ? undefined : todoChoices(this.view(panel).items, panel)[at]
        // One an agent is still at work on asks once: the second press on it is the answer.
        const asks = item && !backs && item.confirmed === null ? stillWorking(item) : null
        const sure = asks !== null && panel.sure !== item?.id ? { id: item?.id, asks } : null
        const error = adds
          ? await this.add(panel)
          : sure
            ? `${sure.asks} Press again to tick it.`
            : item
              ? await (backs ? this.bringBack(item) : this.confirm(item))
              : null
        const now = this.wire.state.panel
        if (now?.kind === 'todos')
          this.wire.put({
            ...this.wire.state,
            panel: {
              ...now,
              busy: false,
              error,
              sure: sure?.id ?? null,
              ...(adds && error === null ? { query: '' } : {}),
            },
          })
      },
    }
  }

  /** Tick one, or take its tick back, as the person's own; why it could not be, or null. */
  private async confirm(item: Todo): Promise<string | null> {
    try {
      await confirmTodo(this.wire.opts.client.log, {
        item: item.id,
        confirmed: item.confirmed === null,
        by: 'you',
      })
      await this.read()
      return null
    } catch (err) {
      return why(err)
    }
  }

  /** What removing its agent kept, brought back as a new task; why it could not be, or null. */
  private async bringBack(item: Todo): Promise<string | null> {
    const [work] = todoKept(item)
    if (!work) return 'nothing of it is kept any more'
    try {
      const { said } = await this.wire.opts.client.bringBackKept({ task: work.task, by: 'you' })
      await Promise.all([this.read(), this.wire.live?.refresh()])
      this.wire.put(acknowledge(this.wire.state, said, this.wire.now()))
      return null
    } catch (err) {
      return why(err)
    }
  }

  /** What was typed, put on the list as one of their own; why it could not be, or null. */
  private async add(panel: TodosPanel): Promise<string | null> {
    const { project } = this.wire.state
    try {
      await addTodo(this.wire.opts.client.log, {
        words: panel.query,
        ...(panel.scope === 'project' && project ? { project } : {}),
        ...(panel.orchestrator === undefined ? {} : { with: panel.orchestrator }),
        by: 'you',
      })
      await this.read()
      return null
    } catch (err) {
      return why(err)
    }
  }

  /** The box on the side's row. One an agent is still at work on is asked about in the panel. */
  private async tick(id: string): Promise<void> {
    const item = this.items.find((one) => one.id === id)
    if (item && item.confirmed === null && stillWorking(item) !== null) return this.show()
    const error = item ? await this.confirm(item) : null
    if (error !== null) this.wire.note(error)
  }

  private show(orchestrator?: string): void {
    this.wire.put({
      ...this.wire.state,
      panel: todosPanel(
        orchestrator === undefined && this.wire.state.project ? 'project' : 'all',
        orchestrator,
      ),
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
    const id = panel.orchestrator
    const scoped =
      id !== undefined && panel.scope === 'all'
        ? {
            projects: new Set(
              Object.keys(config.projects).filter((one) => orchestratorFor(config, one) === id),
            ),
            over: orchestratorName(config, id),
            namedProject: false,
          }
        : panel.scope === 'project' && project
          ? { projects: new Set([project]), over: project, namedProject: true }
          : panel.scope === 'group' && group
            ? {
                projects: new Set(membersOf(config, group)),
                over: groupTitle(config, group),
                namedProject: false,
              }
            : panel.scope === 'group' && project
              ? {
                  projects: new Set([project]),
                  over: `${project} (in no group)`,
                  namedProject: true,
                }
              : { projects: null, over: null, namedProject: false }
    const now = this.wire.now()
    const inScope = todosIn(this.items, scoped.projects, id ?? TADE)
    const exists = this.wire.opts.configExists ?? this.wire.opts.client.configExists
    const openProjects = config ? openProjectsOf(config.projects, exists) : null
    const shown = scoped.namedProject ? inScope : todosVisible(inScope, openProjects)
    return {
      items: todosInOrder(shown, now),
      now,
      over: scoped.over,
      reading: this.readAt === null,
      leftOut: inScope.length - shown.length,
    }
  }

  /** Read again where what was read is older than `REREAD_MS`; returns at once. */
  private freshen(within = REREAD_MS): void {
    if (this.reading) return
    if (this.readAt !== null && this.wire.now() - this.readAt < within) return
    this.reading = this.read()
      .catch((err: unknown) => this.wire.note(`Could not read the to-do list: ${why(err)}`))
      .finally(() => {
        this.reading = null
      })
  }

  private async read(): Promise<void> {
    const lines = await this.wire.opts.client.eventsAway({ types: [...TODO_READS] })
    this.items = todosFrom(this.wire.live?.afterGates(lines).events ?? lines)
    this.readAt = this.wire.now()
    this.wire.draw()
  }
}
