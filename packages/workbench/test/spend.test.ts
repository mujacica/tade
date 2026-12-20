import { type LaneId, spendFrom } from '@tade/core'
import { ECHO_CHILD } from '@tade/drivers-core/conformance'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { durableConversation, durableSpent } from '../../../test/fixtures/durable.ts'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Workbench } from '../src/workbench.ts'

// Money spent while nobody was watching.
//
// Under a driver whose lanes outlive the window, an agent keeps working after
// Tade closes and has nowhere to report what it costs. The harness writes it
// down anyway, so opening again is where the journal catches up.

describe('accounting for a closed window', () => {
  let home: string
  let tade: Workbench | null = null

  /**
   * What this task's agent's Pi Durable store says it spent, on one model: the conversation is
   * written once, and every call after it is the agent having worked on while Tade was closed.
   */
  async function session(
    task: string,
    usd: number,
    tokens: number,
    fromProvider?: boolean,
  ): Promise<void> {
    if (!written.has(task)) {
      await durableConversation(home, task, home)
      written.add(task)
    }
    durableSpent(home, task, {
      model: 'openrouter/moonshotai/kimi-k2.6',
      tokens,
      usd,
      ...(fromProvider === undefined ? {} : { fromProvider }),
    })
  }
  const written = new Set<string>()

  const open = () => Workbench.open({ home })

  beforeEach(async () => {
    home = tmp('tade-spend-')
    written.clear()
    // An agent lane that has existed. It is dead by the time we reopen, which
    // is exactly the case that matters: the work happened, we were not there.
    const first = await open()
    await first.spawn({
      id: 'app/refunds/agent' as LaneId,
      task: 'app/refunds',
      kind: 'agent',
      cwd: home,
      command: process.execPath,
      args: [ECHO_CHILD],
    })
    await first.close()
  })

  afterEach(async () => {
    await tade?.close().catch(() => {})
    tade = null
  })

  it('records what the session says was spent while it was closed', async () => {
    await session('app/refunds', 0.42, 1_200)
    tade = await open()

    const spend = spendFrom(await tade.events({ types: ['usage'] }))
    expect(spend.byTask['app/refunds']?.tokens).toBe(1_200)
    expect(spend.byTask['app/refunds']?.usd).toBeCloseTo(0.42)
    expect(spend.total.hasCost).toBe(true)
    // On the model it ran on, not on "unknown" — by its own name, which is
    // the row the money of every other route to it is already in.
    expect(spend.byModel['kimi-k2.6']?.tokens).toBe(1_200)
  })

  it('keeps OpenRouter’s own cost marked exact when the session is reconciled', async () => {
    await session('app/refunds', 0.42, 1_200, true)
    tade = await open()
    const found = (await tade.events({ types: ['usage'], task: 'app/refunds' })).filter(
      (event) => event.detail.source === 'session',
    )
    expect(found).toHaveLength(1)
    expect(found[0]?.detail).toMatchObject({ usd: 0.42, priced: 'exact', tokens: 1_200 })
  })

  it('does not charge the same tokens twice on the next open', async () => {
    await session('app/refunds', 0.42, 1_200)
    tade = await open()
    await tade.close()

    tade = await open()
    const spend = spendFrom(await tade.events({ types: ['usage'] }))
    // The journal has caught up with the session; there is nothing left to add.
    expect(spend.byTask['app/refunds']?.tokens).toBe(1_200)
  })

  it('adds only what is new when the agent worked on after that', async () => {
    await session('app/refunds', 0.42, 1_200)
    tade = await open()
    await tade.close()

    // It kept going while we were away.
    await session('app/refunds', 1.0, 3_000)
    tade = await open()
    const spend = spendFrom(await tade.events({ types: ['usage'] }))
    expect(spend.byTask['app/refunds']?.tokens).toBe(3_000)
    expect(spend.byTask['app/refunds']?.usd).toBeCloseTo(1.0)
  })

  it('measures a session against its own task’s usage, whatever else the journal holds', async () => {
    // Only this task's lines are read to compare against — never every usage
    // line there is, which was the whole journal read before a window drew —
    // so another task's money is no part of what this one is short of.
    const first = await open()
    await first.log.append({
      type: 'usage',
      task: 'app/other',
      detail: { input: 50_000, output: 0, tokens: 50_000, usd: 9, priced: 'exact' },
    })
    await first.log.append({
      type: 'usage',
      task: 'app/refunds',
      detail: { input: 200, output: 0, tokens: 200, usd: 0.1, priced: 'exact' },
    })
    await first.close()
    await session('app/refunds', 0.42, 1_200)
    tade = await open()
    const found = (await tade.events({ types: ['usage'], task: 'app/refunds' })).filter(
      (event) => event.detail.source === 'session',
    )
    expect(found).toHaveLength(1)
    expect(found[0]?.detail.tokens).toBe(1_000)
    expect(Number(found[0]?.detail.usd)).toBeCloseTo(0.32)
    const spend = spendFrom(await tade.events({ types: ['usage'] }))
    expect(spend.byTask['app/other']?.tokens).toBe(50_000)
  })

  it('never invents a refund when the journal knows more than the session', async () => {
    await session('app/refunds', 5, 9_000)
    tade = await open()
    await tade.close()

    // The session was trimmed or replaced. Subtracting to make the two agree
    // would corrupt every total that reads the journal.
    await session('app/refunds', 1, 1_000)
    tade = await open()
    const spend = spendFrom(await tade.events({ types: ['usage'] }))
    expect(spend.byTask['app/refunds']?.tokens).toBe(9_000)
  })

  it('says nothing at all about a task whose agent never ran', async () => {
    tade = await open()
    expect(await tade.events({ types: ['usage'] })).toHaveLength(0)
  })
})
