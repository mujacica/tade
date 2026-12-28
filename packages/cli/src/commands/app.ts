import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { openerForLink } from '@tade/app/editor'
import { launch } from '@tade/app/wire/launch'
import {
  type Config,
  configRefused,
  defaultConfigPath,
  extensionsRoot,
  intakeGrantedHere,
  isReady,
  keptByService,
  loadConfig,
  OutsideDoor,
  readiness,
  tadeHome,
  type Unclosed,
  writeSetting,
} from '@tade/core'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import { readApiKeySpend } from '@tade/harnesses-durable/api-key-spend'
import { credentials, keyVariables } from '@tade/harnesses-durable/pi-models'
import { makeSignInDoor, shownServers, wholeServers } from '@tade/mcp-broker'
import { declared, type ServerDeclaration } from '@tade/mcp-core'
import {
  brokerFor,
  extensionWorkbench,
  loadExtensions,
  orchestratorHistory,
  workbenchExtensions,
  writtenTools,
} from '@tade/orchestrator'
import { makeCollector } from '@tade/status'
import { watchProcess } from '@tade/telemetry'
import { makeRecorder, makeTranscriber, voiceDeclared } from '@tade/voice-stt'
import { HomeBusyError, Workbench } from '@tade/workbench'
import { lookAtCertificate } from '@tade/workbench/certificate'
import { changeOf, heldIn, recordConfigChanges } from '@tade/workbench/config-changes'
import { lookAtDomain } from '@tade/workbench/domain'
import { lookAtUpdates } from '@tade/workbench/programs'
import type { Command } from 'commander'
import { agentsWork } from '../agents-work.ts'
import { configExit, Exit, type Io } from '../io.ts'
import { lentExtension } from '../lent-extension.ts'
import { linkedServers } from '../linked-servers.ts'
import { handOverOpening, unsayOpening } from '../opening.ts'
import { orchestrating } from '../orchestrating.ts'
import { finishWindow, hangingUp, onSignals } from '../quitting.ts'
import { callAnswers, recordHistory, recordSearch } from '../record-search.ts'
import { reporterLater, reportJournal } from '../telemetry.ts'
import { serverHomeRefused } from '../with-workbench.ts'
import { gather, serverDeclared } from './setup-facts.ts'

/** Run the wizard attached to this terminal, and report how it went. */
async function runSetup(): Promise<number> {
  const bin = fileURLToPath(new URL('../bin.ts', import.meta.url))
  const child = spawn(process.execPath, [bin, 'setup'], { stdio: 'inherit' })
  return new Promise((done) => child.once('exit', (code) => done(code ?? 1)))
}

// The window. Everything it does is in `@tade/app`; this opens the workbench,
// starts the orchestrator and the way back for its tools, then gets out of the
// way. Closing it lets go of the lanes rather than ending them.

export function registerApp(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('app', { isDefault: true })
    .description('The window: every project, the agent you are watching, and the orchestrator')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(async (opts: { config: string }) => {
      const opened = Date.now()
      // The window is loaded when it is opened, not when this module is: it is
      // most of what the binary can load, and `tade --help`, which loads every
      // command to list it, and `--version` paid for it to print a line.
      const [{ App }, { ownCheckoutOption }] = await Promise.all([
        import('@tade/app/app'),
        import('@tade/app/wire/own-code'),
      ])
      const cfg = await loadConfig(opts.config)
      if (!cfg.ok) {
        unsayOpening()
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      // A stopped Tade Server's home is opened only by its server: opened
      // here, the window wrote a journal, lanes and extensions of its own
      // into it, which nothing reads (`serverHomeRefused`).
      const refused = await serverHomeRefused(tadeHome())
      if (refused !== null) {
        unsayOpening()
        io.err(refused)
        setExit(Exit.error)
        return
      }
      if (!process.stdout.isTTY) {
        io.err('`tade app` needs a terminal')
        setExit(Exit.error)
        return
      }

      // What the machine calls this process, and so what a terminal that names
      // its window after the program running in it will say: `tade`, not
      // `node` and the whole path to a file in this repository. The window
      // writes its own title over the top of that; this is what is left when a
      // terminal insists on the process name as well, and what `ps` says.
      //
      // Only the window. On macOS a title overwrites the argument list a
      // process shows, so a short-lived command would stop saying which
      // command it was, which is worth more than a name nobody reads.
      process.title = 'tade'

      // A fresh machine gets led through setup rather than shown an empty
      // window. Same command, so there is only one implementation of it.
      if (!isReady(readiness(await gather()))) {
        unsayOpening()
        if ((await runSetup()) !== 0) {
          setExit(Exit.error)
          return
        }
      }

      // Where everything stands, looked at in a process of the window's own
      // (`lookInChild`), so the fork storm and the garbage of a look are never
      // on the thread that draws. One for the window: its beat asks it, and so
      // does `tade_status`, which the efforts in the briefing are folded out
      // of. It ends with the window, however the window ends.
      //
      // Made here, before the workbench, because making it starts it: Node
      // takes the better part of a second to boot one, and that happens beside
      // everything below rather than after it, so it is ready when the first
      // look asks.
      const looking = makeCollector('child')

      // Speech is wired in only when it can actually work. Recording into an
      // engine that has no model would lose what you said, so push-to-talk
      // falls back to a typed line and `tade voice` says what is missing.
      const voice = cfg.config.surfaces.voice
      const recorder = makeRecorder(voice.mic)
      const transcriber = makeTranscriber(voice.stt, new OutsideDoor({ home: tadeHome() }))
      const canHear = (await recorder.available()).ok && (await transcriber.available()).ok

      const home = tadeHome()
      const safe = program.opts().safe === true
      // Where Tade's own trouble goes, if anywhere: nothing is sent until a
      // DSN is set, and what a crash takes down is sent on the way out. Usable
      // now and opened once the window has drawn (`openReporting`): what is
      // reported before that is kept, and a crash before it still goes.
      const { reporter: report, open: openReporting } = reporterLater(cfg.config)
      let restoreTerminal: () => Promise<void> = async () => {}
      const stopWatching = report.on
        ? watchProcess(report, {
            where: 'the window',
            // The terminal comes back before anything else: a crash that left
            // it in raw mode is a crash you cannot read.
            onFatal: () => restoreTerminal(),
          })
        : () => {}
      // Loaded before anything that hands them out: the workbench gives agents
      // their tools, the host gives the orchestrator its, the window runs them.
      // How long Tade takes to open, in the parts it is made of.
      const timingOpen = report.doing({
        name: 'open the window',
        op: 'tade.open',
        startedAt: opened,
      })
      const loadingExtensions = timingOpen.inside({
        name: 'load the extensions',
        op: 'tade.extensions',
      })
      // Where a warning goes: the journal, once the window has one — which
      // the warm-up always waits for, since it happens after the window is up.
      let warn: (message: string) => Promise<void> = async (message) => {
        io.err(message)
      }
      // The sign-in door for the servers whose only sign-in is a browser flow
      // (`auth: 'oauth'`): a loopback listener their callback comes back to,
      // and the press that opens the person's browser. Built before the broker
      // because the broker is handed the callback address it registers. The
      // door is always here, so a server turned on after the window opened can
      // still be connected; its listener starts with one that is on now, or
      // lazily when Connect begins one.
      //
      // Whatever the door writes goes through the one write path and is written
      // down as `config_changed`, the way a terminal's change is: the window
      // holds the journal, so the line waits in the spool for its next beat,
      // which also takes the config again — the broker's store reads the file
      // fresh, so the new token is seen at once and not at the next load.
      const signingIn = declared({ servers: cfg.config.mcp.servers }).filter(
        (one) => one.declaration.enabled && one.declaration.auth === 'oauth',
      )
      const write = (path: string, key: string, value: string | undefined): void => {
        const before = heldIn(path)
        writeSetting(path, key, value)
        const change = changeOf(before, key, value, 'window', true)
        if (change) {
          void recordConfigChanges(home, [change]).catch((err: unknown) => {
            io.err(
              `${key} is written, but the change is not in the journal: ${err instanceof Error ? err.message : String(err)}`,
            )
          })
        }
      }
      const door = makeSignInDoor({
        home,
        configPath: cfg.path,
        write,
        open: (url) => {
          const opener = openerForLink(url)
          if (opener.kind !== 'detached') {
            throw new Error('a link is opened by the machine, and this one is not')
          }
          return launch(opener)
        },
        onKept: async () => {
          const read = await loadConfig(cfg.path)
          await refreshSignIns(read.ok ? read.config : cfg.config)
        },
      })
      if (signingIn.length > 0) await door.listen()
      // Which servers have a sign-in kept, as the door last read the store: what
      // the Extensions page draws its Connect press from. Read again whenever
      // the door keeps one; a read that failed leaves what was known rather
      // than drawing "no sign-in" over a look that could not look — the row
      // itself says the failure, in the transport's own words.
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
          // A look that failed is not a look that found nobody: said, and the
          // map keeps what it knew rather than drawing "no sign-in" over it.
          void warn(
            `a server's sign-in could not be read: ${cause instanceof Error ? cause.message : String(cause)}`,
          )
        }
      }
      await refreshSignIns(cfg.config)
      // The MCP servers a person has turned on, brokered here rather than
      // inside `loadExtensions` so the window can ask each of them what it
      // offers once it is up, and end their sessions on the way out.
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
      loadingExtensions.end()
      const extensionsFolder = extensionsRoot(home, cfg.config.orchestrator.extensions)
      // What an extension may ask of the window, once there is one.
      let windowForExtensions: ExtensionWorkbench | null = null
      let client: Workbench
      const openingWorkbench = timingOpen.inside({
        name: 'open the workbench',
        op: 'tade.workbench',
      })
      try {
        client = await Workbench.open({
          home,
          extensions: workbenchExtensions(extensions, home, () => windowForExtensions),
          report,
        })
        // What lent tools read from here on: the config as Settings keeps it now.
        const opened = client
        configNow = () => opened.config
      } catch (err) {
        unsayOpening()
        await looking.close()
        // The listener the door bound dies with the window that never opened,
        // or it would keep the process (and the terminal) after the error.
        await door.close()
        await mcp.close()
        io.err(
          err instanceof HomeBusyError
            ? `${err.message}. Only one window at a time.`
            : err instanceof Error
              ? err.message
              : String(err),
        )
        setExit(Exit.error)
        openingWorkbench.wrong(err)
        openingWorkbench.end()
        timingOpen.end()
        return
      }
      openingWorkbench.end()

      warn = async (message) => {
        await client.log.append({ type: 'warning', detail: { message } }).catch(() => {})
      }
      // Intake is a Tade Server's: grants in this machine's config are said
      // once per open to be read only there (`server-tade.ts` opens no window).
      const granted = intakeGrantedHere(cfg.config.surfaces.intake)
      if (granted) void warn(granted)

      // Everything the journal says, for whoever is watching Tade itself.
      const stopReporting = reportJournal(report, client)

      // The orchestrator and the way back for its tools, which `tade serve`
      // starts the same way (`orchestrating.ts`): the socket now, so it exists
      // for anything started on it; the orchestrator once the window is up.
      const thinking = await orchestrating({
        client,
        home,
        configPath: opts.config,
        config: cfg.config,
        safe,
        looking,
        extensions,
        forExtensions: () => windowForExtensions,
        without: 'is not something this window does',
      })
      // What closing gave up waiting for or could not close, the window's own and the rest.
      const late: Unclosed[] = []
      // Asked for by the window, and done once everything below has closed.
      let shouldReload = false
      const record = recordSearch(home, () => client.config)
      const work = agentsWork()
      try {
        const app = await App.start({
          client,
          config: cfg.config,
          home,
          cwd: process.cwd(),
          // Read here, once: the window never reads the environment for it.
          keptBy: keptByService(process.env, process.platform),
          status: looking,
          ...(canHear ? { recorder, transcriber } : {}),
          hears: transcriber,
          report,
          // The mark up while it opened stops where the window starts drawing.
          takingScreen: handOverOpening,
          // What an agent can be started on is its harness's to say, and the
          // workbench holds the adapters: nothing here knows which harness it
          // is, which is the whole point of asking one.
          // Signed in, or a key: which one is paying, said beside the model.
          credentials: () => credentials(),
          // What the providers themselves say a key has spent, on Live's slow clock.
          keyReadings: () => readApiKeySpend(),
          // Which variable each key is read from, by name: never a value.
          keyVariables: keyVariables(),
          restartThinker: (id) => thinking.restart(id),
          needThinker: (id) => thinking.need(id),
          thinkersConfigured: () => thinking.configured(),
          freshThinker: (id) => thinking.fresh(id),
          freshLook: (id) => thinking.freshLook(id),
          toldNow: (id) => thinking.toldNow(id),
          // What was said to it before this window, out of its harness's own
          // record: shown before it has started, and if it never does.
          history: recordHistory(home, () => client.config),
          callAnswer: callAnswers(home, () => client.config),
          // The same record searched, for the away view's Find.
          record,
          // And agents' own records read, for the pages that follow one.
          work,
          // The Tade Servers this machine is linked to, read over `tade/1`.
          linkedServers: servers,
          // The orchestrator's own harness may offer other models than agents'.
          // Before it is up there is nobody to ask, which is said rather than
          // answered with somebody else's list.
          orchestratorModels: (id) => thinking.models(id),
          reloadWindow: async () => {
            shouldReload = true
            await app.stop()
          },
          // Asked on a clock too, which only a real window is handed: a test's
          // never reaches the network it runs on.
          updates: async (config, at, ask) =>
            lookAtUpdates(config, at, {
              ask,
              also: [...voiceDeclared(config.surfaces.voice), ...(await serverDeclared())],
            }),
          // Run from its repository, a change to Tade's own code there is a
          // reload owed; an installed Tade has no checkout and owes none.
          ...ownCheckoutOption(),
          // The public name's certificate, the same way: only a real window dials.
          certificate: (name) => lookAtCertificate(name),
          // And the records it needs, looked at when Settings shows its row.
          domain: (name) => lookAtDomain(name),
          written: () => writtenTools(extensionsFolder),
          extensions,
          // Every server Tade has been told about, the catalogue's among
          // them, with what each offered when anybody last asked. Read again
          // whenever a setting changes, never on the way to a frame.
          mcpServers: (now) =>
            shownServers(brokerFor({ config: now, home, safe }).servers, {
              home,
              servers: now.mcp.servers,
              signIns,
            }),
          mcpWhole: (now) => wholeServers(brokerFor({ config: now, home, safe }).servers, { home }),
          // And the sessions of the ones that are on, held here since the
          // window opened: a server turned off has its session ended at once.
          endServers: (servers) => mcp.useServers(servers),
          // The door of a server whose only sign-in is a browser flow, pressed
          // from its row on the Extensions page. The declaration is read from
          // the config as it is now, not as the window opened; once the
          // sign-in is kept the servers are asked what they offer again, so
          // the page shows what the token reached at once.
          connectServer: async (name: string) => {
            const read = await loadConfig(cfg.path)
            if (!read.ok) {
              throw new Error(read.issues[0]?.message ?? 'the config would not load')
            }
            const found = declared({ servers: read.config.mcp.servers }).find(
              (one) => one.declaration.name === name && one.declaration.auth === 'oauth',
            )
            if (!found) {
              throw new Error(`there is no server called ${name} that signs in through a browser`)
            }
            await door.connect(found.declaration)
            await mcp.warm()
          },
        })
        timingOpen.end()
        // It has drawn, so the reporter's SDK may load now: never before.
        void openReporting()
        // Now that there is a window, ask each server that is on what it
        // offers and write it down. Never on the way up: what an agent
        // launching right now gets is the cache, which is what makes the
        // first agent after a restart have the tools at all.
        void mcp.warm()
        restoreTerminal = () => app.stop().catch(() => {})
        // An agent an extension starts is put in front of you, like one you started.
        windowForExtensions = extensionWorkbench(client, (task) => app.showTask(task))
        app.useExtensionWorkbench(windowForExtensions)

        // The orchestrator's tools are the window's to answer from here on,
        // and the orchestrator is started on them. It is a model in another
        // process and takes a few seconds to come up: the window does not wait
        // for it, because an empty terminal while something else starts is the
        // worst first second Tade could have, and it says so in the strip when
        // it arrives.
        thinking.hold(app)
        thinking.start()
        // Leaving the terminal in raw mode would outlive us, so the first
        // signal closes the window the same way as quitting. Any after it — or
        // after a quit already under way — ends Tade there and then: the
        // terminal is already back, and asking twice is never asking for a wait.
        // Kept to the end, since a listener on SIGINT is what turns Node's off.
        // Closing the terminal itself closes the window the same way, and
        // from then on nothing is written to it (`hangingUp`): the window's
        // restore, the lines below about what did not close, any of it.
        onSignals(
          process,
          () => void app.stop(),
          () => process.exit(130),
          () => app.closing,
          hangingUp(process, () => void app.stop()),
        )
        try {
          late.push(...(await app.wait()))
        } finally {
          // The window has given the screen back, so the line said before it
          // took it is taken back too.
          unsayOpening()
        }
      } catch (err) {
        unsayOpening()
        io.err(err instanceof Error ? err.message : String(err))
        setExit(Exit.error)
      } finally {
        // Everything that can close at once does, each by one deadline rather
        // than each waiting on the one before (`quitting.ts`). An orchestrator
        // still starting is stopped under its start (`orchestrating.ts`).
        stopReporting()
        await finishWindow(
          {
            together: [
              ...thinking.closes(),
              // Whoever started a server ends it: a window that closed is a
              // window with no MCP client in it.
              { name: 'the MCP servers', close: () => mcp.close() },
              // The loopback listener a sign-in's callback came back to dies
              // with the window that opened it.
              { name: 'the sign-in door', close: () => door.close() },
              { name: 'the status child', close: () => looking.close() },
              { name: 'the record search', close: async () => record.close() },
              { name: 'the reading of agents’ records', close: async () => work.close() },
            ],
            between: stopWatching,
            // Last, and alone: lets go of the lanes; the agents carry on working in their agent host.
            last: { name: 'the workbench', close: () => client.close() },
            // What is queued has a moment to be sent, and never more than that.
            meanwhile: [{ name: 'the reporter', close: () => report.close() }],
          },
          { reload: shouldReload, earlier: late, say: (line) => io.err(line) },
        )
      }
    })
}
