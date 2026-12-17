import { describe, expect, it } from 'vitest'
import { activityHere, activityWanted, type WebActivity } from '../src/activity.ts'
import type { MomentsIn } from '../src/agent.ts'
import { ActivityOutSchema } from '../src/protocol.ts'
import { reachFor } from '../src/reach.ts'
import { projector } from '../src/reading.ts'
import { agentHeld, earlierActivity, input } from './fixtures.ts'

// One agent's moments alone, on its own route's query: what its Timeline reads.
// The newest stretch out of what the window holds, and — `before` a cursor —
// the stretch before it out of the whole journal, until its making.

const TASK = 'sentry/away-projection'
const NOW = Date.parse('2026-10-08T14:30:00.000Z')
const reach = reachFor('00112233445566aa')

/** A reading over the fixture's world, and how often the agent's whole answer was built. */
function world() {
  let asked = 0
  const read = projector(input(), NOW, {
    agent: () => {
      asked += 1
      return agentHeld()
    },
  })
  return { readingFor: () => read, asked: () => asked }
}

/** A window's half that answers `moments` and counts what it was asked. */
function journal(moments: MomentsIn | null) {
  const asks: Array<{ task: string; before: string; most: number }> = []
  const half: WebActivity = {
    before: (task, before, most) => {
      asks.push({ task, before, most })
      return Promise.resolve(moments)
    },
  }
  return { half, asks }
}

describe('what the agent route is asked for', () => {
  it('is the whole answer unless its moments alone are asked for', () => {
    expect(activityWanted(new URLSearchParams(''))).toEqual({ kind: 'agent' })
    expect(activityWanted(new URLSearchParams('seen=7'))).toEqual({ kind: 'agent' })
    expect(activityWanted(new URLSearchParams('only=activity'))).toEqual({
      kind: 'activity',
      before: null,
    })
  })

  it('is the moments alone for a stretch further back, and never carries a cursor that is not one', () => {
    expect(activityWanted(new URLSearchParams('before=55'))).toEqual({
      kind: 'activity',
      before: '55',
    })
    for (const bad of ['', 'abc', '-1', '1e3', '../55', '1234567890123456']) {
      expect(activityWanted(new URLSearchParams({ before: bad }))).toEqual({ kind: 'malformed' })
    }
  })
})

describe('an agent’s moments alone', () => {
  it('are the newest the window holds, with nothing of its screen or conversation', async () => {
    const opts = world()
    const out = await activityHere(TASK, null, reach, opts)
    expect(ActivityOutSchema.parse(out)).toEqual(out)
    expect(out.here).toBe(true)
    expect(out.activity.length).toBeGreaterThan(0)
    expect(out.earlier).toBe('100')
    expect(out.unread).toBeNull()
    expect(Object.keys(out).sort()).toEqual(['activity', 'earlier', 'here', 'task', 'unread', 'v'])
  })

  it('read the stretch before a cursor out of the journal, until its making', async () => {
    const opts = world()
    const { half, asks } = journal({ activity: earlierActivity(), earlier: null })
    const out = await activityHere(TASK, '100', reach, { ...opts, activity: half })
    expect(asks).toEqual([{ task: TASK, before: '100', most: 40 }])
    expect(out.activity.map((one) => one.id)).toEqual(['60', '59', '58', '57', '56'])
    expect(out.activity.at(-1)?.said).toBe('was made')
    expect(out.earlier).toBeNull()
    expect(out.unread).toBeNull()
    // A stretch further back is not the window's newest: it never builds the whole answer.
    expect(opts.asked()).toBe(0)
  })

  it('say where to read on from when the journal has more before them', async () => {
    const { half } = journal({ activity: earlierActivity().slice(0, 3), earlier: '57' })
    const out = await activityHere(TASK, '100', reach, { ...world(), activity: half })
    expect(out.activity.map((one) => one.id)).toEqual(['60', '59', '58'])
    expect(out.earlier).toBe('57')
  })

  it('ask the journal nothing about a task this device does not read', async () => {
    const { half, asks } = journal({ activity: earlierActivity(), earlier: null })
    const out = await activityHere('sentry/nothing-here', '100', reach, {
      ...world(),
      activity: half,
    })
    expect(asks).toEqual([])
    expect(out).toMatchObject({ here: false, activity: [], earlier: null, unread: null })
  })

  it('say a journal that could not be read, and hand the cursor back to be asked again', async () => {
    const { half } = journal(null)
    const out = await activityHere(TASK, '100', reach, { ...world(), activity: half })
    expect(out).toMatchObject({ here: true, activity: [], earlier: '100' })
    expect(out.unread).toBe('could not read')
    expect(ActivityOutSchema.parse(out)).toEqual(out)
  })

  it('are nothing before what the window holds where no window reads the journal', async () => {
    const out = await activityHere(TASK, '100', reach, world())
    expect(out).toMatchObject({ here: true, activity: [], earlier: null, unread: null })
  })
})
