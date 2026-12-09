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
