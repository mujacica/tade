import {
  type Allowable,
  accountSaid,
  configRefused,
  defaultConfigPath,
  LINK_WHEN,
  linkRows,
  loadConfig,
  OTHER_FOLDERS,
  ProjectLink,
  rowSaid,
  rowsTaken,
  seesEveryProject,
  TASK_SIZES,
  THINKING_LEVELS,
  whenSaid,
  workWord,
} from '@tade/core'
import type { LinkChange } from '@tade/workbench/linking'
import type { Command } from 'commander'
import { configExit, Exit, type Io } from '../io.ts'
import { acting } from './accounts.ts'
import type { Asking } from './machine.ts'

// Which accounts and models a project's work may go to (`core/src/link-rows.ts`), from a terminal.
//
// **Each change is said first and saved on a press** (`linking.ts`): what it
// means and what would stop because of it. With nobody at the terminal to press,
// it is only said. There is no flag that presses for them.

const NOWHERE = 'no account that can run it'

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

/** A size by its name, or by what the screens call that work. */
const sizeNamed = (said: string): string =>
  TASK_SIZES.find((size) => size === said || workWord(size) === said) ?? said

/** What a name is of: a note by its moment, a folder by its whole path, a variable in capitals, and otherwise a connection. */
function allowable(name: string): Allowable {
  if (/^\d{4}-\d\d-\d\dT/.test(name)) return 'notes'
  if (/^~?\//.test(name)) return 'folders'
  return /^[A-Z_][A-Z0-9_]*$/.test(name) ? 'env' : 'connections'
}

export function registerLinks(program: Command, io: Io, setExit: (code: number) => void): void {
  const links = program
    .command('links')
    .description(
      'Which accounts and models each project’s work may go to: with a link, to no other',
    )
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
        links: entry.links === undefined ? null : linkRows(config, project),
        ...(entry.share ? { share: entry.share } : {}),
      }))
      if (opts.json) {
        io.out(JSON.stringify({ projects, everyProject: every }, null, 2))
        return
      }
      const named = (one: string | null) => accountSaid(config, one)
      for (const { project, links: rows, share } of projects) {
        if (rows === null || rows.length === 0) {
          const none = rows === null ? 'no links: any account no project links' : NOWHERE
          io.out(`${project.padEnd(24)} ${none}`)
          continue
        }
        for (const [index, row] of rows.entries()) {
          const whens = new Set(
            row.for.flatMap((size) =>
              rowsTaken(config, project, size)
                .filter((one) => one.row.at === row.at)
                .map(({ when }) => whenSaid(when)),
            ),
          )
          io.out(
            [
              (index === 0 ? project : '').padEnd(24),
              `${row.at}.`,
              rowSaid(config, row),
              ...(row.for.length === TASK_SIZES.length
                ? []
                : [`for ${row.for.map(workWord).join(' and ')} work`]),
              ...(row.thinking ? [`thinks: ${row.thinking}`] : []),
              `· ${[...whens].join(', or ')}`,
            ].join(' '),
          )
        }
        if (share === 'evenly') io.out(`${''.padEnd(24)} shared evenly among links of one model`)
      }
      if (every.length > 0) io.out(`may see every project: ${every.map(named).join(', ')}`)
    })
  links
    .command('add <project> <account>')
    .description(
      'Let a project’s work run on an account — `default` for your own sign-in — or change a link it has. The account alone, again, confirms who is signed in to it now',
    )
    .option(
      '--model <model>',
      'one model, like claude-opus-5-6, or `opus` for the newest it has; every model it has where left out',
    )
    .option(
      '--for <sizes>',
      `the work it is for: ${TASK_SIZES.join(', ')}; all of it where left out`,
    )
    .option('--thinking <level>', `how hard it thinks: ${THINKING_LEVELS.join(', ')}`)
    .option(
      '--when <when>',
      'when it takes work: `always`; `full`, only while every link before it has used up its plan; `asked`, only when somebody names it. The first link always does where left out, and a later one never does by itself',
    )
    .option('--first', 'try it before the project’s other links, rather than after them')
    .action(
      async (
        project: string,
        account: string,
        opts: { model?: string; for?: string; thinking?: string; when?: string; first?: boolean },
      ) => {
        const said = ProjectLink.safeParse({
          account,
          ...(opts.model ? { model: opts.model } : {}),
          ...(opts.for ? { for: opts.for.split(',').map((one) => sizeNamed(one.trim())) } : {}),
          ...(opts.thinking ? { thinking: opts.thinking } : {}),
          ...(opts.when ? { when: opts.when } : {}),
        })
        if (!said.success) {
          io.err(
            said.error.issues.map((one) => `${String(one.path[0])}: ${one.message}`).join('\n'),
          )
          setExit(Exit.invalidInput)
          return
        }
        await linking(io, setExit, {
          do: 'link',
          project,
          ...said.data,
          ...(opts.first ? { first: true } : {}),
        })
      },
    )
  links
    .command('remove <project> <account>')
    .description('Take an account’s links away, or one model of it')
    .option('--model <model>', 'only the link that names this model')
    .action((project: string, account: string, opts: { model?: string }) =>
      linking(io, setExit, {
        do: 'unlink',
        project,
        account,
        ...(opts.model ? { model: opts.model } : {}),
      }),
    )
  links
    .command('when <project> <link> <when>')
    .description(
      'When one of a project’s links takes work, by its number in `tade links`: `always`, `full` (only while every link before it has used up its plan) or `asked` (only when somebody names it)',
    )
    .action(async (project: string, link: string, when: string) => {
      const chosen = LINK_WHEN.find((one) => one === when)
      const row = Number(link)
      if (!chosen || !Number.isInteger(row) || row < 1) {
        io.err(
          chosen
            ? `${link} is not the number of a link: \`tade links\` shows them`
            : `${when} is not one of ${LINK_WHEN.join(', ')}`,
        )
        setExit(Exit.invalidInput)
        return
      }
      await linking(io, setExit, { do: 'when', project, row, when: chosen })
    })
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
