import {
  configRefused,
  defaultConfigPath,
  loadConfig,
  membersOf,
  printable,
  TODO_READS,
  type Todo,
  tadeHome,
  todoAskedBy,
  todoMarks,
  todoOpen,
  todosFrom,
  todosIn,
  todoTitle,
} from '@tade/core'
import { serverHomeSays } from '@tade/status/server-home'
import { readJournal } from '@tade/workbench/events'
import { confirmTodo } from '@tade/workbench/todos'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'
import { withWorkbench } from '../with-workbench.ts'

// The to-do list: every piece of work that was asked for, newest first, and
// how far each got (`core/src/todos.ts` has the why). Reading it is the
// journal's alone, so it answers with a window open; ticking one writes a line
// and so takes the home, as every write does.

export function registerTodos(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('todos [scope]')
    .description(
      'Everything that was asked for and how far it got — a project, a group, or every project',
    )
    .option('--open', 'only what you have not confirmed yet')
    .option('--json', 'machine-readable output')
    .action(async (scope: string | undefined, opts: { open?: boolean; json?: boolean }) => {
      const server = await serverHomeSays(tadeHome(), 'tade todos')
      if (server !== null) {
        io.err(server)
        setExit(Exit.error)
        return
      }
      const projects = await scopeOf(scope)
      if (typeof projects === 'string') {
        io.err(projects)
        setExit(Exit.invalidInput)
        return
      }
      const all = todosIn(
        todosFrom(await readJournal(tadeHome(), { types: [...TODO_READS] })),
        projects,
      )
      const items = opts.open ? all.filter(todoOpen) : all
      if (opts.json) {
        io.out(JSON.stringify(items, null, 2))
        return
      }
      if (items.length === 0) {
        io.out(opts.open ? 'nothing left to confirm' : 'nothing asked for yet')
        return
      }
      for (const item of items) io.out(lineOf(item))
    })

  const todo = program.command('todo').description('Confirm an item on the to-do list')
  for (const [verb, confirmed, description] of [
    ['confirm', true, 'Tick it: you looked at the work and it is what you wanted'],
    ['unconfirm', false, 'Take your tick back'],
  ] as const) {
    todo
      .command(`${verb} <task>`)
      .description(description)
      .action((task: string) =>
        withWorkbench(
          io,
          setExit,
          async (client) => {
            const item = await confirmTodo(client.log, { task, confirmed, by: 'you' })
            io.out(`${item.task} ${item.confirmed ? 'confirmed' : 'not confirmed'}`)
          },
          'Tick it there — in the window, under /todos',
        ),
      )
  }
}

/** The projects a scope names: a group's members, a project, or every one; a refusal in words. */
async function scopeOf(scope: string | undefined): Promise<ReadonlySet<string> | null | string> {
  if (scope === undefined) return null
  const loaded = await loadConfig(defaultConfigPath())
  // A project or a group is the config's to name: one that cannot be read is said, never guessed past.
  if (!loaded.ok) return configRefused(loaded)
  const { config } = loaded
  if (Object.hasOwn(config.groups, scope)) return new Set(membersOf(config, scope))
  if (Object.hasOwn(config.projects, scope)) return new Set([scope])
  return `no project or group called ${scope}`
}

/** One item: a box, where it stands, its task, and what was asked. */
function lineOf(item: Todo): string {
  const box = item.confirmed ? '[x]' : '[ ]'
  const marks = todoMarks(item).join(' · ')
  return printable(`${box} ${item.task}  ${marks}  (${todoAskedBy(item)})  ${todoTitle(item)}`)
}
