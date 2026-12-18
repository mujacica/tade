import { afterEach, describe, expect, it } from 'vitest'
import type { Outcome, SaveCall } from '../src/acting.ts'
import { BODY_MAX, CSRF_HEADER } from '../src/request.ts'
import { SOURCE_MOST } from '../src/trees.ts'
import { SAVE_BODY_MOST } from '../src/verbs.ts'
import { actingStub, ask, closeAll, pair, type Running, said, start } from './harness.ts'

// A file saved from the page, through the door: the one act whose body is all
// of a file, so the one the listener reads past `BODY_MAX` for — and only that.

afterEach(closeAll)

const BODY = {
  project: 'tade',
  task: '',
  path: 'src/a.ts',
  was: 'b'.repeat(40),
  key: 'savekey123456789',
  rev: 0,
}

async function ready() {
  const calls: SaveCall[] = []
  const acting = actingStub({
    save: (call) => {
      calls.push(call)
      return Promise.resolve<Outcome>({ did: true, rev: 'c'.repeat(40), said: 'Saved src/a.ts' })
    },
  })
  const one = await start({ acting: true }, { acting })
  return { one, calls, ...(await pair(one)) }
}

function post(one: Running, who: { cookie: string; csrf: string }, path: string, body: unknown) {
  return ask(one, path, {
    method: 'POST',
    headers: {
      cookie: who.cookie,
      origin: one.origin,
      'content-type': 'application/json',
      [CSRF_HEADER]: who.csrf,
    },
    body: JSON.stringify(body),
  })
}

describe('a file saved through the door', () => {
  it('takes all of a file, past what any other act may carry, and hands it over whole', async () => {
    const { one, calls, cookie, csrf } = await ready()
    const text = `${'x'.repeat(SOURCE_MOST - 1)}\n`
    const answer = await post(one, { cookie, csrf }, '/api/act/save', { ...BODY, text })
    expect(answer.status).toBe(200)
    expect(said(answer)).toMatchObject({ did: true, said: 'Saved src/a.ts' })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.text).toBe(text)
    expect(JSON.stringify({ ...BODY, text }).length).toBeGreaterThan(BODY_MAX)
  })

  it('refuses a body longer than a file may be, and any other act that long', async () => {
    const { one, calls, cookie, csrf } = await ready()
    const over = { ...BODY, text: 'x'.repeat(SAVE_BODY_MOST) }
    const answer = await post(one, { cookie, csrf }, '/api/act/save', over)
    expect(answer.status).toBe(413)
    expect(said(answer).error).toBe('too_big')
    const long = { ...BODY, review: 1, thread: '', as: 'mona', words: 'x'.repeat(BODY_MAX) }
    const comment = await post(one, { cookie, csrf }, '/api/act/comment', long)
    expect(said(comment).error).toBe('too_big')
    expect(calls).toEqual([])
  })
})
