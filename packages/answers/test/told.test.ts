import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { Answered } from '../src/answer.ts'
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
