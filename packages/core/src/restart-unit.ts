import type { RunResult } from './run.ts'

// A service restarted from inside itself: `tade serve` from the person's phone
// (`cli/src/commands/serve-restart.ts`) and Tade Server from its desk
// (`server/src/restart.ts`).
//
// **The restart runs outside the unit it stops.** Everything the service
// starts is in its cgroup, so a `systemctl restart` it ran itself was stopped
// with it: SIGTERMed by the very stop it asked for, which the service then
// read — when it was still there to read anything — as `systemctl exited 143`,
// a refusal of a restart that happened (seen on ipax, the desk's "Restart
// now"). So systemd is asked to run the restart as a transient unit of its
// own (`systemd-run --user --collect`), which nothing in this cgroup's stop
// reaches. `--no-block`: the client answers once the job is queued, so what
// systemd refuses is still said while this process is here to say it.
//
// **A client the stop ended is not a refusal** either way — SIGTERM as a shell
// says it (143) or the signal alone (15) — because the only stop that reaches
// it is the one asked for. Where `systemd-run` is not on the machine, the
// older `systemctl --no-block` is asked, under the same rule.

/** What a client the restart's own stop ended exits with: 128 + SIGTERM, or SIGTERM alone. */
const ENDED_BY_THE_STOP = new Set([143, 15])

/** The words that ask systemd to restart `unit` from a transient unit of its own. */
export function restartOutside(unit: string): string[] {
  return ['--user', '--no-block', '--collect', '--quiet', 'systemctl', '--user', 'restart', unit]
}

/**
 * Ask the user's systemd to restart `unit`, which this process runs in.
 * Resolves once the job is asked for; throws systemd's own words where it
 * would not take it.
 */
export async function restartUnit(
  unit: string,
  run: (command: string, args: readonly string[]) => Promise<RunResult>,
): Promise<void> {
  let program = 'systemd-run'
  let ran = await run(program, restartOutside(unit))
  if (ran.missing) {
    program = 'systemctl'
    ran = await run(program, ['--user', 'restart', '--no-block', unit])
  }
  if (ran.code === 0 || ENDED_BY_THE_STOP.has(ran.code)) return
  const said = ran.stderr.trim().split('\n')[0] || `${program} exited ${ran.code}`
  throw new Error(`systemd would not restart ${unit}: ${said}`)
}
