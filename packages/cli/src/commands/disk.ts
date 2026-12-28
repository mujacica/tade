import { bytesSaid } from '@tade/core/backup'
import { DAY_MS, type DiskLedger, diskLedgerFrom, grewSaid } from '@tade/core/disk-ledger'
import { tadeHome } from '@tade/core/home'
import { printable } from '@tade/core/printable'
import { serverHomeSays } from '@tade/status/server-home'
import { readJournal } from '@tade/workbench/events'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'

// Where the disk went: the disk ledger's looks (`disk_measured`), folded into
// the largest growth since yesterday, by folder and by agent. A question, so
// it reads the journal directly and works while a window holds the home.

/** The most folders and agents printed; `--json` has them all. */
const MOST = 10

export function registerDisk(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('disk')
    .description(
      'The largest growth of the folders agents write in since yesterday, by folder and by agent',
    )
    .option('--hours <n>', 'how far back, in hours', '24')
    .option('--json', 'machine-readable output')
    .action(async (opts: { hours: string; json?: boolean }) => {
      const hours = Number(opts.hours)
      if (!Number.isFinite(hours) || hours <= 0) {
        io.err(`--hours must be a number of hours above nought, not ${opts.hours}`)
        setExit(Exit.invalidInput)
        return
      }
      const home = tadeHome()
      const server = await serverHomeSays(home, 'tade disk')
      if (server !== null) {
        io.err(server)
        setExit(Exit.error)
        return
      }
      const now = Date.now()
      const since = now - (hours * DAY_MS) / 24
      const ledger = diskLedgerFrom(await readJournal(home, { types: ['disk_measured'] }), since)
      if (opts.json) {
        io.out(
          JSON.stringify(
            {
              generatedAt: new Date(now).toISOString(),
              since: new Date(since).toISOString(),
              ...ledger,
              at: ledger.at === null ? null : new Date(ledger.at).toISOString(),
              folders: ledger.folders.map((one) => ({
                ...one,
                from: new Date(one.from).toISOString(),
              })),
            },
            null,
            2,
          ),
        )
        return
      }
      print(ledger, hours, io)
    })
}

function print(ledger: DiskLedger, hours: number, io: Io): void {
  const span = hours === 24 ? 'since yesterday' : `in the last ${hours} hours`
  if (ledger.looks === 0) {
    io.out(
      `Nothing measured ${span}: the folders agents write in are sized once an hour while Tade's window is open.`,
    )
    return
  }
  io.out(`Growth ${span} (${ledger.looks} looks):`)
  io.out('By folder')
  for (const one of ledger.folders.slice(0, MOST)) {
    const whose = one.shared ? `shared: ${one.tasks.join(', ')}` : one.tasks.join(', ')
    io.out(
      printable(
        `  ${grewSaid(one.grew).padStart(11)}  ${bytesSaid(one.bytes).padStart(10)}  ${one.kind.padEnd(7)} ${one.path}  (${whose})`,
      ),
    )
  }
  io.out('By agent (its own folders; a shared one is counted by folder only)')
  for (const one of ledger.agents.slice(0, MOST)) {
    const sharing = one.sharing.length > 0 ? `, and shares ${one.sharing.length} folder(s)` : ''
    io.out(printable(`  ${grewSaid(one.grew).padStart(11)}  ${one.task}${sharing}`))
  }
  io.out(
    'Growth is a folder’s size between looks: what was written and deleted in between is not in it.',
  )
}
