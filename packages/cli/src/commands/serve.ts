import { createServer } from 'node:net'
import { homedir } from 'node:os'
import type { App } from '@tade/app/app'
import {
  type Config,
  configRefused,
  defaultConfigPath,
  extensionEnabled,
  extensionsRoot,
  intakeGrantedHere,
  keptByService,
  loadConfig,
  OutsideDoor,
  runProgram,
  tadeHome,
  type Unclosed,
  writeSetting,
} from '@tade/core'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import { makeSignInDoor, shownServers } from '@tade/mcp-broker'
import { declared, type ServerDeclaration } from '@tade/mcp-core'
import {
  brokerFor,
  extensionWorkbench,
  loadExtensions,
  workbenchExtensions,
  writtenTools,
} from '@tade/orchestrator'
import { makeCollector } from '@tade/status'
import { watchProcess } from '@tade/telemetry'
import { surfaceOf } from '@tade/web'
import { HomeBusyError, Workbench } from '@tade/workbench'
import { lookAtCertificate } from '@tade/workbench/certificate'
import { changeOf, heldIn, recordConfigChanges } from '@tade/workbench/config-changes'
import { heldBy } from '@tade/workbench/lock'
import { openedAs } from '@tade/workbench/upgrade'
import { type Command, Option } from 'commander'
import { agentsWork } from '../agents-work.ts'
import { appPath, loginPath } from '../app-path.ts'
import { writeFromShell } from '../config-write.ts'
import { firstRun } from '../first-run.ts'
import { configExit, Exit, type Io } from '../io.ts'
import { lentExtension } from '../lent-extension.ts'
import { linkedServers } from '../linked-servers.ts'
import { notifier, takeNotifySocket } from '../notify.ts'
import { type Orchestrating, orchestrating } from '../orchestrating.ts'
import { type Held, notAChild, PARENT_PROTOCOL, Parent, Refused } from '../parent.ts'
import { closeAll, endSoon, hangingUp, leftBehind, mastersLeft, onSignals } from '../quitting.ts'
import { callAnswers, historyThrough, recordSearch } from '../record-search.ts'
import { startAgain } from '../reloading.ts'
import { lockfileOf, readyToStart, reloadedStart, TRY, triedSays } from '../serve-again.ts'
import { reporterLater, reportJournal } from '../telemetry.ts'
import { threadDrafters } from '../thread-drafter.ts'
import { version } from '../version.ts'
import { serverHomeRefused } from '../with-workbench.ts'
import { ownUnit, restartAsService } from './serve-restart.ts'

// `tade serve` — the window with no screen, for a machine nobody sits at.
//
// It is the window itself, opened unseen (`App.start`'s `unseen`): the beat,
// and on it the queue, schedules and watches, and the full checks once a
// batch; the orchestrator, started as the window starts it
// (`orchestrating.ts`) and told what happens; and the away view, with the
// notifications it sends — over the same workbench and the same lock
// as `tade app`, so the two never run on one home at once and every "while a
// window is open" is true of it. Nobody looking is declared rather than
// pretended: it draws to a terminal that shows nothing and says nothing aloud. What the window would have drawn in the
// conversation is written to standard error instead, a line each, which is a
// service's log — the orchestrator's words and what it ran among them; nothing
// is ever written to standard output — but by `--parent`, where an app started
// it and the two talk there (`parent.ts`) — and nothing reads a key. It runs until it
// is asked to stop — a signal, or the terminal it was started in going — and
// closing it is closing the window: the agents are the workbench's and carry
// on under a driver whose lanes outlive it.
//
// Under the unit `tade host service` writes, it tells systemd it is ready
// (`notify.ts`) once it holds the home, its away view listens and a stop
// would close it as a signal does — so a phone can reach its away view the
// moment the unit is active — and that it is stopping when it closes. Under that
// unit the person's phone can restart it, and so can the orchestrator's
// `tade_reload` (`App.updateTools`, answered as the heart's), as systemd's restart
// (`serve-restart.ts`). Started by hand it re-execs itself as a window does, in
// the same terminal, and is tried again if it does not come up
// (`serve-again.ts`). Either way the new code is asked whether it starts before
// this one ends. Run from its repository, it does the same by itself when the
// commit checked out there changes its code (`app/src/wire/follow-commit.ts`).

/** What runs here with no screen, said first. */
export const SERVES =
  'the beat, the queue, schedules and watches, the batched full checks, the orchestrator, and the away view with its notifications'

/**
 * What does not run here yet, said beside it, because a person reading the
 * log is deciding whether this is enough for their machine.
 */
export const NOT_SERVED =
  'Not under `tade serve` yet: running an update from the orchestrator — `tade update` on this machine, or `tade app`, does it.'

/** What the orchestrator is told of a part of the window `tade serve` does not have. */
const WITHOUT = 'is not done by `tade serve`, which has no screen: `tade app` does it'

/** What went wrong, in words. */
function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The Tade that has this home, as the app that wanted it is told. */
async function heldHere(home: string, pid: number, config: Config): Promise<Held> {
  const opened = await openedAs(home, pid).catch(() => null)
  const surface = surfaceOf(config.surfaces.web)
  return {
    pid,
    version: opened?.version ?? null,
    address: surface.enabled ? `http://127.0.0.1:${surface.port}` : null,
  }
}

/**
 * This machine made ready for a Tade an app started: the programs a terminal
 * would find, and the one door the app reads through, open on this machine
 * alone. Answers the config as it is then.
 */
async function readiedFor(path: string, io: Io): Promise<Awaited<ReturnType<typeof loadConfig>>> {
  process.env.PATH = appPath(await loginPath(), process.env.PATH ?? '', process.execPath, homedir())
  const read = await loadConfig(path)
  if (!read.ok) return read
  const surface = surfaceOf(read.config.surfaces.web)
  if (surface.enabled) return read
  // Opened for the first time, so nobody has its address yet: one another
  // program has is passed over. Later a phone may know it, and it stays.
  const port = await portNear(surface.port)
  await writeFromShell(
    path,
    [
      ...(port === surface.port ? [] : [{ key: 'surfaces.web.port', value: port }]),
      { key: 'surfaces.web.this_mac', value: true },
    ],
    io.err,
  )
  return loadConfig(path)
}

/** `port` where this machine has it free, or else one it has; `port` still where neither could be asked. */
async function portNear(port: number): Promise<number> {
  return (await listensOn(port)) ?? (await listensOn(0)) ?? port
}

/** The port a listener got on this machine alone, let go of again; null where it got none. */
function listensOn(port: number): Promise<number | null> {
  return new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(null))
    server.listen(port, '127.0.0.1', () => {
      const at = server.address()
      server.close(() => done(typeof at === 'object' && at !== null ? at.port : null))
    })
  })
}

export function registerServe(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('serve')
    .description(
      'The window with no screen: the beat, the queue, and schedules and watches, for a machine nobody sits at. Holds the home as `tade app` does, writes what it says to standard error, and stops on a signal',
    )
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .option(
      '--parent',
      'for an app that starts Tade: say what happens on standard output and be told on standard input, a line of JSON each',
    )
    // Asked by a reload of the code it is about to become (`readyToStart`): load
    // everything, read the config, open nothing.
    .addOption(new Option('--starts', 'say whether it would start, and open nothing').hideHelp())
    .action(async (opts: { config: string; starts?: true; parent?: true }) => {
      // An app is there to start it again, and is told why it did not come up.
      if (opts.parent) reloadedStart()?.settled()
      const starting = reloadedStart()
      let parent: Parent | null = null
      if (opts.parent && !opts.starts) {
        const trouble = notAChild()
        if (trouble !== null) {
          io.err(trouble)
          setExit(Exit.invalidInput)
          return
        }
        // `bin.ts` ends a command whose reader has gone. This one closes instead.
        process.stdout.removeAllListeners('error')
        parent = new Parent()
        parent.say({
          type: 'starting',
          protocol: PARENT_PROTOCOL,
          version: version(),
          pid: process.pid,
          home: tadeHome(),
        })
      }
      // First, before anything is started that would inherit it.
      const told = takeNotifySocket()
      // Loaded when it runs, as `app.ts` loads the window: `tade --help` lists
      // this command and should not load the window to do it.
      const [{ App }, { saidLine }, { ownCheckoutOption }] = await Promise.all([
        import('@tade/app/app'),
        import('@tade/app/heart'),
        import('@tade/app/wire/own-code'),
      ])
      const read = await loadConfig(opts.config)
      if (!read.ok) {
        io.err(configRefused(read))
        starting?.failed(configRefused(read))
        await parent?.failed('config', configRefused(read))
        setExit(configExit(read))
        return
      }
      const home = tadeHome()
      // A stopped Tade Server's home is opened only by its server
      // (`serverHomeRefused`), before the extensions write into it.
      const refused = await serverHomeRefused(home)
      if (refused !== null) {
        io.err(refused)
        await parent?.failed('server_home', refused)
        // The home is a server's now: no later try would open it.
        starting?.settled()
        setExit(Exit.error)
        return
      }
      if (opts.starts) return
      if (parent !== null) {
        // Before anything is written: a home another Tade has is not this one's to change.
        const pid = await heldBy(home)
        if (pid !== null) {
          const busy = new HomeBusyError(pid, home).message
          io.err(busy)
          await parent.failed('home_held', busy, await heldHere(home, pid, read.config))
          setExit(Exit.error)
          return
        }
      }
      const cfg = parent === null ? read : await readiedFor(opts.config, io)
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        await parent?.failed('config', configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      const own = ownCheckoutOption()
      const checkout = own.checkout ?? null
      const lockfile = checkout === null ? null : await lockfileOf(checkout)
      const safe = program.opts().safe === true
      // Its own trouble goes where the window's does, and only once a DSN is set.
      const { reporter: report, open: openReporting } = reporterLater(cfg.config)
      let stopHeart: () => Promise<void> = async () => {}
      const stopWatching = report.on
        ? watchProcess(report, { where: 'tade serve', onFatal: () => stopHeart() })
        : () => {}
      let warn: (message: string) => Promise<void> = async (message) => {
        io.err(message)
      }
      // The sign-in door for a server whose only sign-in is a browser flow.
      // Always built, so one turned on after this window opened still has a
      // door; the loopback listener starts with one that is on now, or lazily
      // when Connect begins one. There is no browser here: `open` hands the
      // address to the Connect press, which answers it to the person's device.
      const signingIn = declared({ servers: cfg.config.mcp.servers }).filter(
        (one) => one.declaration.enabled && one.declaration.auth === 'oauth',
      )
      const write = (path: string, key: string, value: string | undefined): void => {
        const before = heldIn(path)
        writeSetting(path, key, value)
        const change = changeOf(before, key, value, 'window', true)
        if (change) {
          void recordConfigChanges(home, [change]).catch((err: unknown) => {
            io.err(`${key} is written, but the change is not in the journal: ${why(err)}`)
          })
        }
      }
      let opening: {
        resolve: (url: string) => void
        reject: (err: unknown) => void
      } | null = null
      const door = makeSignInDoor({
        home,
        configPath: cfg.path,
        write,
        open: (url) => {
          if (opening === null) throw new Error('no sign-in is waiting for its address')
          opening.resolve(url)
        },
        onKept: async () => {
          const read = await loadConfig(cfg.path)
          await refreshSignIns(read.ok ? read.config : cfg.config)
        },
      })
      if (signingIn.length > 0) await door.listen()
      // What the Tool servers page draws its Connect press from. A failed read
      // leaves what was known, never draws "no sign-in" over a look that failed.
      const signIns: Record<string, boolean> = {}
      async function refreshSignIns(config: Config): Promise<void> {
        const servers = declared({ servers: config.mcp.servers })
          .map((one) => one.declaration)
          .filter((one) => one.auth === 'oauth')
        try {
          const found = await door.signIns(servers)
          for (const name of Object.keys(signIns)) delete signIns[name]
          Object.assign(signIns, found)
        } catch (cause) {
          void warn(`a server's sign-in could not be read: ${why(cause)}`)
        }
      }
      await refreshSignIns(cfg.config)
      // The servers a person turned on, and the extensions — the watches among
      // them — loaded as the window loads them: intake's sources are not, being
      // a Tade Server's, which only its held Tade loads.
      const mcp = brokerFor({
        config: cfg.config,
        home,
        safe,
        onWarning: (message) => void warn(message),
        oauth: {
          store: 'config',
          configPath: cfg.path,
          write,
          callbackUrl: (server: ServerDeclaration) => door.callbackUrl(server),
        },
      })
      // The Tade Servers this machine is linked to, read over `tade/1`, made
      // before the extensions so what they lend is one of them: the tools a
      // server holds, offered only while `mcp.server_held` is on here (read
      // as the config is now), and loaded only where it was on as Tade
      // started — off, nothing of it is here (`lent-extension.ts`).
      let configNow = () => cfg.config
      const servers = linkedServers(home, { wanted: () => configNow().mcp.server_held })
      const extensions = await loadExtensions({
        config: cfg.config,
        home,
        safe,
        configPath: cfg.path,
        mcp,
        ...(cfg.config.mcp.server_held && !safe
          ? { also: [lentExtension({ servers, config: () => configNow() })] }
          : {}),
      })
      let forExtensions: ExtensionWorkbench | null = null
      let client: Workbench
      try {
        client = await Workbench.open({
          home,
          extensions: workbenchExtensions(extensions, home, () => forExtensions),
          report,
          // A thread's title and summary, on the small route through the links door (`thread-drafter.ts`).
          threadDrafters: threadDrafters(new OutsideDoor({ home })),
        })
        // What lent tools read from here on: the config as Settings keeps it now.
        const opened = client
        configNow = () => opened.config
      } catch (err) {
        // Another Tade holds the home, and answers the phone: this one is not wanted.
        if (err instanceof HomeBusyError) starting?.settled()
        starting?.failed(why(err))
        io.err(
          err instanceof HomeBusyError
            ? `${err.message}. Only one window at a time, and \`tade serve\` is one with no screen.`
            : err instanceof Error
              ? err.message
              : String(err),
        )
        if (err instanceof HomeBusyError)
          await parent?.failed('home_held', err.message, await heldHere(home, err.pid, cfg.config))
        else await parent?.failed('error', why(err))
        setExit(Exit.error)
        stopWatching()
        await door
          .close()
          .catch((closing: unknown) =>
            io.err(`the sign-in door could not be closed: ${why(closing)}`),
          )
        await mcp
          .close()
          .catch((closing: unknown) =>
            io.err(`the MCP servers could not be closed: ${why(closing)}`),
          )
        return
      }
      // A warning the journal would not take is still said, where the log is.
      warn = async (message) => {
        await client.log
          .append({ type: 'warning', detail: { message } })
          .catch((writing: unknown) => io.err(`${message} (not in the journal: ${why(writing)})`))
      }
      const stopReporting = reportJournal(report, client)
      // Intake is a Tade Server's, which `tade serve` is not: grants in this
      // config are said once per open to be read only there.
      const granted = intakeGrantedHere(cfg.config.surfaces.intake)
      if (granted) void warn(granted)
      const notify = notifier(told, (message) => {
        io.err(message)
        void warn(message)
      })
      // Status in a child of its own, as the window looks: the fork storm of a
      // look is never on the thread the beat runs on.
      const looking = makeCollector('child')
      // An agent an extension starts has nowhere to be put in front of anybody.
      forExtensions = extensionWorkbench(client)
      const late: Unclosed[] = []
      // The orchestrator and the way back for its tools, as the window has
      // them: the socket now, the orchestrator once the heart is beating.
      let thinking: Orchestrating | null = null
      // Settled by the first signal, or by the terminal it was started in going.
      let stop: () => void = () => {}
      const stopped = new Promise<void>((resolve) => {
        stop = resolve
      })
      // Set by a reload, and taken back by a signal: ctrl+c while it closes still stops it.
      let reloading = false
      let asked = false
      const forGood = () => {
        asked = true
        reloading = false
        stop()
      }
      parent?.stopWith(forGood)
      let trouble: string | null = null
      let app: App | null = null
      const record = recordSearch(home, () => client.config)
      const work = agentsWork()
      try {
        const tools = await orchestrating({
          client,
          home,
          configPath: cfg.path,
          config: cfg.config,
          safe,
          looking,
          extensions,
          forExtensions: () => forExtensions,
          without: WITHOUT,
        })
        thinking = tools
        const byService = await restartAsService(ownUnit())
        const inPlace = async () => {
          // Asked to stop while the next one was made ready: stopping is what it does.
          reloading = !asked
          stop()
        }
        const go = byService ?? (process.execve ? inPlace : undefined)
        const ready = readyToStart({ checkout, lockfile, run: runProgram })
        const tried = triedSays(starting?.tried ?? null)
        app = await App.start(
          {
            client,
            config: cfg.config,
            home,
            configPath: cfg.path,
            cwd: process.cwd(),
            // Run from its repository, its away pages are told when Tade's own code moved.
            ...own,
            keptBy: keptByService(process.env, process.platform),
            status: looking,
            extensions,
            extensionWorkbench: forExtensions,
            report,
            // Started again from the person's own phone: systemd's restart where
            // the unit Tade wrote keeps it (`serve-restart.ts`), in place elsewhere.
            ...(go && {
              reloadWindow: async () => {
                await ready()
                await go()
              },
              followCommits: { ready, go },
            }),
            ...(tried && { startTrouble: tried }),
            // Its conversation, kept short and told what it is told now, as
            // the window keeps it (`Keeping`).
            restartThinker: (id) => tools.restart(id),
            needThinker: (id) => tools.need(id),
            skillsBefore: (id, projects, taken) => tools.skills(id, projects, taken),
            thinkersConfigured: () => tools.configured(),
            freshThinker: (id) => tools.fresh(id),
            freshLook: (id) => tools.freshLook(id),
            toldNow: (id) => tools.toldNow(id),
            // Its conversation searched, for the away view's Find, and read
            // back a page at a time: one page held, as nobody here scrolls.
            record,
            history: historyThrough(record),
            earlierHeld: 'newest',
            callAnswer: callAnswers(home, () => client.config),
            // And agents' own records read, for the pages that follow one.
            work,
            // The Tade Servers this machine is linked to, read over `tade/1`.
            linkedServers: servers,
            // The public name's certificate, looked at on the away view's
            // clock: a real window's, and this is one.
            certificate: (name) => lookAtCertificate(name),
            // A server turned off through the one door ends its session at once.
            endServers: (servers) => mcp.useServers(servers),
            // The Desk's Tool servers page, answered here rather than by a
            // face: this window has no screen. Connect begins the sign-in and
            // answers its address at once; the callback finishes it later.
            plain: {
              tools: {
                shown: async () => {
                  const now = client.config
                  await refreshSignIns(now)
                  return {
                    extensions: extensions.list(),
                    servers: shownServers(brokerFor({ config: now, home, safe }).servers, {
                      home,
                      servers: now.mcp.servers,
                      signIns,
                    }),
                    written: writtenTools(extensionsRoot(home, now.orchestrator.extensions)).map(
                      (tool) => ({
                        ...tool,
                        on: extensionEnabled(now.extensions[tool.name], 'yours'),
                      }),
                    ),
                  }
                },
                connect: async (name) => {
                  const read = await loadConfig(cfg.path)
                  if (!read.ok) {
                    throw new Error(read.issues[0]?.message ?? 'the config would not load')
                  }
                  const found = declared({ servers: read.config.mcp.servers }).find(
                    (one) => one.declaration.name === name && one.declaration.auth === 'oauth',
                  )
                  if (!found) {
                    throw new Error(
                      `there is no server called ${name} that signs in through a browser`,
                    )
                  }
                  let current!: {
                    resolve: (url: string) => void
                    reject: (err: unknown) => void
                  }
                  const address = new Promise<string>((resolve, reject) => {
                    current = { resolve, reject }
                    opening = current
                    // The wait for the callback stays here, held by its catch;
                    // the press is answered as soon as the address exists.
                    void door.connect(found.declaration).catch((err: unknown) => {
                      current.reject(err)
                      if (opening === current) opening = null
                      void warn(`${name} did not sign in: ${why(err)}`)
                    })
                  })
                  try {
                    const url = await address
                    return `Open ${url} in a browser to finish signing in to ${found.title}`
                  } finally {
                    if (opening === current) opening = null
                  }
                },
              },
            },
          },
          { said: (line) => io.err(saidLine(line)) },
        )
        void openReporting()
        void mcp.warm()
        const running = app
        stopHeart = () => running.stop()
        io.err(`tade serve on ${home}: ${SERVES}, with no screen.`)
        io.err(NOT_SERVED)
        // Its tools are the heart's to answer from here on, and it is started
        // on them: a few seconds, said in the log when it is ready or why not.
        tools.hold(running)
        tools.start()
        onSignals(
          process,
          forGood,
          () => process.exit(130),
          () => false,
          hangingUp(process, forGood),
        )
        // Up, and a signal closes it: from here on its end is its end.
        starting?.settled()
        void notify.ready(`holding ${home} with no screen`)
        const asks = running.forParent()
        parent?.answerWith(async (ask) => {
          if (ask.do === 'where') return { ...asks.whereHere() }
          if (ask.do === 'needs') return { ...(await firstRun(client.config, home)) }
          if (ask.do === 'sign-in') {
            const standing = asks.signInParent(ask.press)
            if (standing === null) throw new Refused('malformed', 'press: not a sign-in press')
            return { standing }
          }
          const device = await asks.letInParent(ask.key, ask.label)
          if (device === null)
            throw new Refused('revoked', 'this app was disconnected from Tade by the person')
          return { device, ...asks.whereHere() }
        })
        parent?.say({ type: 'ready', ...asks.whereHere() })
        await stopped
      } catch (err) {
        trouble = why(err)
        io.err(trouble)
        starting?.failed(why(err))
        setExit(Exit.error)
      } finally {
        parent?.answerWith(null)
        if (trouble === null) parent?.say({ type: 'stopping', again: reloading })
        stopReporting()
        // The window first, as `tade app` closes it: the away view and the
        // status look are among what it closes, named as it names them.
        if (app) {
          await app.stop()
          late.push(...(await app.wait()))
        }
        late.push(
          ...(await closeAll({
            together: [
              ...(thinking?.closes() ?? []),
              { name: 'the sign-in door', close: () => door.close() },
              { name: 'the MCP servers', close: () => mcp.close() },
              { name: 'the status child', close: () => looking.close() },
              { name: 'the record search', close: async () => record.close() },
              { name: 'the reading of agents’ records', close: async () => work.close() },
            ],
            between: stopWatching,
            // Last, and alone: lets go of the lanes; the agents carry on working in their agent host.
            last: { name: 'the workbench', close: () => client.close() },
            meanwhile: [
              { name: 'the reporter', close: () => report.close() },
              {
                name: 'telling systemd it is stopping',
                // Not when it starts again in this same process: a unit of
                // somebody's own would take it for the end.
                close: async () => {
                  if (!reloading) await notify.stopping()
                },
              },
            ],
          })),
        )
        for (const line of leftBehind(late)) io.err(line)
        if (reloading) {
          // A window refuses here and leaves the shell; this one may have only
          // a phone to be reached by, so it is said and gone on with.
          const held = mastersLeft()
          if (held !== null) io.err(`Reloading, though ${held}.`)
          io.err(`tade serve on ${home} is reloading.`)
          process.env[TRY] = '0'
          if (told !== null) process.env.NOTIFY_SOCKET = told
          startAgain()
        }
        io.err(`tade serve on ${home} stopped.`)
        if (trouble === null) await parent?.last({ type: 'stopped' })
        else await parent?.failed('error', trouble)
        endSoon()
      }
    })
}
