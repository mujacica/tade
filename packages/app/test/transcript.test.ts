import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui'
import type { HistoryItem } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { PLAIN } from '../src/skin.ts'
import {
  askingEarlier,
  deviceSaid,
  deviceTurn,
  emptyTranscript,
  fromThinker,
  fromTurn,
  interrupted,
  lastWords,
  problem,
  READ_FROM_END,
  REPEAT_MS,
  resultPreview,
  SAME_TROUBLE_MS,
  said,
  suggest,
  TRANSCRIPT_MAX,
  type Transcript,
  tadeDid,
  tadeTrouble,
  thinking,
  toolDetail,
  toolMore,
  toolOpened,
  withEarlier,
  youSaid,
} from '../src/transcript.ts'
import { transcriptLines } from '../src/transcript-view.ts'

// The conversation with the orchestrator, watched as it happens. It used to
// show nothing until an answer was complete: not what you had said, not what
// it was doing, and not that it had failed or why.

const pointer = { hover: null, pressed: null }
const text = (transcript: Transcript, width = 60, now = 0) =>
  transcriptLines(transcript, width, PLAIN, pointer, now).map((line) => line.text.trimEnd())

describe('the conversation', () => {
  it('shows what you said at once, before anything answers', () => {
    const said = youSaid(emptyTranscript(), 'where are we with refunds?', 0)
    expect(text(said)).toEqual(['❯ where are we with refunds?'])
  })

  it('says it is thinking until something comes back', () => {
    const asked = thinking(youSaid(emptyTranscript(), 'status', 0), 0)
    expect(text(asked, 60, 3_000).at(-1)).toMatch(/thinking · 3s$/)
    const answered = fromThinker(asked, { type: 'idle' }, 3_000)
    expect(text(answered).join('\n')).not.toContain('thinking')
  })

  it('writes an answer out as it streams, then settles on the whole block', () => {
    let current = thinking(youSaid(emptyTranscript(), 'status', 0), 0)
    current = fromThinker(current, { type: 'delta', text: 'Two agents' }, 1)
    current = fromThinker(current, { type: 'delta', text: ' are working' }, 2)
    expect(text(current).at(-1)).toBe('◆ Two agents are working▍')
    current = fromThinker(current, { type: 'message', text: 'Two agents are working.' }, 3)
    // Still its turn: it may reach for a tool next.
    expect(text(current).at(-1)).toMatch(/thinking$/)
    current = fromThinker(current, { type: 'idle' }, 4)
    expect(text(current).at(-1)).toBe('◆ Two agents are working.')
  })

  it('shows each tool as it runs, and the whole reason when one fails', () => {
    let current = youSaid(emptyTranscript(), 'run the tests in the tests terminal', 0)
    current = fromThinker(
      current,
      { type: 'tool', id: 't1', tool: 'tade_terminal_run', input: { command: 'pnpm test' } },
      1,
    )
    expect(text(current).at(-1)).toMatch(/^ {2}\S terminal run · "pnpm test"$/)
    current = fromThinker(
      current,
      {
        type: 'tool_done',
        id: 't1',
        ok: false,
        text: 'which terminal? tests, server — say its name, or its number, so I type into the right one',
      },
      2,
    )
    const lines = text(current, 50)
    expect(lines).toContain('  ✗ terminal run · "pnpm test"')
    // Wrapped, not cut: the end of the reason is usually the part that matters.
    expect(lines.join(' ')).toContain('so I type into the right one')
  })

  it('says the orchestrator stopped, and why, instead of going quiet', () => {
    let current = thinking(youSaid(emptyTranscript(), 'status', 0), 0)
    current = fromThinker(current, { type: 'tool', id: 't1', tool: 'tade_status', input: {} }, 1)
    current = fromThinker(current, { type: 'failed', reason: 'Model "x" not found' }, 2)
    current = fromThinker(current, { type: 'exited', code: 1 }, 2)
    expect(current.thinking).toBeNull()
    const lines = text(current).join('\n')
    expect(lines).toContain('✗ The orchestrator stopped: Model "x" not found')
    expect(lines).toContain('✗ status')
  })

  it('says why the model would not answer, once, while the orchestrator keeps going', () => {
    let current = thinking(youSaid(emptyTranscript(), 'change your model to opus 5', 0), 0)
    const refused = {
      type: 'error',
      reason: 'Mid-conversation reasoning effort is not supported (400)',
    } as const
    current = fromThinker(current, refused, 1)
    current = fromThinker(current, refused, 2)
    const lines = text(current, 120).join('\n')
    expect(lines).toContain(
      '✗ The orchestrator could not answer: Mid-conversation reasoning effort is not supported (400)',
    )
    expect(lines.split('could not answer').length).toBe(2)
    expect(current.thinking).not.toBeNull()
    expect(fromThinker(current, { type: 'idle' }, 3).thinking).toBeNull()
  })

  it('says in its own words that it is running without its tools, and keeps thinking', () => {
    // Not "could not answer": the turn goes on, without what it would have
    // answered with — which is the thing to be told.
    let current = thinking(youSaid(emptyTranscript(), 'what is running?', 0), 0)
    current = fromThinker(
      current,
      { type: 'problem', text: "Tade's own tools did not connect. Tade is starting it again." },
      1,
    )
    const lines = text(current, 120).join('\n')
    expect(lines).toContain("✗ Tade's own tools did not connect. Tade is starting it again.")
    expect(lines).not.toContain('could not answer')
    expect(current.thinking).not.toBeNull()
  })

  it("routes Tade's own commands visibly, and does not repeat the orchestrator's answer", () => {
    const grammar = fromTurn(youSaid(emptyTranscript(), 'park the stripe one', 0), {
      utterance: 'park the stripe one',
      intent: 'park',
      task: 'checkout/stripe-v15',
      why: 'you mentioned it last',
      reply: 'Parked stripe-v15.',
      at: 1,
    })
    expect(text(grammar)).toEqual([
      '❯ park the stripe one',
      '  → park · checkout/stripe-v15 · "you mentioned it last"',
      '● Parked stripe-v15.',
    ])

    let free = youSaid(emptyTranscript(), 'why is refunds slow?', 0)
    free = fromThinker(free, { type: 'message', text: 'It is waiting on CI.' }, 1)
    free = fromTurn(free, {
      utterance: 'why is refunds slow?',
      intent: 'free',
      reply: 'It is waiting on CI.',
      at: 2,
    })
    expect(text(free).filter((line) => line.includes('waiting on CI'))).toHaveLength(1)

    // Nothing from the orchestrator at all: the reply is the only explanation.
    const unanswered = fromTurn(youSaid(emptyTranscript(), 'hello', 0), {
      utterance: 'hello',
      intent: 'free',
      reply: 'The orchestrator is still starting.',
      at: 1,
    })
    expect(text(unanswered).at(-1)).toBe('● The orchestrator is still starting.')
  })

  it('shows a brief once, however it was asked for', () => {
    let current = youSaid(emptyTranscript(), 'brief me', 0)
    current = suggest(
      said(current, 'Morning. Nothing running.', 1),
      'Sentry has 1 new issue',
      'look',
      1,
    )
    current = fromTurn(current, {
      utterance: 'brief me',
      intent: 'brief',
      reply: 'Morning. Nothing running.',
      at: 2,
    })
    expect(text(current).filter((line) => line.includes('Morning.'))).toHaveLength(1)
  })

  it('shows what Tade itself did, once, and how to read it all before anything is said', () => {
    expect(text(emptyTranscript())[0]).toContain('❯ what you say')
    let current = tadeDid(emptyTranscript(), 'opened tade/agent-1 where it left off', 0)
    current = tadeDid(current, 'opened tade/agent-1 where it left off', 1)
    expect(text(current)).toEqual(['● opened tade/agent-1 where it left off'])
  })

  it('says the same line again once it has gone unsaid for a while', () => {
    // The second press on something that failed the same way, a while later:
    // an answer, where it used to be nothing at all.
    const once = tadeDid(emptyTranscript(), 'tmux is not installed', 0)
    const again = tadeDid(once, 'tmux is not installed', REPEAT_MS)
    expect(again.entries.filter((entry) => entry.kind === 'tade')).toHaveLength(2)
    // And another line in between is no reason to say it sooner.
    const between = tadeDid(said(once, 'Morning.', 1_000), 'tmux is not installed', 2_000)
    expect(between.entries.filter((entry) => entry.kind === 'tade')).toHaveLength(1)
  })

  it('keeps a warning that goes on to one line, for as long as it goes on', () => {
    // Every status beat, two seconds apart, for a minute: soon is counted from
    // the last time it was said, kept or not, so it never gets old enough.
    let current = emptyTranscript()
    for (let at = 0; at <= 60_000; at += 2_000) current = tadeDid(current, 'status cannot say', at)
    expect(current.entries).toHaveLength(1)
    // Dropped is dropped: the line on screen is the one that was there.
    expect(current.entries[0]?.at).toBe(0)
  })

  it('remembers only the lines saying again would still drop', () => {
    let current = emptyTranscript()
    for (let i = 0; i < 50; i++) current = tadeDid(current, `line ${i}`, i * 1_000)
    expect(Object.keys(current.heard).length).toBeLessThanOrEqual(REPEAT_MS / 1_000)
    expect(current.heard['line 49']).toBe(49_000)
  })

  it('offers a suggestion as something to click', () => {
    const offered = suggest(emptyTranscript(), 'Sentry has 3 new issues in tade', 'look at them', 0)
    const [line] = transcriptLines(offered, 60, PLAIN, pointer, 0)
    expect(line?.text).toContain('[ ask ]')
    expect(line?.hits.some((hit) => hit.target.kind === 'action')).toBe(true)
  })

  it('makes links in answers and problems clickable', () => {
    const said = problem(emptyTranscript(), 'see https://sentry.io/issues/1/', 0)
    const [line] = transcriptLines(said, 60, PLAIN, pointer, 0)
    expect(line?.hits).toContainEqual(
      expect.objectContaining({ target: { kind: 'link', url: 'https://sentry.io/issues/1/' } }),
    )
  })

  it('says trouble that goes on once, and counts it', () => {
    for (const say of [tadeTrouble, problem]) {
      let current = emptyTranscript()
      for (let minute = 0; minute < 20; minute++)
        current = say(
          tadeDid(current, `minute ${minute}`, minute * 60_000),
          'it broke',
          minute * 60_000,
        )
      const broke = text(current).filter((line) => line.includes('it broke'))
      expect(broke).toEqual([expect.stringContaining('it broke (20 times)')])
      // Where it is seen: at the end, as of the last time.
      expect(current.entries.at(-1)).toMatchObject({ text: 'it broke', at: 19 * 60_000 })
    }
  })

  it('says trouble anew once you have spoken since, or long after it stopped', () => {
    const once = tadeTrouble(emptyTranscript(), 'it broke', 0)
    const spoken = tadeTrouble(youSaid(once, 'again', 50_000), 'it broke', 60_000)
    expect(text(spoken).filter((line) => line.includes('it broke'))).toHaveLength(2)
    const later = tadeTrouble(once, 'it broke', SAME_TROUBLE_MS)
    expect(text(later).filter((line) => line.includes('it broke'))).toHaveLength(2)
  })

  it('keeps every line its width, and a bounded history', () => {
    let current = emptyTranscript()
    for (let i = 0; i < TRANSCRIPT_MAX + 10; i++)
      current = youSaid(current, `said ${i} `.repeat(9), 0)
    expect(current.entries).toHaveLength(TRANSCRIPT_MAX)
    for (const line of transcriptLines(current, 23, PLAIN, pointer, 0)) {
      expect(visibleWidth(line.text)).toBe(23)
      expect(stripTerminalSequences(line.text)).not.toContain('\n')
    }
  })
})

describe('a turn that said nothing', () => {
  /** A turn that calls a tool, gets its answer, and then just ends. */
  function quietTurn(tool = 'tade_status'): Transcript {
    let current = thinking(youSaid(emptyTranscript(), 'where are we', 0), 0)
    current = fromThinker(current, { type: 'tool', id: '1', tool, input: {} }, 1)
    current = fromThinker(current, { type: 'tool_done', id: '1', ok: true, text: '' }, 2)
    return current
  }

  it('cannot end with nothing said after a tool call', () => {
    // The worst failure the conversation has: a tool that worked is the most
    // convincing possible picture of a model still thinking, so until this
    // was said the person waited on a spinner that had already stopped and
    // then asked again for something that had already happened.
    let current = quietTurn()
    current = fromThinker(current, { type: 'quiet', tool: 'tade_status' }, 3)
    current = fromThinker(current, { type: 'idle' }, 3)
    // Read wide, so the one sentence is one line to assert on.
    const lines = text(current, 200).join('\n')
    expect(lines).toContain('ran status and ended the turn without saying anything')
    // The half the person cannot get from a spinner.
    expect(lines).toContain('is not still thinking')
    expect(current.thinking).toBeNull()
    // And the answer is a click away rather than a question to retype.
    const asking = transcriptLines(current, 80, PLAIN, pointer, 0).find((line) =>
      line.hits.some((hit) => hit.target.kind === 'action'),
    )
    expect(asking?.hits[0]?.target).toMatchObject({
      name: expect.stringContaining('what did it answer'),
    })
  })

  it('is not reported when the turn said something after its last tool call', () => {
    // A "done" after every tool call is a sentence nobody can trust, which is
    // worse than the silence it replaces.
    let current = quietTurn()
    current = fromThinker(current, { type: 'message', text: 'Nothing is running.' }, 3)
    current = fromThinker(current, { type: 'idle' }, 3)
    expect(text(current, 200).join('\n')).not.toContain('without saying anything')
  })

  it('is still reported when the words came before the tool call', () => {
    // "Let me look at that" and then three tool calls and nothing is the same
    // failure as silence from the start: what was said does not answer what
    // the tools found, and the person watching cannot tell the two apart.
    let current = thinking(youSaid(emptyTranscript(), 'plan the refunds work', 0), 0)
    current = fromThinker(current, { type: 'message', text: 'Let me plan that.' }, 1)
    current = fromThinker(current, { type: 'tool', id: '1', tool: 'tade_plan', input: {} }, 2)
    current = fromThinker(current, { type: 'quiet', tool: 'tade_plan' }, 3)
    expect(text(current, 200).join('\n')).toContain(
      'ran plan and ended the turn without saying anything',
    )
  })

  it('keeps thinking where waiting for the answer gave up and the turn goes on', () => {
    // The 20 Dec cut-offs: two minutes in, the wait for an answer gave up while the turn was
    // still generating ten calls with no words, and settling it took the spinner away.
    let current = thinking(youSaid(emptyTranscript(), 'judge the remaining tasks', 0), 0)
    current = fromThinker(current, { type: 'tool', id: '1', tool: 'tade_logs', input: {} }, 1)
    current = fromThinker(current, { type: 'tool_done', id: '1', ok: true, text: '[]' }, 2)
    const gaveUp = {
      utterance: 'judge the remaining tasks',
      intent: 'free' as const,
      reply: 'Still thinking about that one.',
      at: 120_000,
    }
    const still = fromTurn(current, gaveUp, true)
    expect(still.thinking).toBe(0)
    expect(text(still, 200).join('\n')).not.toContain('Still thinking about that one.')
    // Not busy any more, it settles as it always did.
    expect(fromTurn(current, gaveUp).thinking).toBeNull()
  })

  it('is reported even where a tool call is the only thing on screen', () => {
    // What used to happen here: `fromTurn` counted a tool line as an answer,
    // so a turn whose whole visible output was one tool call reached the end
    // of the exchange looking answered and nothing was ever said about it.
    const settled = fromTurn(quietTurn(), {
      utterance: 'where are we',
      intent: 'free',
      reply: '',
      task: null,
      why: null,
      at: 3,
    })
    expect(text(settled, 200).join('\n')).toContain('without saying anything')
    expect(settled.thinking).toBeNull()
  })
})

describe('a message the orchestrator writes', () => {
  const said = (current: Transcript) =>
    current.entries.flatMap((entry) => (entry.kind === 'said' ? [entry.text] : []))
  const asked = () => thinking(youSaid(emptyTranscript(), 'why?', 0), 0)

  it('is one line, though somebody or Tade says something while it is being written', () => {
    const between: ((current: Transcript) => Transcript)[] = [
      (current) => tadeDid(current, 'refunds is done', 2),
      (current) => youSaid(current, 'and the other one?', 2),
      (current) => deviceSaid(current, 'and the other one?', 2, '00aa'),
      (current) => fromThinker(current, { type: 'problem', text: 'a server is down' }, 2),
    ]
    for (const say of between) {
      let current = fromThinker(asked(), { type: 'delta', text: 'The cause ' }, 1)
      current = say(current)
      current = fromThinker(current, { type: 'delta', text: 'is clear.' }, 3)
      expect(said(current)).toEqual(['The cause is clear.'])
      current = fromThinker(current, { type: 'message', text: 'The cause is clear.' }, 4)
      expect(said(current)).toEqual(['The cause is clear.'])
      expect(current.entries.some((entry) => entry.kind === 'said' && entry.streaming)).toBe(false)
    }
  })

  // The harness says what was written of it, whole, after the stop.
  it('is one line when you stop it half-way', () => {
    let current = fromThinker(asked(), { type: 'delta', text: 'The cause ' }, 1)
    current = tadeDid(interrupted(current), 'stopped the orchestrator', 2)
    current = fromThinker(current, { type: 'message', text: 'The cause ' }, 3)
    current = fromThinker(current, { type: 'idle' }, 4)
    expect(said(current)).toEqual(['The cause '])
    expect(current.entries.some((entry) => entry.kind === 'said' && entry.streaming)).toBe(false)
  })

  it('is not left arriving when its turn ends with something said under it', () => {
    let current = fromThinker(asked(), { type: 'delta', text: 'The cause ' }, 1)
    current = fromThinker(tadeDid(current, 'refunds is done', 2), { type: 'idle' }, 3)
    expect(current.entries.some((entry) => entry.kind === 'said' && entry.streaming)).toBe(false)
  })

  it('is said again where the same words were said again on purpose', () => {
    let current = asked()
    for (const id of ['1', '2']) {
      current = fromThinker(current, { type: 'delta', text: 'Checking.' }, 1)
      current = fromThinker(current, { type: 'message', text: 'Checking.' }, 1)
      current = fromThinker(current, { type: 'tool', id, tool: 'tade_status', input: {} }, 1)
    }
    expect(said(current)).toEqual(['Checking.', 'Checking.'])
  })
})

describe('a turn you stopped', () => {
  it('keeps everything it said, and stops saying it is thinking', () => {
    let current = thinking(youSaid(emptyTranscript(), 'run the webhook tests', 0), 0)
    current = fromThinker(current, { type: 'delta', text: 'looking at the retries' }, 1)
    const stopped = interrupted(current)
    expect(stopped.thinking).toBeNull()
    expect(text(stopped, 60, 9_000).join('\n')).toContain('looking at the retries')
    expect(text(stopped, 60, 9_000).join('\n')).not.toContain('thinking')
  })

  it('never leaves a tool claiming to still be running', () => {
    let current = thinking(youSaid(emptyTranscript(), 'run the webhook tests', 0), 0)
    current = fromThinker(
      current,
      { type: 'tool', id: '1', tool: 'tade_terminal_run', input: {} },
      1,
    )
    const stopped = interrupted(current)
    expect(stopped.entries.at(-1)).toMatchObject({
      kind: 'tool',
      state: 'failed',
      result: 'you stopped it before it answered',
    })
  })

  // The one line that would be a lie: it did not go quiet, you stopped it.
  it('is not reported as the orchestrator finishing without saying anything', () => {
    const stopped = interrupted(thinking(youSaid(emptyTranscript(), 'status', 0), 0))
    const settled = fromTurn(stopped, {
      utterance: 'status',
      intent: 'free',
      at: 2,
      reply: '',
      task: null,
      why: null,
    })
    expect(text(settled).join('\n')).not.toContain('without saying anything')
    // And the next thing you say clears it, so a real silence is still reported.
    const again = thinking(youSaid(settled, 'and now?', 3), 3)
    expect(again.stopped).toBe(false)
    const quiet = fromTurn(again, {
      utterance: 'and now?',
      intent: 'free',
      at: 4,
      reply: '',
      task: null,
      why: null,
    })
    expect(text(quiet).join('\n')).toContain('without saying anything')
  })

  it('says escape stops it, where the harness says it can be stopped', () => {
    const asked = thinking(youSaid(emptyTranscript(), 'status', 0), 0)
    const stoppable = transcriptLines(asked, 60, PLAIN, pointer, 3_000, [], true)
    expect(stoppable.at(-1)?.text).toContain('esc stops it')
    expect(text(asked, 60, 3_000).at(-1)).not.toContain('esc stops it')
  })
})

describe('what a tool was used on', () => {
  it('is the few arguments that name it', () => {
    expect(toolDetail({ project: 'tade', command: 'pnpm test', lines: 50 })).toBe(
      'tade · "pnpm test" · lines 50',
    )
    expect(toolDetail({ text: 'x'.repeat(80) })).toMatch(/…$/)
    expect(toolDetail(null)).toBe('')
  })
})

describe('what was said before the window opened', () => {
  const page: HistoryItem[] = [
    {
      kind: 'sent',
      text: 'Since you last heard from Tade:\n- 13:51 shop/refunds finished\n\nYou are looking at shop.\n\nWhat they said:\nwhat is running?',
      images: [],
      at: 1,
    },
    {
      kind: 'tool',
      id: 't1',
      tool: 'tade_status',
      input: { project: 'shop' },
      ok: true,
      result: '',
      at: 2,
    },
    { kind: 'reply', text: 'Two agents.', at: 3 },
    { kind: 'sent', text: 'A watch found something new.\nTell the person.', images: [], at: 4 },
    {
      kind: 'tool',
      id: 't2',
      tool: 'Bash',
      input: { command: 'git log' },
      ok: false,
      result: 'fatal',
      at: 5,
    },
    { kind: 'sent', text: 'check the build', images: ['/tmp/shot.png'], at: 6 },
    { kind: 'tool', id: 't3', tool: 'Read', input: {}, ok: null, result: null, at: 7 },
  ]
  const theirs = (words: string) => words === 'check the build'

  it("is drawn as it was shown: their words as theirs, Tade's as Tade's, and the tools with how they went", () => {
    const now = youSaid(emptyTranscript(), 'and now?', 10)
    const back = withEarlier(now, page, '4096', theirs)
    expect(back.entries.map((entry) => entry.kind)).toEqual([
      'tade',
      'you',
      'tool',
      'said',
      'tade',
      'tool',
      'you',
      'tool',
      // What was already on screen stays below what was said before it.
      'you',
    ])
    expect(back.entries[0]).toMatchObject({ text: 'told the orchestrator: shop/refunds finished' })
    expect(back.entries[1]).toMatchObject({ text: 'what is running?', from: 'you' })
    expect(back.entries[2]).toMatchObject({ state: 'ok', detail: 'shop' })
    expect(back.entries[3]).toMatchObject({
      by: 'orchestrator',
      streaming: false,
      text: 'Two agents.',
    })
    // Under no heading and never said by the person: Tade's, one line of it.
    expect(back.entries[4]).toMatchObject({
      text: 'told the orchestrator: A watch found something new.',
    })
    expect(back.entries[5]).toMatchObject({ state: 'failed', result: 'fatal' })
    expect(back.entries[6]).toMatchObject({ text: 'check the build', images: ['/tmp/shot.png'] })
    expect(back.entries[7]).toMatchObject({
      state: 'failed',
      result: 'no answer to it was recorded',
    })
    expect(back.earlier).toEqual({ cursor: '4096', asking: false })
    expect(back.thinking).toBeNull()
  })

  it('draws a call whose record does not say how it went as neither ok nor failed', () => {
    const asked: HistoryItem[] = [
      { kind: 'tool', id: 't9', tool: 'shell', input: {}, ok: null, result: 'Makefile', at: 1 },
    ]
    const back = withEarlier(emptyTranscript(), asked, null, theirs)
    expect(back.entries[0]).toMatchObject({ state: 'unknown', result: 'Makefile' })
    const held: HistoryItem[] = [
      {
        kind: 'tool',
        id: 't8',
        tool: 'shell',
        input: {},
        ok: false,
        result: 'FAIL',
        cut: true,
        at: 1,
      },
    ]
    // The start of a longer answer is marked where it stops, not drawn as the whole.
    expect(withEarlier(emptyTranscript(), held, null, theirs).entries[0]).toMatchObject({
      result: 'FAIL\n…',
    })
    const drawn = transcriptLines(back, 60, PLAIN, pointer, 0).map((line) => line.text)
    expect(drawn.some((line) => line.includes('✓') || line.includes('✗'))).toBe(false)
    expect(drawn.some((line) => line.includes('Makefile'))).toBe(true)
  })

  it('says there is more above, and that it is being read', () => {
    const back = withEarlier(emptyTranscript(), page.slice(0, 3), '4096', theirs)
    expect(text(back)[0]).toContain('said before this')
    expect(transcriptLines(back, 60, PLAIN, pointer, 0)[0]?.hits).toContainEqual(
      expect.objectContaining({ target: { kind: 'action', name: 'transcript-earlier' } }),
    )
    expect(text(askingEarlier(back))[0]).toContain('reading what was said before')
    expect(text(withEarlier(emptyTranscript(), page.slice(0, 3), null, theirs))[0]).not.toContain(
      'said before',
    )
  })

  it('keeps what was scrolled back for, and offers what falls off the top again, read from the record’s end', () => {
    const many = Array.from(
      { length: TRANSCRIPT_MAX + 20 },
      (_, n): HistoryItem => ({
        kind: 'reply',
        text: `r${n}`,
        at: n,
      }),
    )
    const back = withEarlier(emptyTranscript(), many, '9', theirs)
    expect(back.entries).toHaveLength(TRANSCRIPT_MAX + 20)
    const next = said(back, 'new', 999)
    expect(next.entries).toHaveLength(TRANSCRIPT_MAX + 20)
    expect(next.entries.at(-1)).toMatchObject({ text: 'new' })
    // No cursor the record gave joins up with what is shown any more, so the
    // next look back reads from its end, past what is still here.
    expect(next.earlier).toEqual({ cursor: READ_FROM_END, asking: false })
    expect(said(emptyTranscript(), 'x', 1).earlier).toBeNull()
  })
})

describe('what the orchestrator last said, as far as a yes is concerned', () => {
  const reply = (transcript: Transcript, text: string, at: number) =>
    fromThinker(transcript, { type: 'message', text }, at)
  const asked = () => reply(youSaid(emptyTranscript(), 'plan it', 1), 'Shall I queue both?', 5)

  it('is nothing when it has said nothing, whatever Tade said', () => {
    expect(lastWords(said(emptyTranscript(), 'Are you there?', 1), 9)).toBeNull()
  })

  it('is when, and whether it asked; the line being answered is not yet an answer', () => {
    expect(lastWords(asked(), 9)).toEqual({ at: 5, asked: true })
    expect(lastWords(youSaid(asked(), 'yes', 6), 9)).toEqual({ at: 5, asked: true })
    expect(lastWords(reply(emptyTranscript(), 'Both are queued.', 5), 9)).toEqual({
      at: 5,
      asked: false,
    })
  })

  it('is still asked when it said something else after, and not once answered', () => {
    expect(lastWords(reply(asked(), 'The build is green.', 7), 9)).toEqual({ at: 7, asked: true })
    const answered = youSaid(youSaid(asked(), 'yes, both', 6), 'yes', 8)
    expect(lastWords(answered, 9)).toEqual({ at: 5, asked: false })
    expect(lastWords(reply(youSaid(asked(), 'yes', 6), 'Done.', 7), 9)).toEqual({
      at: 7,
      asked: false,
    })
  })

  it('is not answered by a line Tade took itself, nor by one it held back', () => {
    for (const intent of ['status', 'either'] as const) {
      const took = fromTurn(youSaid(asked(), 'yes', 6), {
        utterance: 'yes',
        intent,
        reply: 'nothing was done',
        at: 6,
      })
      expect(lastWords(youSaid(took, 'yes', 8), 9)).toEqual({ at: 5, asked: true })
    }
    const phone = deviceTurn(deviceSaid(asked(), 'yes', 6, 'p'), 'yes', 6, 'p')
    const held = fromTurn(phone, { utterance: 'yes', intent: 'either', reply: 'no', at: 6 })
    expect(lastWords(youSaid(held, 'yes', 8), 9)?.asked).toBe(true)
  })

  it('is now while words are still arriving', () => {
    const arriving = fromThinker(emptyTranscript(), { type: 'delta', text: 'I will' }, 2)
    expect(lastWords(arriving, 9)).toEqual({ at: 9, asked: false })
  })

  it('reads a question mark that ends a word, and not one inside code', () => {
    const is = (text: string) => lastWords(reply(emptyTranscript(), text, 1), 2)?.asked
    expect(is('Shall I? I would start now.')).toBe(true)
    expect(is('**Queue both?**')).toBe(true)
    expect(is('It reads `a?.b` at /x?y=1.')).toBe(false)
  })
})

// A tool's result under its call, one line. Pretty-printed JSON's first line
// is a lone `[` or `{` (2026-12-18), so JSON is summarised instead.
describe("a tool result's preview", () => {
  const pretty = (value: unknown) => JSON.stringify(value, null, 2)
  const run = (task: string) => ({
    id: `${task}/agent`,
    task,
    kind: 'agent',
    spec: { id: `${task}/agent`, cwd: '/x', command: 'pi', args: [] },
    pid: 4242,
    startedAt: 0,
    title: task,
    alive: true,
    exitCode: null,
    lastOutputAt: null,
    harness: 'durable',
    account: 'work',
  })

  it('counts a run list and names its first run', () => {
    const runs = [
      {
        run: 'r1',
        task: 'tade/tests-flaky',
        sessionId: 's1',
        startedAt: 0,
        lane: 'l1',
        harness: 'durable',
      },
      { run: 'r2', task: 'tade/other', sessionId: null, startedAt: 0, lane: null },
    ]
    expect(resultPreview(pretty(runs), 'tade_run_list')).toBe('2 runs · tade/tests-flaky')
    expect(resultPreview('[]', 'tade_run_list')).toBe('0 runs')
  })

  it('names the task a task create made', () => {
    const made = {
      id: 'tade/schedules-in-closed-projects-pause',
      project: 'tade',
      branch: 'main',
      worktree: '/Users/me/tade',
      base: 'abc123',
      baseRef: 'main',
      workspace: 'checkout',
    }
    expect(resultPreview(pretty(made), 'tade_task_create')).toBe(
      'tade/schedules-in-closed-projects-pause',
    )
  })

  it('names the agent a run start started, with its harness and account', () => {
    const started = run('tade/schedules-in-closed-projects-pause')
    expect(resultPreview(pretty(started), 'tade_run_start')).toBe(
      'tade/schedules-in-closed-projects-pause/agent · durable · work',
    )
  })

  it('never shows a lone bracket, and cuts what is long', () => {
    for (const shape of [{ a: 1 }, [{ b: { c: 2 } }], [[1]], { x: 'y'.repeat(300) }]) {
      const line = resultPreview(pretty(shape), 'tade_whatever')
      expect(line).not.toMatch(/^[[{]$/)
      expect(line.length).toBeLessThanOrEqual(100)
    }
    expect(resultPreview(pretty({ a: 1 }), 'tade_whatever')).toBe('{"a":1}')
    expect(resultPreview(pretty({ x: 'y'.repeat(300) }), 'tade_whatever')).toMatch(/…$/)
    expect(resultPreview('{\n  "cut": ', 'tade_whatever')).toBe('{ "cut":')
  })

  it('keeps prose to its first line', () => {
    expect(resultPreview('\nOrchestrator — The one you talk to.\nmore', 'tade_settings')).toBe(
      'Orchestrator — The one you talk to.',
    )
  })

  it('is what the transcript draws under the call', () => {
    let t = emptyTranscript()
    t = {
      ...t,
      entries: [
        {
          kind: 'tool',
          tool: 'tade_run_list',
          state: 'ok',
          result: pretty([run('tade/a')]),
        } as never,
      ],
    }
    expect(text(t)).toEqual(['  ✓ run list', '    1 run · tade/a/agent'])
  })
})

// A server's tools read alike, whichever server: these names are made up.
describe('a tool lent by an MCP server', () => {
  const called = (tool: string, named?: string) =>
    fromThinker(
      emptyTranscript(),
      {
        type: 'tool',
        id: 'c1',
        tool,
        input: { sql: 'SELECT region, n FROM widgets' },
        ...(named ? { named } : {}),
      },
      0,
    )
  const answered = (t: Transcript, ok: boolean, result: string) =>
    fromThinker(
      fromThinker(t, { type: 'tool_done', id: 'c1', ok, text: result }, 1),
      { type: 'idle' },
      2,
    )

  it('is named by its server and its name in words, or what its lender calls it', () => {
    expect(text(called('mcp_tracker_rows_query'))[0]).toBe(
      '  ⠋ tracker · rows query · "SELECT region, n FROM widgets"',
    )
    expect(text(called('mcp_tracker_rows_query', 'tracker · Run a query'))[0]).toMatch(
      /^ {2}. tracker · Run a query · /,
    )
  })

  it('previews a table as its rows and columns, and opens to it laid out', () => {
    const table = JSON.stringify({
      columns: ['region', 'n'],
      rows: [
        ['north', 18],
        ['south', 2530],
      ],
    })
    const t = answered(called('mcp_tracker_rows_query'), true, table)
    const closed = text(t, 70)
    expect(closed[1]).toMatch(/^ {4}2 rows · region, n +\[ more \]$/)
    const opened = text(toolOpened(t, 'c1'), 70)
    expect(opened.slice(2)).toEqual(['      region  n', '      north   18', '      south   2530'])
    expect(opened[1]).toMatch(/\[ less \]$/)
    expect(text(toolOpened(toolOpened(t, 'c1'), 'c1'), 70)).toEqual(closed)
  })

  it('counts a list of flat records as a table too', () => {
    expect(resultPreview('[{"id":1,"name":"a"},{"id":2,"name":"b"}]', 'mcp_tracker_list')).toBe(
      '2 rows · id, name',
    )
  })

  it('says an error as the one sentence in its envelope, and keeps the whole to open', () => {
    const whole =
      'POST /rows answered 400 failed: the store answered 400: {"success":false,"errors":[{"code":7,"message":"no column called kind"}]}'
    const t = answered(called('mcp_tracker_rows_query'), false, whole)
    const closed = text(t, 70)
    expect(closed.slice(1)).toEqual([
      expect.stringMatching(/^ {4}no column called kind +\[ more \]$/),
    ])
    const opened = text(toolOpened(t, 'c1'), 70).slice(2).join(' ')
    expect(opened.replace(/\s+/g, ' ')).toContain('"message":"no column called kind"')
  })

  it('says an error with nothing more in it as itself, with nothing to open', () => {
    const t = answered(called('mcp_tracker_rows_query'), false, 'that function is not accepted')
    expect(text(t, 70).slice(1)).toEqual(['    that function is not accepted'])
    expect(
      toolMore({ tool: 'mcp_tracker_x', state: 'failed', result: 'that function is not accepted' }),
    ).toEqual([])
  })
})

describe('a call being written', () => {
  const answering = (words: string) =>
    fromThinker(
      thinking(youSaid(emptyTranscript(), 'status', 0), 0),
      { type: 'delta', text: words },
      1,
    )
  const writing = (was: Transcript, tool: string | null = 'bash') =>
    fromThinker(was, { type: 'writing', tool }, 2)

  it('leaves the sentence before it whole, and says what comes next', () => {
    const lines = text(writing(answering('Adding to it.')), 60, 4_000)
    expect(lines.at(-2)).toBe('◆ Adding to it.')
    expect(lines.at(-1)).toMatch(/about to run a command · 4s$/)
  })

  it('gives way to the tool’s own row, and the sentence is one line', () => {
    let now = fromThinker(
      writing(answering('Adding to it.')),
      { type: 'message', text: 'Adding to it.' },
      3,
    )
    now = fromThinker(now, { type: 'tool', id: 'c1', tool: 'bash', input: {} }, 3)
    expect(now.writing).toBeNull()
    expect(text(now).join('\n')).not.toContain('about to')
    expect(now.entries.filter((entry) => entry.kind === 'said')).toHaveLength(1)
  })

  it('is said with no words before it, and of the newest of two', () => {
    const bare = writing(thinking(youSaid(emptyTranscript(), 'go', 0), 0))
    expect(text(bare).at(-1)).toMatch(/about to run a command$/)
    expect(text(writing(bare, 'tade_plan')).at(-1)).toMatch(/about to plan the work$/)
  })

  it('holds its mark still where motion is reduced, and its seconds still count', () => {
    const at = (now: number) =>
      transcriptLines(
        writing(answering('One.')),
        60,
        PLAIN,
        pointer,
        now,
        [],
        false,
        {},
        undefined,
        0,
      )
        .at(-1)
        ?.text.trim()
    expect(at(4_100)).toBe(at(4_900))
    expect(at(6_000)).toMatch(/· 6s$/)
  })

  it('goes with more words, a stop, the end of the turn, or the answer begun again', () => {
    const now = writing(answering('One. '))
    const more = fromThinker(now, { type: 'delta', text: 'Two' }, 3)
    expect(text(more).at(-1)).toBe('◆ One. Two▍')
    const ends = [interrupted(now), fromThinker(now, { type: 'idle' }, 3), writing(now, null)]
    for (const one of ends) expect(text(one).join('\n')).not.toContain('about to')
    // One on its way when you stopped it does not begin the turn again.
    expect(writing(interrupted(answering('One.'))).thinking).toBeNull()
  })
})
