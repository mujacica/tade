import { type RunResult, restartUnit, runProgram } from '@tade/core'

// Tade Server started again by itself, quietly, a few seconds after where its
// error reports go was kept on the desk (`settleRestart`, `setup.ts`): the one
// key only a start applies (`restartPending`, `wizard.ts`). The same rule `tade serve` restarts itself
// by (`cli/src/commands/serve-restart.ts`), for the server's own unit:
//
// - **Only under the unit the install wrote** (`SERVER_UNIT_NAME`), read out
//   of this process's own cgroup by whoever asks: anything else — started by
//   hand, under a unit of somebody's own — has nobody to start it again, and
//   the bar shows the one command instead.
// - **Only the process systemd started for it**, never one started inside it:
//   a test's server under the full checks in that unit would otherwise restart
//   the real one. `SYSTEMD_EXEC_PID` where systemd set it (248 on), else the
//   unit's `MainPID`.
// - **Run outside this unit** (`restartUnit`, core's `restart-unit.ts`): a
//   `systemctl` started here is in the cgroup the restart stops, was SIGTERMed
//   by it, and its 143 was said as "systemd would not restart" for a restart
//   that happened. The desk confirms by seeing the server come back with
//   another `started` (`GET /v1/setup`), never by this call's answer.

/** How long `systemctl` is given to take the job. */
const QUEUED_MS = 10_000

/** What deciding reads of the process. */
export interface ServerProcess {
  env: Readonly<Record<string, string | undefined>>
  pid: number
  run: (command: string, args: readonly string[]) => Promise<RunResult>
}

const HERE: ServerProcess = {
  env: process.env,
  pid: process.pid,
  run: (command, args) => runProgram(command, args, { timeoutMs: QUEUED_MS }),
}

/** What starts this server again, or null where nothing here would. */
export async function restartSelf(
  unit: string | null,
  service: string,
  proc: ServerProcess = HERE,
): Promise<(() => Promise<void>) | null> {
  if (unit !== service) return null
  const exec = proc.env.SYSTEMD_EXEC_PID
  const itself = exec
    ? exec === String(proc.pid)
    : await proc
        .run('systemctl', ['--user', 'show', '--property=MainPID', '--value', service])
        .then((shown) => shown.code === 0 && shown.stdout.trim() === String(proc.pid))
  if (!itself) return null
  return () => restartUnit(service, proc.run)
}
