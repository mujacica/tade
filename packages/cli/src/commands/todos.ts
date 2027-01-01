import {
  afterGates,
  configRefused,
  defaultConfigPath,
  loadConfig,
  membersOf,
  printable,
  TADE,
  TODO_PARTS,
  TODO_READS,
  type Todo,
  tadeHome,
  todoAskedBy,
  todoMarks,
  todoOpen,
  todoPart,
  todosFrom,
  todosIn,
  todosInOrder,
  todoTitle,
} from '@tade/core'
import { serverHomeSays } from '@tade/status/server-home'
import { readJournal } from '@tade/workbench/events'
import { addTodo, confirmTodo, stillWorking } from '@tade/workbench/todos'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'
import { withWorkbench } from '../with-workbench.ts'

// The to-do list: every instruction of the person's, part by part, and how far its
// work got (`core/src/todos.ts` has the why). Reading it is the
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
      const now = Date.now()
      const all = todosInOrder(
        todosIn(
          todosFrom(
            afterGates(await readJournal(tadeHome(), { types: [...TODO_READS] }), now).events,
          ),
          projects,
          TADE,
        ),
        now,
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
      for (const { id, label } of TODO_PARTS) {
        const its = items.filter((item) => todoPart(item, now) === id)
        if (its.length === 0) continue
        io.out(`${label} (${its.length})`)
        for (const item of its) io.out(lineOf(item))
      }
    })

  const todo = program
    .command('todo')
    .description('Confirm an item on the to-do list, or add one of your own')
  for (const [verb, confirmed, description] of [
    ['confirm', true, 'Tick it: you looked at the work and it is what you wanted'],
    ['unconfirm', false, 'Take your tick back'],
  ] as const) {
    todo
      .command(`${verb} <item>`)
      .description(description)
      .action((name: string) =>
        withWorkbench(
          io,
          setExit,
          async (client) => {
            const item = await confirmTodo(client.log, { item: name, confirmed, by: 'you' })
            io.out(`${item.id} ${item.confirmed ? 'confirmed' : 'not confirmed'}`)
            // Typed out by name, so it is not asked about; what carries on is still said.
            const working = item.confirmed ? stillWorking(item) : null
            if (working)
              io.out(working.replace(/ Tick it off anyway\?$/, ' Ticking it stops nothing.'))
          },
          'Tick it there — in the window, under /todos',
        ),
      )
  }
  todo
    .command('add <words...>')
    .description('Put one of your own on the list, or a reminder with --at. No agent starts')
    .option('--at <time>', 'when it comes back, as 2027-01-04T09:00')
    .option('--project <name>', 'the project it is about')
    .action((words: string[], opts: { at?: string; project?: string }) => {
      const until = opts.at === undefined ? 0 : Date.parse(opts.at)
      if (Number.isNaN(until) || (opts.at !== undefined && until <= Date.now())) {
        io.err(`--at ${opts.at}: give a time still to come, as 2027-01-04T09:00`)
        setExit(Exit.invalidInput)
        return
      }
      return withWorkbench(
        io,
        setExit,
        async (client) => {
          if (opts.project !== undefined && !Object.hasOwn(client.config.projects, opts.project))
            throw new Error(`no project called ${opts.project}`)
          const item = await addTodo(client.log, {
            words: words.join(' '),
            ...(opts.project === undefined ? {} : { project: opts.project }),
            ...(until === 0 ? {} : { until }),
            by: 'you',
          })
          io.out(`${item.id} added`)
        },
        'Add it there — in the window, under /todos',
      )
    })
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

/** One item: a box, what names it, where it stands, and what was asked. */
function lineOf(item: Todo): string {
  const box = item.confirmed ? '[x]' : '[ ]'
  const marks = todoMarks(item).join(' · ')
  return printable(`${box} ${item.id}  ${marks}  (${todoAskedBy(item)})  ${todoTitle(item)}`)
}
