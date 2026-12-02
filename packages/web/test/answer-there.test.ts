import { afterEach, describe, expect, it } from 'vitest'
import { type Acted, carryOut } from '../src/acted.ts'
import type { From } from '../src/acting.ts'
import type { AnswerThere, CameThere, WebAnswersThere } from '../src/answer-there.ts'
import { AnswersThere, keyThere } from '../src/answer-there.ts'
import { mintOwner } from '../src/owner.ts'
import { Receipts } from '../src/receipts.ts'
import { CSRF_HEADER } from '../src/request.ts'
import { ACTS, ANSWERS_THERE, type Route, routeFor, routesFor } from '../src/routes.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { OFF } from '../src/surface.ts'
import { input, NOW } from './fixtures.ts'
import { actingStub, ask, closeAll, homeFor, pair, start } from './harness.ts'

// A command an agent on another machine waits on, answered from this machine's
// page (`answer-there.ts`): what is asked before anything is sent, that one
// press is sent once, and what is said of one whose answer never came.

afterEach(closeAll)

const TASK = 'tade/fix-it'
const WHOLE = { text: 'pnpm install', notShown: 0 }

type Row = { id: string; approval: unknown }
const rowOf = (over: Record<string, unknown> = {}): Row => ({
  id: TASK,
  approval: { id: 'req_1', tool: 'Bash', sinceAt: '', command: WHOLE, ...over },
})

/** The links this machine holds, as a test makes them, and what was sent over one. */
function links(
  over: {
    live?: boolean
    rows?: Row[]
    linked?: boolean
    send?: (a: AnswerThere) => Promise<CameThere>
  } = {},
) {
  const sent: AnswerThere[] = []
  const there: WebAnswersThere = {
    at: (machine) =>
      over.linked === false || machine !== 'vps'
        ? null
        : { live: over.live ?? true, tasks: (over.rows ?? [rowOf()]) as never },
    send: (one) => {
      sent.push(one)
      return (over.send ?? (async () => ({ came: 'done' as const, said: 'vps: allowed Bash' })))(
        one,
      )
    },
  }
  return { there, sent }
}

let made = 0
function bodyOf(over: Record<string, unknown> = {}, machine = 'vps') {
  made += 1
  return {
    machine,
    answer: {
      task: TASK,
      was: 'p0.a1',
      key: `there${String(made).padStart(8, '0')}`,
      rev: 0,
      approval: 'req_1',
      allow: true,
      ...over,
    },
  }
}

/** A door with a phone paired, over a real listener. */
async function door(over: Parameters<typeof links>[0] = {}, unlocked = () => true) {
  const held = links(over)
  const one = await start(
    { acting: true },
    { acting: actingStub({ unlocked }), answersThere: held.there },
  )
  const who = await pair(one)
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    ask(one, '/api/there/answer', {
      method: 'POST',
      headers: {
        cookie: who.cookie,
        origin: one.origin,
        'content-type': 'application/json',
        [CSRF_HEADER]: who.csrf,
        ...headers,
      },
      body: JSON.stringify(body),
    })
  return { one, who, post, sent: held.sent }
}

const saidOf = (answer: { text: string }) => JSON.parse(answer.text) as Record<string, unknown>

describe('the route', () => {
  it('is there only where acting is on, and asks what an answer here asks', () => {
    const on = routesFor({ ...OFF, enabled: true, acting: true })
    const off = routesFor({ ...OFF, enabled: true, acting: false, talking: true, pushing: true })
    expect(routeFor('POST', '/api/there/answer', off)).toBeNull()
    const here = routeFor('POST', '/api/act/answer', on)?.route
    const there = routeFor('POST', '/api/there/answer', on)?.route
    expect(ANSWERS_THERE).toEqual([there])
    // The guard asks by these: the same kind of act, with the passkey, on every door.
    expect(there?.needs).toBe(here?.needs)
    expect(there?.mutates).toBe(true)
    expect(there?.here).toBeUndefined()
    expect(there?.public).toBeUndefined()
  })

  it('is the 404 of a path nobody wired where no window answers for it', async () => {
    const one = await start({ acting: true }, { acting: actingStub() })
    const who = await pair(one)
    const answer = await ask(one, '/api/there/answer', {
      method: 'POST',
      headers: {
        cookie: who.cookie,
        origin: one.origin,
        'content-type': 'application/json',
        [CSRF_HEADER]: who.csrf,
      },
      body: JSON.stringify(bodyOf()),
    })
    expect(answer.status).toBe(404)
  })

  it('is refused with no token, from another origin, and with acting turned off a moment ago', async () => {
    const at = await door()
    expect((await at.post(bodyOf(), { [CSRF_HEADER]: '' })).status).toBe(403)
    expect((await at.post(bodyOf(), { origin: 'https://evil.example' })).status).toBe(403)
    expect(at.sent).toEqual([])
    const off = await door({}, () => false)
    const no = await off.post(bodyOf())
    expect(saidOf(no).error).toBe('locked')
    expect(off.sent).toEqual([])
  })

  it('refuses another machine’s link: it is a person’s press on a page', async () => {
    const held = links()
    const one = await start({ acting: true }, { acting: actingStub(), answersThere: held.there })
    const port = Number(one.host.split(':')[1])
    const owner = await mintOwner(one.home, { port, label: 'mac', from: '' }, Date.now())
    const answer = await ask(one, '/api/there/answer', {
      method: 'POST',
      headers: {
        host: owner.host,
        origin: `http://${owner.host}`,
        cookie: `tade_away=${owner.cookie}`,
        'content-type': 'application/json',
        [CSRF_HEADER]: owner.csrf,
      },
      body: JSON.stringify(bodyOf()),
    })
    expect(answer.status).toBe(403)
    expect(saidOf(answer).error).toBe('out_of_scope')
    expect(held.sent).toEqual([])
  })
})

describe('an answer to another machine', () => {
  it('goes with the approval’s own id, what the page saw and the device that pressed', async () => {
    const at = await door()
    const body = bodyOf({ allow: false })
    const answer = await at.post(body)
    expect(answer.status, answer.text).toBe(200)
    expect(saidOf(answer)).toEqual({ came: 'done', said: 'vps: allowed Bash' })
    expect(at.sent).toEqual([
      {
        machine: 'vps',
        task: TASK,
        was: 'p0.a1',
        approval: 'req_1',
        allow: false,
        key: keyThere(at.who.device, body.answer.key),
        device: at.who.device,
      },
    ])
    expect(keyThere('a', body.answer.key)).not.toBe(keyThere('b', body.answer.key))
    expect(keyThere('a', body.answer.key)).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
  })

  it('is in this machine’s journal, with the machine and the task there and no task of its own', async () => {
    const at = await door()
    await at.post(bodyOf())
    const line = at.one.told.find((one) => one.type === 'web_did')
    expect(line?.task).toBeUndefined()
    expect(line?.detail).toEqual({
      device: at.who.device,
      tool: 'answer there',
      machine: 'vps',
      about: TASK,
      state: 'allowed',
      why: 'done',
    })
  })

  it('sends nothing to a machine it does not link to as its owner, and nothing over a link that is down', async () => {
    const none = await door({ linked: false })
    const no = saidOf(await none.post(bodyOf()))
    expect(no).toEqual({
      came: 'not',
      said: 'This machine holds no link to vps as its owner, so nothing was sent.',
    })
    expect(none.sent).toEqual([])
    const down = await door({ live: false })
    expect(saidOf(await down.post(bodyOf()))).toEqual({
      came: 'not',
      said: 'vps is not linked now, so nothing was sent.',
    })
    expect(down.sent).toEqual([])
  })

  it('sends nothing for an approval that is not the one that machine last said', async () => {
    const at = await door()
    for (const over of [{ approval: 'req_2' }, { task: 'tade/other' }]) {
      expect(saidOf(await at.post(bodyOf(over))).came).toBe('not')
    }
    expect(at.sent).toEqual([])
  })

  it('never allows a command that is not shown whole, and still denies it', async () => {
    for (const command of [null, { text: '', notShown: 0 }, { text: 'npm i', notShown: 3 }]) {
      const at = await door({ rows: [rowOf({ command })] })
      expect(saidOf(await at.post(bodyOf()))).toEqual({
        came: 'not',
        said: 'Not all of it is shown here. Allow it at the machine.',
      })
      expect(at.sent).toEqual([])
      expect(saidOf(await at.post(bodyOf({ allow: false }))).came).toBe('done')
      expect(at.sent.map((one) => one.allow)).toEqual([false])
    }
  })

  it('takes no body but its own, and no word from the page for who pressed', async () => {
    const at = await door()
    const body = bodyOf()
    for (const bad of [
      { ...body, also: 1 },
      { ...body, machine: '../vps' },
      { machine: 'vps', answer: { ...body.answer, task: '../../etc' } },
      { machine: 'vps', answer: { ...body.answer, allow: 'yes' } },
      {
        machine: 'vps',
        answer: { ...body.answer, pressed: { machine: 'vps', device: '0123456789abcdef' } },
      },
      { machine: 'vps' },
      null,
    ]) {
      expect((await at.post(bad)).status, JSON.stringify(bad)).toBe(400)
    }
    expect(at.sent).toEqual([])
  })
})

describe('one approval is answered once', () => {
  it('sends one press once, however often it is asked', async () => {
    const at = await door()
    const body = bodyOf()
    const first = saidOf(await at.post(body))
    const again = saidOf(await at.post(body))
    expect(again).toEqual(first)
    expect(at.sent).toHaveLength(1)
  })

  it('sends no second answer while the first may have arrived, from any device', async () => {
    const at = await door({
      send: async () => ({ came: 'unknown', said: 'vps has not said what came of it' }),
    })
    const body = bodyOf()
    expect(saidOf(await at.post(body))).toMatchObject({
      came: 'unknown',
      said: 'vps has not said what came of it',
    })
    // The same press asked again, another press, and the opposite of it.
    expect(saidOf(await at.post(body)).came).toBe('unknown')
    for (const over of [{}, { allow: false }]) {
      expect(saidOf(await at.post(bodyOf(over)))).toEqual({
        came: 'not',
        said: 'An answer was already sent to vps and may have arrived, so no second one was sent.',
        already: true,
      })
    }
    expect(at.sent).toHaveLength(1)
  })

  it('may be asked again once that machine said it was not done', async () => {
    const came: CameThere[] = [
      { came: 'not', said: 'vps: something changed while you were looking' },
      { came: 'done', said: 'vps: allowed Bash' },
    ]
    const at = await door({ send: async () => came.shift() as CameThere })
    expect(saidOf(await at.post(bodyOf())).came).toBe('not')
    expect(saidOf(await at.post(bodyOf())).came).toBe('done')
    expect(saidOf(await at.post(bodyOf())).said).toBe(
      'It was already answered from here, so nothing more was sent to vps.',
    )
    expect(at.sent).toHaveLength(2)
  })

  it('treats a throw on the way as not known, and says it at the machine', async () => {
    const at = await door({ send: () => Promise.reject(new Error('socket gone')) })
    expect(saidOf(await at.post(bodyOf())).came).toBe('unknown')
    expect(at.one.told.some((one) => one.type === 'warning')).toBe(true)
    expect(saidOf(await at.post(bodyOf())).came).toBe('not')
    expect(at.sent).toHaveLength(1)
  })

  it('is not sent again by a Tade that closed while it was asked', async () => {
    const home = await homeFor('there-closed')
    const held = links({ send: () => new Promise(() => {}) })
    const ctx = {
      there: held.there,
      surface: { ...OFF, enabled: true, acting: true, trustedHosts: [] },
      unlocked: true,
      rev: 0,
      origin: { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
      device: '0123456789abcdef',
      owner: false,
      now: NOW,
      request: 'r1',
      later: () => {},
      waitMs: 5,
    }
    const at = async (epoch: string) => {
      const receipts = new Receipts({ home, epoch })
      await receipts.open()
      return { ...ctx, receipts } as never
    }
    const body = bodyOf()
    const first = await new AnswersThere().answer(body, await at('one'))
    expect(first.body).toMatchObject({ came: 'unknown', asking: true })
    // Another start of Tade: the record says it was begun, and nothing of how it went.
    const after = await new AnswersThere().answer(body, await at('two'))
    expect(after.body).toMatchObject({ came: 'unknown' })
    expect(after.body).not.toHaveProperty('asking')
    expect(held.sent).toHaveLength(1)
  })
})

describe('one that takes a while', () => {
  it('is said to be asked still, then what came of it, in the page and the journal', async () => {
    const home = await homeFor('there-slow')
    let done = (_: CameThere) => {}
    const held = links({
      send: () =>
        new Promise((resolve) => {
          done = resolve
        }),
    })
    const receipts = new Receipts({ home, epoch: 'one' })
    const lines: { why: string }[] = []
    const ctx = {
      there: held.there,
      receipts,
      surface: { ...OFF, enabled: true, acting: true },
      unlocked: true,
      rev: 0,
      origin: { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
      device: '0123456789abcdef',
      owner: false,
      now: NOW,
      request: 'r1',
      later: (did: { why: string }) => lines.push(did),
      waitMs: 5,
    } as never
    const answers = new AnswersThere()
    const body = bodyOf()
    expect((await answers.answer(body, ctx)).body).toMatchObject({ came: 'unknown', asking: true })
    // Asked again while it is still being asked: nothing more is sent.
    expect((await answers.answer(body, ctx)).body).toMatchObject({ came: 'unknown', asking: true })
    done({ came: 'done', said: 'vps: allowed Bash' })
    const again = await answers.answer(body, { ...(ctx as object), waitMs: 2_000 } as never)
    expect(again.body).toEqual({ came: 'done', said: 'vps: allowed Bash' })
    expect(held.sent).toHaveLength(1)
    await expect.poll(() => lines.map((one) => one.why)).toEqual(['done'])
  })
})

describe('what the page is told of a machine', () => {
  it('says it may be answered from here only for one this machine links to that is up', () => {
    const at = (way: 'to' | 'from', state: 'up' | 'lost', answers: boolean) =>
      snapshotOf(input({ machines: [{ name: 'vps', way, state, since: NOW, answers }] }), NOW)
        .machines[0]?.answers
    expect(at('to', 'up', true)).toBe(true)
    expect(at('to', 'up', false)).toBeUndefined()
    expect(at('to', 'lost', true)).toBeUndefined()
    // One that links here is reached through its outbox, which may not allow a command.
    expect(at('from', 'up', true)).toBeUndefined()
  })
})

describe('the machine that holds the approval', () => {
  const ROUTE = ACTS.find((one) => one.verb === 'answer') as Route
  const pressed = { machine: 'vps', device: 'fedcba9876543210' }

  async function carried(owner: boolean, body: Record<string, unknown>) {
    const froms: From[] = []
    const receipts = new Receipts({ home: await homeFor('there-via'), epoch: 'one' })
    const ctx: Acted = {
      acting: actingStub({
        answer: async (call, from) => {
          froms.push(from)
          return { did: true, rev: call.was, said: 'allowed' }
        },
      }),
      receipts,
      surface: { ...OFF, enabled: true, acting: true },
      unlocked: true,
      rev: 0,
      origin: { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
      device: '00112233445566aa',
      owner,
      now: NOW,
      request: 'r1',
    }
    return { froms, answered: await carryOut(ROUTE, body, ctx) }
  }

  it('writes down who answered and from where, as the machine that carried it says', async () => {
    const { froms, answered } = await carried(true, { ...bodyOf().answer, pressed })
    expect(answered.refusal).toBeNull()
    const via = 'device fedcba9876543210 on vps'
    // The link is still whose act it is; the rest is its word beside it.
    expect(answered.did).toMatchObject({ device: '00112233445566aa', tool: 'answer', via })
    expect(froms).toEqual([{ how: 'remote', device: '00112233445566aa', via }])
  })

  it('takes that word from a machine’s link alone, and only in its own shape', async () => {
    const phone = await carried(false, { ...bodyOf().answer, pressed })
    expect(phone.answered.refusal?.error).toBe('malformed')
    expect(phone.froms).toEqual([])
    for (const bad of [{ ...pressed, machine: '../x' }, { ...pressed, device: 'a phone' }, 'vps']) {
      const no = await carried(true, { ...bodyOf().answer, pressed: bad })
      expect(no.answered.refusal?.error).toBe('malformed')
    }
    const plain = await carried(false, bodyOf().answer)
    expect(plain.answered.did).not.toHaveProperty('via')
  })
})
