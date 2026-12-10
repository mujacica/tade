import type { Frame } from '../../../src/frame.ts'
import type { MachineDetail } from '../../../src/machine-there.ts'
import { goElsewhere, type Machines } from '../../../src/machines.ts'
import { frame, NOW, type Scenario } from './fixtures.ts'
import { elsewhere, onThisMac } from './machines.ts'

// The rest of a project on a linked server, down the side under its agents:
// its schedules, as the server's look last said them.

const MINUTE = 60_000

/** What the VPS says about tade there, beyond its agents. */
const DETAIL: MachineDetail = {
  schedules: [
    {
      id: 'sentry-new-errors',
      name: 'New Sentry errors',
      project: 'tade',
      kind: 'watch',
      when: 'every hour',
      paused: false,
      next: NOW + 20 * MINUTE,
    },
    {
      id: 'nightly-deps',
      name: 'Nightly dependency check',
      project: 'tade',
      kind: 'agent',
      when: 'every day at 03:00',
      paused: true,
      next: null,
    },
  ],
}

/** The VPS up or down, with all of the above, and the lab box beside it. */
function told(down: boolean): Machines {
  const both = down ? elsewhere.down() : elsewhere.up()
  return {
    ...both,
    remotes: both.remotes.map((one) => (one.name === 'vps' ? { ...one, detail: DETAIL } : one)),
  }
}

const tall = (over: Partial<Frame>): Frame => frame({ width: 160, height: 60, ...over })

export const MACHINE_THERE_SCREENS: Scenario[] = [
  {
    name: 'a-project-on-another-machine-all-of-it',
    about:
      'Standing in tade on the VPS, the side goes on under its agents and its queue: its ' +
      'schedules, each saying when it runs next, or that it is paused.',
    state: goElsewhere(onThisMac(), { machine: 'vps', project: 'tade' }),
    frame: tall({ machines: told(false) }),
  },
  {
    name: 'a-project-on-another-machine-all-of-it-down',
    about:
      'The same with the link down: every section as the VPS last said it, each heading saying ' +
      'as of when.',
    state: goElsewhere(onThisMac(), { machine: 'vps', project: 'tade' }),
    frame: tall({ machines: told(true) }),
  },
]
