import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Orchestrator, type OrchestratorDeps } from '../../src/wire/orchestrator.ts'

// A line typed in a thread, in the main conversation (THREADS.md §3.4): shown
// as theirs at once, then what became of it marked with `↳` and where — so the
// one conversation stays complete — and a failure said in words, never quiet.

function talking() {
  let state = initialState()
  const wire = {
    opts: { config: { surfaces: { voice: { speak: false, muted: true } }, orchestrator: {} } },
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => 1_000_000,
    draw: () => {},
  } as unknown as Wiring
  const one = new Orchestrator(wire, {
    anchored: (next: typeof state) => next,
  } as unknown as OrchestratorDeps)
  const settled = () => new Promise((resolve) => setImmediate(resolve))
  const lines = () =>
    state.transcript.entries.map((entry) => [entry.kind, 'text' in entry ? entry.text : ''])
  return { one, settled, lines }
}

describe('a line typed in a thread, in the main conversation', () => {
  it('shows it as theirs, then where the orchestrator’s answer was filed', async () => {
    const t = talking()
    t.one.sayInThread('topic:t1', 'is it time?', async () => ({ to: 'tade', answer: 'Yes.' }))
    expect(t.lines()).toEqual([['you', 'is it time?']])
    await t.settled()
    expect(t.lines().at(-1)).toEqual(['tade', '↳ filed in topic:t1'])
  })

  it('says which agent it told, and that nothing was answered where nothing was', async () => {
    const t = talking()
    t.one.sayInThread('topic:t1', '@apns ship', async () => ({ to: 'tade/apns' }))
    await t.settled()
    expect(t.lines().at(-1)).toEqual(['tade', '↳ told tade/apns, from topic:t1'])
    t.one.sayInThread('general:tade', 'hm', async () => ({ to: 'tade', answer: '' }))
    await t.settled()
    expect(t.lines().at(-1)).toEqual(['tade', '↳ filed in general:tade: nothing was answered'])
  })

  it('says what went wrong rather than going quiet', async () => {
    const t = talking()
    t.one.sayInThread('task:tade/x', 'go on', async () => {
      throw new Error('tade/x was not told: it was never started')
    })
    await t.settled()
    expect(t.lines().at(-1)).toEqual(['problem', 'tade/x was not told: it was never started'])
  })
})
