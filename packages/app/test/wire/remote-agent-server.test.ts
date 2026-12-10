import { describe, expect, it } from 'vitest'
import type { Machines } from '../../src/machines.ts'
import { there } from '../../src/there.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { RemoteAgents } from '../../src/wire/remote-agent.ts'

// What a linked Tade Server sends this window nothing of — its queued work's
// words, its schedules, its checks — is refused in words that say so: a server
// takes only the away view's verbs over tade/1, so "not linked right now"
// would be the wrong sentence about a server that is up. Any other machine's
// press is that machine's own, and nothing here carries it there.

function agents(): RemoteAgents {
  return new RemoteAgents({} as Wiring, {
    reach: () => null,
    machines: () => ({ here: 'this Mac', remotes: [] }) as unknown as Machines,
    skew: () => 0,
    server: (machine) => machine === 'next',
  })
}

describe('a press a linked server cannot be told', () => {
  it('says what the server does not send, for queued work and a schedule', async () => {
    const remote = agents()
    await expect(remote.retell(there('next', 'shop/refund'), 'refund it twice')).rejects.toThrow(
      'next: a server does not send its queued work to this window over tade/1, so nothing here can say what that would change: ask its orchestrator on its tab',
    )
    const why = await remote
      .renameSchedule(there('next', 'nightly'), 'nightly sweep')
      .catch((err: Error) => err.message)
    expect(why).toContain('does not send its schedules')
    expect(why).not.toContain('not linked right now')
  })

  it('says a machine that is not a server does it only at its own screen', async () => {
    const remote = agents()
    await expect(remote.retell(there('mac', 'shop/refund'), 'x')).rejects.toThrow(
      'mac does that only at its own screen',
    )
  })
})
