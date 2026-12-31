import { homedir } from 'node:os'
import {
  BACKGROUND_READS,
  backgroundFrom,
  configRefused,
  defaultConfigPath,
  type Finished,
  finishedFrom,
  GATE_READS,
  gatesFrom,
  heldFinished,
  loadConfig,
  STOPPED_READS,
  stoppedFrom,
  TURN_READS,
  TURN_WHY_READS,
  tadeHome,
  turnsFrom,
  turnWhysFrom,
  WAIT_READS,
  type Workspace,
  waitingFrom,
  withGates,
} from '@tade/core'
import { collectStatus, serverHomeSays } from '@tade/status'
import { readJournal } from '@tade/workbench/events'
// Subpath imports: the CLI must not load the driver stack just to read status.
import { laneLivenessFromFile } from '@tade/workbench/lane-liveness'
import type { Command } from 'commander'
import { formatStatus } from '../format.ts'
import { configExit, Exit, type Io } from '../io.ts'

export function registerStatus(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('status')
    .description('Where are we: every task, derived fresh from git, processes and transcripts')
    .option('--json', 'machine-readable output')
    .option('--no-pr', 'skip PR lookups via gh (they hit the network)')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(async (opts: { json?: boolean; pr: boolean; config: string }) => {
      // A Tade Server's home is read by `tade server`, never here: what this
      // reads of one is a journal nobody writes and no agent in a box, which
      // drew every task `queued` (`server-home.ts`). Said, never thrown: with
      // --json, a look that could not look — no tasks and the reason — which
      // nothing reads as "nothing is running".
      const server = await serverHomeSays(tadeHome())
      if (server !== null) {
        if (opts.json) io.out(JSON.stringify(couldNotLook(server), null, 2))
        else io.err(server)
        setExit(Exit.error)
        return
      }
      const cfg = await loadConfig(opts.config)
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      // Read the lanes rather than take the workbench: status is a question,
      // and asking it must never wait on, or interfere with, an open window.
      // And the journal, for what only it can say: whether each agent is
      // mid-turn, what it left running past its turn, and which tasks are
      // finished — as the window reads them, or an agent that called tade_done
      // reads `working` here while it is drawn done there.
      // And what each agent said it waits for (`tade_wait`), which wakes it.
      const types = [
        ...new Set([
          ...TURN_READS,
          ...BACKGROUND_READS,
          ...WAIT_READS,
          ...GATE_READS,
          ...STOPPED_READS,
          ...TURN_WHY_READS,
          'task_done' as const,
        ]),
      ]
      const journal = await readJournal(tadeHome(), { types })
      const liveness = await laneLivenessFromFile(
        tadeHome(),
        turnsFrom(journal),
        backgroundFrom(journal),
        waitingFrom(journal, Date.now()),
        stoppedFrom(journal),
        turnWhysFrom(journal),
      )
      const ws = await collectStatus({
        config: cfg.config,
        now: Date.now(),
        home: homedir(),
        tadeHome: tadeHome(),
        cwd: process.cwd(),
        pr: opts.pr && process.env.TADE_NO_GH !== '1',
        // Once, so worth the two spawns: which port each lane's server is on.
        ports: true,
        liveness,
      })
      // What a gate holds is not finished, and reads as being checked or waiting
      // on its verdict. Read without knowing which projects are gated: a look
      // begun or a verdict written says so on its own.
      const gates = gatesFrom(journal)
      const finished = heldFinished(finishedFrom(journal), gates, Date.now())
      const seen = withGates(ws, gates, Date.now())
      if (opts.json) io.out(JSON.stringify(withFinished(seen, finished), null, 2))
      else for (const line of formatStatus(seen, finished)) io.out(line)
    })
}

/** A workspace that says it did not look, and why: `unknown`, never an empty machine. */
function couldNotLook(why: string): Workspace {
  return {
    generatedAt: new Date().toISOString(),
    projects: [],
    elsewhere: [],
    warnings: [why],
  }
}

/** Each task the journal says is finished, with who said so and what was done. */
function withFinished(ws: Workspace, finished: ReadonlyMap<string, Finished>): Workspace {
  return {
    ...ws,
    projects: ws.projects.map((project) => ({
      ...project,
      tasks: project.tasks.map((task) => {
        const done = finished.get(task.id)
        return done ? { ...task, finished: done } : task
      }),
    })),
  }
}
