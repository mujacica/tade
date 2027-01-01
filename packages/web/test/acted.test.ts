import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { type Acted, carryOut } from '../src/acted.ts'
import {
  type From,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  OutOfScope,
  type ParkCall,
  TooMuch,
  Unsure,
  type WebActing,
} from '../src/acting.ts'
import { DevicesUnread } from '../src/devices.ts'
import { refuse } from '../src/errors.ts'
import { Receipts } from '../src/receipts.ts'
import { ACTS, type Route } from '../src/routes.ts'
import type { Surface } from '../src/surface.ts'
import type { ThreadActing } from '../src/verbs-threads.ts'
import { actingStub, homeFor } from './harness.ts'

// One act, end to end, with a real receipt store on disk and a window that
// answers whatever the test wants it to.
//
// **No sockets**, which is the whole reason `acted.ts` is its own file: the
// cases these are about — a repeat under load, a key reused for another
// payload, a window that died mid-act, a park that moved under the caller —
// are each one line of setup here and a paragraph of ceremony through HTTP.
// `acting.test.ts` does the door; this does the decisions.

const ROUTE: Route = ACTS[0] as Route

const SURFACE: Surface = {
  enabled: true,
  bind: 'loopback',
  port: 7654,
  trustedHosts: [],
  publicName: null,
  passkeyMs: 0,
  acting: true,
  talking: false,
  installing: false,
  keepsView: false,
  pushing: false,
  pushDetails: false,
}

const BODY = {
  task: 'tade/away-action-gate',
  parked: true,
  was: 'p0',
  key: 'abcdefgh12345678',
  rev: 4,
}

/** A window that does what the test says, and remembers being asked. */
function window_(
  over: { park?: (call: ParkCall, from: From) => Promise<Outcome>; unlocked?: boolean } = {},
): { acting: WebActing; calls: { call: ParkCall; from: From }[] } {
  const calls: { call: ParkCall; from: From }[] = []
  return {
    calls,
    acting: actingStub({
      unlocked: () => over.unlocked ?? true,
      park: (call, from) => {
        calls.push({ call, from })
        return (
          over.park?.(call, from) ??
          Promise.resolve<Outcome>({ did: true, rev: 'p1', said: 'set aside' })
        )
      },
    }),
  }
}

async function context(
  acting: WebActing,
  over: Partial<Acted> = {},
  what = 'acted',
): Promise<Acted> {
  const home = await homeFor(what)
  const receipts = new Receipts({ home, epoch: 'one' })
  await receipts.open()
  return {
    acting,
    receipts,
    surface: SURFACE,
    unlocked: true,
    rev: 4,
    origin: { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
    device: '00112233445566aa',
    now: Date.parse('2026-10-09T09:00:00.000Z'),
    request: 'req-1',
    ...over,
  }
}

describe('an act that goes through', () => {
  it('reaches the window once and answers with what is true now', async () => {
    const made = window_()
    const ctx = await context(made.acting, {}, 'acted-ok')
    const answered = await carryOut(ROUTE, BODY, ctx)
    expect(answered.refusal).toBeNull()
    expect(answered.body).toEqual({ did: true, rev: 'p1', said: 'set aside' })
    expect(made.calls).toHaveLength(1)
  })

  it('carries the device in as the provenance, never as the person', async () => {
    // Provenance at the act, one layer down: a remote act recorded as
    // `you` would make `historyFrom` count it as the person's own doing.
    const made = window_()
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-from'))
    expect(answered.refusal).toBeNull()
    expect(made.calls[0]?.from).toEqual({ how: 'remote', device: '00112233445566aa' })
  })

  it('writes a line naming the device, the verb and the task', async () => {
    const answered = await carryOut(ROUTE, BODY, await context(window_().acting, {}, 'acted-did'))
    expect(answered.did).toEqual({
      device: '00112233445566aa',
      tool: 'park',
      task: 'tade/away-action-gate',
      state: 'parked',
      why: 'done',
    })
  })

  it('says `nothing to do` where the window did nothing, rather than claiming it did', async () => {
    const made = window_({
      park: () => Promise.resolve<Outcome>({ did: false, rev: 'p1', said: 'already set aside' }),
    })
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-nothing'))
    expect(answered.did.why).toBe('nothing to do')
    expect(answered.body).toEqual({ did: false, rev: 'p1', said: 'already set aside' })
  })
})

describe('an answer to what is new in a thread', () => {
  const route = ACTS.find((one) => one.verb === 'catchup') as Route
  const body = {
    machine: 'here',
    was: '-',
    key: 'abcdefgh12345678',
    rev: 4,
    change: 'read',
    thread: 'topic:fan',
    line: 12,
  }
  const takes = () => {
    const catchup = vi.fn(async () => ({ did: true, rev: 'r1', said: 'Marked as read' }))
    const acting: WebActing & ThreadActing = { ...actingStub(), catchup }
    return { acting, catchup }
  }

  it('is carried out up to the line it names, as the device that gave it', async () => {
    const { acting, catchup } = takes()
    const answered = await carryOut(route, body, await context(acting, {}, 'acted-catch-up'))
    expect(answered.refusal).toBeNull()
    expect(catchup).toHaveBeenCalledWith(
      { act: 'read', thread: 'topic:fan', upTo: 12 },
      expect.objectContaining({ device: '00112233445566aa' }),
    )
  })

  it.each([
    ['read', body],
    ['keep', { ...body, change: 'keep' }],
    ['all', { ...body, change: 'all', thread: '', id: 'all-abcdef' }],
    ['undo', { ...body, change: 'undo', thread: '', line: undefined, id: 'all-abcdef' }],
  ])('is refused from a device that may only read: %s', async (change, asked) => {
    const { acting, catchup } = takes()
    const ctx = await context(acting, { unlocked: false }, `acted-catch-up-${change}`)
    expect((await carryOut(route, asked, ctx)).refusal?.error).toBe('locked')
    expect(catchup).not.toHaveBeenCalled()
  })
})

describe('what is written down whatever happened', () => {
  it('is a line for a refusal too, which is the case audit matters most', async () => {
    const made = window_()
    const ctx = await context(made.acting, { unlocked: false }, 'acted-refused')
    const answered = await carryOut(ROUTE, BODY, ctx)
    expect(answered.refusal?.error).toBe('locked')
    expect(answered.did).toEqual({
      device: '00112233445566aa',
      tool: 'park',
      task: 'tade/away-action-gate',
      state: 'refused',
      why: 'locked',
    })
    expect(made.calls).toEqual([])
  })

  it('is a line with no target for a body nobody could read', async () => {
    const answered = await carryOut(
      ROUTE,
      { ...BODY, parked: 'yes' },
      await context(window_().acting, {}, 'acted-malformed'),
    )
    expect(answered.refusal?.error).toBe('malformed')
    expect(answered.did).toEqual({
      device: '00112233445566aa',
      tool: 'park',
      task: '',
      state: 'refused',
      why: 'malformed',
    })
  })

  it('answers a route with no verb behind it as a `404`, telling nothing', async () => {
    const answered = await carryOut(
      { ...ROUTE, verb: 'exec' },
      BODY,
      await context(window_().acting, {}, 'acted-no-verb'),
    )
    expect(answered.refusal?.error).toBe('no_such')
    expect(answered.refusal?.status).toBe(404)
  })
})

describe('a repeat', () => {
  it('runs the verb once under load, and answers both calls the same', async () => {
    // Two presses, or one press and the phone's own retry. The second awaits
    // the first rather than parking anything twice.
    const made = window_({
      park: () =>
        new Promise<Outcome>((done) =>
          setTimeout(() => done({ did: true, rev: 'p1', said: 'set aside' }), 10),
        ),
    })
    const ctx = await context(made.acting, {}, 'acted-load')
    const [one, two] = await Promise.all([carryOut(ROUTE, BODY, ctx), carryOut(ROUTE, BODY, ctx)])
    expect(made.calls).toHaveLength(1)
    expect(one.body).toEqual(two.body)
    expect(one.refusal).toBeNull()
    expect(two.refusal).toBeNull()
  })

  it('answers from the record once the first has finished', async () => {
    const made = window_()
    const ctx = await context(made.acting, {}, 'acted-again')
    const one = await carryOut(ROUTE, BODY, ctx)
    const two = await carryOut(ROUTE, BODY, ctx)
    expect(made.calls).toHaveLength(1)
    expect(two.body).toEqual(one.body)
    expect(two.did.why).toBe('already done')
  })

  it('refuses the same key with an altered payload, and runs nothing', async () => {
    const made = window_()
    const ctx = await context(made.acting, {}, 'acted-reused')
    await carryOut(ROUTE, BODY, ctx)
    const altered = await carryOut(ROUTE, { ...BODY, parked: false }, ctx)
    expect(altered.refusal?.error).toBe('reused')
    expect(altered.refusal?.status).toBe(409)
    expect(made.calls).toHaveLength(1)
  })

  it('tells a repeat that arrived while the first was failing, rather than running it', async () => {
    // The `running` path's own catch: the first act is still going and is
    // about to fail, so the second must not be handed a second attempt. It
    // gets the same answer a later repeat would — `unsure`, because nothing
    // recorded what came of the first.
    const made = window_({
      park: () =>
        new Promise<Outcome>((_, failed) =>
          setTimeout(() => failed(new Error('the window went')), 10),
        ),
    })
    const ctx = await context(made.acting, {}, 'acted-load-fail')
    const [one, two] = await Promise.all([carryOut(ROUTE, BODY, ctx), carryOut(ROUTE, BODY, ctx)])
    expect(made.calls).toHaveLength(1)
    const answers = [one, two].map((answered) => answered.refusal?.error).sort()
    expect(answers).toEqual(['broke', 'unsure'])
  })

  it('is unsure, and runs nothing, when the window died in the middle of the first', async () => {
    // **The restart case, through the whole path.** The first act's `asked`
    // line is on disk; nothing recorded what came of it. A new lifetime reads
    // the file and refuses to do it again.
    const home = await homeFor('acted-restart')
    const first = new Receipts({ home, epoch: 'one' })
    await first.open()
    const died = window_({ park: () => Promise.reject(new Error('the window went')) })
    const broke = await carryOut(ROUTE, BODY, await context(died.acting, { receipts: first }))
    expect(broke.refusal?.error).toBe('broke')
    expect(broke.warning).toContain('could not carry out park')

    const next = new Receipts({ home, epoch: 'two' })
    await next.open()
    const made = window_()
    const after = await carryOut(ROUTE, BODY, await context(made.acting, { receipts: next }))
    expect(after.refusal?.error).toBe('unsure')
    expect(after.refusal?.status).toBe(409)
    expect(made.calls).toEqual([])
  })
})

describe('when the record cannot be written', () => {
  it('runs nothing, and says why where a person can read it', async () => {
    // **The order is the fail-closed story.** An act Tade cannot write down
    // beforehand is an act it would not be able to say anything true about
    // afterwards, so it does not happen — and the exception's words go in a
    // `warning`, never to the phone.
    const made = window_()
    const base = await homeFor('acted-nowrite')
    const file = join(base, 'not-a-folder')
    await writeFile(file, '')
    const receipts = new Receipts({ home: join(file, 'under'), epoch: 'one' })
    await receipts.open()
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, { receipts }))
    expect(answered.refusal?.error).toBe('broke')
    expect(answered.warning).toContain('could not write down that park was asked for')
    expect(answered.did.state).toBe('refused')
    expect(made.calls).toEqual([])
  })
})

describe('what the window says back', () => {
  it('turns a park that moved under the caller into a `gone` with the truth on it', async () => {
    // **The stale-screen case, and it is the guarantee rather than the key.**
    // The page redraws from `rev` instead of showing an error it cannot act on.
    const made = window_({
      park: () =>
        Promise.reject(new Moved('tade/x is parked now, which is not what you saw', 'p1')),
    })
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-moved'))
    expect(answered.refusal?.error).toBe('gone')
    expect(answered.refusal?.status).toBe(409)
    expect(answered.refusal?.rev).toBe('p1')
    // And the page's own sentence names no state: the next frame carries it.
    expect(answered.refusal?.said).toBe('something changed while you were looking')
  })

  it('says a sentence written for the page in place of the plain one', async () => {
    const made = window_({
      park: () => Promise.reject(new Moved('x.md moved', 'p1', 'It was written again today.')),
    })
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-told'))
    expect(answered.refusal).toMatchObject({
      error: 'gone',
      rev: 'p1',
      said: 'It was written again today.',
    })
  })

  it('turns a task that is not there into a `404`', async () => {
    const made = window_({ park: () => Promise.reject(new NotThere('no task file for tade/x')) })
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-nothere'))
    expect(answered.refusal?.error).toBe('no_such')
    expect(answered.warning).toBeNull()
  })

  it('turns a device that was not granted *that* into a `403`, with no hint', async () => {
    const made = window_({
      park: () => Promise.reject(new OutOfScope('tade/x came from outside this machine')),
    })
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-scope'))
    expect(answered.refusal?.error).toBe('out_of_scope')
    expect(answered.refusal?.status).toBe(403)
    // The door's own sentence stays at the machine: the page gets Tade's one
    // line about scope, and the reason goes nowhere near a phone.
    expect(answered.refusal?.said).not.toContain('outside this machine')
    expect(answered.warning).toBeNull()
  })

  it('turns something nothing here can do into the `404` a path nobody built gets', async () => {
    // **An off capability is not a thing to probe.** A harness that cannot
    // take a message, an agent that is not running — the page already has the
    // reason on the row and drew no control, so what reaches here is a crafted
    // call or a tab from before the agent stopped, and neither is owed a map
    // of the harness.
    const made = window_({ park: () => Promise.reject(new NotOffered('pi cannot do that')) })
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-offer'))
    expect(answered.refusal?.error).toBe('not_offered')
    expect(answered.refusal?.status).toBe(404)
    expect(answered.refusal?.said).toBe('there is nothing here by that name')
    expect(answered.warning).toBeNull()
  })

  it('turns too much to carry into a `413`, and never a truncation', async () => {
    const made = window_({ park: () => Promise.reject(new TooMuch('that is past 64000')) })
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-toobig'))
    expect(answered.refusal?.error).toBe('too_big')
    expect(answered.refusal?.status).toBe(413)
    expect(answered.warning).toBeNull()
  })

  it('writes a line for every one of those, under the device that asked', async () => {
    // **A refusal is the case the audit matters most in.** Each of the five
    // ways a verb can fail gets a line with the refusal's own word on it, so
    // a person reading back can see what a device asked for and what it got.
    for (const [error, thrown] of [
      ['gone', new Moved('moved', 'p1')],
      ['no_such', new NotThere('gone')],
      ['out_of_scope', new OutOfScope('not yours')],
      ['not_offered', new NotOffered('cannot')],
      ['too_big', new TooMuch('too much')],
      ['unread', new DevicesUnread(new Error('disk'))],
    ] as const) {
      const made = window_({ park: () => Promise.reject(thrown) })
      const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, `acted-${error}`))
      expect(answered.did, error).toMatchObject({
        device: '00112233445566aa',
        tool: 'park',
        task: 'tade/away-action-gate',
        state: 'refused',
        why: error,
      })
    }
  })

  it('turns anything else into a request id, with the detail in a warning', async () => {
    const made = window_({ park: () => Promise.reject(new Error('a disk full of nothing')) })
    const answered = await carryOut(ROUTE, BODY, await context(made.acting, {}, 'acted-broke'))
    expect(answered.refusal?.error).toBe('broke')
    expect(answered.refusal?.request).toBe('req-1')
    // The exception's words reach a person at the machine and never the phone.
    expect(answered.warning).toContain('a disk full of nothing')
    expect(answered.refusal?.said).not.toContain('disk')
  })

  it('leaves a `gone` able to be asked again, because nothing happened', async () => {
    // A refusal is not a completed act, so the same key with the same payload
    // is not answered from a record that says it worked — it meets the state
    // re-check again, which is the only thing that can say.
    let moved = true
    const made = window_({
      park: () =>
        moved
          ? Promise.reject(new Moved('moved', 'p1'))
          : Promise.resolve<Outcome>({ did: true, rev: 'p1', said: 'set aside' }),
    })
    const ctx = await context(made.acting, {}, 'acted-retry')
    expect((await carryOut(ROUTE, BODY, ctx)).refusal?.error).toBe('gone')
    moved = false
    expect((await carryOut(ROUTE, BODY, ctx)).refusal?.error).toBe('unsure')
  })
})

describe('an act about a whole project', () => {
  const CLOSE = ACTS.find((route) => route.verb === 'close') as Route
  const BODY_CLOSE = {
    project: 'tade',
    was: 'o1.c0',
    key: 'closekey12345678',
    rev: 4,
    confirm: true,
  }

  it('writes the project into the line, and never onto the event as a task', async () => {
    // A project is not a task, and a `web_did` carrying one as its task would
    // make every fold keyed by task read a task by that name.
    const acting = actingStub({
      close: () => Promise.resolve<Outcome>({ did: true, rev: 'o0.c1', said: 'closed it' }),
    })
    const ctx = await context(acting, {}, 'acted-project')
    const answered = await carryOut(CLOSE, BODY_CLOSE, ctx)
    expect(answered.refusal).toBeNull()
    expect(answered.did).toEqual({
      device: '00112233445566aa',
      tool: 'close',
      task: '',
      project: 'tade',
      state: 'closed the project',
      why: 'done',
    })
  })

  it('writes the project into a refusal too, which is the line audit matters most on', async () => {
    const ctx = await context(actingStub(), { unlocked: false }, 'acted-project-no')
    const answered = await carryOut(CLOSE, BODY_CLOSE, ctx)
    expect(answered.refusal?.error).toBe('locked')
    expect(answered.did).toMatchObject({
      tool: 'close',
      task: '',
      project: 'tade',
      state: 'refused',
    })
  })

  it('answers a repeat of the same key with the first answer, and runs the close once', async () => {
    let closes = 0
    const acting = actingStub({
      close: () => {
        closes++
        return Promise.resolve<Outcome>({ did: true, rev: 'o0.c1', said: 'closed it' })
      },
    })
    const ctx = await context(acting, {}, 'acted-project-again')
    await carryOut(CLOSE, BODY_CLOSE, ctx)
    const again = await carryOut(CLOSE, BODY_CLOSE, ctx)
    expect(again.body).toEqual({ did: true, rev: 'o0.c1', said: 'closed it' })
    expect(again.did.why).toBe('already done')
    expect(closes).toBe(1)
    // And the same key bound to another project is reused, never obeyed.
    const other = await carryOut(CLOSE, { ...BODY_CLOSE, project: 'shop' }, ctx)
    expect(other.refusal?.error).toBe('reused')
    expect(closes).toBe(1)
  })
})

describe('a comment on a review', () => {
  const COMMENT = ACTS.find((route) => route.verb === 'comment') as Route
  const SENT = {
    project: 'app',
    review: 412,
    thread: 'PRRT_1',
    as: 'mona',
    words: 'Exactly *this*',
    was: 'c1',
    key: 'commentkey123456',
    rev: 4,
  }
  const PUBLIC = { scheme: 'https', host: 'tade.example.com', listener: 'public' } as const
  function writing(answer: () => Promise<Outcome>) {
    const calls: object[] = []
    const acting = actingStub({
      unlocked: () => true,
      comment: (call) => {
        calls.push(call)
        return answer()
      },
    })
    return { calls, acting }
  }
  const posted = () => Promise.resolve<Outcome>({ did: true, rev: 'c2', said: 'Posted.' })

  it('reaches the window as it was typed, and the journal without its words', async () => {
    const { acting, calls } = writing(posted)
    const answered = await carryOut(COMMENT, SENT, await context(acting, {}, 'comment-ok'))
    expect(answered.body).toMatchObject({ did: true })
    const { key: _key, rev: _rev, ...typed } = SENT
    expect(calls).toEqual([typed])
    expect(answered.did).toMatchObject({
      tool: 'comment',
      state: 'wrote a comment on a review',
    })
    expect(JSON.stringify(answered.did)).not.toContain('Exactly')
  })

  it('is never posted twice by one key, and never under it with other words', async () => {
    const { acting, calls } = writing(posted)
    const ctx = await context(acting, {}, 'comment-twice')
    await carryOut(COMMENT, SENT, ctx)
    expect((await carryOut(COMMENT, SENT, ctx)).did.why).toBe('already done')
    for (const over of [{ words: 'Other' }, { thread: '' }, { review: 9 }, { as: 'lee' }])
      expect((await carryOut(COMMENT, { ...SENT, ...over }, ctx)).refusal?.error).toBe('reused')
    expect(calls).toHaveLength(1)
  })

  it('stays not known where the window could not say, however often it is asked', async () => {
    const { acting, calls } = writing(() => Promise.reject(new Unsure('it took too long')))
    const ctx = await context(acting, {}, 'comment-unsure')
    for (let n = 0; n < 3; n += 1) {
      const answered = await carryOut(COMMENT, SENT, ctx)
      expect(answered.refusal?.error).toBe('unsure')
      expect(answered.warning).toBeNull()
    }
    expect(calls).toHaveLength(1)
  })

  it('is refused to a page not trusted, a read-only device and while locked', async () => {
    const { acting, calls } = writing(posted)
    const CLEAR = { scheme: 'http', host: '10.0.0.4', listener: 'private' } as const
    for (const [over, error] of [
      [{ origin: CLEAR }, 'locked'],
      [{ unlocked: false }, 'locked'],
    ] as const) {
      const ctx = await context(acting, over as Partial<Acted>, `comment-${error}`)
      expect((await carryOut(COMMENT, SENT, ctx)).refusal?.error, error).toBe(error)
    }
    expect(calls).toEqual([])
  })

  it('goes through at the public door with no passkey of its own: the login was the door’s', async () => {
    // Two doors (decided 16 Dec): a device that reached an act there logged in
    // with its passkey (`proven`, `guard.ts`), and is then the terminal.
    const { acting, calls } = writing(posted)
    const ctx = await context(
      acting,
      {
        origin: PUBLIC,
        surface: {
          ...SURFACE,
          publicName: PUBLIC.host,
          trustedHosts: [PUBLIC.host],
          passkeyMs: 3_600_000,
        },
      },
      'comment-public',
    )
    expect((await carryOut(COMMENT, SENT, ctx)).refusal).toBeNull()
    expect(calls).toHaveLength(1)
  })
})
