import { homedir } from 'node:os'
import {
  type BriefTask,
  composeBrief,
  configRefused,
  defaultConfigPath,
  loadConfig,
  printable,
  recentFindings,
  stoppedFrom,
  tadeHome,
  waitingOn,
} from '@tade/core'
import { loadExtensions } from '@tade/orchestrator'
import { collectStatus } from '@tade/status'
import { serverHomeSays } from '@tade/status/server-home'
import { readJournal } from '@tade/workbench/events'
import { laneLivenessFromFile } from '@tade/workbench/lane-liveness'
import type { Command } from 'commander'
import { configExit, Exit, type Io } from '../io.ts'

// One paragraph, before the kettle boils. Derived fresh like everything else:
// a brief assembled from what an agent remembers saying would be confidently
// wrong by the second day.

export function registerBrief(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('brief')
    .description('Everything that matters, in one paragraph')
    .option('--no-pr', 'skip PR lookups via gh (they hit the network)')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(async (opts: { pr: boolean; config: string }) => {
      const cfg = await loadConfig(opts.config)
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }

      // What is waiting on a human comes out of the journal, so the brief is
      // the same whether a window is open or not.
      const home = tadeHome()
      // A server's `events.jsonl` is one nobody writes (`server-home.ts`), and
      // its agents work in boxes no status here can see.
      const server = await serverHomeSays(home, 'tade brief')
      if (server !== null) {
        io.err(server)
        setExit(Exit.error)
        return
      }
      const journal = await readJournal(home)
      const waiting = waitingOn(journal)
      // What was found about the person's machines this week — a sign-in
      // running out, a key changed on one machine and not another — each once.
      const machines = recentFindings(journal, Date.now())

      {
        const workspace = await collectStatus({
          config: cfg.config,
          now: Date.now(),
          home: homedir(),
          tadeHome: tadeHome(),
          cwd: process.cwd(),
          pr: opts.pr && process.env.TADE_NO_GH !== '1',
          liveness: await laneLivenessFromFile(
            home,
            undefined,
            undefined,
            undefined,
            stoppedFrom(journal),
          ),
        })
        const tasks: BriefTask[] = workspace.projects.flatMap((project) =>
          project.tasks.map((task) => ({
            task: task.id,
            state: task.state,
            waiting: waiting.get(task.id) ?? null,
            reason: task.reason,
          })),
        )
        // What the extensions found — new errors, vulnerable dependencies —
        // said in the same breath, with what to ask about each after it.
        const extensions = await loadExtensions({
          config: cfg.config,
          home,
          safe: program.opts().safe === true,
        })
        const found = await extensions.brief()
        const brief = composeBrief(tasks, {
          localHour: new Date().getHours(),
          extras: [...machines, ...found.items.map((item) => item.said)],
        })
        // Printed as text (`printable`): it carries what an agent asked to run,
        // and what an extension's source answered.
        io.out(printable(brief.spoken))
        const asks = found.items.filter((item) => item.ask)
        if (asks.length > 0) {
          io.out('')
          for (const item of asks) io.out(`→ ${printable(item.ask ?? '')}`)
        }
        for (const problem of found.problems) io.err(`(could not ask ${printable(problem)})`)
      }
    })
}
