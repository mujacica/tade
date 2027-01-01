import { type Todo, todoKept, todoMarks, todoOpen, todoTitle } from '@tade/core/pure'
import { close, type PanelOutcome, stay, typed } from '../outcome.ts'

// The to-do list, in front of you: every instruction of yours and how far its work
// got, part by part, read from the journal (`core/src/todos.ts`), with the one box
// that is yours to tick. What is in it is the todos subject's to read
// (`wire/todos.ts`); the drawing is beside this in `view.ts`.

/** Which projects the list is over: the one you are in, its group, or every one. */
export const TODO_SCOPES = [
  { id: 'project', label: 'This project' },
  { id: 'group', label: 'Its group' },
  { id: 'all', label: 'Everything' },
] as const
export type TodoScope = (typeof TODO_SCOPES)[number]['id']

export interface TodosPanel {
  kind: 'todos'
  scope: TodoScope
  /** Opened from one orchestrator's own menu: Everything is the projects that are its. */
  orchestrator?: string
  /** Only what is not confirmed yet. */
  open: boolean
  query: string
  /** The row the keyboard is on, among those the query leaves. */
  index: number
  /** Lines of the list scrolled past: the panel's place in the one scroll area. */
  scroll: number
  /** Whether the list follows the row the keyboard is on; scrolling it yourself stops that. */
  following: boolean
  busy: boolean
  /** The item just asked about because an agent is still at work on it: pressed again, it is ticked. */
  sure: string | null
  error: string | null
}

/** What the panel draws: the items in scope, in the list's order (`todosInOrder`), and what that scope is called. */
export interface TodosView {
  items: readonly Todo[]
  /** What says whether a reminder's time has come. */
  now: number
  /** The project or group the scope is, in words; null for everything. */
  over: string | null
  /** Still being read the first time. */
  reading: boolean
  /** How many items in this scope were left out because all their projects are closed. */
  leftOut: number
}

export function todosPanel(scope: TodoScope = 'project', orchestrator?: string): TodosPanel {
  return {
    kind: 'todos',
    scope,
    ...(orchestrator === undefined ? {} : { orchestrator }),
    open: false,
    query: '',
    index: 0,
    scroll: 0,
    following: true,
    busy: false,
    sure: null,
    error: null,
  }
}

/** The items the panel lists for what is typed: every word somewhere in it. */
export function todoChoices(items: readonly Todo[], panel: TodosPanel): Todo[] {
  const words = panel.query.toLowerCase().split(/\s+/).filter(Boolean)
  return items
    .filter((item) => !panel.open || todoOpen(item))
    .filter((item) => {
      const text =
        `${item.work.map((one) => one.task).join(' ')} ${item.projects.join(' ')} ${todoTitle(item)} ${todoMarks(item).join(' ')}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
}

/** Rows a page key moves by. */
const PAGE = 5

/** What is typed is also what can be put on the list: a last row that adds it. */
export const todoAdds = (panel: TodosPanel): boolean => panel.query.trim() !== ''

/** What was typed, put to the window to write as one of their own. */
const add = (panel: TodosPanel): PanelOutcome => ({
  panel: { ...panel, busy: true, error: null },
  submit: true,
  choice: 'add',
})

/** The tick on the row the keyboard is on, put to the window to write. */
const tick = (panel: TodosPanel, at: number): PanelOutcome => ({
  panel: { ...panel, index: at, busy: true, error: null },
  submit: true,
  choice: `tick:${at}`,
})

/** Bringing back what removing its agent kept, put to the window to do. */
const bring = (panel: TodosPanel, at: number): PanelOutcome => ({
  panel: { ...panel, index: at, busy: true, error: null },
  submit: true,
  choice: `back:${at}`,
})

/**
 * ctrl+b brings back what a removal kept.
 * ↑ ↓ move, space or enter ticks — or takes the tick back — tab moves the
 * scope, shift+tab shows only what is open, and typing narrows. Once something is
 * typed a space is one of its words, and enter on the last row adds it.
 */
export function todosKey(
  panel: TodosPanel,
  key: string | undefined,
  data: string,
  items: readonly Todo[],
): PanelOutcome {
  if (key === 'escape') return close
  // One tick at a time: a second press while the first is written would write twice.
  if (panel.busy) return stay(panel)
  const shown = todoChoices(items, panel)
  const choices = shown.length
  if (key === 'ctrl+b') {
    const on = shown[panel.index]
    return on && todoKept(on).length > 0 ? bring(panel, panel.index) : stay(panel)
  }
  const last = Math.max(0, choices - 1 + (todoAdds(panel) ? 1 : 0))
  const at = (index: number) => stay({ ...panel, index, following: true, error: null })
  if (key === 'up') return at(Math.max(0, panel.index - 1))
  if (key === 'down') return at(Math.min(last, panel.index + 1))
  if (key === 'pageUp') return at(Math.max(0, panel.index - PAGE))
  if (key === 'pageDown') return at(Math.min(last, panel.index + PAGE))
  if (key === 'enter' || (key === 'space' && panel.query === '')) {
    if (panel.index < choices) return tick(panel, panel.index)
    return todoAdds(panel) ? add(panel) : stay(panel)
  }
  if (key === 'tab' || key === 'shift+tab') {
    if (key === 'shift+tab') return stay({ ...panel, open: !panel.open, index: 0, scroll: 0 })
    const now = TODO_SCOPES.findIndex((one) => one.id === panel.scope)
    const next = TODO_SCOPES[(now + 1) % TODO_SCOPES.length]?.id ?? 'all'
    return stay({ ...panel, scope: next, index: 0, scroll: 0, following: true })
  }
  if (key === 'backspace')
    return stay({ ...panel, query: panel.query.slice(0, -1), index: 0, following: true })
  const text = key === 'space' ? ' ' : typed(data, key)
  if (text)
    return stay({ ...panel, query: panel.query + text, index: 0, following: true, error: null })
  return stay(panel)
}

export function todosClick(
  panel: TodosPanel,
  control: string,
  items: readonly Todo[],
): PanelOutcome {
  if (control === 'close') return close
  if (panel.busy) return stay(panel)
  if (control === 'add') return todoAdds(panel) ? add(panel) : stay(panel)
  if (control === 'open') return stay({ ...panel, open: !panel.open, index: 0, scroll: 0 })
  const [kind, id] = control.split(':')
  if (kind === 'scope' && TODO_SCOPES.some((one) => one.id === id))
    return stay({ ...panel, scope: id as TodoScope, index: 0, scroll: 0, following: true })
  if (kind === 'tick') {
    const index = Number(id)
    return todoChoices(items, panel)[index] ? tick(panel, index) : stay(panel)
  }
  if (kind === 'back') {
    const index = Number(id)
    const one = todoChoices(items, panel)[index]
    return one && todoKept(one).length > 0 ? bring(panel, index) : stay(panel)
  }
  if (kind === 'row') {
    const index = Number(id)
    return todoChoices(items, panel)[index] ? stay({ ...panel, index }) : stay(panel)
  }
  return stay(panel)
}
