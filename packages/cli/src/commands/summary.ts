import { tadeHome } from '@tade/core/home'
import { printable } from '@tade/core/printable'
import { describeWork, summariseWork } from '@tade/core/summary'
import { serverHomeSays } from '@tade/status/server-home'
import { readJournal } from '@tade/workbench/events'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'

// What an agent has been doing, read off the journal rather than asked of the
// agent: an agent's own account of itself is exactly what Tade does not trust.
//
// Reading the file rather than taking the workbench, so this still answers with
// a window open — which is when you are most likely to be asking.

/** How far back to read before summarising. */
const DEPTH = 2_000

export function registerSummary(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('summary <task>')
    .description('What an agent has been doing')
    .option('--json', 'machine-readable output')
    .action(async (task: string, opts: { json?: boolean }) => {
      // A server's `events.jsonl` is one nobody writes (`server-home.ts`), and
      // a summary of it says an agent that ran did nothing.
      const server = await serverHomeSays(tadeHome(), 'tade summary')
      if (server !== null) {
        io.err(server)
        setExit(Exit.error)
        return
      }
      const events = await readJournal(tadeHome(), { task, limit: DEPTH })
      const now = Date.now()
      const summary = summariseWork(events, task, now)
      if (opts.json) {
        io.out(JSON.stringify(summary, null, 2))
        return
      }
      // As text: it says what an agent is waiting on and how a run failed.
      io.out(printable(describeWork(summary, now)))
    })
}
