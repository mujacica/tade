import { tadeHome } from '@tade/core/home'
import { printable } from '@tade/core/printable'
import { USAGE_EVENTS, type UsageMeasure, type UsageReport, usageFrom } from '@tade/core/usage'
import { serverHomeSays } from '@tade/status/server-home'
import { readJournal } from '@tade/workbench/events'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'

// The feature-use ledger, folded out of the journal rather than out of a
// model's memory or a second store. It is a question, so it reads the file
// directly and works while the window holds the home open.

export function registerUsage(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('usage')
    .description('Use per feature, in the last 30 days and the 31–90 days before them')
    .option('--json', 'machine-readable output')
    .action(async (opts: { json?: boolean }) => {
      const home = tadeHome()
      // A server's journal is one this local fold must not read as its own.
      const server = await serverHomeSays(home, 'tade usage')
      if (server !== null) {
        io.err(server)
        setExit(Exit.error)
        return
      }
      const now = Date.now()
      const report = usageFrom(await readJournal(home, { types: [...USAGE_EVENTS] }), now)
      if (opts.json) {
        io.out(JSON.stringify(jsonReport(report, now), null, 2))
        return
      }
      print(report, io)
    })
}

function jsonReport(report: UsageReport, now: number) {
  const recentFrom = now - report.recentDays * 86_400_000
  const previousFrom = recentFrom - report.previousDays * 86_400_000
  return {
    generatedAt: new Date(now).toISOString(),
    windows: {
      recent: { days: report.recentDays, since: new Date(recentFrom).toISOString() },
      previous: {
        days: report.previousDays,
        since: new Date(previousFrom).toISOString(),
        until: new Date(recentFrom).toISOString(),
      },
    },
    ...report,
    note: 'Counts are journal events, not unique people. Panel opens are trace samples; after compaction they are lower bounds.',
  }
}

function print(report: UsageReport, io: Io): void {
  io.out(
    `Feature  Use, last ${report.recentDays} days (${report.recentDays + 1}–${report.recentDays + report.previousDays} in brackets)`,
  )
  for (const feature of report.features) {
    const measures = feature.measures.map((one) => measureSaid(one, report.compacted)).join(' · ')
    io.out(`${feature.name}  ${measures}`)
  }
  if (report.panels.length > 0) {
    io.out(
      printable(
        `Panels  ${report.panels
          .map((one) => `${one.id} ${measureSaid({ ...one, label: '' }, report.compacted).trim()}`)
          .join(' · ')}`,
      ),
    )
  }
  io.out(
    report.compacted
      ? '≥ marks a lower bound: compaction dropped trace samples, including old panel opens.'
      : 'Counts are journal events, not unique people; panel opens are trace samples.',
  )
}

function measureSaid(one: UsageMeasure, compacted: boolean): string {
  const mark = compacted && one.sampled ? '≥' : ''
  const label = one.label === '' ? '' : `${one.label} `
  return `${label}${mark}${one.recent} (${mark}${one.previous})`
}
