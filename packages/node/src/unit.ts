// The systemd unit a node runs under, as the gVisor spike decided: a user
// service (rootless runsc, never root and never group docker) with
// `Delegate=yes`, so the node may make a cgroup per box and put each box's
// limits on it — rootless runsc ignores the limits in a box's own spec.
//
// The node moves itself into a `node` leaf of the delegated cgroup on its
// first box, because a cgroup holding processes cannot hand controllers down.
// `KillMode=mixed` sends the stop to the node alone first, so it can destroy
// its boxes, and then to whatever is left.

export interface UnitOptions {
  /** The command line that runs the node, as the machine has it. */
  execStart: string
  /** The node's home, handed to it in its environment. */
  home: string
  description?: string
}

export function nodeUnit(opts: UnitOptions): string {
  if (/[\n\r]/.test(opts.execStart) || /[\n\r]/.test(opts.home)) {
    throw new Error('a unit line cannot hold a line break')
  }
  return [
    '[Unit]',
    `Description=${opts.description ?? 'Tade node agent'}`,
    'After=network-online.target',
    '',
    '[Service]',
    'Type=simple',
    `ExecStart=${opts.execStart}`,
    `Environment=TADE_NODE_HOME=${opts.home}`,
    // Its keys, one TADE_NODE_KEY_<NAME> each (`run.ts`), in a file of its
    // own that only this user reads; a node with none yet starts all the same.
    `EnvironmentFile=-${opts.home}/keys.env`,
    'Delegate=yes',
    'KillMode=mixed',
    'TimeoutStopSec=60',
    'Restart=on-failure',
    'RestartSec=5',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n')
}

/** Where a user unit goes: `systemctl --user enable --now tade-node` then runs it. */
export const UNIT_NAME = 'tade-node.service'
