import {
  groupOf,
  groupTitle,
  membersOf,
  NO_PROJECT,
  openProjectsOf,
  orchestratorFor,
  orchestratorName,
  orchestratorsOf,
  perCompany,
  siftedWhose,
  TADE,
  type Todo,
  type TodoTalk,
  todoKept,
  todoOpen,
  todoPart,
  todosIn,
  todosInOrder,
  todosVisible,
} from '@tade/core'
import { addTodo, confirmTodo, stillWorking } from '@tade/workbench'
import { acknowledge } from '../flash.ts'
import type { Frame } from '../frame.ts'
import {
  type TodosPanel,
  type TodosView,
  todoChoices,
  todoSift,
  todosPanel,
} from '../panels/todos/state.ts'
import type { PanelInputs } from '../panels.ts'
import { type Actions, type Subject, type Submits, type Wiring, why } from './context.ts'

// The to-do list in the window: `/todos` opens it over the project you are in,
// tab widens it to the project's group and then to everything — the union the
// orchestrator answers from too (`tade_todos`). The rail's To-do, Find and the leader then `o`
// open it on everything, where it can be filtered.
//
// **Read while somebody looks, and never per frame.** The list is a fold over
// the journal's lines of a few kinds (`TODO_READS`), read and folded off the
// window's thread (`todosAway`) when the panel opens and again every few seconds
// while it stays open, where one of those lines was written since; a frame draws
// what was read last. A tick is the person's own
// press, written as theirs (`todo_confirmed`), then read again at once.

/** How stale the list may be while it is open before it is read again. */
const REREAD_MS = 5_000
/** And while only the side's TO-DO and the rail's count show it. */
const SIDE_MS = 30_000

/** Every to-do as the window and a page both read them: one fold, off the thread, past its gates. */
export function todosNow(wire: Wiring): Promise<readonly Todo[]> {
  return wire.opts.client.todosAway(wire.live?.gatedProjects() ?? [], wire.now())
}

export class Todos implements Subject {
  private readonly wire: Wiring
  private items: readonly Todo[] = []
  private readAt: number | null = null
  /** How many are open on this machine, kept until the list or the open projects change. */
  private counted: { items: readonly Todo[]; projects: unknown; open: number } | null = null
  private reading: Promise<void> | null = null

  constructor(wire: Wiring) {
    this.wire = wire
  }

  actions(): Actions {
    return {
      '/todos': () => this.show(),
      todos: () => this.show(),
      'every-todo': () => this.show(undefined, true),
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
    if (!this.wire.live) return {}
    this.freshen(SIDE_MS)
    const todosOpen = this.readAt === null ? null : this.openHere()
    if (project === null || side !== 'agents') return { todosOpen }
    if (this.readAt === null) return { todos: null, todosOpen }
    const now = this.wire.now()
    const open = todosIn(this.items, new Set([project])).filter(todoOpen)
    // What was left until a time is out of the way until then.
    return {
      todos: todosInOrder(open, now).filter((one) => todoPart(one, now) !== 'later'),
      todosOpen,
    }
  }

  /** How many are open of every to-do here; counted once a read, as a frame asks for it. */
  private openHere(): number {
    const { projects } = this.wire.opts.config
    if (this.counted?.items !== this.items || this.counted.projects !== projects)
      this.counted = {
        items: this.items,
        projects,
        open: todosVisible(this.items, this.openProjects()).filter(todoOpen).length,
      }
    return this.counted.open
  }

  private openProjects(): ReadonlySet<string> | null {
    const exists = this.wire.opts.configExists ?? this.wire.opts.client.configExists
    return openProjectsOf(this.wire.opts.config.projects, exists)
  }

  panel(): Frame['panel'] {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'todos') return {}
    this.freshen()
    return { todos: this.view(panel) }
  }

  inputs(): PanelInputs {
    const panel = this.wire.state.panel
    if (panel?.kind !== 'todos') return {}
    const view = this.view(panel)
    return { todos: view.items, todosBy: view }
  }

  submits(): Submits {
    return {
      todos: async (panel: TodosPanel, choice) => {
        const adds = choice === 'add'
        const backs = String(choice ?? '').startsWith('back:')
        const at = Number(String(choice ?? '').replace(/^(tick|back):/, ''))
        const view = this.view(panel)
        const item = adds ? undefined : todoChoices(view.items, panel, view)[at]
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
    const sift = todoSift(panel)
    const named = sift.project === NO_PROJECT ? null : sift.project
    const project = panel.scope === 'project' ? this.wire.state.project : named
    const whose = panel.orchestrator ?? siftedWhose(sift, this.talks())
    try {
      await addTodo(this.wire.opts.client.log, {
        words: panel.query,
        ...(project ? { project } : {}),
        ...(whose === undefined ? {} : { with: whose }),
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

  /** The orchestrators to choose between, and the projects that are each one's; none where there is one. */
  private talks(): TodoTalk[] {
    const { config } = this.wire.opts
    if (!perCompany(config)) return []
    const names = Object.keys(config.projects)
    return orchestratorsOf(config).map((id) => ({
      id,
      name: orchestratorName(config, id),
      projects: names.filter((one) => orchestratorFor(config, one) === id),
    }))
  }

  private show(orchestrator?: string, every = false): void {
    this.wire.put({
      ...this.wire.state,
      panel: todosPanel(
        !every && orchestrator === undefined && this.wire.state.project ? 'project' : 'all',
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
    const shown = scoped.namedProject ? inScope : todosVisible(inScope, this.openProjects())
    return {
      items: todosInOrder(shown, now),
      now,
      talks: this.talks(),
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
    const items = await todosNow(this.wire)
    this.readAt = this.wire.now()
    // The very list drawn already: nothing of it was written since.
    if (items === this.items) return
    this.items = items
    this.wire.draw()
  }
}
