import { afterEach, describe, expect, it } from 'vitest'
import { press, standing } from '../src/assets/next/acts.js'
import { answeredThere, answerThere } from '../src/assets/next/answer-there.js'
import { everyRow, type Row } from '../src/assets/next/folds.js'
import { applyCopy, applySnapshot, emptyStore } from '../src/assets/store.js'
import { copyFrame } from '../src/copies.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { deskCopies, deskInput } from './desk-world.ts'
import { fakeTade, noTade } from './fake-tade.ts'
import { NOW, reach } from './fixtures.ts'

afterEach(() => noTade())

// A command an agent on another machine waits on, answered from the Desk: which
// may be, what is sent, and what is said until it is known what came of it.

const DEVICE = { device: 'dev_7f3a9c21' }

let made = 0
/** The row on cellar that waits, with an approval of its own so no test meets another's. */
function waiting(over: Record<string, unknown> = {}) {
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
  for (const { machine, snapshot } of deskCopies()) {
    applyCopy(store, copyFrame({ v: PROTOCOL_VERSION, machine, kind: 'whole', snapshot }).data)
  }
  const row = everyRow(store).find((one) => one.name === 'tax-rounding')
  if (row === undefined) throw new Error('no row')
  made += 1
  const approval = { ...row.task.approval, id: `req_${made}` }
  return { ...row, task: { ...row.task, approval }, ...over } as Row
}

type Got = { status: number; body: unknown }
function door(...answers: Got[]) {
  const sent: { path: string; body: Record<string, any> }[] = []
  return {
    sent,
    ctx: {
      ask: async (_method: string, path: string, body: Record<string, unknown>) => {
        sent.push({ path, body })
        return answers.shift() ?? { status: 0, body: null }
      },
      revOf: () => 7,
      sentence: (answer: unknown) =>
        (answer as { body?: { said?: string } }).body?.said ?? 'no answer',
    },
  }
}
const ok = (came: string, said: string, more = {}) => ({
  status: 200,
  body: { came, said, ...more },
})
const now = async () => {}

describe('which may be answered from here', () => {
  it('is one on a machine this one links to as its owner, that is up', () => {
    expect(standing(waiting(), 'answer', DEVICE).kind).toBe('yes')
    expect(standing(waiting({ up: false }), 'answer', DEVICE).why).toBe('cellar is not answering')
  })

  it('is not one on a machine that links here: it is asked of Tade, with the command', async () => {
    const row = waiting({ linked: { way: 'from' } })
    expect(standing(row, 'answer', DEVICE).kind).toBe('no')
    const tade = fakeTade()
    expect(standing(row, 'answer', DEVICE)).toMatchObject({ kind: 'yes', via: 'tade' })
    const { sent, ctx } = door()
    expect(await press(ctx, row, 'answer', { allow: false })).toMatchObject({ ok: true })
    expect(sent).toEqual([])
    expect(tade.sent[0]).toContain('Deny the command')
    expect(tade.sent[0]).toContain(row.task?.approval?.command?.text ?? '')
  })

  it('sends nothing to one that is not answering, nor to one it may not answer', async () => {
    for (const row of [waiting({ up: false }), waiting({ linked: { way: 'to' } })]) {
      const { sent, ctx } = door()
      expect((await press(ctx, row, 'answer', { allow: true })).ok).toBe(false)
      expect(sent).toEqual([])
    }
  })

  it('is never a request from outside, nor for a device that may not act', () => {
    expect(standing({ ...waiting(), kind: 'ask', task: null }, 'answer', DEVICE).kind).toBe('no')
    expect(standing(waiting(), 'answer', null).kind).not.toBe('yes')
  })

  it('never allows a command not shown whole, and still denies it', async () => {
    const row = waiting()
    row.task.approval.command = { text: 'psql -f', notShown: 4 }
    const { sent, ctx } = door(ok('done', 'cellar: denied'))
    expect((await press(ctx, row, 'answer', { allow: true })).ok).toBe(false)
    expect(sent).toEqual([])
    expect((await press(ctx, row, 'answer', { allow: false })).ok).toBe(true)
    expect(sent[0]?.body.answer.allow).toBe(false)
  })
})

describe('the answer', () => {
  it('carries the machine, the approval’s own id and one key', async () => {
    const row = waiting()
    const { sent, ctx } = door(ok('done', 'cellar: allowed'))
    expect(await press(ctx, row, 'answer', { allow: true })).toEqual({
      ok: true,
      said: 'cellar: allowed',
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.path).toBe('/api/there/answer')
    expect(sent[0]?.body).toEqual({
      machine: 'cellar',
      answer: {
        task: row.id,
        was: row.task.rev,
        key: sent[0]?.body.answer.key,
        rev: 7,
        approval: row.task.approval.id,
        allow: true,
      },
    })
    expect(answeredThere(row)?.said).toBe('cellar: allowed')
  })

  it('that was not done may be pressed again, with a key of its own', async () => {
    const row = waiting()
    const { sent, ctx } = door(ok('not', 'it is not linked'), ok('done', 'cellar: allowed'))
    expect(await press(ctx, row, 'answer', { allow: true })).toEqual({
      ok: false,
      said: 'it is not linked',
    })
    expect(answeredThere(row)).toBeNull()
    await press(ctx, row, 'answer', { allow: true })
    expect(new Set(sent.map((one) => one.body.answer.key)).size).toBe(2)
  })

  it('refused at this machine’s door says why, and may be pressed again', async () => {
    const row = waiting()
    const { ctx } = door({ status: 403, body: { error: 'unproven', said: 'Prove it is you' } })
    const came = await press(ctx, row, 'answer', { allow: true })
    expect(came.ok).toBe(false)
    expect(came.said).not.toBe('')
    expect(answeredThere(row)).toBeNull()
  })

  it('still being asked is asked about with the same key, and the truth is said', async () => {
    const row = waiting()
    const told: string[] = []
    const asking = ok('unknown', 'cellar has not said yet', { asking: true })
    const { sent, ctx } = door(asking, { status: 0, body: null }, ok('done', 'cellar: allowed'))
    const came = await answerThere(ctx, row, true, (one) => told.push(one.said), now)
    expect(came).toEqual({ ok: true, said: 'cellar: allowed' })
    expect(sent).toHaveLength(3)
    expect(new Set(sent.map((one) => one.body.answer.key)).size).toBe(1)
    expect(told).toContain('cellar has not said yet')
  })

  it('that may not have arrived says so, and is never sent twice', async () => {
    for (const lost of [
      { status: 0, body: null },
      { status: 502, body: null },
      { status: 502, body: { error: 'Bad gateway' } },
      { status: 403, body: null },
      { status: 408, body: { error: 'timeout', said: 'x' } },
      { status: 200, body: null },
      { status: 409, body: { error: 'unsure', said: 'unsure' } },
    ]) {
      const row = waiting()
      const { sent, ctx } = door(lost, ok('done', 'twice'))
      const came = await press(ctx, row, 'answer', { allow: true })
      expect(came).toEqual({
        ok: false,
        said: 'It may have been sent to cellar, so it is not sent again.',
      })
      // Pressed again, and the other way: nothing more goes.
      expect(await press(ctx, row, 'answer', { allow: false })).toEqual(came)
      expect(sent).toHaveLength(1)
    }
  })

  it('that another device already gave takes the presses away', async () => {
    const row = waiting()
    const { ctx } = door(ok('not', 'It was already answered', { already: true }))
    expect((await press(ctx, row, 'answer', { allow: true })).ok).toBe(false)
    expect(answeredThere(row)).toEqual({ ok: false, said: 'It was already answered' })
  })

  it('pressed twice in one moment is sent once', async () => {
    const row = waiting()
    const { sent, ctx } = door(ok('done', 'cellar: allowed'))
    await Promise.all([press(ctx, row, 'answer', { allow: true }), press(ctx, row, 'answer', {})])
    expect(sent).toHaveLength(1)
  })
})
