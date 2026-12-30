import type { From } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { webAsking } from '../../src/wire/web-asking.ts'

// A hand-over that this window has already claimed must not become a second
// device line, a second `said` record, or a second orchestrator turn.

describe('an Inbox hand-over from away', () => {
  const from: From = { how: 'remote', device: 'phone' }
  const device = { id: 'phone', revoked: null, owner: false } as never

  it('stops a duplicate before anything is written or sent', async () => {
    const events: string[] = []
    const asking = webAsking({
      talking: () => true,
      devices: () => [device],
      seen: () => ({ busy: false }),
      ask: async () => {
        events.push('ask')
      },
      stop: async () => false,
      said: () => events.push('said'),
      theirs: () => events.push('theirs'),
      handed: () => {
        events.push('handed')
        return null
      },
      now: () => 0,
    })
    const outcome = await asking.ask(
      { was: 'b0', said: 'Please settle this Inbox item now.', inbox: ['asked:q1'] },
      from,
    )
    expect(outcome).toMatchObject({
      did: false,
      said: 'That Inbox item is already with Tade.',
    })
    expect(events).toEqual(['handed'])
  })

  it('records an accepted hand before the person’s line and the turn', async () => {
    const events: string[] = []
    const asking = webAsking({
      talking: () => true,
      devices: () => [device],
      seen: () => ({ busy: false }),
      ask: async (_said, _arm, _files, _skill, material) => {
        events.push(`ask:${material ?? ''}`)
      },
      stop: async () => false,
      said: () => events.push('said'),
      theirs: () => events.push('theirs'),
      handed: () => {
        events.push('handed')
        return 'Tade material'
      },
      now: () => 0,
    })
    const outcome = await asking.ask(
      { was: 'b0', said: 'Please settle this Inbox item now.', inbox: ['asked:q1'] },
      from,
    )
    expect(outcome.did).toBe(true)
    expect(events).toEqual(['handed', 'said', 'theirs', 'ask:Tade material'])
  })
})
