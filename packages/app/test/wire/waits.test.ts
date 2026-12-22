import type { EventInput, TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { Wiring } from '../../src/wire/context.ts'
import { AgentWaitsWire } from '../../src/wire/waits.ts'

// An agent that waits is woken by the window: said to it where it is still
// running, opened again where it left off where its lane is gone, and put to
// the person past `agents.unattended_turns` wakes in a row. A wait written
// before the window opened is woken too, read once from the journal.

const T = Date.UTC(2026, 11, 22, 10, 0, 0)
const TASK = 'tade/parser-fix'

let seq = 0
function line(type: string, at: number, detail: Record<string, unknown> = {}): TadeEvent {
  return {
    seq: ++seq,
    ts: new Date(at).toISOString(),
    type: type as TadeEvent['type'],
    urgency: 'notable',
    task: TASK,
    lane: null,
    run: `${TASK}/agent`,
    detail,
  }
}

const waiting = (id: string) =>
  line('agent_waiting', T, { id, for: 'ci', what: 'CI on my push', until: T + 1_000 })

function window(opts: { journal?: TadeEvent[]; running?: boolean; cap?: number } = {}) {
  const written: EventInput[] = []
  const steered: string[] = []
  const reopened: string[] = []
  const held = {
    live: { worktreeOf: () => '/w/parser-fix' },
    now: () => T,
    note: (err: unknown) => {
      throw err
    },
    opts: {
      config: { agents: { unattended_turns: opts.cap ?? 8 } },
      client: {
        events: async () => opts.journal ?? [],
        log: { append: async (input: EventInput) => void written.push(input) },
        runs: () => (opts.running === false ? [] : [{ task: TASK }]),
        reopenAgent: async (req: { task: string }) => void reopened.push(req.task),
        steerAgent: async (task: string, words: string) => void steered.push(`${task}: ${words}`),
      },
    },
  }
  const waits = new AgentWaitsWire(held as unknown as Wiring)
  return { waits, written, steered, reopened }
}

/** The first beat reads the journal; the next wakes what is due. */
async function beats(waits: AgentWaitsWire, at: number): Promise<void> {
  waits.beat(at)
  await waits.settled()
  waits.beat(at)
  await waits.settled()
}

describe('a waiting agent', () => {
  it('is woken at its deadline with what happened, written down first', async () => {
    const { waits, written, steered } = window()
    waits.heard(waiting('w1'))
    await beats(waits, T + 1_000)
    expect(written.map((one) => one.type)).toEqual(['agent_woken'])
    expect(written[0]?.detail).toMatchObject({ id: 'w1', by: 'deadline' })
    expect(steered).toEqual([
      `${TASK}: You waited for CI on my push, and nothing you waited for happened before the deadline. Carry on from there: look at it yourself, and wait again with tade_wait if there is more to wait for.`,
    ])
  })

  it('is woken once, however many beats come before the line comes back', async () => {
    const { waits, steered } = window()
    waits.heard(waiting('w1'))
    await beats(waits, T + 1_000)
    waits.beat(T + 2_000)
    await waits.settled()
    expect(steered).toHaveLength(1)
  })

  it('waited before this window opened is still woken, read from the journal', async () => {
    const { waits, steered } = window({ journal: [waiting('w0')] })
    await beats(waits, T + 1_000)
    expect(steered).toHaveLength(1)
  })

  it('whose lane is gone is opened again where it left off, then told', async () => {
    const { waits, steered, reopened } = window({ running: false })
    waits.heard(waiting('w1'))
    await beats(waits, T + 1_000)
    expect(reopened).toEqual([TASK])
    expect(steered).toHaveLength(1)
  })

  it('past the cap is not told: the person is asked in the Inbox instead', async () => {
    const earlier = Array.from({ length: 2 }, (_, i) =>
      line('agent_woken', T - 10 + i, { id: `e${i}` }),
    )
    const { waits, written, steered } = window({ cap: 2, journal: earlier })
    waits.heard(waiting('w1'))
    await beats(waits, T + 1_000)
    expect(steered).toEqual([])
    expect(written.map((one) => one.type)).toEqual(['agent_woken', 'question_asked'])
    expect(written[0]?.detail).toMatchObject({ held: true })
    expect(written[1]?.detail).toMatchObject({ to: 'person', by: 'agent' })
    expect(String(written[1]?.detail?.question)).toContain('woken 2 times in a row')
  })

  it('with the cap at nought is never held', async () => {
    const earlier = Array.from({ length: 20 }, (_, i) =>
      line('agent_woken', T - 30 + i, { id: `e${i}` }),
    )
    const { waits, steered } = window({ cap: 0, journal: earlier })
    waits.heard(waiting('w1'))
    await beats(waits, T + 1_000)
    expect(steered).toHaveLength(1)
  })
})
