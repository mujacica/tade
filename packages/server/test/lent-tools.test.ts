import { describe, expect, it } from 'vitest'
import { type HeldLending, LentTools, NOT_RUNNING_TO_LEND } from '../src/lent-tools.ts'

// What a server lends its people's linked machines (`lent-tools.ts`): each
// person's own Tade lends, only to them, and whether it lends is asked again
// at every call.

const TOOL = {
  name: 'mcp_linear_search',
  server: 'linear',
  description: 'Search issues',
  parameters: { type: 'object' },
}

function lending(on: { now: boolean }, calls: string[] = []): HeldLending {
  return {
    lends: () => (on.now ? null : 'its mcp.server_held is off'),
    tools: () => [TOOL],
    use: async (use, by) => {
      calls.push(`${by}:${use.tool}`)
      if (use.tool !== TOOL.name) throw new Error(`${use.tool} is not lent`)
      return 'found 3'
    },
  }
}

const signal = new AbortController().signal

describe('the tools a server lends', () => {
  it('are nobody’s where that person’s Tade is not running here', async () => {
    const lent = new LentTools()
    expect(await lent.toolsFor('u_2')).toBe(NOT_RUNNING_TO_LEND)
    const used = await lent.use('u_2', 'd1', { tool: TOOL.name, input: {}, task: null }, signal)
    expect(used).toEqual({ ok: false, text: NOT_RUNNING_TO_LEND })
  })

  it('are each person’s own Tade’s, and only theirs', async () => {
    const lent = new LentTools()
    const calls: string[] = []
    lent.hold('u_1', lending({ now: true }, calls))
    expect(await lent.toolsFor('u_1')).toEqual([TOOL])
    expect(await lent.toolsFor('u_2')).toBe(NOT_RUNNING_TO_LEND)
    expect(await lent.use('u_1', 'd1', { tool: TOOL.name, input: {}, task: null }, signal)).toEqual(
      { ok: true, text: 'found 3' },
    )
    expect(calls).toEqual(['d1:mcp_linear_search'])
  })

  it('are asked again at the call, so turning it off is at once', async () => {
    const lent = new LentTools()
    const on = { now: true }
    const calls: string[] = []
    lent.hold('u_1', lending(on, calls))
    on.now = false
    expect(await lent.toolsFor('u_1')).toBe('its mcp.server_held is off')
    const used = await lent.use('u_1', 'd1', { tool: TOOL.name, input: {}, task: null }, signal)
    expect(used).toEqual({ ok: false, text: 'its mcp.server_held is off' })
    expect(calls).toEqual([])
  })

  it('answer a call that failed there as a failed call in its words', async () => {
    const lent = new LentTools()
    lent.hold('u_1', lending({ now: true }))
    const used = await lent.use('u_1', 'd1', { tool: 'mcp_other_x', input: {}, task: null }, signal)
    expect(used).toEqual({ ok: false, text: 'mcp_other_x is not lent' })
  })

  it('stop being lent when the Tade that held them lets go', async () => {
    const lent = new LentTools()
    const stop = lent.hold('u_1', lending({ now: true }))
    stop()
    expect(await lent.toolsFor('u_1')).toBe(NOT_RUNNING_TO_LEND)
  })
})
