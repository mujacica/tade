import type { World } from '../scripts/still.ts'
import type { Device } from '../src/devices.ts'
import { deskInput } from './desk-world.ts'
import { agentHeld, input, NOW } from './fixtures.ts'

// A world for `still.test.ts` to draw, out of this package's own fixtures:
// one paired device, which is the person's own. A module of its own
// because a visit loads its world in a process of its own, by URL.

const DEVICE: Device = {
  id: 'dev_7f3a9c21',
  label: 'the stills test',
  digest: '',
  host: 'localhost:7654',
  csrf: '',
  until: NOW + 30 * 86_400_000,
  pairedAt: NOW - 86_400_000,
  clear: false,
  from: '127.0.0.1',
  revoked: null,
  owner: false,
  passkey: null,
}

export const TEST_WORLD: World = {
  now: NOW,
  devices: [DEVICE],
  input: (reach) => input({ reach }),
  agent: () => agentHeld(),
}

/** The same device over the Desk's work, whose projects are three orchestrators' (`talks.ts`). */
export const TALKS_WORLD: World = {
  ...TEST_WORLD,
  input: (reach) =>
    deskInput({
      reach,
      talks: [
        { id: null, name: 'Tade', projects: ['fieldnotes-ios', 'lumen-cli'] },
        { id: 'northwind', name: 'Northwind', projects: ['harbor-web', 'parcel-api'] },
        { id: 'bluefin', name: 'Bluefin', projects: ['kestrel-etl'] },
      ].map((one) => ({ ...one, busy: false, last: 10, fresh: false })),
    }),
}
