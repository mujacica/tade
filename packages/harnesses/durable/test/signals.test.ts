import { describe, expect, it } from 'vitest'
import {
  contentPolicyRefusal,
  doingOf,
  faultOf,
  healedCode,
  resultText,
  sessionOf,
  sessionUsageOf,
  summaryOf,
  textOf,
  type View,
  Watcher,
  writesOf,
} from '../src/signals.ts'

// What a durable agent is doing, folded out of the view Pi Durable commits: views written by
// hand, shaped as `conversation.watch()` hands them over.

const idle = (entries: View['entries'], live: Record<string, unknown> = {}): View => ({
  entries,
  docs: { 'pi.live': live },
})

const user = (id: string, text: string) => ({
  id,
  kind: 'pi.user',
  model: [{ role: 'user', content: text }],
})

const assistant = (id: string, content: unknown[], extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'pi.assistant',
  model: [
    {
      role: 'assistant',
      provider: 'claude-code',
      model: 'claude-opus-5-5',
      content,
      usage: {
        input: 10,
        output: 5,
        cacheRead: 100,
        cacheWrite: 0,
        totalTokens: 115,
        cost: { total: 0.5 },
      },
      ...extra,
    },
  ],
})

const result = (id: string, callId: string, text: string, isError = false) => ({
  id,
  kind: 'pi.tool-result',
  model: [{ role: 'toolResult', toolCallId: callId, content: [{ type: 'text', text }], isError }],
})

const types = (said: { type: string }[]) => said.map((one) => one.type)

describe('the watcher', () => {
  it('takes what was there before it looked as said', () => {
    const watcher = new Watcher({ now: () => 1 })
    const first = watcher.step(
      idle([user('1', 'old'), assistant('2', [{ type: 'text', text: 'hi' }])]),
    )
    expect(first.said).toEqual([])
    expect(watcher.step(idle([user('1', 'old')])).said).toEqual([])
  })

  it('says a turn from its start to its end, once each, in order', () => {
    const watcher = new Watcher({ now: () => 7, windowOf: () => 1000 })
    watcher.step(idle([]))
    const run = { run: { taskId: 't', inputs: [], turns: 0 } }
    const started = watcher.step(idle([user('1', 'fix it')], run))
    expect(types(started.said)).toEqual(['turn_started'])
    expect(started.sent).toEqual(['fix it'])
    const call = assistant('2', [
      { type: 'thinking', thinking: 'look first' },
      { type: 'toolCall', id: 'c1', name: 'edit', arguments: { path: 'a.ts', edits: [] } },
    ])
    const calling = watcher.step(idle([user('1', 'fix it'), call], run))
    expect(types(calling.said)).toEqual(['tool_call', 'usage', 'context'])
    expect(calling.said[0]).toEqual({
      type: 'tool_call',
      callId: 'c1',
      tool: 'edit',
      input: { path: 'a.ts', edits: [] },
      writes: ['a.ts'],
    })
    const done = watcher.step(
      idle(
        [
          user('1', 'fix it'),
          call,
          result('3', 'c1', 'edited'),
          assistant('4', [{ type: 'text', text: 'Fixed.' }]),
        ],
        {},
      ),
    )
    expect(types(done.said)).toEqual([
      'tool_result',
      'message',
      'usage',
      'context',
      'turn_done',
      'idle',
    ])
    expect(done.said.find((one) => one.type === 'turn_done')).toEqual({
      type: 'turn_done',
      status: 'ok',
    })
  })

  // Its calls were said first, so whatever drew the words as they came found a call under them when
  // the whole arrived, and drew the whole again below it (31 December, the orchestrator's window).
  it('says a message’s words before the calls it makes after them, as it wrote them', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const text = { type: 'text', text: 'The cause is clear.' }
    const run = { run: { taskId: 't', inputs: [], turns: 0 } }
    const writing = watcher.step(idle([], { ...run, generation: { message: { content: [text] } } }))
    expect(types(writing.said)).toEqual(['turn_started', 'message_delta'])
    const call = { type: 'toolCall', id: 'c1', name: 'tade_plan', arguments: {} }
    const made = watcher.step(idle([assistant('1', [text, call])], run))
    expect(types(made.said)).toEqual(['message', 'tool_call', 'usage', 'context'])
  })

  // 2 January 2027, on a phone: a sentence stood without its last word for half a minute while the
  // calls after it were written, and nothing said so.
  describe('a call being written', () => {
    const text = (words: string) => ({ type: 'text', text: words })
    const calling = (name: string, args: unknown = {}) => ({
      type: 'toolCall',
      id: `c-${name}`,
      name,
      arguments: args,
    })
    const begun = () => {
      const watcher = new Watcher({ now: () => 1 })
      watcher.step(idle([]))
      const run = { run: { taskId: 't', inputs: [], turns: 0 } }
      const step = (...content: unknown[]) =>
        watcher.step(idle([], { ...run, generation: { message: { content } } }))
      return { watcher, run, step }
    }
    const moves = (said: { type: string; text?: string; tool?: unknown }[]) =>
      said
        .filter((one) => one.type === 'message_delta' || one.type === 'writing')
        .map((one) => (one.type === 'writing' ? { writing: one.tool } : one.text))

    it('is said after the words it follows, once, by its tool and nothing of its arguments', () => {
      const { step } = begun()
      expect(moves(step(text('Adding to ')).said)).toEqual(['Adding to '])
      const gone = step(text('Adding to it.'), calling('tade_plan'))
      expect(moves(gone.said)).toEqual(['it.', { writing: 'tade_plan' }])
      expect(gone.doing?.next).toBe('tade_plan')
      const long = step(text('Adding to it.'), calling('tade_plan', { says: 'sk-half-a-k' }))
      expect(moves(long.said)).toEqual([])
      expect(JSON.stringify(long)).not.toContain('sk-half')
    })

    it('is not said of words with no call after them', () => {
      const { step } = begun()
      const all = [step(text('One ')), step(text('One two.'))]
      expect(all.flatMap((one) => moves(one.said))).toEqual(['One ', 'two.'])
      expect(all.at(-1)?.doing?.next).toBeUndefined()
    })

    it('is said again for each further call, of the same tool too', () => {
      const { watcher, run, step } = begun()
      step(text('Both.'), calling('bash'))
      expect(moves(step(text('Both.'), calling('bash'), calling('bash')).said)).toEqual([
        { writing: 'bash' },
      ])
      const made = watcher.step(
        idle([assistant('1', [text('Both.'), calling('bash'), calling('bash')])], run),
      )
      expect(types(made.said).slice(0, 3)).toEqual(['message', 'tool_call', 'tool_call'])
    })

    it('is said where there are no words at all', () => {
      const { step } = begun()
      expect(moves(step({ type: 'thinking', thinking: 'hm' }, calling('bash')).said)).toEqual([
        { writing: 'bash' },
      ])
    })

    it('is taken back where the answer is begun again without it', () => {
      const { step } = begun()
      step(text('One.'), calling('bash'))
      expect(moves(step().said)).toEqual([{ writing: null }])
      expect(moves(step().said)).toEqual([])
    })
  })

  it('says a plan’s turn as tokens a plan paid for, never as money', () => {
    const watcher = new Watcher({ now: () => 1, windowOf: () => 200 })
    watcher.step(idle([]))
    const step = watcher.step(idle([assistant('1', [{ type: 'text', text: 'ok' }])]))
    expect(step.said.find((one) => one.type === 'usage')).toEqual({
      type: 'usage',
      model: 'claude-code/claude-opus-5-5',
      input: 10,
      output: 5,
      cacheRead: 100,
      cacheWrite: 0,
      tokens: 115,
      usd: 0,
      plan: true,
      provider: 'claude-code',
    })
    expect(step.said.find((one) => one.type === 'context')).toEqual({
      type: 'context',
      tokens: 115,
      // 115 of 200 is 57.49999… in floating point, which rounds down.
      percent: 57,
    })
  })

  it('says what a key cost each answer, priced, never a total of its own', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const keyed = (id: string) => ({
      ...assistant(id, [{ type: 'text', text: 'ok' }]),
      model: [
        {
          role: 'assistant',
          provider: 'anthropic',
          model: 'claude-opus-5-5',
          content: [{ type: 'text', text: 'ok' }],
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { total: 0.25 },
          },
        },
      ],
    })
    const one = watcher.step(idle([keyed('1')]))
    const two = watcher.step(idle([keyed('1'), keyed('2')]))
    const usd = (step: typeof one) =>
      step.said.flatMap((said) => (said.type === 'usage' ? [said.usd] : []))
    expect(usd(one)).toEqual([0.25])
    expect(usd(two)).toEqual([0.25])
    expect(one.said.find((one) => one.type === 'usage')).toMatchObject({
      priced: 'estimate',
      plan: false,
      provider: 'anthropic',
    })
  })

  it('marks OpenRouter’s own response cost as exact, not a catalog estimate', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const step = watcher.step(
      idle([
        {
          id: '1',
          kind: 'pi.assistant',
          model: [
            {
              role: 'assistant',
              provider: 'openrouter',
              model: 'mistralai/mistral-5-flash',
              content: [{ type: 'text', text: 'ok' }],
              usage: {
                input: 100,
                output: 20,
                cacheRead: 1_000,
                cacheWrite: 0,
                totalTokens: 1_120,
                // The catalog components add up to 0.06; OpenRouter's own total wins.
                cost: {
                  input: 0.01,
                  output: 0.02,
                  cacheRead: 0.03,
                  cacheWrite: 0,
                  total: 0.001658445,
                  totalFromProvider: true,
                },
              },
            },
          ],
        },
      ]),
    )
    expect(step.said.find((one) => one.type === 'usage')).toMatchObject({
      tokens: 1_120,
      usd: 0.001658445,
      priced: 'exact',
      plan: false,
      provider: 'openrouter',
    })
  })

  it('says a tade_ask as a call that asks a person, so its task waits on them rather than works', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const step = watcher.step(
      idle([
        assistant('1', [
          {
            type: 'toolCall',
            id: 'q1',
            name: 'tade_ask',
            arguments: { question: 'Which  one?\nA or B', options: ['A', 'B'] },
          },
        ]),
      ]),
    )
    expect(step.said.find((one) => one.type === 'tool_call')).toMatchObject({
      callId: 'q1',
      tool: 'tade_ask',
      asks: 'Which one? A or B',
    })
  })

  it('says a question still waiting when it first looks, so a lane opened again draws it as asking', () => {
    const ask = (id: string, question: string) =>
      assistant(id, [{ type: 'toolCall', id: `q${id}`, name: 'tade_ask', arguments: { question } }])
    const watcher = new Watcher({ now: () => 1 })
    const first = watcher.step(
      idle([ask('1', 'Answered?'), result('2', 'q1', 'The answer: yes'), ask('3', 'Still open?')], {
        run: { taskId: 't', inputs: [], turns: 0 },
      }),
    )
    expect(first.said.filter((one) => one.type === 'tool_call')).toEqual([
      {
        type: 'tool_call',
        callId: 'q3',
        tool: 'tade_ask',
        input: { question: 'Still open?' },
        asks: 'Still open?',
      },
    ])
    expect(first.said.some((one) => one.type === 'message' || one.type === 'usage')).toBe(false)
  })

  it('says only what the partial answer added since it last looked', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const growing = (text: string) =>
      idle([], {
        run: { taskId: 't', inputs: [], turns: 0 },
        generation: { attempt: 1, message: { content: [{ type: 'text', text }] } },
      })
    expect(watcher.step(growing('Hel')).said).toEqual([
      { type: 'turn_started' },
      { type: 'message_delta', text: 'Hel' },
    ])
    expect(watcher.step(growing('Hello')).said).toEqual([{ type: 'message_delta', text: 'lo' }])
    expect(watcher.step(growing('Hello')).said).toEqual([])
  })

  it('says why a run ended without an answer, and when the sign-in is why', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([], { run: { taskId: 't', inputs: [], turns: 0 } }))
    const failed = watcher.step(
      idle([], {
        runFailure: {
          taskId: 't',
          inputs: [],
          reason: 'model_error',
          detail: 'Claude Code is installed but not logged in. Run `claude auth login`',
        },
      }),
    )
    expect(failed.said[0]).toMatchObject({ type: 'turn_done', status: 'error', signedOut: true })
    expect(failed.said[0]).toHaveProperty('reason')
  })

  it('says what a refused call answered as why its turn ended, word for word', () => {
    // As roam-search's every turn ended on ipax: its box's way out refused the call at its cap.
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([], { run: { taskId: 't', inputs: [], turns: 0 } }))
    const said =
      'Tade: this task has made 400 model calls, and 400 is where Tade stops one. Commit and push what you have, say where you got to and what is left, and stop.'
    const failed = watcher.step(
      idle([], { runFailure: { taskId: 't', inputs: [], reason: 'model_error', detail: said } }),
    )
    expect(failed.said[0]).toEqual({
      type: 'turn_done',
      status: 'error',
      reason: `model_error: ${said}`,
    })
  })

  it('says a stopped turn as aborted', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([], { run: { taskId: 't', inputs: [], turns: 0 } }))
    const stopped = watcher.step(
      idle([], { runFailure: { taskId: 't', inputs: [], reason: 'aborted' } }),
    )
    expect(stopped.said).toEqual([{ type: 'turn_done', status: 'aborted' }, { type: 'idle' }])
  })

  it('says a failed call as failed, and a compaction as one', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const step = watcher.step(
      idle([
        result('1', 'c9', 'boom', true),
        { id: '2', kind: 'pi.compaction', model: [{ role: 'user', content: 'summary' }] },
      ]),
    )
    expect(step.said).toEqual([
      { type: 'tool_result', callId: 'c9', ok: false, summary: 'boom' },
      { type: 'compacted' },
    ])
  })

  it('carries a plan reading out of the answer that brought it', () => {
    const watcher = new Watcher({ now: () => 5 })
    watcher.step(idle([]))
    const step = watcher.step(
      idle([
        assistant('1', [{ type: 'text', text: 'ok' }], {
          diagnostics: [
            {
              type: 'claude-code.rate-limit',
              details: { unifiedWindows: { five_hour: { utilization: 0.25, resetsAt: 9 } } },
            },
          ],
        }),
      ]),
    )
    expect(step.limits).toEqual({ at: 5, windows: [{ minutes: 300, used: 25, resetsAt: 9000 }] })
  })
})

describe('what it is doing now', () => {
  it('says a turn under way when it opens on one, so a lane come back mid-turn is not still', () => {
    const watcher = new Watcher({ now: () => 1 })
    const first = watcher.step(
      idle([user('1', 'go')], { run: { taskId: 't', inputs: [], turns: 2 } }),
    )
    expect(types(first.said)).toEqual(['turn_started'])
    expect(first.sent).toEqual([])
    expect(watcher.working).toBe(true)
  })

  it('reads its thinking, a running call’s newest line, a retry and a compaction off pi.live', () => {
    expect(doingOf({})).toBeNull()
    expect(
      doingOf({
        run: { taskId: 't', inputs: [], turns: 0 },
        generation: {
          attempt: 2,
          message: {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'First the test.' },
              { type: 'thinking', thinking: ' Then the fix.' },
            ],
          },
          retry: { from: 1, at: 9_000, error: 'overloaded' },
        },
        tools: [{ callId: 'c1', name: 'bash', status: 'running', output: 'one\ntwo\n\n' }],
        compactions: [{ taskId: 'k', trigger: 'threshold', blocking: true }],
      }),
    ).toEqual({
      thought: 'First the test. Then the fix.',
      retry: { at: 9_000, error: 'overloaded' },
      compacting: true,
      output: { c1: 'two' },
    })
  })

  it('hands every view what it is doing, beside what it said', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const run = { run: { taskId: 't', inputs: [], turns: 0 } }
    const step = watcher.step(
      idle([], {
        ...run,
        generation: { attempt: 1, message: { content: [{ type: 'thinking', thinking: 'hm' }] } },
      }),
    )
    expect(step.doing).toEqual({ thought: 'hm' })
  })

  it('adds up the session’s tokens across every model, as the store keeps them', () => {
    expect(sessionOf({})).toBeNull()
    expect(
      sessionOf({
        'pi.usage': {
          models: {
            'claude-code/claude-opus-5-5': { input: 10, cacheRead: 100, cacheWrite: 5, output: 7 },
            'openai-codex/gpt-6-astra': { input: 3, output: 2 },
          },
          tools: {},
        },
      }),
    ).toEqual({ input: 118, output: 9 })
  })

  it('keeps provider-priced, estimated and plan-paid session usage apart', () => {
    expect(
      sessionUsageOf({
        'pi.usage': {
          models: {
            'claude-code/claude-opus-5-5': {
              input: 10,
              output: 5,
              cacheRead: 100,
              cacheWrite: 0,
              totalTokens: 115,
              cost: { total: 9, totalFromProvider: false },
            },
            'openrouter/mistralai/mistral-5-flash': {
              input: 1,
              output: 2,
              cacheRead: 3,
              cacheWrite: 0,
              totalTokens: 6,
              cost: { total: 0.25, totalFromProvider: true },
            },
            'anthropic/claude-opus-5-5': {
              input: 4,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 5,
              cost: { total: 0.5, totalFromProvider: false },
            },
          },
        },
      }),
    ).toEqual({
      input: 15,
      output: 8,
      cacheRead: 103,
      cacheWrite: 0,
      tokens: 126,
      usd: 0.75,
      usdExact: 0.25,
      usdEstimated: 0.5,
      plan: { input: 10, output: 5, cacheRead: 100, cacheWrite: 0, tokens: 115 },
    })
  })
})

describe('what a call is, read back', () => {
  it('is the exact command, or the tool and its path', () => {
    expect(summaryOf('bash', { command: 'git push --force' })).toBe('git push --force')
    expect(summaryOf('write', { path: 'a.ts', content: 'x' })).toBe('write a.ts')
    expect(summaryOf('tade_done', { summary: 'ok' })).toBe('tade_done {"summary":"ok"}')
  })

  it('writes only through pi’s own write and edit', () => {
    expect(writesOf('write', { path: 'a.ts' })).toEqual(['a.ts'])
    expect(writesOf('edit', { path: 'b.ts' })).toEqual(['b.ts'])
    expect(writesOf('bash', { command: 'rm a.ts' })).toBeUndefined()
  })

  it('reads text out of a string or a list of parts', () => {
    expect(textOf('hi')).toBe('hi')
    expect(
      textOf([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }]),
    ).toBe('ab')
    expect(textOf(null)).toBe('')
  })

  it('says what a failed read said, not the wrapper Pi Durable puts round it for the model', () => {
    const said = '<harness>\n[error] /a/shot.png is an image (image/png) of 3384x222\n</harness>'
    expect(resultText([{ type: 'text', text: said }])).toBe(
      '[error] /a/shot.png is an image (image/png) of 3384x222',
    )
    const ok = 'line 1\n<harness>\n[info] 271 more lines in file.\n</harness>'
    expect(resultText([{ type: 'text', text: ok }])).toBe('line 1\n[info] 271 more lines in file.')
    // Words the tool printed itself are its own, wherever they stand.
    expect(resultText([{ type: 'text', text: 'see <harness> here' }])).toBe('see <harness> here')
  })

  it('draws a failed call with its result as said, never `<harness>` as its first line', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const failed = watcher.step(
      idle([result('9', 'c1', '<harness>\n[error] too large\n</harness>', true)]),
    )
    expect(failed.said).toContainEqual({
      type: 'tool_result',
      callId: 'c1',
      ok: false,
      summary: '[error] too large',
    })
  })
})

describe('a fault, as Pi Durable records it', () => {
  const diagnostics = (...list: unknown[]) => ({ diagnostics: list })

  it('is read off the structured codes, never off the words', () => {
    expect(
      faultOf(diagnostics({ severity: 'error', code: 'unsupported_image', message: 'x' })),
    ).toEqual({
      kind: 'image_unprepared',
      healed: false,
    })
    expect(
      faultOf(diagnostics({ severity: 'error', code: 'tool_unavailable', message: '' })),
    ).toEqual({
      kind: 'tool_unavailable',
      healed: false,
    })
    expect(
      faultOf(diagnostics({ severity: 'info', code: healedCode('tade_unreachable'), message: '' })),
    ).toEqual({
      kind: 'tade_unreachable',
      healed: true,
    })
    // The agent's own: a command that exited, a tool that threw, Tade's gate deciding.
    for (const code of ['exit_code', 'tool_error', 'blocked', 'aborted', 'interrupted'])
      expect(
        faultOf(diagnostics({ severity: 'error', code, message: 'no image processor' })),
      ).toBeNull()
    // Words that look like a fault, with no code, are not one.
    expect(
      faultOf(diagnostics({ severity: 'error', message: 'no image processor is configured' })),
    ).toBeNull()
    expect(faultOf(undefined)).toBeNull()
  })

  it('is said on the tool result, with the tool it was', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const entry = {
      ...result('r', 'c1', 'nope', true),
      data: diagnostics({ severity: 'error', code: 'unsupported_image', message: 'nope' }),
    }
    ;(entry.model[0] as Record<string, unknown>).toolName = 'read'
    expect(watcher.step(idle([entry])).said).toEqual([
      {
        type: 'tool_result',
        callId: 'c1',
        ok: false,
        summary: 'nope',
        fault: { kind: 'image_unprepared', healed: false, tool: 'read' },
      },
    ])
  })
})

describe('a content-policy refusal', () => {
  const refused = (extra: Record<string, unknown>) =>
    assistant('2', [], { stopReason: 'error', errorMessage: 'refused', ...extra })
  const refusalMessage = (extra: Record<string, unknown>) =>
    refused(extra).model[0] as Record<string, unknown>

  it('is read off the provider’s own stop reason, as Junior classifies it', () => {
    // getsentry/junior@f6836eb packages/junior/src/core/model/failure.ts:
    // `refusal` and `sensitive` are `content_policy`, and nothing else is.
    for (const rawStopReason of ['refusal', 'sensitive', 'content_filter', 'SAFETY']) {
      expect(contentPolicyRefusal(refusalMessage({ rawStopReason }))).toBe(true)
    }
    expect(
      contentPolicyRefusal(refusalMessage({ rawStopReason: 'incomplete.content_filter' })),
    ).toBe(true)
  })

  it('is read off the error’s words where the refusal came back as an error response', () => {
    for (const errorMessage of [
      'Provider finish_reason: content_filter',
      '{"error":{"type":"content_policy","message":"no"}}',
      'Content-Policy violation',
    ]) {
      expect(contentPolicyRefusal(refusalMessage({ errorMessage }))).toBe(true)
    }
  })

  it('is not any other failure: rate limits and outages never move an agent', () => {
    for (const extra of [
      { rawStopReason: 'end_turn', stopReason: 'stop' },
      { rawStopReason: 'max_tokens', stopReason: 'length' },
      { errorMessage: 'Provider returned an error: 429 rate limit exceeded' },
      { errorMessage: 'overloaded: 503 service unavailable' },
      { errorMessage: 'insufficient_quota: billing' },
      { errorMessage: 'The model refused to complete the request', rawStopReason: 'end_turn' },
    ]) {
      expect(contentPolicyRefusal(refusalMessage(extra))).toBe(false)
    }
    // Not an error at all is not a refusal, whatever the words.
    expect(
      contentPolicyRefusal(
        assistant('2', [], { stopReason: 'stop', errorMessage: 'content_filter' })
          .model[0] as Record<string, unknown>,
      ),
    ).toBe(false)
  })

  it('is said on the step as `refusal`, beside the problem every error says', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const step = watcher.step(
      idle([refused({ rawStopReason: 'refusal', errorMessage: 'The model refused' })]),
    )
    expect(step.refusal).toBe('The model refused')
    expect(types(step.said)).toContain('problem')
  })

  it('says no refusal for a rate limit, so nothing moves', () => {
    const watcher = new Watcher({ now: () => 1 })
    watcher.step(idle([]))
    const step = watcher.step(
      idle([refused({ errorMessage: '429 rate limit exceeded', rawStopReason: 'rate_limit' })]),
    )
    expect(step.refusal).toBeNull()
  })
})
