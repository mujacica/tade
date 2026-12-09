import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'
import { notifier, takeNotifySocket } from '../notify.ts'
import { endSoon, hangingUp, onSignals } from '../quitting.ts'
import { version } from '../version.ts'

// `tade server` — Tade Server (design §3, §6.1): `tade serve` grown up, in a
// home of its own. Today's parts are the core: the journal in sealed segments
// with one group-commit writer, its index, nodes' journals held as feeds, and
// notes per user. The orchestrators, the protocol, sandboxes and the desk are
// built on it.
//
// `run` holds the home as `tade serve` holds the window's: it says on standard
// error first what it serves and what it does not, writes nothing to standard
// output, tells systemd it is ready once it holds the home and listens, closes
// on the first signal and ends at once on the second. `status`, `log` and
// `notes` are questions: they read the home's files beside the server, never
// ask it, and work whether it runs or not.

/** What went wrong, in words. */
function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function registerServer(program: Command, io: Io, setExit: (code: number) => void): void {
  const server = program
    .command('server')
    .description(
      'Tade Server, in a home of its own (TADE_SERVER_HOME, or /var/lib/tade-server): `run` holds it; `status`, `log` and `notes` read it beside the server',
    )
  const homeOption = [
    '--home <dir>',
    'the server’s home (default: TADE_SERVER_HOME, or /var/lib/tade-server)',
  ] as const

  server
    .command('run')
    .description(
      'Hold the server’s home: its journal in sealed segments with one writer, the index, nodes’ journals as feeds, and notes per user. Writes what it says to standard error, and stops on a signal',
    )
    .option(...homeOption)
    .option('--index <name>', 'the journal index, by its name', 'sqlite')
    .action(async (opts: { home?: string; index: string }) => {
      const told = takeNotifySocket()
      const { HomeBusyError } = await import('@tade/workbench/lock')
      const { NOT_YET, SERVES, Server, serverHome } = await import('@tade/server')
      const home = opts.home ?? serverHome()
      let running: Awaited<ReturnType<typeof Server.open>>
      try {
        running = await Server.open({ home, index: opts.index, version: version() })
      } catch (err) {
        io.err(
          err instanceof HomeBusyError
            ? `${err.message}. One server holds a home; \`tade server status --home ${home}\` reads it beside that one.`
            : why(err),
        )
        setExit(Exit.error)
        return
      }
      const notify = notifier(told, (message) => io.err(message))
      let stop: () => void = () => {}
      const stopped = new Promise<void>((resolve) => {
        stop = resolve
      })
      const unlisten = onSignals(
        process,
        stop,
        () => process.exit(130),
        () => false,
        hangingUp(process, stop),
      )
      try {
        io.err(
          `tade server on ${home} (${running.identity.id}, epoch ${running.identity.epoch.id}): ${SERVES}.`,
        )
        io.err(NOT_YET)
        void notify.ready(`holding ${home}`)
        await stopped
      } finally {
        unlisten()
        await notify.stopping()
        await running.close().catch((err: unknown) => {
          io.err(`the server did not close cleanly: ${why(err)}`)
          setExit(Exit.error)
        })
        io.err(`tade server on ${home} stopped.`)
        endSoon()
      }
    })

  server
    .command('status')
    .description(
      'What the server’s home holds, read from its files: whether it runs, its journal, its nodes and its users',
    )
    .option(...homeOption)
    .option('--json', 'as JSON')
    .action(async (opts: { home?: string; json?: boolean }) => {
      const { serverHome, serverState } = await import('@tade/server')
      const state = await serverState(opts.home ?? serverHome())
      if (opts.json) {
        io.out(JSON.stringify(state, null, 2))
        return
      }
      if (state.server === null) {
        io.out(
          `${state.home}: no server has opened this home (\`tade server run --home ${state.home}\`).`,
        )
        return
      }
      io.out(
        `${state.home}: server ${state.server.id}, ${state.server.mode}, epoch ${state.server.epoch.id}`,
      )
      io.out(state.running === null ? 'not running' : `running, pid ${state.running}`)
      io.out(
        state.journal
          ? `journal: ${state.journal.segments} segment(s), ${state.journal.sealed} sealed, ${(state.journal.bytes / 1_048_576).toFixed(1)} MB, to line ${state.journal.seq} or past it${state.indexed ? '' : ', no index yet'}`
          : 'journal: cannot tell (its manifest would not read)',
      )
      io.out(
        state.nodes.length === 0
          ? 'nodes: none held'
          : `nodes: ${state.nodes.map((one) => `${one.node} to line ${one.seq}`).join(', ')}`,
      )
      io.out(
        `users with a folder: ${state.users.length === 0 ? 'none yet' : state.users.join(', ')}`,
      )
    })

  server
    .command('log')
    .description(
      'Lines of the server’s journal, newest last, found through its index: by user, task, project, actor, type or node',
    )
    .option(...homeOption)
    .option('--for <user>', 'whose lines: a user’s id')
    .option('--task <id>', 'one task’s lines')
    .option('--project <name>', 'one project’s lines')
    .option('--actor <who>', 'lines one actor caused')
    .option('--type <type...>', 'lines of these types')
    .option('--node <name>', 'a node’s journal, as held here, instead of the server’s own')
    .option('--before <seq>', 'only lines before this one: the next page back')
    .option('-n, --limit <n>', 'at most this many', '50')
    .option('--json', 'one JSON line each, exactly as held')
    .action(
      async (opts: {
        home?: string
        for?: string
        task?: string
        project?: string
        actor?: string
        type?: string[]
        node?: string
        before?: string
        limit: string
        json?: boolean
      }) => {
        const limit = Number(opts.limit)
        const before = opts.before === undefined ? undefined : Number(opts.before)
        if (
          !Number.isInteger(limit) ||
          limit < 1 ||
          (before !== undefined && !Number.isInteger(before))
        ) {
          io.err('--limit is a whole number from one up, and --before a line’s number')
          setExit(Exit.invalidInput)
          return
        }
        const { readServerJournal, serverHome } = await import('@tade/server')
        try {
          const lines = await readServerJournal(opts.home ?? serverHome(), {
            where: {
              ...(opts.node ? { origin: opts.node } : {}),
              ...(opts.for ? { for: opts.for } : {}),
              ...(opts.task ? { task: opts.task } : {}),
              ...(opts.project ? { project: opts.project } : {}),
              ...(opts.actor ? { actor: opts.actor } : {}),
              ...(opts.type ? { types: opts.type } : {}),
            },
            order: 'desc',
            limit,
            ...(before !== undefined ? { before } : {}),
          })
          for (const e of lines.reverse()) {
            if (opts.json) io.out(JSON.stringify(e))
            else
              io.out(
                [e.seq, e.ts, e.type, e.actor ?? '-', e.for ?? '-', e.task ?? '']
                  .join('  ')
                  .trimEnd(),
              )
          }
        } catch (err) {
          io.err(why(err))
          setExit(Exit.error)
        }
      },
    )

  server
    .command('notes')
    .description(
      'What a user told the server, and what everybody’s agents are told: their personal notes, then the project, organisation and task notes',
    )
    .option(...homeOption)
    .option('--user <id>', 'whose personal notes (default: the owner’s)')
    .option('--json', 'as JSON')
    .action(async (opts: { home?: string; user?: string; json?: boolean }) => {
      const { serverHome, USER_ID } = await import('@tade/server')
      const { Memory } = await import('@tade/workbench/memory')
      const { join } = await import('node:path')
      const home = opts.home ?? serverHome()
      const user = opts.user ?? 'u_1'
      if (!USER_ID.test(user)) {
        io.err(`${user} is not a user's id (u_…)`)
        setExit(Exit.invalidInput)
        return
      }
      // Read where they are; nothing here makes a folder for a user who has none.
      const { existsSync } = await import('node:fs')
      const mine = existsSync(join(home, 'users', user))
        ? Memory.open(join(home, 'users', user)).all()
        : []
      const shared = existsSync(join(home, 'memory.jsonl')) ? Memory.open(home).all() : []
      if (opts.json) {
        io.out(JSON.stringify({ user, personal: mine, shared }, null, 2))
        return
      }
      io.out(`${user}'s own (${mine.length}):`)
      for (const note of mine) io.out(`  ${note.at}  ${note.scope ?? 'everything'}  ${note.text}`)
      io.out(`the server's (${shared.length}):`)
      for (const note of shared) io.out(`  ${note.at}  ${note.scope ?? 'everything'}  ${note.text}`)
    })
}
