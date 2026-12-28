import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import {
  activityFrom,
  configRefused,
  defaultConfigPath,
  historyFrom,
  loadConfig,
  perCompany,
  printable,
  printableLines,
  tadeHome,
} from '@tade/core'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import {
  extensionWorkbench,
  loadExtensions,
  Orchestrator,
  orchestratorExtensions,
  ToolHost,
  workbenchExtensions,
} from '@tade/orchestrator'
import { HomeBusyError, Workbench } from '@tade/workbench'
import type { Command } from 'commander'
import { configExit, Exit, type Io } from '../io.ts'
import { serverHomeRefused } from '../with-workbench.ts'

// Talking to Tade. The orchestrator does the thinking; this is a text field
// and a printer, deliberately thin, because voice will sit in the same place
// later and neither should own the conversation.

export function registerChat(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('chat')
    .description('Talk to Tade')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(async (opts: { config: string }) => {
      const cfg = await loadConfig(opts.config)
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      if (perCompany(cfg.config)) {
        io.err(
          'Each company has an orchestrator of its own here, and those are talked to in the window: `tade`.',
        )
        setExit(Exit.error)
        return
      }
      const home = tadeHome()
      // A stopped Tade Server's home is opened only by its server
      // (`serverHomeRefused`), before the extensions write into it.
      const refused = await serverHomeRefused(home)
      if (refused !== null) {
        io.err(refused)
        setExit(Exit.error)
        return
      }
      const safe = program.opts().safe === true
      const extensions = await loadExtensions({ config: cfg.config, home, safe })
      let window: ExtensionWorkbench | null = null
      let tade: Workbench
      try {
        tade = await Workbench.open({
          home,
          extensions: workbenchExtensions(extensions, home, () => window),
        })
      } catch (err) {
        io.err(
          err instanceof HomeBusyError
            ? `${err.message}. Talk to it there instead.`
            : err instanceof Error
              ? err.message
              : String(err),
        )
        setExit(Exit.error)
        return
      }
      window = extensionWorkbench(tade)
      const tools = await ToolHost.listen({
        tade,
        path: join(home, 'runs', `tools-${process.pid}.sock`),
        extensions: async (call) =>
          (
            await extensions.call(call.tool, call.input, {
              caller: { kind: 'orchestrator' },
              id: call.callId,
              tade: window,
            })
          ).text,
      })

      // What it is told happened before this, and which of its lessons still
      // apply: both are the journal, read once.
      const journal = await tade.events({ limit: 2_000 })
      const chat = await Orchestrator.start({
        // Fetched and handed over, so composing the prompt stays pure: said in
        // its conversation, each once, as the window's orchestrator says them.
        notes: tade.recallAll(),
        recall: () => tade.recallAll(),
        heardBefore: await tade.events({ types: ['orchestrator_heard'], limit: 1 }),
        onHeard: (notes) => {
          void tade.log.append({
            type: 'orchestrator_heard',
            task: null,
            detail: { notes: [...notes] },
          })
        },
        activity: activityFrom(historyFrom(journal, Date.now()), Object.keys(cfg.config.projects)),
        journal,
        home,
        socket: tools.path,
        runDir: join(home, 'orchestrator'),
        cwd: process.cwd(),
        config: cfg.config,
        // `tade --safe chat` loads none of the self-written tools.
        safe,
        extensions: orchestratorExtensions(extensions, home, cfg.config.orchestrator.harness),
      })

      // A model's words, which quote what its tools read: printed as text.
      chat.onMessage((text) => io.out(printableLines(text)))
      // Its working, on stderr so `tade chat > transcript` keeps just the words.
      chat.onTool((tool) => io.err(`· ${printable(tool.replace(/^tade_/, ''))}`))

      let settled = () => {}
      chat.onIdle(() => settled())
      const untilIdle = () =>
        new Promise<void>((resolve) => {
          settled = resolve
        })

      const rl = createInterface({ input: process.stdin, output: process.stdout })
      rl.on('SIGINT', () => rl.close())
      try {
        // `for await` ends on EOF and on close; `question()` does neither, so
        // Ctrl-D or piped input would hang here forever with the agent still
        // running behind it.
        rl.setPrompt('> ')
        rl.prompt()
        for await (const input of rl) {
          const line = input.trim()
          if (line === '.exit' || line === 'exit') break
          if (line !== '') {
            const idle = untilIdle()
            await chat.ask(line)
            await idle
          }
          rl.prompt()
        }
      } catch {
        // Ctrl-C or a closed pipe: leave quietly.
      } finally {
        rl.close()
        await chat.stop()
        await tools.close().catch(() => {})
        await tade.close().catch(() => {})
      }
    })
}
