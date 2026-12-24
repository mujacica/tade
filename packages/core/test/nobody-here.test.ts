import { describe, expect, it } from 'vitest'
import { AWAY_MS, nobodyHere } from '../src/nobody-here.ts'

const NOW = Date.UTC(2026, 9, 17, 9, 0)
const MINUTE = 60_000

describe('nobody is here, told to the orchestrator', () => {
  const asked = {
    seen: null as number | null,
    opened: NOW - 2 * 60 * MINUTE,
    keptBy: null as string | null,
    holds: 'orchestrator' as const,
    now: NOW,
  }

  it('says nothing while a sign of the person is recent', () => {
    expect(nobodyHere({ ...asked, seen: NOW - AWAY_MS + MINUTE })).toBeNull()
  })

  it('says how long, and the rule that goes with it, once there has been none for a while', () => {
    const said = nobodyHere({ ...asked, seen: NOW - 134 * MINUTE })
    expect(said).toBe(
      'Nobody has been at a keyboard of theirs or said anything to you for 2h 14m. Decide what is yours exactly as you would with them here: every proposal, with tade_proposal_decide and a sentence why, and held queued work is yours too (queue.holds: orchestrator). Put to them only a real taste, money or trade-off call, and say in a sentence what you decided and what you parked: they read it when they are back.',
    )
    // Where held work is theirs, waiting on an answer is waiting on nobody.
    const theirs = nobodyHere({ ...asked, seen: NOW - 134 * MINUTE, holds: 'ask' })
    expect(theirs).toContain('held queued work is theirs (queue.holds: ask), so park it')
    // A proposal is the orchestrator's whoever decides holds: on ipax, "decide
    // only what was held, park the rest" parked two proposals for hours.
    expect(theirs).toContain('every proposal, with tade_proposal_decide')
    expect(theirs).not.toMatch(/Park the rest/)
  })

  it('counts a window a person opened as a sign, and one a service manager opened as none', () => {
    // Somebody typed `tade app` a minute ago: they are here.
    expect(nobodyHere({ ...asked, opened: NOW - MINUTE })).toBeNull()
    // systemd brought it up a minute ago at three in the morning: nobody is.
    const kept = nobodyHere({ ...asked, opened: NOW - MINUTE, keptBy: 'systemd' })
    expect(kept).toContain('since systemd started this window, 1m ago')
    // And a key pressed since is a sign either way.
    expect(nobodyHere({ ...asked, keptBy: 'systemd', seen: NOW - MINUTE })).toBeNull()
  })
})
