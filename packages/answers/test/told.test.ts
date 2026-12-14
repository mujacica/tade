import { appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { Answered } from '../src/answer.ts'
import {
  acceptBaseline,
  evalReport,
  evalRunsFile,
  evalsFile,
  readEvalBaselines,
  readEvalRuns,
  readEvalSet,
  reportText,
  routeOf,
  runEvals,
  score,
} from '../src/evals.ts'
import { decide, proposalsFile, proposalsIn, propose } from '../src/proposals.ts'
import { answerId, findAnswer, keepAnswer, readAnswers, recordOf } from '../src/record.ts'

const answered = (over: Partial<Extract<Answered, { kind: 'answered' }>> = {}): Answered => ({
  kind: 'answered',
  question: 'how does payments integrate with ledger?',
  body: 'Payments POSTs `/v2/entries` to ledger [1].',
  sources: [
    '[1] acme/payments@3f2a91c0:src/ledger_client.py#41 · acme/ledger@88be10d0:api/entries.go#118',
  ],
  heads: { 'acme/payments': '3f2a91c0', 'acme/ledger': '88be10d0' },
  confidence: 'high',
  p: 0.05,
  escalated: false,
  why: null,
  contradict: 0,
  told: 0,
  model: 'claude-haiku-5-5',
  unindexed: [],
  steps: [],
  usd: 0.005,
  whole: true,
  ...over,
})

describe('proposed notes: an agent proposes, a person keeps', () => {
  it('waits until somebody decides, then is kept or dropped once', async () => {
    const file = proposalsFile(tmp())
    const p = await propose(
      file,
      {
        task: 'payments/fix',
        kind: 'project',
        scope: 'payments',
        text: 'the integration tests need LEDGER_URL',
      },
      1,
    )
    // The same words again while it waits are the same proposal.
    expect(
      (
        await propose(
          file,
          {
            task: 'payments/other',
            kind: 'project',
            scope: 'payments',
            text: 'the integration tests need LEDGER_URL',
          },
          2,
        )
      ).id,
    ).toBe(p.id)
    expect((await proposalsIn(file)).waiting.map((one) => one.id)).toEqual([p.id])
    expect((await decide(file, { id: p.id, by: 'u_1', kept: true }, 3)).text).toBe(
      'the integration tests need LEDGER_URL',
    )
    await expect(decide(file, { id: p.id, by: 'u_1', kept: false }, 4)).rejects.toThrow(
      /already kept/,
    )
    const read = await proposalsIn(file)
    expect(read.waiting).toEqual([])
    expect(read.decided[0]?.decision).toMatchObject({ by: 'u_1', kept: true })
  })

  it('refuses a personal note, a project note naming no project, and a missing one', async () => {
    const file = proposalsFile(tmp())
    await expect(
      propose(file, { task: 'a/b', kind: 'personal' as never, text: 'x' }, 1),
    ).rejects.toThrow(/never a personal one/)
    await expect(propose(file, { task: 'a/b', kind: 'project', text: 'x' }, 1)).rejects.toThrow(
      /names its project/,
    )
    await expect(
      propose(file, { task: 'a/b', kind: 'task', scope: 'a', text: 'x' }, 1),
    ).rejects.toThrow(/names its task/)
    await expect(decide(file, { id: 'np_x', by: 'u_1', kept: true }, 1)).rejects.toThrow(
      /no proposed note/,
    )
  })

  it('skips a torn line and reads the rest', async () => {
    const file = proposalsFile(tmp())
    await propose(file, { task: 'a/b', kind: 'organisation', text: 'we deploy on Tuesdays' }, 1)
    await appendFile(file, '{"type":"proposed","id":\n')
    expect((await proposalsIn(file)).waiting).toHaveLength(1)
  })
})

describe('answers kept for Correct this', () => {
  it('keeps each answer under its id, with what it cited and cost', async () => {
    const file = join(tmp(), 'users', 'u_1', 'answers.jsonl')
    const id = answerId()
    expect(id).toMatch(/^a_[a-z0-9]{8}$/)
    await keepAnswer(
      file,
      recordOf(answered(), id, 10, ['acme/payments', 'acme/ledger'], 'payments'),
    )
    await appendFile(file, 'not json\n')
    expect(await findAnswer(file, id)).toMatchObject({
      question: 'how does payments integrate with ledger?',
      project: 'payments',
      usd: 0.005,
    })
    expect(await readAnswers(file)).toHaveLength(1)
    expect(await findAnswer(file, 'a_none')).toBeNull()
  })
})

describe('an eval set of questions per project', () => {
  const set = `questions:
  - id: payments-ledger
    ask: how does payments integrate with ledger?
    scope: [acme/payments, acme/ledger]
    expect:
      cites: ['acme/ledger:api/entries']
      says: ['/v2/entries']
  - id: unknown
    ask: what does the billing cron do?
    expect:
      research: true
`

  it('reads a set somebody wrote, and says why one does not read', async () => {
    const dir = tmp()
    expect(await readEvalSet(evalsFile(dir))).toEqual({ ok: true, questions: [] })
    await writeFile(evalsFile(dir), set)
    const read = await readEvalSet(evalsFile(dir))
    expect(read.ok && read.questions.map((q) => q.id)).toEqual(['payments-ledger', 'unknown'])
    await writeFile(evalsFile(dir), 'questions:\n  - id: Bad Id\n    ask: x\n')
    expect(await readEvalSet(evalsFile(dir))).toMatchObject({ ok: false })
  })

  it('scores what was cited and said, with no model', async () => {
    const dir = tmp()
    await writeFile(evalsFile(dir), set)
    const read = await readEvalSet(evalsFile(dir))
    if (!read.ok) throw new Error(read.why)
    const [ledger, unknown] = read.questions as [never, never]
    expect(score(ledger, answered(), 1)).toMatchObject({ pass: true, missed: [] })
    expect(score(ledger, answered({ body: 'It posts [1].' }), 1).missed).toEqual([
      'it does not say "/v2/entries"',
    ])
    expect(
      score(ledger, answered({ sources: ['[1] acme/payments@3f2a91c0:x.py#1'] }), 1).missed,
    ).toEqual(['it does not cite acme/ledger:api/entries'])
    expect(score(unknown, answered(), 1).pass).toBe(false)
  })

  it('runs a set against the flow and reports it against the run before', async () => {
    const dir = tmp()
    await writeFile(evalsFile(dir), set)
    const read = await readEvalSet(evalsFile(dir))
    if (!read.ok) throw new Error(read.why)
    const file = evalRunsFile(dir)
    let clock = 100
    const research: Answered = {
      kind: 'research',
      question: 'q',
      why: 'nothing known',
      draft: null,
      unindexed: [],
      steps: [],
      usd: 0,
      whole: true,
    }
    await runEvals(read.questions, async (q) => (q.id === 'unknown' ? research : answered()), {
      file,
      now: () => clock++,
    })
    await runEvals(
      read.questions,
      async (q) => {
        if (q.id === 'unknown') throw new Error('the model was down')
        return answered()
      },
      { file, now: () => clock++ },
    )
    const report = evalReport(await readEvalRuns(file))
    expect(report).toMatchObject({
      passed: 1,
      of: 2,
      baseline: { passed: 2, of: 2 },
      regressed: ['unknown'],
      fixed: [],
    })
    expect(reportText('payments', report)).toMatch(
      /1 of 2 questions passed \(the run before 2 of 2\)/,
    )
    expect(reportText('payments', report)).toMatch(/Passed before and fail now: unknown/)
    expect(reportText('payments', null)).toBe('payments has no eval runs yet.')
  })

  it('scores a run against the baseline a person pinned for its route, and never against another route', async () => {
    const dir = tmp()
    await writeFile(evalsFile(dir), set)
    const read = await readEvalSet(evalsFile(dir))
    if (!read.ok) throw new Error(read.why)
    const file = evalRunsFile(dir)
    let clock = 1_000
    const research: Answered = {
      kind: 'research',
      question: 'q',
      why: 'nothing known',
      draft: null,
      unindexed: [],
      steps: [],
      usd: 0,
      whole: true,
    }
    const good = async (q: { id: string }) => (q.id === 'unknown' ? research : answered())
    const bad = async (q: { id: string }) =>
      q.id === 'unknown' ? research : answered({ body: 'It posts [1].' })
    // Run 1, both pass: pinned. Run 2 fails one; run 3 on the same route fails one again.
    const [first] = await runEvals(read.questions, good, { file, now: () => clock++ })
    expect(await acceptBaseline(file, first?.run ?? 0, 5_000)).toEqual({
      ok: true,
      route: 'default',
    })
    await runEvals(read.questions, bad, { file, now: () => clock++ })
    await runEvals(read.questions, bad, { file, now: () => clock++ })
    // A cheaper route, run once: it has no baseline of its own.
    const cheap = routeOf({ cheap: 'glm-5.3-flash' })
    expect(cheap).toBe('glm-5.3-flash→default')
    await runEvals(read.questions, bad, { file, now: () => clock++, route: cheap })
    const runs = await readEvalRuns(file)
    const baselines = await readEvalBaselines(file)
    const ours = evalReport(runs, { baselines, route: 'default' })
    // Against the pinned run, not the run before (which failed the same one).
    expect(ours).toMatchObject({
      passed: 1,
      of: 2,
      baseline: { run: first?.run, passed: 2, pinned: true },
      below: true,
      regressed: ['payments-ledger'],
    })
    expect(reportText('payments', ours)).toMatch(/pinned baseline 2 of 2/)
    expect(reportText('payments', ours)).toMatch(/under the baseline/)
    const theirs = evalReport(runs, { baselines })
    expect(theirs).toMatchObject({ route: cheap, baseline: null, below: false })
    expect(reportText('payments', theirs)).toMatch(/^payments on glm-5\.3-flash→default: 1 of 2/)
    expect(await acceptBaseline(file, 42, 6_000)).toMatchObject({ ok: false })
  })

  it('numbers two runs asked within one millisecond apart, so routes are never one run', async () => {
    const file = evalRunsFile(tmp())
    const q = {
      id: 'q',
      ask: 'how?',
      scope: ['acme/payments'],
      expect: { cites: [], says: [], research: false },
    }
    const research: Answered = {
      kind: 'research',
      question: 'how?',
      why: 'nothing known',
      draft: null,
      unindexed: [],
      steps: [],
      usd: 0,
      whole: true,
    }
    const still = () => 1_000
    const [a] = await runEvals([q], async () => research, { file, now: still })
    const cheap = routeOf({ cheap: 'glm-5.3-flash' })
    const [b] = await runEvals([q], async () => research, { file, now: still, route: cheap })
    expect([a?.run, b?.run]).toEqual([1_000, 1_001])
    const runs = await readEvalRuns(file)
    expect(runs.map((results) => results.map((r) => r.route))).toEqual([['default'], [cheap]])
    expect(evalReport(runs, { route: cheap })).toMatchObject({ run: 1_001, of: 1 })
  })
})
