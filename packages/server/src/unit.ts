// The systemd unit a Tade Server runs under (design §10.1): a user service of
// the server's own Unix user, beside its node's (`@tade/node`'s `unit.ts`),
// because the node's boxes are scopes of that same user manager and the two
// are one install. The install (`scripts/server-install.sh`) writes both, as
// `tade server unit` and `tade node unit` print them, and turns on lingering
// for the user so they run with nobody signed in.
//
// **`Type=notify`**: `tade server run` says it is ready once it holds the
// home and listens (`notify.ts`), so whatever is ordered after it — the
// node, which dials it — starts against a server that answers. **It stops on
// the first signal** and closes its journal; the second ends it at once, so
// `TimeoutStopSec` is the room the first one gets.

export interface ServerUnitOptions {
  /** The command line that runs the server, as the machine has it. */
  execStart: string
  /** The server's home, handed to it in its environment. */
  home: string
  /** Its node's home on this machine, where the wizard keeps model keys (`setup.ts`). */
  nodeHome?: string
  description?: string
}

/** Where a user unit goes: `systemctl --user enable --now tade-server` then runs it. */
export const SERVER_UNIT_NAME = 'tade-server.service'

export function serverUnit(opts: ServerUnitOptions): string {
  if ([opts.execStart, opts.home, opts.nodeHome ?? ''].some((one) => /[\n\r]/.test(one))) {
    throw new Error('a unit line cannot hold a line break')
  }
  return [
    '[Unit]',
    `Description=${opts.description ?? 'Tade Server'}`,
    'After=network-online.target',
    '',
    '[Service]',
    'Type=notify',
    // `all`, not `main`: `tade` says it is ready through systemd's own
    // `systemd-notify` (`notify.ts`), another process, which `main` refuses —
    // and a start that is never heard from is timed out and started again,
    // for ever, as `tade serve`'s unit learned first (`serviceUnit`).
    'NotifyAccess=all',
    `ExecStart=${opts.execStart}`,
    `Environment=TADE_SERVER_HOME=${opts.home}`,
    ...(opts.nodeHome === undefined ? [] : [`Environment=TADE_NODE_HOME=${opts.nodeHome}`]),
    'TimeoutStopSec=60',
    'Restart=on-failure',
    'RestartSec=5',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n')
}

/**
 * How the owner starts this server again so a key the desk kept is read, in
 * words they can follow (`Setup`'s "kept" answer). The server cannot restart
 * itself — its unit restarts it only on a failure — so it says how instead:
 *
 * - **Under the install's own unit**, the line `scripts/server-install.sh`
 *   itself uses: the user manager of the server's own user, reached from root
 *   with `-M`, since that user has no shell of its own to type it in.
 * - **Anything else** — started by hand, under a unit of somebody's own — has
 *   nobody the server knows to start it again, and it says so rather than
 *   naming a unit it does not run in.
 */
export interface Restart {
  /** The sentence, ending in a colon where `run` follows. */
  says: string
  /** The command to type, or null where there is none the server can name. */
  run: string | null
}

export function restartHow(unit: string | null, user: string): Restart {
  if (unit === SERVER_UNIT_NAME && /^[a-z_][a-z0-9_-]*\$?$/.test(user))
    return {
      says: 'To use it now, start the server again, as root on its machine:',
      run: `systemctl --user -M ${user}@ restart ${SERVER_UNIT_NAME.replace(/\.service$/, '')}`,
    }
  return {
    says: 'To use it now, stop the server where it runs (`tade server run`) and start it again the same way.',
    run: null,
  }
}

/**
 * The unit this process runs in, out of its own `/proc/self/cgroup`: the last
 * `.service` on its path, as `tade serve`'s restart reads it
 * (`cli/src/commands/serve-restart.ts`). Null where there is no such file
 * (not Linux) or no unit on its path (no systemd).
 */
export function unitHere(read: () => string): string | null {
  let cgroup: string
  try {
    cgroup = read()
  } catch (err) {
    // No such file is no `/proc`: not Linux, so no unit. Anything else is said by throwing.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  for (const line of cgroup.split('\n').reverse()) {
    // `hierarchy:controllers:path` — v2 is `0::/…`, v1 has the systemd one named.
    const last = line.split(':').slice(2).join(':').split('/').at(-1) ?? ''
    if (last.endsWith('.service')) return last
  }
  return null
}
