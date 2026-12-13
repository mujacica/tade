import { describe, expect, it } from 'vitest'
import { describeEvent } from '../src/attention.ts'
import type { TadeEvent } from '../src/events.ts'
import { describeWork, summariseWork } from '../src/summary.ts'
import { unsentSaid } from '../src/unsent.ts'

// "What has it been up to?" is a different question from "what moved last",
// and it is answered from the journal alone.

const NOW = Date.parse('2026-09-12T14:00:00Z')

const event = (over: Partial<TadeEvent> = {}): TadeEvent => ({
  seq: 1,
  ts: '2026-09-12T13:00:00.000Z',
  type: 'tool_call',
  urgency: 'routine',
  task: 'checkout/refunds',
  lane: null,
  run: 'r1',
  detail: {},
  ...over,
})

const tool = (name: string, over: Partial<TadeEvent> = {}): TadeEvent =>
  event({ type: 'tool_call', detail: { tool: name }, ...over })

describe('summariseWork', () => {
  it('says where the work went or came from, and that the conversation did not go with it', () => {
    const went = summariseWork(
      [
        tool('bash'),
        event({
          type: 'task_moved',
          detail: { to: 'vps', as: 'checkout/refunds', how: 'running' },
        }),
      ],
      'checkout/refunds',
      NOW,
    )
    expect(describeWork(went, NOW)).toContain(
      'It went to vps, where it is checkout/refunds, and its conversation stayed here.',
    )
    const came = summariseWork(
      [event({ type: 'task_taken', detail: { from: 'mac', was: 'checkout/refunds' } })],
      'checkout/refunds',
      NOW,
    )
    expect(came.moved).toBe('It came from mac, where it was checkout/refunds.')
    const asked = event({
      type: 'task_handing',
      detail: { to: 'vps', there: 'tade', branch: 'tade/refunds', by: 'you' },
    })
    expect(summariseWork([asked], 'checkout/refunds', NOW).moved).toBe(
      'It is being handed to vps: its agent was told to commit and push tade/refunds.',
    )
    const gaveUp =
      'checkout/refunds was told to commit and push for vps 15 minutes ago, and it has not pushed yet: nothing was started on vps, and it goes on here.'
    const ended = event({ type: 'task_handing', detail: { to: 'vps', ended: gaveUp } })
    expect(summariseWork([asked, ended], 'checkout/refunds', NOW).moved).toBe(gaveUp)
  })

  it('says plainly when it has never heard of it', () => {
    const summary = summariseWork([], 'checkout/refunds', NOW)
    expect(summary.empty).toBe(true)
    expect(describeWork(summary, NOW)).toBe('Nothing recorded for refunds.')
  })

  it('explains a gap the machine put there, rather than letting it read as dead time', () => {
    // Without this, three hours of a sleeping laptop look exactly like three
    // hours of an agent that stopped doing anything — and the harness's own
    // session cannot tell the two apart afterwards either.
    const summary = summariseWork(
      [
        tool('bash'),
        event({ type: 'agent_continued', detail: { slept: '3h', sleptMs: 10_800_000 } }),
      ],
      'checkout/refunds',
      NOW,
    )
    expect(summary.interrupted).toBe('this machine slept for 3h')
    expect(describeWork(summary, NOW)).toContain(
      'This machine slept for 3h part way through, and it was told to carry on.',
    )
    // It is not a tool call, a turn or a command that ran, and must not be
    // counted as one — `notable` renders as "It ran …".
    expect(summary.notable).toEqual([])
    expect(summary.turns).toBe(0)
  })

  it('says a boxed agent was cut off by its node restarting, not by a nap', () => {
    const summary = summariseWork(
      [tool('bash'), event({ type: 'agent_continued', detail: { restarted: 'node' } })],
      'checkout/refunds',
      NOW,
    )
    expect(describeWork(summary, NOW)).toContain(
      'The node its box runs on restarted part way through, and it was told to carry on.',
    )
    expect(describeWork(summary, NOW)).not.toContain('slept')
  })

  it('has nothing to say about a gap when the machine never took one', () => {
    expect(summariseWork([tool('bash')], 'checkout/refunds', NOW).interrupted).toBeNull()
  })

  it('ignores everything happening on other tasks', () => {
    const summary = summariseWork(
      [tool('bash'), tool('edit', { task: 'search/pagination' })],
      'checkout/refunds',
      NOW,
    )
    expect(summary.tools).toBe(1)
  })

  it('counts the work and says what kind it mostly was', () => {
    const summary = summariseWork(
      [
        tool('bash'),
        tool('bash'),
        tool('bash'),
        tool('edit'),
        tool('edit'),
        tool('read'),
        event({ type: 'turn_done', detail: { status: 'ok' } }),
        event({ type: 'turn_done', detail: { status: 'ok' } }),
      ],
      'checkout/refunds',
      NOW,
    )
    expect(summary.tools).toBe(6)
    expect(summary.turns).toBe(2)
    expect(summary.used).toEqual([
      { tool: 'bash', count: 3 },
      { tool: 'edit', count: 2 },
      { tool: 'read', count: 1 },
    ])
    expect(describeWork(summary, NOW)).toContain('6 tool calls and 2 turns, mostly bash and edit')
  })

  it('reports what it is waiting on', () => {
    const summary = summariseWork(
      [
        tool('bash'),
        event({
          type: 'permission_request',
          detail: { requestId: 'q1', summary: 'bash: npm i stripe@15' },
        }),
      ],
      'checkout/refunds',
      NOW,
    )
    expect(summary.waiting).toBe('bash: npm i stripe@15')
    expect(describeWork(summary, NOW)).toContain('waiting on bash: npm i stripe@15')
  })

  it('stops saying it is waiting once you have answered', () => {
    const answered = summariseWork(
      [
        event({ type: 'permission_request', detail: { requestId: 'q1', summary: 'bash: npm i' } }),
        event({ type: 'permission_granted', detail: { requestId: 'q1' } }),
      ],
      'checkout/refunds',
      NOW,
    )
    expect(answered.waiting).toBeNull()
  })

  it('waits on the person while a document it handed over is unanswered', () => {
    const ready = event({
      type: 'document_ready',
      urgency: 'blocking',
      detail: { produces: '/h/plan.md', asked: 'A or B?', waits: true },
    })
    const waiting = summariseWork([ready], 'checkout/refunds', NOW)
    expect(waiting.waiting).toBe('a decision about its document: A or B?')
    expect(describeWork(waiting, NOW)).toContain(
      'It is waiting on a decision about its document: A or B?.',
    )
    // Answered by a decision, by being told something, or by finishing — and
    // a draft handed over by an agent that carries on was never a wait.
    for (const type of ['document_triaged', 'turn_started', 'task_done'] as const) {
      expect(summariseWork([ready, event({ type })], 'checkout/refunds', NOW).waiting).toBe(null)
    }
    const draft = event({ type: 'document_ready', detail: { produces: '/h/p.md', waits: false } })
    expect(summariseWork([draft], 'checkout/refunds', NOW).waiting).toBe(null)
  })

  it('stops waiting when the agent is gone', () => {
    const summary = summariseWork(
      [
        event({ type: 'permission_request', detail: { requestId: 'q1', summary: 'bash: npm i' } }),
        event({ type: 'run_exited', detail: { code: 1 } }),
      ],
      'checkout/refunds',
      NOW,
    )
    // Nothing is holding a question open once there is nobody to answer.
    expect(summary.waiting).toBeNull()
  })

  it('surfaces what ran that would normally have asked', () => {
    const summary = summariseWork(
      [
        tool('bash', { detail: { tool: 'bash', tier: 'hard', summary: 'git push --force' } }),
        tool('bash', { detail: { tool: 'bash', tier: 'hard', summary: 'rm -rf /tmp/x' } }),
        tool('bash'),
      ],
      'checkout/refunds',
      NOW,
    )
    // Approvals are off by default, so this is the only time you hear about it.
    expect(summary.notable).toEqual(['git push --force', 'rm -rf /tmp/x'])
    expect(describeWork(summary, NOW)).toContain('It ran git push --force, and 1 more like it.')
  })

  it('says why it failed', () => {
    const summary = summariseWork(
      [tool('bash'), event({ type: 'failed', detail: { error: 'connection refused' } })],
      'checkout/refunds',
      NOW,
    )
    expect(summary.failed).toBe('connection refused')
    expect(describeWork(summary, NOW)).toContain('It failed: connection refused.')
  })

  it('takes the latest state anything recorded', () => {
    const summary = summariseWork(
      [
        event({ type: 'state_change', detail: { state: 'working' } }),
        event({ type: 'state_change', detail: { state: 'review' } }),
      ],
      'checkout/refunds',
      NOW,
    )
    expect(summary.state).toBe('review')
    expect(describeWork(summary, NOW)).toMatch(/^refunds is review/)
  })

  it('says how long ago it last moved', () => {
    const summary = summariseWork([tool('bash')], 'checkout/refunds', NOW)
    expect(describeWork(summary, NOW)).toContain('Last moved 1h ago.')
  })

  it('copes with an agent that has done nothing yet', () => {
    const summary = summariseWork(
      [event({ type: 'run_started', detail: {} })],
      'checkout/refunds',
      NOW,
    )
    expect(describeWork(summary, NOW)).toContain('nothing done yet')
  })

  it('survives an event with a time it cannot read', () => {
    const summary = summariseWork([tool('bash', { ts: 'not a date' })], 'checkout/refunds', NOW)
    // Falls back to now rather than producing "Last moved NaN ago".
    expect(describeWork(summary, NOW)).toContain('Last moved just now.')
  })
})

describe('an agent that could not reach Tade', () => {
  const unheard = (mended: string | null, seq: number) =>
    event({
      seq,
      type: 'agent_unheard',
      urgency: 'notable',
      detail: { why: 'unsupervised', mended },
    })

  it('says it was unheard until it was mended, and the last word wins', () => {
    const mended = summariseWork(
      [tool('bash'), unheard(null, 2), unheard('started again', 3)],
      'checkout/refunds',
      NOW,
    )
    expect(mended.unheard).toBe(
      'It could not reach Tade for a while — every Tade call it made was refused — until it was started again.',
    )
    expect(describeWork(mended, NOW)).toContain(mended.unheard as string)
    // Not a tool call, a turn or a command that ran.
    expect(mended.notable).toEqual([])
    expect(mended.turns).toBe(0)
  })

  it('says it still cannot reach Tade when the last look could not mend it', () => {
    const still = summariseWork(
      [unheard('listened again', 1), unheard(null, 2)],
      'checkout/refunds',
      NOW,
    )
    expect(still.unheard).toBe(
      'It cannot reach Tade: every Tade call it makes is refused, and it could not be mended.',
    )
    expect(describeWork(still, NOW)).toContain(still.unheard as string)
  })

  it('has nothing to say when it was always heard', () => {
    const summary = summariseWork([tool('bash')], 'checkout/refunds', NOW)
    expect(summary.unheard).toBeNull()
    expect(describeWork(summary, NOW)).not.toContain('reach Tade')
  })
})

const unsentLine = (detail: Record<string, unknown>, type: TadeEvent['type'] = 'message_unsent') =>
  ({
    seq: 1,
    ts: '2026-12-03T10:00:00.000Z',
    type,
    urgency: 'notable',
    task: 'shop/refunds',
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

describe('words an agent was not given', () => {
  it.each([
    ['waiting', 'waits: a form is up. It is tried again', 'has a message that waits'],
    [
      'unsure',
      'may have been typed or not: a form is up. It is not sent again',
      'may not have got',
    ],
    ['lost', 'was not delivered: a form is up. It is not sent again', 'did not get'],
  ])('reads as %s, with the words only where they were asked for', (stands, said, brief) => {
    const event = unsentLine({ stands, why: 'a form is up.', said: 'use key sk-1' })
    expect(unsentSaid(event)).toContain(said)
    expect(unsentSaid(event)).not.toContain('sk-1')
    expect(unsentSaid(event, (words) => words.replace('sk-1', '…'))).toMatch(
      /The message: use key …$/,
    )
    expect(describeEvent(event)).toContain(brief)
    const now = Date.parse(event.ts)
    const work = describeWork(summariseWork([event], 'shop/refunds', now), now)
    expect(work).toContain(said)
    expect(work).not.toContain('sk-1')
  })

  it('says nothing for another line, and says so where nobody said why', () => {
    expect(unsentSaid(unsentLine({}, 'failed'))).toBeNull()
    expect(unsentSaid(unsentLine({ stands: 'lost' }))).toContain('nobody said why')
  })
})

describe('what an agent’s way out refused', () => {
  it('is among the notable things it did, by kind', () => {
    const summary = summariseWork(
      [unsentLine({ why: 'not on the allow-list' }, 'egress_refused')],
      'shop/refunds',
      Date.parse('2026-12-03T11:00:00Z'),
    )
    expect(summary.notable).toContain('Its way out refused something (not on the allow-list).')
  })

  it('says a credential wanted once in its own words, never its retries, and its mending', () => {
    const says = 'the anthropic route has no key on this node'
    const summary = summariseWork(
      [
        unsentLine({ why: 'no credential', says }, 'egress_refused'),
        unsentLine({ why: 'no credential', says, again: true, times: 40 }, 'egress_refused'),
        unsentLine({ route: 'anthropic', was: 'no credential' }, 'egress_mended'),
      ],
      'shop/refunds',
      Date.parse('2026-12-03T11:00:00Z'),
    )
    expect(summary.notable).toEqual([
      `Its model calls were refused: ${says}.`,
      'Its model calls went through again.',
    ])
  })
})
