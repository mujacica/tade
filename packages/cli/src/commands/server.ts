import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'
import { notifier, takeNotifySocket } from '../notify.ts'
import { endSoon, hangingUp, onSignals } from '../quitting.ts'
import { version } from '../version.ts'
import { registerServerGovern } from './server-govern.ts'
import { registerServerPeople } from './server-people.ts'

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
    .option(
      '--listen <host:port>',
      'where devices and the desk reach it over tade/1 (behind the tunnel)',
      '127.0.0.1:7480',
    )
    .option('--no-listen', 'take no devices: the journal and the local socket only')
    .option('--origin <url>', 'the address devices and the desk use: https://next.tade.example')
    .option(
      '--public <socket>',
      'the Unix socket Caddy reaches it at too, in a directory only Caddy’s group can open, each connection with a PROXY header',
    )
    .option(
      '--no-orchestrator',
      'hold the home without the owner’s Tade: no orchestrator, and a verb only parks',
    )
    .action(
      async (opts: {
        home?: string
        index: string
        listen: string | false
        origin?: string
        public?: string
        orchestrator: boolean
      }) => {
        const told = takeNotifySocket()
        const { HomeBusyError } = await import('@tade/workbench/lock')
        const { NOT_YET, SERVES, Server, serverHome } = await import('@tade/server')
        const { forgeExec, forgeOnHost } = await import('@tade/status')
        const home = opts.home ?? serverHome()
        const listen = opts.listen === false ? null : /^(.+):(\d{1,5})$/.exec(opts.listen)
        if (opts.listen !== false && listen === null) {
          io.err('--listen is a host and a port: 127.0.0.1:7480')
          setExit(Exit.invalidInput)
          return
        }
        // Its own trouble reported, as `tade app` and `tade serve` report
        // theirs — a crash, a promise nobody awaited, the journal's warnings,
        // the owner's agents' turns — and its own work timed — a doorbell rung,
        // a box started — where the home's config names a DSN, and nowhere
        // otherwise. A config that will not load is said here, in words.
        const { reporterIn, reportJournal, reportLines } = await import('../telemetry.ts')
        const { watchProcess } = await import('@tade/telemetry')
        const { join } = await import('node:path')
        const report = await reporterIn(join(home, 'config.yaml'), {
          said: (message) => io.err(message),
        })
        // Nothing to hand back first: a server holds no terminal, and its
        // agents are in boxes on its nodes, which a crash here leaves working.
        const stopWatching = report.on ? watchProcess(report, { where: 'tade server' }) : () => {}
        let running: Awaited<ReturnType<typeof Server.open>>
        try {
          running = await Server.open({
            home,
            index: opts.index,
            version: version(),
            report,
            ...(listen
              ? {
                  link: {
                    host: listen[1] as string,
                    port: Number(listen[2]),
                    ...(opts.origin ? { origin: opts.origin } : {}),
                    ...(opts.public ? { public: opts.public } : {}),
                    // The desk's setup: this machine's node's home, where it
                    // keeps model keys (the unit says it), and the forge that
                    // makes a GitHub App.
                    setup: {
                      nodeHome: process.env.TADE_NODE_HOME || null,
                      // With the App the config keeps now, so the GitHub row can say where it is installed.
                      forge: (apps) =>
                        forgeOnHost('github.com', { exec: forgeExec, env: process.env, apps }),
                    },
                  },
                }
              : {}),
          })
        } catch (err) {
          io.err(
            err instanceof HomeBusyError
              ? `${err.message}. One server holds a home; \`tade server status --home ${home}\` reads it beside that one.`
              : why(err),
          )
          setExit(Exit.error)
          stopWatching()
          await report.close()
          return
        }
        // The owner's Tade (`server-tade.ts`): its orchestrator, queue, plans and
        // schedules. A server that holds its home without one still serves
        // everything else, and says why it has none.
        // On a team's server, every user using it has a Tade of their own
        // (`server-tades.ts`), opened and closed as people come and go.
        let tades: import('../server-tades.ts').ServerTades | null = null
        let yours: import('../server-tade.ts').ServerTade | null = null
        if (opts.orchestrator) {
          try {
            const { ServerTades } = await import('../server-tades.ts')
            tades = await ServerTades.open({
              server: running,
              trouble: (said) => io.err(said),
              report,
            })
            yours = tades.owner
          } catch (err) {
            io.err(
              `the owner’s Tade did not start: ${why(err)}. The server holds its home without it, and a verb only parks.`,
            )
          }
        }
        // The journal is the server's one journal either way: read through the
        // owner's workbench where there is one, which counts its agents and
        // what they spent too, and straight off it where there is none.
        const stopReporting = yours
          ? reportJournal(report, yours.client)
          : reportLines(report, running.journal)
        // Slack, and whatever else the environment or the home's config holds
        // credentials for (`INTEGRATION_ENV`, `integrationEnv`: the environment
        // winning): a DM or a mention is a turn of the owner's orchestrator,
        // and a task made in it is that thread's (design §8.1). One that would
        // not start is said, and the server serves the rest.
        const { integrationsFrom } = await import('@tade/server/integrations')
        const { integrationEnv, integrationSettings } = await import(
          '@tade/server/integration-keys'
        )
        const { HOOK_SECRETS } = await import('@tade/core/hooks')
        // What they read that is no credential — Slack's reactions — and what of it did not read.
        const kept = await integrationSettings(join(home, 'config.yaml'))
        const integrations = integrationsFrom(
          await integrationEnv(join(home, 'config.yaml'), process.env),
          {},
          kept.settings,
        )
        for (const said of [...kept.said, ...integrations.said]) io.err(said)
        for (const integration of integrations.made) {
          try {
            await running.surfaces.add(integration)
            io.err(
              integration.capabilities.ingress === 'socket'
                ? `${integration.name}: connected, and heard over its socket.`
                : `${integration.name}: heard over HTTP at /hooks/${integration.name}, once the owner’s Tade holds its signing secret (${HOOK_SECRETS[integration.name as keyof typeof HOOK_SECRETS]?.env ?? 'none is known for it'}); until then nothing from it is heard.`,
            )
          } catch (err) {
            io.err(`${integration.name} was not started: ${why(err)}`)
          }
        }
        // And made again in place whenever their keys change, by the desk's Setup or
        // anybody's one write path: a key kept is a key used, with nothing restarted.
        const { followIntegrationKeys } = await import('@tade/server/integrations-live')
        const unfollowKeys = followIntegrationKeys({
          configPath: join(home, 'config.yaml'),
          env: process.env,
          holder: running.surfaces,
          subscribe: (listener) =>
            running.journal.subscribe(listener, { types: ['config_changed'] }),
          said: (text) => io.err(text),
        })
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
          io.err(
            yours
              ? `The owner’s Tade runs here: its orchestrator, queue, plans and schedules, reached over tade/1. ${NOT_YET}`
              : NOT_YET,
          )
          if (running.linked)
            io.err(
              `devices and the desk reach it at ${running.linked.originNow} (listening on port ${running.port}).`,
            )
          if (running.setupWaiting)
            io.err(
              `The owner has no passkey yet: the one-time link that makes it is in ${running.setupWaiting}, readable by this server's user alone.`,
            )
          void notify.ready(`holding ${home}`)
          await stopped
        } finally {
          unlisten()
          unfollowKeys()
          stopReporting()
          await notify.stopping()
          for (const left of (await tades
            ?.close()
            .catch((err: unknown) => [{ name: 'the users’ Tades', error: err }])) ?? [])
            io.err(
              `a Tade on the server did not close cleanly: ${left.name}${left.error === undefined ? '' : `: ${why(left.error)}`}`,
            )
          await running.close().catch((err: unknown) => {
            io.err(`the server did not close cleanly: ${why(err)}`)
            setExit(Exit.error)
          })
          stopWatching()
          await report.close()
          io.err(`tade server on ${home} stopped.`)
          endSoon()
        }
      },
    )

  server
    .command('unit')
    .description(
      'Print the systemd user unit the server runs under, beside its node’s (`tade node unit`). Writes nothing: the install puts it in the server user’s ~/.config/systemd/user/tade-server.service',
    )
    .option(...homeOption)
    .option(
      '--exec <line>',
      'the command line that runs the server (default: this tade, `server run`, its home and --origin)',
    )
    .option('--origin <url>', 'the address devices and the desk use: https://next.tade.example')
    .option(
      '--node-home <dir>',
      'its node’s home on this machine, where the desk’s setup keeps model keys',
    )
    .action(async (opts: { home?: string; exec?: string; origin?: string; nodeHome?: string }) => {
      const { serverHome, serverUnit } = await import('@tade/server')
      const { lastingNode } = await import('@tade/core/lasting-node')
      const home = opts.home ?? serverHome()
      if (opts.origin !== undefined && !/^https?:\/\/[^\s/]+$/.test(opts.origin)) {
        io.err(
          `--origin is an address with nothing after its name: https://next.tade.example, not ${opts.origin}`,
        )
        setExit(Exit.invalidInput)
        return
      }
      const execStart =
        opts.exec ??
        `${lastingNode()} ${process.argv[1] ?? 'tade'} server run --home ${home}${opts.origin ? ` --origin ${opts.origin}` : ''}`
      try {
        io.out(
          serverUnit({
            execStart,
            home,
            ...(opts.nodeHome === undefined ? {} : { nodeHome: opts.nodeHome }),
          }).trimEnd(),
        )
      } catch (err) {
        io.err(why(err))
        setExit(Exit.invalidInput)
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

  const intake = server
    .command('intake')
    .description('Requests that came from outside — a GitHub issue, a Linear one')
  intake
    .command('approve <item>')
    .description(
      'Approve a request from outside, as the window’s Approve did: the park comes off, the grant is read again now, and the queue asks its source again as it starts. <item> is the id the desk shows (`github:acme/app#12`). Asked of the running server over its socket, so only its own Unix user can — no paired device does',
    )
    .option(...homeOption)
    .option('--start', 'also start the work now, where it waits on nothing')
    .action(async (item: string, opts: { home?: string; start?: boolean }) => {
      const { serverHome } = await import('@tade/server')
      const { ask } = await import('@tade/server/socket')
      const { socketPath } = await import('@tade/server/home')
      try {
        const answered = await ask(
          socketPath(opts.home ?? serverHome()),
          { op: 'intake-approve', ask: { item, ...(opts.start ? { start: true } : {}) } },
          30_000,
        )
        io.out(String(answered.said))
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  intake
    .command('refuse <item>')
    .description(
      'Refuse a request from outside: written down with your reason, what has not started is parked and held, and an agent already working is left alone and said so. Nothing is posted from here; where the grant lets its source be answered, it is told the request was declined — never your reason. Asked of the running server over its socket, so only its own Unix user can',
    )
    .option(...homeOption)
    .option('--why <reason>', 'why, for the journal and the inbox: never said back to the source')
    .action(async (item: string, opts: { home?: string; why?: string }) => {
      const { serverHome } = await import('@tade/server')
      const { ask } = await import('@tade/server/socket')
      const { socketPath } = await import('@tade/server/home')
      try {
        const answered = await ask(
          socketPath(opts.home ?? serverHome()),
          { op: 'intake-refuse', ask: { item, ...(opts.why ? { why: opts.why } : {}) } },
          30_000,
        )
        io.out(String(answered.said))
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  intake
    .command('retry <item>')
    .description(
      'Try a request whose delivery failed again, now: its source is asked for it once more and it goes through the same door the watch uses, past the three tries Tade makes on its own, and the work a failed try made is recognised rather than made twice. Asked of the running server over its socket, so only its own Unix user can',
    )
    .option(...homeOption)
    .action(async (item: string, opts: { home?: string }) => {
      const { serverHome } = await import('@tade/server')
      const { ask } = await import('@tade/server/socket')
      const { socketPath } = await import('@tade/server/home')
      try {
        const answered = await ask(
          socketPath(opts.home ?? serverHome()),
          { op: 'intake-retry', ask: { item } },
          60_000,
        )
        io.out(String(answered.said))
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  server
    .command('owner-link')
    .description(
      'A one-time link, good for fifteen minutes, that makes the owner a new passkey at the server’s current name — after its address moved, a passkey made at the old one no longer signs in. Asked of the running server over its socket, so only its own Unix user (or root) on this machine can; the passkeys made before are kept',
    )
    .option(...homeOption)
    .option('--json', 'as JSON: the url and until when it holds')
    .action(async (opts: { home?: string; json?: boolean }) => {
      const { serverHome } = await import('@tade/server')
      const { ask } = await import('@tade/server/socket')
      const { socketPath } = await import('@tade/server/home')
      try {
        const answered = await ask(socketPath(opts.home ?? serverHome()), { op: 'owner-link' })
        const link = { url: String(answered.url), until: String(answered.until) }
        if (opts.json) {
          io.out(JSON.stringify(link))
          return
        }
        io.out('Make the owner’s passkey at this name with this link — once, until it runs out:')
        io.out('')
        io.out(`  ${link.url}`)
        io.out('')
        io.out(`It holds until ${link.until}; asking for another makes this one no good.`)
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  server
    .command('node-token')
    .description(
      'A one-time token a node joins with, good for thirty minutes, so a node is set up by a script with no code to approve: `tade node join <url> --token tj_…` on the node (design §11). Asked of the running server over its socket, so only its own Unix user (or root) on this machine can; held in its memory, so a restart makes it no good',
    )
    .option(...homeOption)
    .option('--json', 'as JSON: the token and until when it holds')
    .action(async (opts: { home?: string; json?: boolean }) => {
      const { serverHome } = await import('@tade/server')
      const { ask } = await import('@tade/server/socket')
      const { socketPath } = await import('@tade/server/home')
      try {
        const answered = await ask(socketPath(opts.home ?? serverHome()), { op: 'join-token' })
        const token = { token: String(answered.token), until: String(answered.until) }
        if (opts.json) {
          io.out(JSON.stringify(token))
          return
        }
        io.out('On the node, join it with this token — once, until it runs out:')
        io.out('')
        io.out(`  tade node join <this server's address> --token ${token.token}`)
        io.out('')
        io.out(`It holds until ${token.until}. Anybody holding it can join a node to this server.`)
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  server
    .command('nodes')
    .description(
      'The nodes this server has heard from: whether each is linked, when it last reported, lost or draining, its boxes and its version (design §11)',
    )
    .option(...homeOption)
    .option('--json', 'as JSON')
    .action(async (opts: { home?: string; json?: boolean }) => {
      const { serverHome } = await import('@tade/server')
      const { ask } = await import('@tade/server/socket')
      const { socketPath } = await import('@tade/server/home')
      try {
        const answered = await ask(socketPath(opts.home ?? serverHome()), { op: 'nodes' })
        const nodes = (answered.nodes ?? []) as {
          name: string
          linked: boolean
          heardMs: number
          lost: boolean
          draining: boolean
          boxes: number
          working: number
          maxBoxes: number
          provider: string
          version: string
        }[]
        if (opts.json) {
          io.out(JSON.stringify(nodes))
          return
        }
        if (nodes.length === 0) {
          io.out('No node has reported to this server yet.')
          return
        }
        for (const node of nodes) {
          const state = node.lost
            ? 'lost'
            : node.draining
              ? node.working === 0
                ? 'drained, nothing working: ready to upgrade'
                : `draining, ${node.working} working`
              : node.linked
                ? 'taking boxes'
                : 'not linked'
          io.out(
            `${node.name}  ${state}  ${node.boxes}/${node.maxBoxes} boxes  ${node.provider}  ${node.version}  heard ${Math.round(node.heardMs / 1000)}s ago`,
          )
        }
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  for (const [verb, draining] of [
    ['drain', true],
    ['undrain', false],
  ] as const) {
    server
      .command(`${verb} <node>`)
      .description(
        draining
          ? 'Drain a node: no new box goes on it, and its boxes work on. Kept on the node across a restart, so an upgrade is drain, wait until `tade server nodes` says nothing is working, upgrade and restart it, undrain'
          : 'Take a drained node back into use',
      )
      .option(...homeOption)
      .action(async (name: string, opts: { home?: string }) => {
        const { serverHome } = await import('@tade/server')
        const { ask } = await import('@tade/server/socket')
        const { socketPath } = await import('@tade/server/home')
        try {
          await ask(socketPath(opts.home ?? serverHome()), { op: 'drain', node: name, draining })
          io.out(
            draining ? `${name} is draining: it takes no new box.` : `${name} takes boxes again.`,
          )
        } catch (err) {
          io.err(why(err))
          setExit(Exit.error)
        }
      })
  }

  const people = server
    .command('people')
    .description(
      'Who uses the server, their roles and invitations, and who they are on Slack, Linear and GitHub',
    )
  registerServerPeople(server, people, io, setExit)
  registerServerGovern(server, io, setExit)
  people
    .command('link <integration> <id>')
    .description(
      'Link somebody on a platform to a user of the server: `tade server people link slack T0123:U0456`. Their DMs and mentions are that user’s turns from then on. Asked of the running server over its socket, so only its own Unix user can',
    )
    .option(...homeOption)
    .option('--user <id>', 'the user to link them to: the owner unless said')
    .action(async (integration: string, id: string, opts: { home?: string; user?: string }) => {
      const { serverHome } = await import('@tade/server')
      const { ask } = await import('@tade/server/socket')
      const { socketPath } = await import('@tade/server/home')
      try {
        const answered = await ask(socketPath(opts.home ?? serverHome()), {
          op: 'link',
          ask: { identity: `${integration}:${id}`, ...(opts.user ? { user: opts.user } : {}) },
        })
        io.out(
          answered.already === true
            ? `${integration} ${id} was linked already.`
            : `${integration} ${id} is ${opts.user ?? 'the owner'} on this server now: their messages are their turns.`,
        )
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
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
    .command('cost')
    .description(
      'How the prompt cache held, what the give-up caps would have stopped, and what a new task would be told it will cost — read off the server’s journal',
    )
    .option(...homeOption)
    .option('-n, --limit <n>', 'read at most this many of the newest lines', '200000')
    .option('--json', 'as JSON')
    .action(async (opts: { home?: string; limit: string; json?: boolean }) => {
      const limit = Number(opts.limit)
      if (!Number.isInteger(limit) || limit < 1) {
        io.err('--limit is a whole number from one up')
        setExit(Exit.invalidInput)
        return
      }
      const { readServerJournal, serverHome } = await import('@tade/server')
      const { COST_TYPES, costReport, costSays } = await import('@tade/server/cost')
      try {
        const lines = await readServerJournal(opts.home ?? serverHome(), {
          where: { types: [...COST_TYPES] },
          order: 'desc',
          limit,
        })
        const report = costReport(lines.reverse())
        if (opts.json) io.out(JSON.stringify(report, null, 2))
        else for (const line of costSays(report)) io.out(line)
        // What was not read is said, never passed over: the folds saw only the newest.
        if (lines.length >= limit && !opts.json)
          io.out(`\nRead the newest ${limit} lines only: --limit reads more.`)
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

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

  server
    .command('migrate')
    .description(
      'Bring a local Tade’s home into this server’s, once, at the switch (design §10.5): the journal carried on, notes verbatim, schedules, queued and parked tasks, documents, projects as clones, and settings the server has none of. Reads a copy, never a live home; --dry-run says what would move and what stays, and changes nothing',
    )
    .requiredOption('--from <dir>', 'a copy of the local Tade’s home, made by its own user')
    .option(...homeOption)
    .option(
      '--finishes <task...>',
      'the switch’s own task, as project/name: carried as finished, so what waits on it starts on the server rather than waiting on a task carried parked',
    )
    .option('--dry-run', 'say what would move, what stays behind and what stops it; change nothing')
    .option('--json', 'the plan, and what was done, as JSON')
    .action(
      async (opts: {
        from: string
        home?: string
        finishes?: string[]
        dryRun?: boolean
        json?: boolean
      }) => {
        const { resolve } = await import('node:path')
        const { serverHome } = await import('@tade/server')
        const { migrate, planMigration } = await import('@tade/server/migrate')
        const from = resolve(opts.from)
        const home = resolve(opts.home ?? serverHome())
        if (from === home) {
          io.err(
            '--from is the local Tade’s home and --home the server’s: they cannot be one folder',
          )
          setExit(Exit.invalidInput)
          return
        }
        try {
          if (opts.dryRun) {
            const plan = await planMigration({ from, home, finishes: opts.finishes ?? [] })
            if (opts.json) io.out(JSON.stringify(plan, null, 2))
            else for (const line of planLines(plan)) io.out(line)
            if (plan.blockers.length > 0) setExit(Exit.error)
            return
          }
          const done = await migrate({
            from,
            home,
            finishes: opts.finishes ?? [],
            version: version(),
            trouble: (m) => io.err(m),
          })
          if (opts.json) io.out(JSON.stringify(done, null, 2))
          else {
            for (const line of planLines(done.plan)) io.out(line)
            io.out(
              done.carried
                ? `Imported: the journal’s lines are ${done.carried.first}–${done.carried.last} here, and its epoch is ${done.epoch} now.`
                : `Imported, with no journal lines to carry; its epoch is ${done.epoch} now.`,
            )
          }
        } catch (err) {
          io.err(why(err))
          setExit(Exit.error)
        }
      },
    )

  server
    .command('handover')
    .description(
      'The old home’s half of the switch, run as its own user: copy what `tade server migrate` carries into an empty folder, with a git bundle of every project’s checkout, for the server’s user to import. Accounts, other machines’ journals and the window’s own files stay where they are',
    )
    .requiredOption('--to <dir>', 'an empty folder the copy is made in')
    .option('--from <dir>', 'the local Tade’s home (default: TADE_HOME, or ~/.tade)')
    .option(
      '--while-running',
      'copy a home a running Tade holds: for a rehearsal, never the switch',
    )
    .option('--json', 'what was handed over, as JSON')
    .action(async (opts: { to: string; from?: string; whileRunning?: boolean; json?: boolean }) => {
      const { resolve } = await import('node:path')
      const { tadeHome } = await import('@tade/core/home')
      const { handOver } = await import('@tade/server/migrate')
      try {
        const done = await handOver({
          from: resolve(opts.from ?? tadeHome()),
          to: resolve(opts.to),
          ...(opts.whileRunning ? { whileRunning: true } : {}),
        })
        if (opts.json) {
          io.out(JSON.stringify(done, null, 2))
          return
        }
        io.out(
          `Handed over to ${done.to}: ${done.files} file(s), ${(done.bytes / 1_048_576).toFixed(1)} MB, in home/.`,
        )
        for (const one of done.bundles)
          io.out(`  ${one.project}: ${one.bundle}${one.origin ? `, origin ${one.origin}` : ''}`)
        io.out('Left with the old home:')
        for (const one of done.left) io.out(`  ${one.path} — ${one.why}`)
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  registerLinked(server, io, setExit)
}

/** A migration's plan, as a person reads it: what moves, what stays and why, what stops it. */
function planLines(plan: import('@tade/server/migrate').MigratePlan): string[] {
  const out: string[] = []
  const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`
  out.push(
    `From ${plan.from}${plan.machine ? ` (machine ${plan.machine.id}, epoch ${plan.machine.epoch})` : ''} into ${plan.home}:`,
  )
  if (plan.journal) {
    const samples = Object.entries(plan.journal.samples)
      .map(([type, n]) => `${n} ${type}`)
      .join(', ')
    out.push(
      `  journal: ${plan.journal.carried} of ${plan.journal.lines} lines carried on, ${plan.journal.first ?? '—'} to ${plan.journal.last ?? '—'}${samples ? `; samples left behind: ${samples}` : ''}${plan.journal.unreadable ? `; ${plan.journal.unreadable} unreadable line(s) left` : ''}`,
    )
  } else out.push('  journal: none')
  for (const one of plan.lines)
    out.push(
      `  ${one.what}: ${one.carried} line(s) appended${one.already ? `, ${one.already} there already` : ''}${one.unreadable ? `, ${one.unreadable} unreadable left` : ''}`,
    )
  for (const one of plan.files) out.push(`  ${one.what}: ${one.files} file(s), ${mb(one.bytes)}`)
  const fates = ['queued', 'parked', 'unfinished', 'finished'] as const
  out.push(
    `  tasks: ${fates.map((fate) => `${plan.tasks.filter((one) => one.fate === fate).length} ${fate}`).join(', ')} (finished ones stay behind; their lines are in the journal)`,
  )
  for (const task of plan.finishes)
    out.push(`  ${task}: finished by this import, so what waits on it starts here`)
  for (const one of plan.projects)
    out.push(
      one.theirs
        ? `  project ${one.name}: the server’s own is kept`
        : one.was === null
          ? `  project ${one.name}: not in the config any more, so only its records`
          : `  project ${one.name}: ${one.source ? `cloned from its ${one.source.kind} (${one.source.path}) into ${one.to}` : 'nothing to clone from'}${one.origin ? `, origin ${one.origin}` : ''}`,
    )
  for (const fate of ['carried', 'theirs', 'left'] as const) {
    const these = plan.settings.filter((one) => one.fate === fate)
    if (these.length === 0) continue
    out.push(
      `  settings ${fate === 'carried' ? 'carried' : fate === 'theirs' ? 'the server keeps its own of' : 'left behind'}:`,
    )
    for (const one of these) out.push(`    ${one.key}${fate === 'carried' ? '' : ` — ${one.why}`}`)
  }
  if (plan.left.length > 0) {
    out.push('  left behind in the old home:')
    for (const one of plan.left) out.push(`    ${one.path} — ${one.why}`)
  }
  if (plan.before.length > 0) {
    out.push('Before the switch:')
    for (const one of plan.before) out.push(`  ${one}`)
  }
  out.push(
    plan.blockers.length === 0
      ? 'Nothing stops the import.'
      : `The import is refused while these stand:\n${plan.blockers.map((one) => `  ${one}`).join('\n')}`,
  )
  return out
}

/**
 * Said where somebody decides to link this machine: the device key is a file
 * here, and anything running as you can read it.
 */
export const DEVICE_KEY_HERE =
  'This machine’s key for the server is kept in that file, readable by anything that runs as you here — your agents included. If this machine is lost, revoke it from the desk.'

/** Local Tade's side of `tade/1`: link to a server, read its conversations, and carry them on. */
function registerLinked(server: Command, io: Io, setExit: (code: number) => void): void {
  server
    .command('link <url>')
    .description(
      'Link this machine to a Tade Server: prints a code to approve at the desk with your passkey, then keeps this machine’s device key for it',
    )
    .option('--name <name>', 'what this machine calls it (default: its host’s first word)')
    .option(
      '--label <label>',
      'what the server calls this machine (default: its machine.name, or the kind of machine it is)',
    )
    .option('--json', 'the outcome as JSON')
    .action(async (url: string, opts: { name?: string; label?: string; json?: boolean }) => {
      const { defaultConfigPath, serverDir, tadeHome } = await import('@tade/core/home')
      const { loadConfig } = await import('@tade/core/config-file')
      const { machineLabel } = await import('@tade/core/machine-name')
      const { askToLink, waitToBeLinked } = await import('@tade/protocol/linking')
      const { keepLinked, readLinked } = await import('@tade/protocol/linked')
      const { rename } = await import('@tade/core/rename')
      const { makeDeviceKey } = await import('@tade/protocol/keys')
      const base = URL.canParse(url) ? new URL(url) : null
      if (base === null || (base.protocol !== 'https:' && base.protocol !== 'http:')) {
        io.err(`${url} is not a server's address: https://next.tade.example`)
        setExit(Exit.invalidInput)
        return
      }
      if (
        base.protocol === 'http:' &&
        !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
      ) {
        io.err('A server is linked over https, except on this machine itself.')
        setExit(Exit.invalidInput)
        return
      }
      const name = opts.name ?? (base.hostname.split('.')[0] || 'server').toLowerCase()
      let dir: string
      try {
        dir = serverDir(tadeHome(), name)
      } catch (err) {
        io.err(`${why(err)} (--name)`)
        setExit(Exit.invalidInput)
        return
      }
      if (await readLinked(dir)) {
        io.err(`This machine is linked to a server called ${name} already; --name another.`)
        setExit(Exit.invalidInput)
        return
      }
      // Named as `test/hostname.test.ts` says a machine is called, never by its host name: a
      // config that does not load leaves the default for its kind of machine.
      if (opts.label === undefined) await loadConfig(defaultConfigPath())
      const key = makeDeviceKey()
      try {
        const given = await askToLink({
          url: base.origin,
          key: key.publicKey,
          label: (opts.label ?? machineLabel()).slice(0, 64) || 'a machine',
          kind: 'local',
        })
        io.err(`Approve this machine at ${given.approve} with your passkey.`)
        io.err(`  code ${given.user_code}   key ${given.fingerprint}`)
        io.err(`Waiting for up to ${Math.round(given.expires_in / 60)} minutes…`)
        const linked = await waitToBeLinked(base.origin, given, {
          slowed: (every) =>
            io.err(`The server asked for fewer polls; asking every ${every / 1000} s now.`),
        })
        if (linked === null) {
          io.err('The code lapsed or was refused; nothing was kept. Run it again to get a new one.')
          setExit(Exit.error)
          return
        }
        const record = {
          name,
          url: base.origin,
          device: linked.device,
          user: linked.user,
          key,
          linked: new Date().toISOString(),
        }
        await keepLinked(dir, record, { rename })
        if (opts.json)
          io.out(
            JSON.stringify({ name, url: base.origin, device: linked.device, user: linked.user }),
          )
        else io.out(`Linked to ${base.origin} as ${name}: device ${linked.device}.`)
        io.err(`${dir}/device.json — ${DEVICE_KEY_HERE}`)
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  server
    .command('linked')
    .description('The servers this machine is linked to')
    .option('--json', 'as JSON')
    .action(async (opts: { json?: boolean }) => {
      const { join } = await import('node:path')
      const { tadeHome } = await import('@tade/core/home')
      const { listLinked } = await import('@tade/protocol/linked')
      const all = await listLinked(join(tadeHome(), 'servers'))
      if (opts.json) {
        io.out(
          JSON.stringify(
            all.map(({ key: _key, ...one }) => one),
            null,
            2,
          ),
        )
        return
      }
      if (all.length === 0) io.out('Linked to no server (`tade server link <url>`).')
      for (const one of all)
        io.out(`${one.name}  ${one.url}  device ${one.device}  since ${one.linked}`)
    })

  server
    .command('unlink <name>')
    .description(
      'Forget a linked server on this machine: it is asked to let this machine go, then its key and copies here are removed. Nothing on the server is deleted',
    )
    .option('--json', 'the outcome as JSON')
    .action(async (name: string, opts: { json?: boolean }) => {
      const { join } = await import('node:path')
      const { serverDir, tadeHome } = await import('@tade/core/home')
      const { forgetLinked, listLinked, readLinked } = await import('@tade/protocol/linked')
      const { recordForgotten } = await import('@tade/workbench/servers-forgotten')
      const home = tadeHome()
      let dir: string
      try {
        dir = serverDir(home, name)
      } catch (err) {
        io.err(why(err))
        setExit(Exit.invalidInput)
        return
      }
      let server: Awaited<ReturnType<typeof readLinked>>
      let all: Awaited<ReturnType<typeof listLinked>> = []
      try {
        server = await readLinked(dir)
        if (server === null) all = await listLinked(join(home, 'servers'))
      } catch (err) {
        // A key file that does not read is said, not passed off as no server.
        io.err(`${dir}: ${why(err)}`)
        setExit(Exit.error)
        return
      }
      if (server === null) {
        io.err(
          all.length === 0
            ? 'This machine is linked to no server (`tade server link <url>`).'
            : `This machine is linked to no server called ${name}: ${all.map((one) => one.name).join(', ')}.`,
        )
        setExit(Exit.invalidInput)
        return
      }
      try {
        const letGo = await forgetLinked(dir, server)
        const written = await recordForgotten(home, {
          server: name,
          url: server.url,
          device: server.device,
          by: 'cli',
          letGo: letGo.at,
          ...(letGo.at === 'unsure' ? { why: letGo.why } : {}),
          at: Date.now(),
        })
        if (opts.json) {
          io.out(JSON.stringify({ name, url: server.url, device: server.device, letGo }))
        } else {
          io.out(`Forgot ${name} (${server.url}) on this machine: ${letGoSays(letGo)}`)
          io.err('Nothing on the server was deleted: its projects and tasks are where they were.')
          if (written === 'spool')
            io.err(
              'Tade is open here: it writes this down and drops the server’s tabs in a few seconds.',
            )
        }
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      }
    })

  server
    .command('read <stream>')
    .description(
      'Read a stream of a linked server — conversations, conversation/orchestrator:u_1, conversation/agent:<task>, thread/<task>, tasks, task/<task> — from where this machine last read it',
    )
    .option('--server <name>', 'which linked server (default: the only one)')
    .option('--from-start', 'read it from its start rather than where this machine got to')
    .option('--follow', 'keep reading as it is written, until stopped')
    .option('--json', 'one JSON line per line of the stream')
    .action(
      async (
        stream: string,
        opts: { server?: string; fromStart?: boolean; follow?: boolean; json?: boolean },
      ) => {
        const { streamOf } = await import('@tade/protocol/frames')
        if (streamOf(stream) === null) {
          io.err(`${stream} is not a stream a server serves`)
          setExit(Exit.invalidInput)
          return
        }
        const linked = await oneLinked(opts.server, io, setExit)
        if (!linked) return
        const { clientOf, StreamCopy } = await import('@tade/protocol/linked')
        const { serverDir, tadeHome } = await import('@tade/core/home')
        const { rename } = await import('@tade/core/rename')
        const copy = new StreamCopy(serverDir(tadeHome(), linked.name), stream, { rename })
        const before = await copy.read()
        const print = (item: import('@tade/protocol/frames').Item) =>
          io.out(opts.json ? JSON.stringify(item) : lineOf(item))
        // From its start is the server's to send, every line of it, and the copy
        // keeps only what it lacks (`StreamCopy`): printing the copy first too
        // printed every line twice.
        const client = clientOf(linked, {
          onState: (state, said) => {
            if (state === 'revoked') io.err(`${linked.name} revoked this machine: ${said ?? ''}`)
          },
        })
        client.connect()
        let writes = Promise.resolve()
        const done = new Promise<void>((resolve, reject) => {
          client.subscribe(stream, opts.fromStart ? null : before.cursor, {
            item: (item, at) => {
              print(item)
              writes = writes.then(() => copy.add(item, at))
            },
            caught: (at) => {
              writes = writes.then(() => copy.at(at))
              if (!opts.follow) void writes.then(() => resolve())
            },
            resync: () => {
              io.err(
                `${linked.name} lost what this machine had read of ${stream}; reading it again from its start.`,
              )
              writes = writes.then(() => copy.forget())
            },
            refused: (said) => reject(new Error(said)),
          })
        })
        const stop = new Promise<void>((resolve) => process.once('SIGINT', () => resolve()))
        try {
          await Promise.race([done, stop])
          await writes
        } catch (err) {
          io.err(why(err))
          setExit(Exit.error)
        } finally {
          await client.close()
        }
      },
    )

  server
    .command('say <conversation> <words...>')
    .description(
      'Say something into a conversation on a linked server: orchestrator:u_1 (your orchestrator), agent:<task> (a steer), thread:<task> (a reply on its thread)',
    )
    .option('--server <name>', 'which linked server (default: the only one)')
    .action(async (conversation: string, words: string[], opts: { server?: string }) => {
      const { ConversationId } = await import('@tade/protocol/frames')
      if (!ConversationId.safeParse(conversation).success) {
        io.err(
          `${conversation} is not a conversation: orchestrator:u_1, agent:<task> or thread:<task>`,
        )
        setExit(Exit.invalidInput)
        return
      }
      const linked = await oneLinked(opts.server, io, setExit)
      if (!linked) return
      const { clientOf } = await import('@tade/protocol/linked')
      const client = clientOf(linked)
      client.connect()
      try {
        const said = await client.say(conversation as `orchestrator:u_${string}`, words.join(' '))
        io.out(`said, at ${said.at.seq}${said.again ? ' (already said)' : ''}`)
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      } finally {
        await client.close()
      }
    })

  server
    .command('mcp')
    .description(
      'Serve a linked server’s MCP server over stdio, as this machine, for an MCP client on it: claude mcp add tade -- tade server mcp',
    )
    .option('--server <name>', 'which linked server (default: the only one)')
    .action(async (opts: { server?: string }) => {
      const linked = await oneLinked(opts.server, io, setExit)
      if (!linked) return
      const { clientOf } = await import('@tade/protocol/linked')
      const { bridgeMcp } = await import('../server-mcp.ts')
      // No socket: only sessions are signed for, as each request needs one.
      const client = clientOf(linked)
      try {
        await bridgeMcp({
          link: { url: linked.url, bearer: (fresh) => client.bearer(fresh) },
          input: process.stdin,
          write: (line) => process.stdout.write(`${line}\n`),
          trouble: (message) => io.err(message),
        })
      } catch (err) {
        io.err(why(err))
        setExit(Exit.error)
      } finally {
        await client.close()
      }
    })

  server
    .command('attach <lane>')
    .description(
      'Take the keyboard of a lane on a linked server in this terminal — <project>/<task>/agent for a task’s agent; ctrl+] lets go',
    )
    .option('--server <name>', 'which linked server (default: the only one)')
    .option('--watch', 'only watch it: nothing typed here reaches it')
    .action(async (lane: string, opts: { server?: string; watch?: boolean }) => {
      const linked = await oneLinked(opts.server, io, setExit)
      if (!linked) return
      const { clientOf } = await import('@tade/protocol/linked')
      const { attachLane, LOST } = await import('../server-attach.ts')
      const client = clientOf(linked, {
        onState: (state, said) => {
          if (state === 'revoked') io.err(`${linked.name} revoked this machine: ${said ?? ''}`)
        },
      })
      client.connect()
      const input = process.stdin
      const output = process.stdout
      // A signal ends it the same way ctrl+] does: the terminal put back first.
      const signals = ['SIGTERM', 'SIGHUP', 'SIGINT'] as const
      let onSignal: (signal: NodeJS.Signals) => void = () => {}
      const stop = new Promise<string>((resolve) => {
        onSignal = (signal) => resolve(`ended by ${signal}`)
      })
      for (const one of signals) process.on(one, onSignal)
      try {
        const ended = await attachLane(
          client,
          lane,
          opts.watch ? 'watch' : 'take',
          {
            typed: (fn) => {
              const on = (chunk: Buffer) => fn(chunk)
              input.on('data', on)
              input.resume()
              return () => {
                input.off('data', on)
                input.pause()
              }
            },
            show: (bytes) => output.write(bytes),
            size: () =>
              output.isTTY ? { cols: output.columns ?? 80, rows: output.rows ?? 24 } : null,
            resized: (fn) => {
              output.on('resize', fn)
              return () => output.off('resize', fn)
            },
            raw: (on) => {
              if (input.isTTY) input.setRawMode(on)
            },
          },
          // An agent's own lane prints its whole conversation again once attached (`REPRINT`).
          { server: linked.name, stop, reprint: lane.endsWith('/agent') },
        )
        io.err(`\r\n${lane} on ${linked.name}: ${ended.why}`)
        // The link going is not the lane ending: the window runs it again once it is back.
        if (ended.lost) setExit(LOST)
      } catch (err) {
        io.err(`${lane} on ${linked.name}: ${why(err)}`)
        setExit(Exit.error)
      } finally {
        for (const one of signals) process.off(one, onSignal)
        await client.close()
      }
    })
}

/** What a server said when this machine forgot it, as a clause. */
export function letGoSays(letGo: import('@tade/protocol/linked').LetGo): string {
  if (letGo.at === 'left') return 'it let this machine go.'
  if (letGo.at === 'gone') return 'it had let this machine go already.'
  return `it could not be asked to let this machine go (${letGo.why}), so it may know this machine still — revoke it at its desk if it comes back.`
}

/** The one linked server asked for, or the only one; null where it is said why not. */
async function oneLinked(
  name: string | undefined,
  io: Io,
  setExit: (code: number) => void,
): Promise<import('@tade/protocol/linked').LinkedServer | null> {
  const { join } = await import('node:path')
  const { tadeHome } = await import('@tade/core/home')
  const { listLinked } = await import('@tade/protocol/linked')
  const all = await listLinked(join(tadeHome(), 'servers'))
  const found =
    name === undefined
      ? all.length === 1
        ? all[0]
        : undefined
      : all.find((one) => one.name === name)
  if (found) return found
  io.err(
    all.length === 0
      ? 'This machine is linked to no server (`tade server link <url>`).'
      : name === undefined
        ? `This machine is linked to ${all.map((one) => one.name).join(', ')}; say which with --server.`
        : `This machine is linked to no server called ${name}.`,
  )
  setExit(Exit.invalidInput)
  return null
}

/** One line of a stream, as a person reads it. */
function lineOf(item: import('@tade/protocol/frames').Item): string {
  const when = item.ts.slice(0, 19).replace('T', ' ')
  if (item.message) {
    const m = item.message
    return `${when}  ${m.author} (${m.surface}): ${m.text ?? '(no longer kept)'}`
  }
  return `${when}  ${item.type}${item.task ? `  ${item.task}` : ''}`
}
