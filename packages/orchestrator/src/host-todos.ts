import { type Arm, membersOf, todoOpen, todosIn } from '@tade/core'
import { confirmTodo, readTodos, type Workbench } from '@tade/workbench'
import { writtenBy } from './origin.ts'

// The `ToolHost` methods behind the to-do tools (`tools-todos.ts`). Reading is
// the journal's, through the workbench this orchestrator is given — so one
// that hears of one company's projects reads only theirs (`host-scope.ts`).
//
// **The tick is checked here, in the window**, against the journal's `said`
// lines (`theirLine`, in `confirmTodo`), never in the tool.

type Handler = (params: Record<string, unknown>, arm: Arm) => unknown | Promise<unknown>

export function todoMethods(tade: Workbench): Record<string, Handler> {
  return {
    'todos/read': async (p) => {
      const named = typeof p.project === 'string' ? p.project.trim() : ''
      const config = tade.config
      const projects = !named
        ? null
        : Object.hasOwn(config.groups, named)
          ? new Set(membersOf(config, named))
          : Object.hasOwn(config.projects, named)
            ? new Set([named])
            : undefined
      if (projects === undefined) throw new Error(`no project or group called ${named}`)
      const items = todosIn(await readTodos(tade.log), projects)
      return JSON.stringify(p.open === true ? items.filter(todoOpen) : items, null, 2)
    },
    'todos/confirm': async (p, arm) => {
      const item = await confirmTodo(tade.log, {
        task: String(p.task ?? ''),
        confirmed: p.confirmed !== false,
        by: writtenBy(arm, 'orchestrator'),
        said: String(p.said ?? ''),
      })
      return item.confirmed
        ? `${item.task} is confirmed on the to-do list.`
        : `${item.task} is not confirmed on the to-do list any more.`
    },
  }
}
