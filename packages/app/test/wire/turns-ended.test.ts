import { type TadeEvent, TURN_SETTLE_MS } from '@tade/core'
import type { HistoryItem, HistoryPage } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { lastWordsIn, TurnsEnded } from '../../src/wire/turns-ended.ts'

// An agent that ended its turn with a report and neither finished nor asked:
// the orchestrator is told, with its last words out of its harness's own
// record. Without this wire nothing reached anybody (2026-12-17).

const T = Date.UTC(2026, 11, 17, 15, 13, 49)
const TASK = 'tade/durable-lane-looks-like-tade'
const REPORT = "Both live bugs are found. I'm stopping here to report. Nothing is committed yet."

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

const record: HistoryItem[] = [
  { kind: 'sent', text: 'find the two lane bugs', images: [], at: T - 50_000 },
  { kind: 'tool', id: 't1', tool: 'bash', input: {}, ok: true, result: 'ok', at: T - 20_000 },
  { kind: 'reply', text: REPORT, at: T },
]

function window(
  opts: {
    history?: () => Promise<HistoryPage>
    turn?: 'running' | 'idle'
    approvals?: number
  } = {},
) {
  const told: string[] = []
  const held = {
    state: initialState(),
    live: null,
    now: () => T,
    put(state: Wiring['state']) {
      held.state = state
    },
    note: (err: unknown) => {
      throw err
    },
    opts: {
      config: { surfaces: { web: {} }, orchestrator: {} },
      client: {
        turnOf: () => opts.turn ?? 'idle',
        pendingApprovals: () => Array.from({ length: opts.approvals ?? 0 }),
        backgroundOf: () => undefined,
        agentHistory:
          opts.history ?? (async () => ({ items: record, earlier: null }) as HistoryPage),
      },
    },
  }
  const orchestrator = {
    started: true,
    tell: async (text: string) => void told.push(text),
    note: (text: string) => void told.push(`note: ${text}`),
  }
  const turns = new TurnsEnded(held as unknown as Wiring, () => orchestrator)
  return { turns, told }
}

async function after(turns: TurnsEnded, lines: TadeEvent[]): Promise<void> {
  for (const one of lines) turns.heard(one)
  turns.beat(T + TURN_SETTLE_MS + 1)
  await turns.settled()
}

describe('an agent that ended its turn reaching nobody', () => {
  it('is told to the orchestrator with its last words', async () => {
    const { turns, told } = window()
    await after(turns, [line('turn_started', T - 50_000), line('turn_done', T, { status: 'ok' })])
    expect(told).toHaveLength(1)
    expect(told[0]).toContain(TASK)
    expect(told[0]).toContain(REPORT)
  })

  it('is not told where it finished, or asked', async () => {
    const finished = window()
    await after(finished.turns, [
      line('turn_started', T - 50_000),
      line('task_done', T - 1_000, { by: 'agent', summary: 'done' }),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(finished.told).toEqual([])
    const asked = window()
    await after(asked.turns, [
      line('turn_started', T - 50_000),
      line('question_asked', T - 1_000, { id: 'q', by: 'agent', to: 'orchestrator' }),
      line('turn_done', T, { status: 'ok' }),
    ])
    expect(asked.told).toEqual([])
  })

  it('is not told where it is at work again, or a yes/no is up for it', async () => {
    const lines = () => [line('turn_started', T - 50_000), line('turn_done', T, { status: 'ok' })]
    const running = window({ turn: 'running' })
    await after(running.turns, lines())
    expect(running.told).toEqual([])
    const approval = window({ approvals: 1 })
    await after(approval.turns, lines())
    expect(approval.told).toEqual([])
  })

  it('is told all the same where its record cannot be read, and says so', async () => {
    const { turns, told } = window({
      history: async () => {
        throw new Error('record unreadable')
      },
    })
    await after(turns, [line('turn_started', T - 50_000), line('turn_done', T, { status: 'ok' })])
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('could not be read (record unreadable)')
  })
})

describe('its last words', () => {
  const turn = { task: TASK, run: `${TASK}/agent`, seq: 1, began: T - 50_000, ended: T }

  it('are the replies after its last tool call in that turn', () => {
    const items: HistoryItem[] = [
      ...record.slice(0, 2),
      { kind: 'reply', text: 'One.', at: T - 1_000 },
      { kind: 'reply', text: 'Two.', at: T },
    ]
    expect(lastWordsIn(items, turn)).toBe('One.\n\nTwo.')
  })

  it('are none where it ended on a tool call, or what it said was in an earlier turn', () => {
    expect(lastWordsIn(record.slice(0, 2), turn)).toBeNull()
    const earlier: HistoryItem[] = [{ kind: 'reply', text: 'old', at: T - 600_000 }]
    expect(lastWordsIn(earlier, turn)).toBeNull()
  })
})
