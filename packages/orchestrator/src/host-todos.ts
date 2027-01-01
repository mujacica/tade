import {
  type Arm,
  membersOf,
  openProjectsOf,
  todoMarks,
  todoOpen,
  todoPart,
  todosIn,
  todosInOrder,
  todosLeftOutSaid,
  todosVisible,
  todoTitle,
} from '@tade/core'
import { addTodo, changeTodo, confirmTodo, readTodos, type Workbench } from '@tade/workbench'
import { writtenBy } from './origin.ts'

// The `ToolHost` methods behind the to-do tools (`tools-todos.ts`). Reading is
// the journal's, through the workbench this orchestrator is given — so one
// that hears of one company's projects reads only theirs (`host-scope.ts`).
//
// **A tick, one of theirs added and one put off are checked here, in the window**, against the
// journal's `said` lines (`theirLine`), never in the tool.

type Handler = (params: Record<string, unknown>, arm: Arm) => unknown | Promise<unknown>

/** A time as the tool gave it, in milliseconds: 0 for none, and refused where it is no time ahead. */
function untilOf(value: unknown): number {
  const given = String(value ?? '').trim()
  if (given === '') return 0
  const at = Date.parse(given)
  if (Number.isNaN(at)) throw new Error(`"${given}" is not a time: say it as 2027-01-04T09:00`)
  if (at <= Date.now()) throw new Error(`${given} has gone: say a time still to come`)
  return at
}

export function todoMethods(tade: Workbench): Record<string, Handler> {
  return {
    'todos/read': async (p) => {
      const named = typeof p.project === 'string' ? p.project.trim() : ''
      const config = tade.config
      const raw = await readTodos(tade.log)
      const hasConfig = config !== undefined
      const openProjects = hasConfig ? openProjectsOf(config.projects, tade.configExists) : null
      let projects: ReadonlySet<string> | null = null
      let namedProject = false
      if (named !== '') {
        if (!hasConfig) throw new Error(`no project or group called ${named}`)
        if (Object.hasOwn(config.groups, named)) projects = new Set(membersOf(config, named))
        else if (Object.hasOwn(config.projects, named)) {
          projects = new Set([named])
          namedProject = true
        } else if (raw.some((item) => item.projects.includes(named))) {
          // A closed project is still named by its journal, and its own list remains available.
          projects = new Set([named])
          namedProject = true
        } else throw new Error(`no project or group called ${named}`)
      }
      const now = Date.now()
      const inScope = todosIn(raw, projects).filter((item) => p.open !== true || todoOpen(item))
      const shown = namedProject ? inScope : todosVisible(inScope, openProjects)
      const answer = JSON.stringify(
        todosInOrder(shown, now).map((item) => ({
          ...item,
          part: todoPart(item, now),
          stands: todoMarks(item).join(', '),
          until: item.until === null ? null : new Date(item.until).toISOString(),
        })),
        null,
        2,
      )
      const leftOut = todosLeftOutSaid(inScope.length - shown.length)
      return leftOut === '' ? answer : `${leftOut}\n${answer}`
    },
    'todos/confirm': async (p, arm) => {
      const item = await confirmTodo(tade.log, {
        item: String(p.item ?? p.task ?? ''),
        confirmed: p.confirmed !== false,
        by: writtenBy(arm, 'orchestrator'),
        said: String(p.said ?? ''),
      })
      return item.confirmed
        ? `“${todoTitle(item)}” is confirmed on the to-do list.`
        : `“${todoTitle(item)}” is not confirmed on the to-do list any more.`
    },
    'todos/add': async (p, arm) => {
      const project = String(p.project ?? '').trim()
      if (project !== '' && !Object.hasOwn(tade.config.projects, project))
        throw new Error(`no project called ${project}`)
      const until = untilOf(p.at)
      const item = await addTodo(tade.log, {
        words: String(p.words ?? ''),
        ...(project === '' ? {} : { project }),
        ...(until === 0 ? {} : { until }),
        by: writtenBy(arm, 'orchestrator'),
        said: String(p.said ?? ''),
      })
      return until === 0
        ? `“${todoTitle(item)}” is on their to-do list, as ${item.id}. No agent was started.`
        : `They will be reminded of “${todoTitle(item)}” at ${new Date(until).toString()}, as ${item.id}. No agent was started.`
    },
    'todos/later': async (p, arm) => {
      const until = untilOf(p.at)
      const item = await changeTodo(tade.log, {
        item: String(p.item ?? ''),
        until,
        by: writtenBy(arm, 'orchestrator'),
        said: String(p.said ?? ''),
      })
      return until === 0
        ? `“${todoTitle(item)}” is back on the to-do list now.`
        : `“${todoTitle(item)}” comes back at ${new Date(until).toString()}.`
    },
  }
}
