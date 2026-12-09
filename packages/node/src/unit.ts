// The systemd unit a node runs under, as the gVisor spike decided: a user
// service (rootless runsc, never root and never group docker).
//
// **Its boxes are not in it.** A box is the work and outlives the node, so
// each is started in a scope of its own of the same user manager, which holds
// its limits (`sandboxes-gvisor`'s `scopesFor`), and the unit delegates
// nothing: a box in a cgroup under this one was ended by `systemctl restart`,
// and with `KillMode=process` kept alive the unit could not start again.
// `KillMode=mixed` sends the stop to the node alone first, so it closes its
// journal and lets go of its agents (`NodeAgent.close`), and then ends
// whatever of its own is left.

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
    // Its keys are not loaded here: the node reads its `keys.env` itself at
    // every call (`run.ts`), so a key kept since it started is used without
    // a restart, which a unit's EnvironmentFile would hide behind its first
    // read.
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
