import {
  type Allowable,
  accountSaid,
  configRefused,
  defaultConfigPath,
  linkedTo,
  loadConfig,
  OTHER_FOLDERS,
  seesEveryProject,
} from '@tade/core'
import type { LinkChange } from '@tade/workbench/linking'
import type { Command } from 'commander'
import { configExit, type Io } from '../io.ts'
import { acting } from './accounts.ts'
import type { Asking } from './machine.ts'

// Which accounts a project's code may go to (`core/src/links.ts`), from a terminal.
//
// **Each change is said first and saved on a press** (`linking.ts`): what it
// means and what would stop because of it. With nobody at the terminal to press,
// it is only said. There is no flag that presses for them.

/** Say what a change would stop, ask, and do it on a yes. */
export async function linking(
  io: Io,
  setExit: (code: number) => void,
  change: LinkChange,
  /** Who answers: this terminal, unless a test says. */
  answers?: Asking,
): Promise<void> {
  let says: string | null = null
  if (!(await acting(io, setExit, { do: 'linking', change }, (said) => (says = said)))) return
  if (says === null) return
  io.out(says)
  const asking = answers ?? (await import('./machine.ts')).ttyAsking(false)
  if (!asking.interactive) {
    io.err('Nothing was saved: run this in a terminal, where you can answer.')
    return
  }
  if (!(await asking.ask('Save it?', false))) {
    io.out('Nothing was saved.')
    return
  }
  await acting(io, setExit, { do: 'linking', change, seen: says }, (did) => io.out(did ?? ''))
}

/** What a name is of: a note by its moment, a folder by its whole path, a variable in capitals, and otherwise a connection. */
function allowable(name: string): Allowable {
  if (/^\d{4}-\d\d-\d\dT/.test(name)) return 'notes'
  if (/^~?\//.test(name)) return 'folders'
  return /^[A-Z_][A-Z0-9_]*$/.test(name) ? 'env' : 'connections'
}

export function registerLinks(program: Command, io: Io, setExit: (code: number) => void): void {
  const links = program
    .command('links')
    .description('Which accounts each project’s code may go to: with a link, to no other')
    .option('--json', 'machine-readable output')
    .action(async (opts: { json?: boolean }) => {
      const cfg = await loadConfig(defaultConfigPath())
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      const { config } = cfg
      const every = [null, ...Object.keys(config.accounts)].filter((one) =>
        seesEveryProject(config, one),
      )
      const projects = Object.entries(config.projects).map(([project, entry]) => ({
        project,
        links: entry.links === undefined ? null : linkedTo(config, project),
      }))
      if (opts.json) {
        io.out(JSON.stringify({ projects, everyProject: every }, null, 2))
        return
      }
      const named = (one: string | null) => accountSaid(config, one)
      for (const { project, links: to } of projects)
        io.out(
          `${project.padEnd(24)} ${to === null ? 'no links: any account no project links' : to.map(named).join(', ') || 'no account that can run it'}`,
        )
      if (every.length > 0) io.out(`may see every project: ${every.map(named).join(', ')}`)
    })
  links
    .command('add <project> <account>')
    .description(
      'Let a project’s code go to an account — `default` for your own sign-in. Again, to confirm who is signed in to it now',
    )
    .action((project: string, account: string) =>
      linking(io, setExit, { do: 'link', project, account }),
    )
  links
    .command('remove <project> <account>')
    .description('Take one link away')
    .action((project: string, account: string) =>
      linking(io, setExit, { do: 'unlink', project, account }),
    )
  links
    .command('given <project>')
    .description('What a project’s agents are given of this machine’s, and what they are not')
    .action(async (project: string) => {
      await acting(io, setExit, { do: 'given', project }, (said) => io.out(said ?? ''))
    })
  for (const how of ['allow', 'disallow'] as const)
    links
      .command(`${how} <project> <name>`)
      .description(
        how === 'allow'
          ? 'Give a linked project’s agents a variable (`DATABASE_URL`), a connection (`linear`, `notion`), a folder by its whole path, or a note about everything, by when it was taken'
          : 'Take one of those away again',
      )
      .option('--connection', 'the name is a connection, though it reads like a variable')
      .option('--variable', 'the name is a variable, though it is not in capitals')
      .action((project: string, name: string, opts: { connection?: boolean; variable?: boolean }) =>
        linking(io, setExit, {
          do: how,
          project,
          what: opts.connection ? 'connections' : opts.variable ? 'env' : allowable(name),
          name,
        }),
      )
  links
    .command('folders <project> <mode>')
    .description(
      'What becomes of a linked project’s agents reaching for other projects’ folders, Tade’s own files, other accounts’ or your shell’s startup files: `report` (the default) stops nothing, `block` refuses it, `off` does neither. On macOS alone',
    )
    .action(async (project: string, mode: string) => {
      const chosen = OTHER_FOLDERS.find((one) => one === mode)
      if (!chosen) {
        io.err(`${mode} is not one of ${OTHER_FOLDERS.join(', ')}`)
        setExit(2)
        return
      }
      await linking(io, setExit, { do: 'folders', project, mode: chosen })
    })
  links
    .command('clear <project>')
    .description('Take all of a project’s links away: it may go to any account no project links')
    .action((project: string) => linking(io, setExit, { do: 'clear', project }))
}
