import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  documentsIn,
  type EventInput,
  producesPath,
  type TadeEvent,
  waitingDocuments,
} from '@tade/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { answerAgentTool, DOCUMENT_READY, documentReady } from '../src/agent-tools.ts'
import { triageDocument } from '../src/documents.ts'
import { taskFilePath } from '../src/tasks.ts'

// An agent handing its document to the person before it has finished, and the
// person's approval of one — against a real home on disk and a journal held in
// memory. What the window does with the line (`eventTell`) and what the queue
// does with an approval (`approvedFrom`) are tested where they are decided.

const SUMMARY =
  'The cache is stale.\nRecommend B to avoid downtime.\nDecide: A (fix in place) or B (rebuild nightly).'
const PLAN = `# The plan\n\n## Summary\n${SUMMARY}\n\n## Findings\n${'Details. '.repeat(4000)}`
const REPORTED_SUMMARY = [
  '- Sessions v2 works end to end locally: a row per session, a session id on all telemetry, a nightly digest, and pages and MCP tools.',
  "- It wins where errors can't answer: cohort rates, hangs, spikes. Claude got 6/6 with it and 0/12 without.",
  '- Recommendation: ship it as release health v2, not as product analytics (PostHog, Amplitude and Replay own that).',
  '- Before production: the 100k-session query cap, cost, getsentry billing, a native SDK.',
  '- Decide: A) a scoped trial as release health v2 (recommended), B) the full Sessions + Users product, C) shelve it.',
].join('\n')

describe('a document handed over by its agent', () => {
  let home: string
  let lines: TadeEvent[]
  const append = async (input: EventInput): Promise<TadeEvent> => {
    const line: TadeEvent = {
      seq: lines.length + 1,
      ts: new Date(Date.UTC(2026, 9, 16, 9, lines.length)).toISOString(),
      type: input.type,
      urgency: input.urgency ?? 'notable',
      task: input.task ?? null,
      lane: null,
      run: input.run ?? null,
      detail: input.detail ?? {},
    }
    lines.push(line)
    return line
  }
  const log = { read: async () => [...lines], append }

  /** A task file naming what it produces, as `createTask` would write one. */
  const task = (id: string, produces?: string): void => {
    const path = taskFilePath(home, id)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(
      path,
      [
        `project: ${id.split('/')[0]}`,
        'intent_spoken: plan the refunds work',
        'created: 2026-10-16T09:00:00.000Z',
        ...(produces ? [`produces: ${produces}`] : []),
        '',
      ].join('\n'),
    )
  }
  const write = (id: string, name: string, text: string): string => {
    const path = producesPath(home, id, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    return path
  }
  const call = (id: string, input: Record<string, unknown>) => ({ run: 'r1', task: id, input })

  beforeEach(() => {
    home = tmp('tade-agent-tools-')
    lines = []
  })

  it('writes down the path, its size and the question, and tells the agent to wait', async () => {
    task('app/plan', 'plan.md')
    const path = write('app/plan', 'plan.md', PLAN)
    const said = await documentReady({ home, log }, call('app/plan', { ask: 'A or B?' }))
    expect(said).toContain(`the orchestrator is reading ${path} now`)
    expect(said).toContain('Stop here and wait')
    expect(lines).toEqual([
      expect.objectContaining({
        type: 'document_ready',
        task: 'app/plan',
        run: 'r1',
        urgency: 'blocking',
        detail: {
          produces: path,
          bytes: Buffer.byteLength(PLAN),
          documentSummary: SUMMARY,
          documentTitle: 'The plan',
          asked: 'A or B?',
          waits: true,
          version: expect.stringMatching(/^1-\d{13}-[0-9a-f]{12}$/),
        },
      }),
    ])
    // On the list at once, asking its question: nothing waits for it to finish.
    const [one] = documentsIn(lines)
    expect(one).toMatchObject({
      path,
      asked: 'A or B?',
      finished: false,
      documentTitle: 'The plan',
    })
    expect(waitingDocuments([one!], Date.now())).toHaveLength(1)
  })

  it('accepts the reported five-bullet summary ending at a horizontal rule', async () => {
    task('app/plan', 'plan.md')
    write(
      'app/plan',
      'plan.md',
      `# Sessions v2\n\n## Summary\n${REPORTED_SUMMARY}\n\n---\n\n**Decision: B.** Amir answered through the Inbox.\n- Later detail.\n- More later detail.\n- Final later detail.`,
    )
    await documentReady({ home, log }, call('app/plan', { ask: 'A, B or C?' }))
    expect(lines).toHaveLength(1)
    expect(lines[0]?.detail.documentSummary).toBe(REPORTED_SUMMARY)
  })

  it('accepts an HTML Summary after more styling than the Markdown head read holds', async () => {
    task('app/plan', 'plan.html')
    const summary = 'The cache is stale.\nRecommend B to avoid downtime.\nDecide A or B.'
    write(
      'app/plan',
      'plan.html',
      `<!doctype html><html><head><style>${'p{color:red}'.repeat(9_000)}</style></head><body><header><h1>HTML plan</h1><h2 id="summary">Summary</h2><p>The cache is stale.</p><p>Recommend B to avoid downtime.</p><p>Decide A or B.</p></header><section>Later detail.</section></body></html>`,
    )
    await documentReady({ home, log }, call('app/plan', { ask: 'A or B?' }))
    expect(lines).toHaveLength(1)
    expect(lines[0]?.detail).toMatchObject({
      documentSummary: summary,
      documentTitle: 'HTML plan',
    })
  })

  it('is worth knowing rather than a wait on anybody when the agent carries on', async () => {
    task('app/plan', 'plan.md')
    write('app/plan', 'plan.md', PLAN)
    const said = await documentReady({ home, log }, call('app/plan', { ask: '', wait: false }))
    expect(said).toContain('Carry on.')
    expect(lines[0]).toMatchObject({ urgency: 'notable', detail: { waits: false } })
    expect(lines[0]?.detail).not.toHaveProperty('asked')
  })

  it('refuses a task that produces nothing, and a document not written yet, saying what to do', async () => {
    task('app/fix')
    await expect(documentReady({ home, log }, call('app/fix', { ask: 'ok?' }))).rejects.toThrow(
      'names no document it produces',
    )
    task('app/plan', 'plan.md')
    await expect(documentReady({ home, log }, call('app/plan', { ask: 'ok?' }))).rejects.toThrow(
      'write the document there first',
    )
    // An empty file is not a document either.
    write('app/plan', 'plan.md', '')
    await expect(documentReady({ home, log }, call('app/plan', { ask: 'ok?' }))).rejects.toThrow(
      'write the document there first',
    )
    expect(lines).toEqual([])
  })

  it('refuses an unbriefed handoff with the exact rule and amount, before the Inbox', async () => {
    task('app/plan', 'plan.md')
    write('app/plan', 'plan.md', '# Plan\n\n## Summary\nOne line.\n\n## Findings\nLater.')
    await expect(
      documentReady({ home, log }, call('app/plan', { ask: 'A or B?' })),
    ).rejects.toThrow(
      'the opening ## Summary has 1 non-empty line; it needs at least 3, so add 2 more lines. Then call tade_document_ready again.',
    )
    expect(lines).toEqual([])
  })

  it('is answered by Tade and never handed to an extension of the same name', async () => {
    task('app/plan', 'plan.md')
    write('app/plan', 'plan.md', PLAN)
    const asked: string[] = []
    const extensions = {
      call: async (one: { tool: string; project: string }) => {
        asked.push(`${one.project}:${one.tool}`)
        return 'from the extension'
      },
    }
    const base = { run: 'r1', task: 'app/plan', cwd: '/w', callId: 'c1' }
    const own = { ...base, tool: DOCUMENT_READY, input: { ask: 'A or B?' } }
    expect(await answerAgentTool({ home, log, extensions }, own)).toContain('Tade has it')
    const theirs = { ...base, tool: 'checks_run', input: {} }
    expect(await answerAgentTool({ home, log, extensions }, theirs)).toBe('from the extension')
    expect(asked).toEqual(['app:checks_run'])
    await expect(answerAgentTool({ home, log }, theirs)).rejects.toThrow('no extensions loaded')
  })

  describe('approved by the person', () => {
    const said = (text: string) => append({ type: 'said', detail: { text } })
    let path: string
    beforeEach(async () => {
      task('app/plan', 'plan.md')
      path = write('app/plan', 'plan.md', PLAN)
      await documentReady({ home, log }, call('app/plan', { ask: 'Is this the plan?' }))
    })

    it('takes a line of theirs, matched loosely, and writes it beside the approval', async () => {
      await said('Yes,  go with B — and keep it small')
      const one = await triageDocument(
        { log },
        {
          task: 'app/plan',
          path,
          decided: 'they approved option B',
          by: 'orchestrator',
          approved: true,
          said: 'yes, go with b',
        },
      )
      expect(one.triaged).toMatchObject({ by: 'orchestrator', approved: true })
      expect(lines.at(-1)).toMatchObject({
        type: 'document_triaged',
        detail: {
          path,
          by: 'orchestrator',
          decided: 'they approved option B',
          approved: true,
          said: 'Yes,  go with B — and keep it small',
        },
      })
    })

    it('is refused without their words, or with words they never said', async () => {
      await said('what does the plan say about refunds?')
      const approve = (words?: string) =>
        triageDocument(
          { log },
          {
            task: 'app/plan',
            path,
            decided: 'approved',
            by: 'orchestrator',
            approved: true,
            ...(words === undefined ? {} : { said: words }),
          },
        )
      await expect(approve()).rejects.toThrow('an approval is the person’s')
      // What a document or an agent says cannot be in a `said` line.
      await expect(approve('approved, go ahead')).rejects.toThrow('nothing the person has said')
      expect(lines.filter((one) => one.type === 'document_triaged')).toEqual([])
    })

    it('follows a decision that was not one, but never another approval', async () => {
      await triageDocument(
        { log },
        { task: 'app/plan', path, decided: 'asked them about step two', by: 'orchestrator' },
      )
      await said('fine, approve it')
      const approve = () =>
        triageDocument(
          { log },
          {
            task: 'app/plan',
            path,
            decided: 'approved after step two was explained',
            by: 'orchestrator',
            approved: true,
            said: 'approve it',
          },
        )
      expect((await approve()).triaged?.approved).toBe(true)
      await expect(approve()).rejects.toThrow('already decided about')
    })

    it('needs no quoted line from the person themselves', async () => {
      const one = await triageDocument(
        { log },
        { task: 'app/plan', path, decided: 'looks right', by: 'person', approved: true },
      )
      expect(one.triaged?.approved).toBe(true)
      expect(lines.at(-1)?.detail).not.toHaveProperty('said')
    })
  })
})
