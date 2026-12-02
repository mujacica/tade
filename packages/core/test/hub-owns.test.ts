import { describe, expect, it } from 'vitest'
import { ConfigSchema, carryOf, hubOwns, settingReach } from '../src/index.ts'

// Who owns the conversation with the orchestrator (`machine.orchestrator`): the
// switch is off until a person turns it, is this machine's alone, and is never
// the orchestrator's to turn.

const remote = {
  ssh: 'vps',
  tade: 'tade',
  device: 'aaaaaaaaaaaaaaaa',
  session: `${'a'.repeat(16)}.${'b'.repeat(32)}`,
  csrf: 'c'.repeat(32),
  host: 'localhost:4173',
}

describe('who owns the conversation', () => {
  it('is this machine, unless it is told the hub and there is one', () => {
    const of = (machine: object, remotes: object = { vps: remote }) =>
      hubOwns(ConfigSchema.parse({ machine, remotes }))
    expect(of({})).toBeNull()
    expect(of({ orchestrator: 'here' })).toBeNull()
    expect(of({ orchestrator: 'hub' })).toBe('vps')
    // On the hub itself, which links to nobody, the switch says nothing.
    expect(of({ orchestrator: 'hub' }, {})).toBeNull()
    expect(of({ orchestrator: 'hub', hub: 'here' })).toBeNull()
    expect(of({ orchestrator: 'hub' }, { vps: remote, nas: remote })).toBeNull()
  })

  it('is never the orchestrator’s to change, nor what the hub may do here', () => {
    for (const path of ['machine.orchestrator', 'machine.hub_may']) {
      expect(settingReach(path).reach, path).toBe('never')
      expect(carryOf(path).carry, path).toBe('here')
    }
  })
})
