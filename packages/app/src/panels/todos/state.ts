import {
  NO_PROJECT,
  OPEN_TODOS,
  siftsTodos,
  siftTodos,
  TODO_PARTS,
  type Todo,
  type TodoPart,
  type TodoSift,
  type TodoTalk,
  todoKept,
  todoPart,
} from '@tade/core/pure'
import { close, type PanelOutcome, stay, typed } from '../outcome.ts'
import { besideWords } from './words.ts'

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
  /** Where it stands: anywhere, only what is open, or one part of the list. */
  part: TodoPart | typeof OPEN_TODOS | ''
  /** The project and the orchestrator it is narrowed to, on the list of every one; empty for any. */
  project: string
  whose: string
  /** The filter being chosen, its options in place of the list; null while the list is there. */
  picking: TodoFilter | null
  /** What is done, unfolded by hand on the list of every one. */
  done: boolean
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
  /** The orchestrators to choose between, where there are several. */
  talks: readonly TodoTalk[]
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
    part: '',
    project: '',
    whose: '',
    picking: null,
    done: false,
    query: '',
    index: 0,
    scroll: 0,
    following: true,
    busy: false,
    sure: null,
    error: null,
  }
}

/** What the list is narrowed against: the moment, and the orchestrators where there are several. */
export type TodosBy = Pick<TodosView, 'now' | 'talks'>
const NOBODY: TodosBy = { now: 0, talks: [] }

/** Every to-do on this machine: the list that has the filters. An orchestrator's own is its alone. */
export const everyTodo = (panel: TodosPanel): boolean =>
  panel.scope === 'all' && panel.orchestrator === undefined

/** What the panel is narrowed by: a project and whose only where every one is listed. */
export const todoSift = (panel: TodosPanel): TodoSift =>
  everyTodo(panel)
    ? { q: panel.query, part: panel.part, project: panel.project, whose: panel.whose }
    : { q: panel.query, part: panel.part === OPEN_TODOS ? OPEN_TODOS : '' }

/** What a filter leaves, what is done and folded away included. */
export const todosFound = (items: readonly Todo[], panel: TodosPanel, by: TodosBy): Todo[] =>
  siftTodos(items, todoSift(panel), { ...by, said: (item) => besideWords(item, by.now) })

/** Whether what is done is behind its heading: on the list of every one, until a filter or a press. */
export const doneFolded = (panel: TodosPanel, by: TodosBy): boolean =>
  everyTodo(panel) && !panel.done && !siftsTodos(todoSift(panel), by.talks)

/** The items the panel lists as rows, which is what every index counts. */
export function todoChoices(
  items: readonly Todo[],
  panel: TodosPanel,
  by: TodosBy = NOBODY,
): Todo[] {
  const found = todosFound(items, panel, by)
  return doneFolded(panel, by) ? found.filter((one) => todoPart(one, by.now) !== 'done') : found
}

/** The filters that are chosen from a list, each by its key. */
export const TODO_FILTERS = [
  { id: 'part', key: 'ctrl+s' },
  { id: 'project', key: 'ctrl+p' },
  { id: 'whose', key: 'ctrl+o' },
] as const
export type TodoFilter = (typeof TODO_FILTERS)[number]['id']

/** What one filter may be, the one that narrows nothing first. */
export function filterOptions(
  of: TodoFilter,
  items: readonly Todo[],
  by: TodosBy,
): { value: string; label: string }[] {
  if (of === 'part')
    return [
      { value: '', label: 'Any state' },
      { value: OPEN_TODOS, label: 'Open' },
      ...TODO_PARTS.map((one) => ({ value: one.id, label: one.label })),
    ]
  if (of === 'whose')
    return [
      { value: '', label: 'Every orchestrator' },
      ...by.talks.map((one) => ({ value: one.id, label: one.name })),
    ]
  return [
    { value: '', label: 'Every project' },
    ...[...new Set(items.flatMap((one) => one.projects))]
      .sort()
      .map((one) => ({ value: one, label: one })),
    { value: NO_PROJECT, label: 'No project' },
  ]
}

const TOP = { index: 0, scroll: 0, following: true } as const

/** One filter's options in place of the list, from the one it is on. */
function choosing(panel: TodosPanel, of: TodoFilter, items: readonly Todo[], by: TodosBy) {
  if (!everyTodo(panel) || (of === 'whose' && by.talks.length === 0)) return stay(panel)
  const at = filterOptions(of, items, by).findIndex((one) => one.value === panel[of])
  return stay({ ...panel, ...TOP, picking: of, index: Math.max(0, at) })
}

/** The option at a row, taken; the list again under it. */
function picked(panel: TodosPanel, at: number, items: readonly Todo[], by: TodosBy) {
  const { picking } = panel
  const option = picking === null ? undefined : filterOptions(picking, items, by)[at]
  if (picking === null || option === undefined) return stay(panel)
  return stay({ ...panel, ...TOP, picking: null, [picking]: option.value })
}

const cleared = (panel: TodosPanel): PanelOutcome =>
  stay({ ...panel, ...TOP, query: '', part: '', project: '', whose: '', picking: null })

const openOnly = (panel: TodosPanel): PanelOutcome =>
  stay({ ...panel, ...TOP, part: panel.part === OPEN_TODOS ? '' : OPEN_TODOS })

/** Another scope, with only what it has a filter for. */
const scoped = (panel: TodosPanel, scope: TodoScope): PanelOutcome =>
  stay({
    ...panel,
    ...TOP,
    scope,
    part: panel.part === OPEN_TODOS ? OPEN_TODOS : '',
    project: '',
    whose: '',
  })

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
 * On the list of every one a filter's key (`TODO_FILTERS`) opens its options, ctrl+u clears them all
 * and ctrl+d unfolds what is done.
 */
export function todosKey(
  panel: TodosPanel,
  key: string | undefined,
  data: string,
  items: readonly Todo[],
  by: TodosBy = NOBODY,
): PanelOutcome {
  if (key === 'escape')
    return panel.picking === null ? close : stay({ ...panel, ...TOP, picking: null })
  // One tick at a time: a second press while the first is written would write twice.
  if (panel.busy) return stay(panel)
  const filter = TODO_FILTERS.find((one) => one.key === key)
  if (filter) return choosing(panel, filter.id, items, by)
  if (everyTodo(panel) && key === 'ctrl+u') return cleared(panel)
  if (panel.picking !== null) {
    const most = filterOptions(panel.picking, items, by).length - 1
    const to = (index: number) =>
      stay({ ...panel, index: Math.max(0, Math.min(most, index)), following: true })
    if (key === 'up') return to(panel.index - 1)
    if (key === 'down') return to(panel.index + 1)
    if (key === 'pageUp') return to(panel.index - PAGE)
    if (key === 'pageDown') return to(panel.index + PAGE)
    return key === 'enter' || key === 'space' ? picked(panel, panel.index, items, by) : stay(panel)
  }
  if (everyTodo(panel) && key === 'ctrl+d')
    return stay({ ...panel, done: !panel.done, index: 0, following: true })
  const shown = todoChoices(items, panel, by)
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
    if (key === 'shift+tab') return openOnly(panel)
    const now = TODO_SCOPES.findIndex((one) => one.id === panel.scope)
    const next = TODO_SCOPES[(now + 1) % TODO_SCOPES.length]?.id ?? 'all'
    return scoped(panel, next)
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
  by: TodosBy = NOBODY,
): PanelOutcome {
  if (control === 'close') return close
  if (panel.busy) return stay(panel)
  if (control === 'add') return todoAdds(panel) ? add(panel) : stay(panel)
  if (control === 'open') return openOnly(panel)
  if (control === 'clear') return cleared(panel)
  if (control === 'done') return stay({ ...panel, done: !panel.done, following: false })
  const [kind, id] = control.split(':')
  if (kind === 'scope' && TODO_SCOPES.some((one) => one.id === id))
    return scoped({ ...panel, picking: null }, id as TodoScope)
  if (kind === 'filter') {
    const of = TODO_FILTERS.find((one) => one.id === id)?.id
    if (of === undefined) return stay(panel)
    // Pressed again, it is put away.
    return panel.picking === of
      ? stay({ ...panel, ...TOP, picking: null })
      : choosing(panel, of, items, by)
  }
  if (kind === 'pick') return picked(panel, Number(id), items, by)
  if (kind === 'tick') {
    const index = Number(id)
    return todoChoices(items, panel, by)[index] ? tick(panel, index) : stay(panel)
  }
  if (kind === 'back') {
    const index = Number(id)
    const one = todoChoices(items, panel, by)[index]
    return one && todoKept(one).length > 0 ? bring(panel, index) : stay(panel)
  }
  if (kind === 'row') {
    const index = Number(id)
    return todoChoices(items, panel, by)[index] ? stay({ ...panel, index }) : stay(panel)
  }
  return stay(panel)
}
