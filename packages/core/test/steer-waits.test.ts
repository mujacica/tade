import { describe, expect, it } from 'vitest'
import { steerUnreadSaid, steerWaitsSaid, waitedFor } from '../src/steer-waits.ts'

// What a plain steer said behind a running tool call answers, and what the orchestrator is told
// when it is still unread: the wait, the call, and `now` as the sender's way not to wait.

const MIN = 60_000

describe('a steer waiting behind a tool call', () => {
  it('says how long the call has run, what it is, and that now would stop it', () => {
    const said = steerWaitsSaid({ tool: 'bash', about: 'pnpm check', since: 0 }, 18 * MIN)
    expect(said).toBe(
      'Its agent is in a tool call running 18 min (pnpm check); it reads this when that call ends. To stop the call and have it read now, send it again with now.',
    )
  })

  it('names the tool where the call is about nothing it can say, and cuts a long command', () => {
    expect(steerWaitsSaid({ tool: 'mcp__ci__wait', about: '{}', since: 0 }, 2 * MIN)).toContain(
      '(mcp__ci__wait)',
    )
    const long = steerWaitsSaid({ tool: 'bash', about: 'x'.repeat(200), since: 0 }, MIN)
    expect(long).toContain(`(${'x'.repeat(79)}…)`)
  })

  it('tells the orchestrator once it is still unread, naming the task, the wait and the call', () => {
    const behind = { tool: 'bash', about: 'pnpm check', since: 0 }
    const said = steerUnreadSaid('tade/push', 20 * MIN, behind, 26 * MIN)
    expect(said).toContain('A message you sent tade/push 6 min ago is still not read.')
    expect(said).toContain('still in a tool call running 26 min (pnpm check)')
    expect(said).toContain('tade_steer and now: true')
    // Never acted on by itself: stopping is the sender's choice, and it says so.
    expect(said).toContain('Nothing is stopped unless you do.')
    // Out of a call, the wait is all there is to say about what holds it.
    expect(steerUnreadSaid('tade/push', 0, null, 7 * MIN)).not.toContain('tool call')
  })

  it('says a span as somebody says it', () => {
    expect(waitedFor(40_000)).toBe('40 s')
    expect(waitedFor(18 * MIN + 20_000)).toBe('18 min')
    expect(waitedFor(120 * MIN)).toBe('2 h')
    expect(waitedFor(125 * MIN)).toBe('2 h 5 min')
  })
})
