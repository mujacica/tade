import { TADE } from './tade-id.ts'
import { type Todo, type TodoPart, todoMarks, todoOpen, todoPart, todosIn } from './todos.ts'

// Narrowing the list of every to-do on a machine: by words, a project, where it stands and,
// where there are several orchestrators, whose list it is on. The terminal's list asks this
// (`app/src/panels/todos`); the away view's page is browser code that can import nothing of
// core's, so it has a copy (`web/src/assets/next/todo-sift.js`), held to this one by
// `app/test/todo-sift-copy.test.ts`.
//
// Pure: items in, the items left out.

/** About no project: no project's name starts so. */
export const NO_PROJECT = '@none'
/** Everything not over, whichever part it is in. */
export const OPEN_TODOS = 'open'

/** What the list is narrowed by; an empty or absent part narrows nothing. */
export interface TodoSift {
  /** Words, every one of which is somewhere in the item. */
  q?: string
  /** A project's name, or `NO_PROJECT`. */
  project?: string
  /** One part of the list, or `OPEN_TODOS`. */
  part?: TodoPart | typeof OPEN_TODOS | ''
  /** An orchestrator's id: what is on its list. */
  whose?: string
}

/** An orchestrator somebody may choose between, and the projects that are its. */
export interface TodoTalk {
  id: string
  name: string
  projects: readonly string[]
}

/** Whether a filter narrows anything. With one orchestrator there is no whose. */
export const siftsTodos = (sift: TodoSift, talks: readonly TodoTalk[]): boolean =>
  (sift.q ?? '').trim() !== '' ||
  Boolean(sift.project) ||
  Boolean(sift.part) ||
  (talks.length > 0 && Boolean(sift.whose))

/**
 * The items a filter leaves, in the order they came. `said` is what a surface's own row says
 * beside an item's marks (`back Mon 4 Jan`), so what can be read on a row can be found by it.
 */
export function siftTodos(
  items: readonly Todo[],
  sift: TodoSift,
  by: { now: number; talks: readonly TodoTalk[]; said?: (item: Todo) => string },
): Todo[] {
  const words = (sift.q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const whose = by.talks.length === 0 ? '' : (sift.whose ?? '')
  const its =
    whose === ''
      ? items
      : todosIn(items, new Set(by.talks.find((one) => one.id === whose)?.projects ?? []), whose)
  return its.filter((item) => {
    if (sift.part === OPEN_TODOS) {
      if (!todoOpen(item)) return false
    } else if (sift.part && todoPart(item, by.now) !== sift.part) return false
    if (sift.project === NO_PROJECT) {
      if (item.projects.length > 0) return false
    } else if (sift.project && !item.projects.includes(sift.project)) return false
    if (words.length === 0) return true
    const text = [
      item.asked,
      item.id,
      ...item.work.map((one) => one.task),
      ...item.projects,
      ...todoMarks(item),
      by.said?.(item) ?? '',
    ]
      .join(' ')
      .toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** Whose list what is added from a filtered list goes on, where it is about no project. */
export const siftedWhose = (sift: TodoSift, talks: readonly TodoTalk[]): string | undefined =>
  talks.length > 0 && sift.whose && sift.whose !== TADE ? sift.whose : undefined
