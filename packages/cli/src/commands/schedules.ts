import { tadeHome } from '@tade/core/home'
import { firedTimes } from '@tade/core/journal'
import { taskOrigin } from '@tade/core/model'
import { printable } from '@tade/core/printable'
import { defaultClock, describeWhen, runsOf, scheduleEnded } from '@tade/core/schedule'
import { describeLook, watchedFrom } from '@tade/core/watch-looks'
import { serverHomeSays } from '@tade/status/server-home'
import { readJournal } from '@tade/workbench/events'
import { readSchedules } from '@tade/workbench/schedules'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'

// What runs on a clock.
//
// A question, so it reads the schedules and the journal itself and never takes
// the workbench: asking when something next runs must work with a window open.
// Changing a schedule is the window's, or the orchestrator's, to do.

export function registerSchedules(program: Command, io: Io, setExit: (code: number) => void): void {
  program
    .command('schedules')
    .description(
      'Automations: what runs on a clock or watches, when each runs next, what it does, and who made it',
    )
    .option('--json', 'machine-readable output')
    .action(async (opts: { json?: boolean }) => {
      const home = tadeHome()
      // A server's `events.jsonl` is one nobody writes (`server-home.ts`), and
      // what last fired out of it makes every next run a wrong one.
      const server = await serverHomeSays(home, 'tade schedules')
      if (server !== null) {
        io.err(server)
        setExit(Exit.error)
        return
      }
      const kept = readSchedules(home)
      const fired = await readJournal(home, { types: ['schedule_fired'] })
      const watching = await readJournal(home, { types: ['watch_checked', 'watch_found'] })
      const now = Date.now()
      const shown = kept.map((one) => {
        const runs = fired.filter((event) => event.detail.schedule === one.id)
        const last = runs.length > 0 ? Date.parse(String(runs.at(-1)?.detail.due ?? '')) : null
        // A line compaction folded is every time it stood for (`firedTimes`).
        const ran = runs
          .filter((event) => event.detail.ran !== false)
          .reduce((n, event) => n + firedTimes(event), 0)
        const created = Date.parse(one.created)
        const next = scheduleEnded(one, last, ran, now)
          ? null
          : (runsOf(
              one.when,
              created,
              Math.max(last ?? created - 1, now),
              Number.POSITIVE_INFINITY,
              1,
            )[0] ?? null)
        const watched = one.does.kind === 'watch' ? watchedFrom(watching, one.id) : null
        return { schedule: one, next, ran, watched }
      })
      if (opts.json) {
        io.out(
          JSON.stringify(
            shown.map(({ schedule, next, ran, watched }) => ({
              ...schedule,
              next: next === null ? null : new Date(next).toISOString(),
              ran,
              ...(watched
                ? {
                    watched: {
                      since: watched.since,
                      looked: watched.looked,
                      looks: watched.looks.slice(0, 10),
                      findings: watched.findings,
                    },
                  }
                : {}),
            })),
            null,
            2,
          ),
        )
        return
      }
      if (shown.length === 0) {
        io.out(
          'nothing runs on a clock: ask the orchestrator for something at a time, or again and again',
        )
        return
      }
      for (const { schedule, next, watched } of shown) {
        const origin = taskOrigin(schedule.by)
        const clock = defaultClock(schedule.when)
        const does =
          schedule.does.kind === 'agent'
            ? 'starts an agent'
            : schedule.does.kind === 'ask'
              ? 'asks the orchestrator'
              : `watches with ${schedule.does.watch}, and ${schedule.does.found === 'ask' ? 'tells the orchestrator' : 'starts work on'} what it finds`
        const when = schedule.paused
          ? 'paused'
          : next === null
            ? 'nothing left to run'
            : `next ${clock(next)}`
        io.out(`${schedule.id}  ${schedule.project}  ${describeWhen(schedule.when)}, ${does}`)
        io.out(`  ${when} · made by ${origin.name}`)
        const look = watched?.looks[0]
        if (watched && look) {
          const started = watched.findings.filter((finding) => finding.task).length
          io.out(
            // What a look found, or a source's own error: printed as text.
            `  last looked ${clock(look.at)}: ${printable(describeLook(look))} · looked ${watched.looked ?? watched.looks.length} times, found ${watched.findings.length} in all, work started on ${started}`,
          )
        }
      }
    })
}
