import { afterEach, describe, expect, it } from 'vitest'
import type { AnswerCall } from '../src/acting.ts'
import { NOT_WHOLE } from '../src/errors.ts'
import { BUDGET } from '../src/page.ts'
import { CSRF_HEADER } from '../src/request.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { wholeOnly } from '../src/whole.ts'
import { blocked, input, NOW } from './fixtures.ts'
import {
  type Answer,
  actingStub,
  ask,
  closeAll,
  pair,
  projectorFor,
  type Running,
  said,
  start,
} from './harness.ts'

// A command this device was not sent the whole of is never allowed from it,
// whatever the page asks: over a real listener, with nothing in the request
// that says what the page showed.

afterEach(closeAll)

const TASK = 'sentry/blocked'

/** A listener with one agent waiting, whose command is this, and a device paired. */
async function waiting(command: string | null) {
  const calls: AnswerCall[] = []
  const acting = actingStub({
    answer: (call) => {
      calls.push(call)
      return Promise.resolve({ did: true, rev: 'r2', said: 'done' })
    },
  })
  const one = await start({ acting: true }, { acting })
  const who = await pair(one)
  const task = blocked()
  const held = task.approval
  if (held === null) throw new Error('the fixture waits on an approval')
  const reach = { device: who.device }
  const first = input({ reach, tasks: [{ ...task, approval: { ...held, command } }] })
  const made = projectorFor(reach)
  made.beat({ ...first, lifetime: { ...first.lifetime, epoch: one.epoch } }, NOW)
  return { one, who, calls, rev: made.rev, was: made.snapshot().tasks[0]?.rev ?? '' }
}

let pressed = 0
function answer(
  at: { one: Running; who: { cookie: string; csrf: string }; rev: number; was: string },
  allow: boolean,
  over: Record<string, unknown> = {},
): Promise<Answer> {
  pressed += 1
  return ask(at.one, '/api/act/answer', {
    method: 'POST',
    headers: {
      cookie: at.who.cookie,
      origin: at.one.origin,
      'content-type': 'application/json',
      [CSRF_HEADER]: at.who.csrf,
    },
    body: JSON.stringify({
      task: TASK,
      approval: 'req_914',
      was: at.was,
      key: `key${String(pressed).padStart(13, '0')}`,
      rev: at.rev,
      allow,
      ...over,
    }),
  })
}

describe('allowing from away', () => {
  it('carries out a command the device was sent whole', async () => {
    const at = await waiting('npm install')
    expect((await answer(at, true)).status).toBe(200)
    expect(at.calls).toEqual([{ task: TASK, approval: 'req_914', was: at.was, allow: true }])
  })

  it('refuses one it was not sent, in the page’s own words, and still denies it', async () => {
    for (const command of [null, '', '  ']) {
      const at = await waiting(command)
      const no = await answer(at, true)
      expect(no.status).toBe(403)
      expect(said(no)).toMatchObject({ error: 'not_whole', said: NOT_WHOLE })
      expect(at.calls).toEqual([])
      expect((await answer(at, false)).status).toBe(200)
      expect(at.calls.map((one) => one.allow)).toEqual([false])
      await closeAll()
    }
  })

  it('takes no word from the page for it', async () => {
    const at = await waiting(null)
    const no = await answer(at, true, { whole: true })
    expect(said(no).error).toBe('malformed')
    expect(at.calls).toEqual([])
  })

  it('refuses an approval that is not the one on the row, and a task that is not there', async () => {
    const at = await waiting('npm install')
    expect(said(await answer(at, true, { approval: 'req_915' })).error).toBe('gone')
    expect(said(await answer(at, true, { task: 'sentry/nobody' })).error).toBe('no_such')
    expect(at.calls).toEqual([])
  })

  it('answers the same press the same way after the approval has gone', async () => {
    const at = await waiting('npm install')
    const key = 'samekey000000001'
    const first = await answer(at, true, { key })
    projectorFor({ device: at.who.device }).beat(
      input({ reach: { device: at.who.device }, tasks: [{ ...blocked(), approval: null }] }),
      NOW,
    )
    const again = await answer(at, true, { key })
    expect([first.status, again.status]).toEqual([200, 200])
    expect(at.calls).toHaveLength(1)
  })
})

describe('a command that was cut on the way out', () => {
  const sent = snapshotOf(input({ tasks: [blocked()] }), NOW, {}, { ...BUDGET, material: 5 })
  const calls: boolean[] = []
  const acting = wholeOnly(
    actingStub({
      answer: (call) => {
        calls.push(call.allow)
        return Promise.resolve({ did: true, rev: 'r2', said: 'done' })
      },
    }),
    () => sent,
  )
  const from = { how: 'remote' as const, device: 'd' }
  const call = { task: TASK, approval: 'req_914', was: '' }

  it('is refused to allow and not to deny, and every other act is as it was', async () => {
    expect(sent.tasks[0]?.approval?.command?.notShown).toBeGreaterThan(0)
    await expect(acting.answer({ ...call, allow: true }, from)).rejects.toThrow(NOT_WHOLE)
    await acting.answer({ ...call, allow: false }, from)
    expect(calls).toEqual([false])
    expect(acting.unlocked()).toBe(true)
  })
})
