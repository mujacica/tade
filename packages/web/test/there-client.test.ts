import { describe, expect, it } from 'vitest'
import { carriedThere, THERE_VERBS, thereCtx } from '../src/assets/there.js'

// A press on another machine's agent, from the overview (§10 T5 of the Duo
// plan): carried through this door's outbox (`pressed-there.ts`) as the press
// that machine takes, and refused here, in words, for anything that outbox
// does not take — so a card never asks this door to do another machine's work.

/** A door that writes down what it was asked and answers as `answer` says. */
function door(answer: (body: Record<string, unknown>) => { status: number; body: unknown }) {
  const asked: { method: string; path: string; body: Record<string, unknown> }[] = []
  const ctx = {
    ask: async (method: string, path: string, body: Record<string, unknown>) => {
      asked.push({ method, path, body })
      return answer(body)
    },
  }
  return { ctx, asked }
}

describe('a press on another machine’s agent', () => {
  it('takes setting work aside, stopping, closing and starting an agent, and queued work paused, resumed or started: what that outbox carries', () => {
    expect(THERE_VERBS).toEqual(['park', 'stop', 'remove', 'start', 'queue'])
    for (const change of ['pause', 'resume', 'start']) {
      expect(carriedThere('queue', { change }), change).toBe(true)
    }
    for (const change of ['wait', 'retell', 'order']) {
      expect(carriedThere('queue', { change }), change).toBe(false)
    }
  })

  it('carries a start with nothing said, and queued work started now as that change alone', async () => {
    const { ctx, asked } = door(() => ({ status: 200, body: { ok: true, said: 'started' } }))
    const there = thereCtx(ctx, 'laptop')
    await there.ask('POST', '/api/act/start', { key: 'k1', task: 'z/lint', was: 'r' })
    await there.ask('POST', '/api/act/queue', {
      key: 'k2',
      task: 'z/board',
      change: 'start',
      was: 'r',
    })
    expect(asked.map((one) => one.body)).toEqual([
      { machine: 'laptop', key: 'k1', verb: 'start', task: 'z/lint' },
      { machine: 'laptop', key: 'k2', verb: 'queue', task: 'z/board', change: 'start' },
    ])
    // A change that machine does not take from here is refused here, and asks it nothing.
    const wait = await there.ask('POST', '/api/act/queue', {
      key: 'k3',
      task: 'z/b',
      change: 'wait',
    })
    expect(wait.status).toBe(409)
    expect(asked).toHaveLength(2)
  })

  it('carries a stop with its literal, and a close as that machine’s close, never forced', async () => {
    const { ctx, asked } = door(() => ({ status: 200, body: { ok: true, said: 'done' } }))
    const there = thereCtx(ctx, 'mac')
    await there.ask('POST', '/api/act/stop', { key: 'k1', task: 'tade/a', confirm: true, was: 'r' })
    await there.ask('POST', '/api/act/remove', { key: 'k2', task: 'tade/b', confirm: true })
    expect(asked.map((one) => one.body)).toEqual([
      { machine: 'mac', key: 'k1', verb: 'stop', task: 'tade/a', confirm: true },
      { machine: 'mac', key: 'k2', verb: 'close', task: 'tade/b' },
    ])
  })

  it('is carried through this door as the press that machine takes, with its key and task', async () => {
    const { ctx, asked } = door(() => ({ status: 200, body: { ok: true, said: 'set aside' } }))
    const there = thereCtx(ctx, 'mac')
    expect(there.machine).toBe('mac')
    const got = await there.ask('POST', '/api/act/park', {
      key: 'k1',
      task: 'tade/window',
      parked: true,
      was: 'r1',
      rev: 3,
    })
    expect(got).toEqual({ status: 200, body: { ok: true, said: 'set aside' } })
    expect(asked).toEqual([
      {
        method: 'POST',
        path: '/api/there/press',
        body: { machine: 'mac', key: 'k1', verb: 'park', task: 'tade/window', parked: true },
      },
    ])
  })

  it('asks this door nothing for what that machine’s outbox does not take, and says so', async () => {
    const { ctx, asked } = door(() => ({ status: 200, body: { ok: true } }))
    const there = thereCtx(ctx, 'mac')
    for (const verb of ['answer', 'done', 'steer', 'rename', 'place']) {
      const got = await there.ask('POST', `/api/act/${verb}`, { key: 'k', task: 'tade/window' })
      expect(got.status, verb).toBe(409)
      expect(got.body.said, verb).toBe('mac takes that only at its own screen: ask Tade')
    }
    expect(asked).toEqual([])
  })

  it('answers what that machine would not do in its own words, and a refusal of this door as it came', async () => {
    const would = door(() => ({
      status: 200,
      body: { ok: false, said: 'it is not running there' },
    }))
    const no = await thereCtx(would.ctx, 'mac').ask('POST', '/api/act/park', {
      key: 'k',
      task: 't',
    })
    expect(no).toEqual({ status: 409, body: { error: 'there', said: 'it is not running there' } })
    const silent = door(() => ({ status: 200, body: { ok: false } }))
    const quiet = await thereCtx(silent.ctx, 'mac').ask('POST', '/api/act/park', { key: 'k' })
    expect(quiet.body.said).toBe('mac did not do it')
    const refused = door(() => ({ status: 403, body: { error: 'unproven' } }))
    const here = await thereCtx(refused.ctx, 'mac').ask('POST', '/api/act/park', { key: 'k' })
    expect(here).toEqual({ status: 403, body: { error: 'unproven' } })
  })
})
