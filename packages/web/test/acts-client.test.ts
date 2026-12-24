import { describe, expect, it } from 'vitest'
import {
  actsOf,
  afterAnswer,
  bodyFor,
  confirms,
  NEEDS,
  NOT_WHOLE,
  reloadAllowed,
  shownWhole,
  standingOf,
} from '../src/assets/acts.js'
import { draftStore, reasonFor } from '../src/assets/talk.js'
import * as errors from '../src/errors.ts'
import { ERRORS } from '../src/errors.ts'
import { VERBS, verbFor } from '../src/verbs.ts'
import { sentWhole } from '../src/whole.ts'
import { task } from './fixtures.ts'

// The page's own rules about what it offers, and the two copies held equal.
//
// A browser cannot import a `.ts` file and this repository has no build step,
// so which scope each verb needs exists in `verbs.ts` for the machine and in
// `acts.js` for the page. The alternative is a bundler for one table. What
// makes two copies safe is this file: the same table through both, asserted
// equal — the pattern `live.js`/`stream.ts` already uses.
//
// The rest is what a renderer cannot be tested for in this repository. There is
// no DOM in its `lib` and no jsdom in its lockfile, so the *decisions* a
// control makes are pure functions in `acts.js` and this is where they are
// asked — and `scripts/browser-desk.ts` drives the nodes they build in a real
// browser, with a real tap and a real keyboard.

const ROW = {
  id: 'sentry/away-steer',
  rev: 'p0.a1.q0.g1.f0.kready',
  parked: false,
  approval: { id: 'req-1', tool: 'Bash', since: '2026-10-09T00:00:00.000Z' },
  can: [
    { verb: 'answer', how: 'now' },
    { verb: 'steer', how: 'next-turn' },
  ],
  cannot: [{ verb: 'queue', why: 'it is not queued work' }],
}

const BOTH = { steer: true }

/** The verbs about a task that a press on its page sends. */
const SENT = ['answer', 'steer', 'queue', 'place', 'done', 'park', 'stop']

describe('what kind of act each verb is, written twice', () => {
  it('agrees with the verb table, verb for verb', () => {
    // **Both directions.** A verb the page knows and the table does not is a
    // control that is always refused; a verb the table has and the page does
    // not is one nobody can reach from a phone. Either is silent.
    expect(Object.keys(NEEDS).sort()).toEqual(VERBS.map((verb) => verb.name).sort())
    for (const verb of VERBS) expect(NEEDS[verb.name], verb.name).toBe(verb.needs)
  })
})

describe('what this device may draw', () => {
  it('may ask for everything on a paired device, and nothing off a row', () => {
    // Every paired device is the person's own.
    const all = {
      steer: true,
      ask: true,
      agents: true,
      projects: true,
    }
    expect(actsOf({ device: 'dev_7f3a9c21' })).toEqual(all)
    expect(actsOf({ device: 'dev_7f3a9c21', clear: false })).toEqual(all)
  })

  it('draws Reload only for the owner, never a server guest', () => {
    expect(reloadAllowed({ device: 'dev_7f3a9c21', role: 'owner' })).toBe(true)
    for (const role of ['admin', 'member', 'viewer']) {
      expect(reloadAllowed({ device: 'dev_7f3a9c21', role })).toBe(false)
    }
    expect(reloadAllowed({ device: 'dev_7f3a9c21', owner: false })).toBe(false)
  })

  it('draws nothing for a session that is not there, or one paired in the clear', () => {
    // A device paired over plain HTTP reads and never acts, so a control drawn
    // for it would be present and refused on every row.
    const none = {
      steer: false,
      ask: false,
      agents: false,
      projects: false,
    }
    for (const session of [null, undefined, { device: 'dev_7f3a9c21', clear: true }]) {
      expect(actsOf(session), JSON.stringify(session)).toEqual(none)
    }
  })
})

describe('whether one control is drawn, and what is said instead', () => {
  it('says nothing at all about a verb on a device that cannot act', () => {
    // **`off` draws no reason**: a device paired in the clear reads and never
    // acts, and every control on it is absent.
    const none = actsOf({ device: 'dev_7f3a9c21', clear: true })
    expect(standingOf('steer', ROW, none)).toEqual({ kind: 'off', why: '' })
    expect(standingOf('answer', ROW, none)).toEqual({ kind: 'off', why: '' })
  })

  it('draws the row’s own reason where the thing cannot be done', () => {
    expect(standingOf('queue', ROW, BOTH)).toEqual({
      kind: 'no',
      why: 'it is not queued work',
    })
  })

  it('carries how it would happen, so a wait is said before somebody types', () => {
    expect(standingOf('steer', ROW, BOTH)).toEqual({ kind: 'yes', how: 'next-turn', why: '' })
    expect(standingOf('answer', ROW, BOTH)).toEqual({ kind: 'yes', how: 'now', why: '' })
  })

  it('is `no` with no sentence for a verb the row mentions in neither list', () => {
    // A row from an older server, or one this page knows a verb the projection
    // does not. **Absent**, which is the safe direction: a control drawn on a
    // row that said nothing about it is one nothing could carry out.
    expect(standingOf('done', ROW, BOTH)).toEqual({ kind: 'no', why: '' })
    expect(standingOf('park', { can: [], cannot: [] }, BOTH)).toEqual({ kind: 'no', why: '' })
  })

  it('is `no` for a row with no lists at all, and never throws', () => {
    for (const row of [{}, { can: null, cannot: null }]) {
      expect(standingOf('park', row, BOTH).kind, JSON.stringify(row)).toBe('no')
    }
  })
})

describe('what a press sends', () => {
  it('echoes the row’s own revision, for every verb', () => {
    // **The whole of the optimistic concurrency, from the page's side.** An
    // act that did not carry what the screen said could not be refused for
    // being out of date, and a verb added without it would be the one that
    // undoes somebody's decision at the keyboard.
    for (const verb of SENT) {
      const body = bodyFor(verb, ROW, 'abcdefgh12345678', 7, {})
      expect(body.was, verb).toBe(ROW.rev)
      expect(body.task, verb).toBe(ROW.id)
      expect(body.key, verb).toBe('abcdefgh12345678')
      expect(body.rev, verb).toBe(7)
    }
  })

  it('sends a body every verb will actually parse', () => {
    // The two tables meeting: what the page builds, read by the verb that
    // receives it. A field spelled differently on one side is a `malformed`
    // that no test in either package would otherwise catch.
    const typed = {
      allow: true,
      said: 'try the other migration',
      change: 'pause',
      summary: 'it runs',
      from: 2,
      before: '',
    }
    for (const verb of SENT) {
      const body = bodyFor(verb, ROW, 'abcdefgh12345678', 7, typed)
      const found = verbFor(verb)
      expect(found, verb).not.toBeNull()
      expect(found?.read(body).ok, `${verb}: ${JSON.stringify(body)}`).toBe(true)
    }
  })

  it('retells queued work from its menu with the queued work’s revision, and the verb reads it', () => {
    // The menu item carries the revision (`queuedRev`), not the row's: the
    // retelling is refused when what it is told moved, not when the row did.
    for (const [change, words] of [
      ['told', 'do it in two steps'],
      ['waits', ''],
    ]) {
      const body = bodyFor('retell', ROW, 'abcdefgh12345678', 7, { was: 'w-1', change, words })
      expect(body).toEqual({
        project: 'sentry',
        was: 'w-1',
        key: 'abcdefgh12345678',
        rev: 7,
        task: 'sentry/away-steer',
        change,
        words,
      })
      expect(verbFor('retell')?.read(body).ok, change).toBe(true)
    }
  })

  it('starts fresh and raises the call cap from a menu item’s `with`, and the verbs read them', () => {
    const fresh = bodyFor('start', ROW, 'k'.repeat(8), 0, { fresh: 'true' })
    expect(fresh).toMatchObject({ task: ROW.id, fresh: true })
    expect(verbFor('start')?.read(fresh).ok).toBe(true)
    const calls = bodyFor('budget', ROW, 'k'.repeat(8), 0, { calls: 'true' })
    expect(calls).toMatchObject({ task: ROW.id, calls: true })
    expect(verbFor('budget')?.read(calls).ok).toBe(true)
  })

  it('sends a steer to be read now with `now`, a plain one without, and the verb reads both apart', () => {
    const now = bodyFor('steer', ROW, 'k'.repeat(8), 0, { said: 'stop', now: true })
    const plain = bodyFor('steer', ROW, 'k'.repeat(8), 0, { said: 'stop' })
    expect(now).toMatchObject({ said: 'stop', now: true })
    expect(plain).not.toHaveProperty('now')
    const read = (body: unknown) => {
      const got = verbFor('steer')?.read(body)
      if (!got?.ok) throw new Error('not read')
      return got.asked
    }
    // Read now or at the turn's next boundary are two acts, never one.
    expect(read(now).payload).not.toBe(read(plain).payload)
  })

  it('toggles the park the way the row says it is', () => {
    expect(bodyFor('park', { ...ROW, parked: false }, 'k'.repeat(8), 0, {}).parked).toBe(true)
    expect(bodyFor('park', { ...ROW, parked: true }, 'k'.repeat(8), 0, {}).parked).toBe(false)
  })

  it('names the approval the row is showing, and never just any', () => {
    expect(bodyFor('answer', ROW, 'k'.repeat(8), 0, { allow: false })).toMatchObject({
      approval: 'req-1',
      allow: false,
    })
    // No approval on the row means no id to send: the machine refuses it, and
    // the page never drew the control anyway.
    expect(bodyFor('answer', { ...ROW, approval: null }, 'k'.repeat(8), 0, {}).approval).toBe('')
  })

  it('carries a confirmation that has no shape meaning *do not*', () => {
    for (const verb of ['done', 'stop']) {
      expect(bodyFor(verb, ROW, 'k'.repeat(8), 0, {}).confirm, verb).toBe(true)
    }
  })

  it('never sends an order, a path, a command or a prompt', () => {
    // The shape of every `never remote` line, asked of the page this time: a
    // body the page could build with one of these in it is a body the machine
    // would refuse, and the honest place to find that out is here.
    for (const verb of SENT) {
      const body = bodyFor(verb, ROW, 'k'.repeat(8), 0, { order: ['a/b'], path: '/etc', cmd: 'ls' })
      for (const name of ['order', 'path', 'cmd', 'prompt', 'model', 'scopes']) {
        expect(name in body, `${verb} sent ${name}`).toBe(false)
      }
    }
  })
})

describe('a command that is not shown whole', () => {
  const asking = (command: { text: string; notShown: number } | null) => ({
    approval: { id: 'req-1', tool: 'Bash', since: '2026-10-09T00:00:00.000Z', command },
  })
  const COMMANDS = [
    { command: { text: 'npm install', notShown: 0 }, whole: true },
    { command: { text: 'npm inst', notShown: 3 }, whole: false },
    { command: { text: '', notShown: 0 }, whole: false },
    { command: { text: ' \n', notShown: 0 }, whole: false },
    { command: null, whole: false },
  ]

  it('is never one that may be allowed, nor is nothing waiting at all', () => {
    for (const { command, whole } of COMMANDS)
      expect(shownWhole(asking(command)), JSON.stringify(command)).toBe(whole)
    expect(shownWhole(null)).toBe(false)
    expect(shownWhole({ approval: null })).toBe(false)
  })

  it('is decided the same by the page and by the machine, in the same words', () => {
    for (const { command, whole } of COMMANDS) {
      expect(shownWhole(asking(command))).toBe(whole)
      expect(sentWhole(asking(command))).toBe(whole)
    }
    expect(NOT_WHOLE).toBe(errors.NOT_WHOLE)
    expect(errors.refuse('not_whole').said).toBe(NOT_WHOLE)
  })
})

describe('what happens to what somebody typed', () => {
  it('keeps it on every refusal, and clears it only on what happened', () => {
    // **The line somebody would write the other way round.** A `409` is the
    // world having moved; throwing away a paragraph typed on a phone because
    // of it is the one failure they cannot undo.
    expect(afterAnswer({ status: 200, body: { said: 'written down' } }, '')).toEqual({
      ok: true,
      clear: true,
      said: 'written down',
      moved: false,
      trouble: null,
    })
    for (const error of ERRORS) {
      const came = afterAnswer({ status: 409, body: { error } }, 'something changed')
      expect(came.clear, error).toBe(false)
      expect(came.said, error).toBe('something changed')
      // Trouble is drawn as trouble, except the world having moved, which is news.
      expect(came.trouble === null, error).toBe(error === 'gone' || error === 'stale')
    }
  })

  it('says Tade’s own sentence, never an empty one', () => {
    expect(afterAnswer({ status: 200, body: {} }, '').said).toBe('done')
    expect(afterAnswer(null, 'the network went').said).toBe('the network went')
    expect(afterAnswer(undefined, 'the network went').clear).toBe(false)
  })

  it('tells a world that moved apart from a failure, because the page apologises for one', () => {
    expect(afterAnswer({ status: 409, body: { error: 'gone' } }, 'x').moved).toBe(true)
    expect(afterAnswer({ status: 409, body: { error: 'stale' } }, 'x').moved).toBe(true)
    expect(afterAnswer({ status: 500, body: { error: 'broke' } }, 'x').moved).toBe(false)
  })
})

describe('which presses ask again first', () => {
  it('is the one that asking again does not undo, and the two that cut something off', () => {
    // Marking work finished starts whatever waits on it, which pressing the
    // same thing twice does not undo, so it takes a second tap. Stopping an
    // agent cuts off the turn it was in and closing a project takes its own
    // settings with it, so they take a second tap too.
    expect(SENT.filter((verb) => confirms(verb))).toEqual(['done', 'stop'])
    expect(confirms('close')).toBe(true)
    expect(confirms('add')).toBe(false)
  })
})

describe('the lifecycle, on a phone', () => {
  it('sends what each of the two declares, the literal included, and the row\u2019s own revision', () => {
    // A row as the wire carries one, with its revision on it.
    const row = { ...task(), rev: 'p0.a0.q0.g1.f0.knone.lrunning.r1' }
    expect(bodyFor('stop', row, 'k'.repeat(16), 7, {})).toEqual({
      task: row.id,
      was: row.rev,
      key: 'k'.repeat(16),
      rev: 7,
      confirm: true,
    })
    const project = { name: 'tade', rev: 'o1.c3' }
    expect(bodyFor('close', project, 'k'.repeat(16), 7, {})).toEqual({
      project: 'tade',
      was: 'o1.c3',
      key: 'k'.repeat(16),
      rev: 7,
      confirm: true,
    })
    // And the server reads each of them, so the page sends nothing it refuses.
    for (const [verb, made] of [
      ['stop', bodyFor('stop', row, 'k'.repeat(16), 7, {})],
      ['close', bodyFor('close', project, 'k'.repeat(16), 7, {})],
    ] as const) {
      expect(verbFor(verb)?.read(made).ok, verb).toBe(true)
    }
  })
})

describe('the Desk\u2019s presses on a project', () => {
  const project = {
    name: 'tade',
    rev: 'o1.c3',
    desk: { queue: { rev: 'q0.n2' }, clocks: [{ id: 'nightly', rev: 's0.n1' }] },
  }

  it('echoes the revision of the thing each is about, and sends what its verb parses', () => {
    const key = 'k'.repeat(16)
    const made = {
      add: bodyFor('add', project, key, 7, { words: 'write the notes' }),
      queues: bodyFor('queues', project, key, 7, { change: 'pause' }),
      clock: bodyFor('clock', project, key, 7, { clock: project.desk.clocks[0], change: 'pause' }),
    }
    const doc = { task: 'tade/plan', name: 'plan.md', rev: 'd1.u' }
    const decide = bodyFor('decide', project, key, 7, { doc, decision: 'nothing' })
    const every = { project: 'tade', key, rev: 7 }
    expect(made.add).toEqual({ ...every, was: 'o1.c3', words: 'write the notes' })
    // The queue's own and the schedule's own: a project that opened since has neither moved.
    expect(made.queues).toEqual({ ...every, was: 'q0.n2', change: 'pause' })
    expect(made.clock).toEqual({ ...every, was: 's0.n1', clock: 'nightly', change: 'pause' })
    expect(decide).toEqual({
      ...every,
      was: 'd1.u',
      task: 'tade/plan',
      name: 'plan.md',
      decision: 'nothing',
      said: '',
    })
    const tree = { task: 'tade/plan', rev: 'k1' }
    const finish = {
      check: bodyFor('check', project, key, 7, { tree: { task: '', rev: 'k0' } }),
      overrule: bodyFor('overrule', project, key, 7, {
        tree,
        scope: 'this task',
        hours: 4,
        reason: 'the network is down',
      }),
      merge: bodyFor('merge', project, key, 7, { review: { number: 412, rev: 'm1' } }),
    }
    // What each names is the tree's own and the review's own, never the project's.
    expect(finish.check).toEqual({ ...every, was: 'k0', task: '' })
    expect(finish.overrule).toMatchObject({ was: 'k1', task: 'tade/plan', hours: 4 })
    expect(finish.merge).toEqual({ ...every, was: 'm1', review: 412, confirm: true })
    for (const [verb, body] of Object.entries({ ...made, decide, ...finish }))
      expect(verbFor(verb)?.read(body).ok, verb).toBe(true)
  })

  it('sends a revision no machine can agree with where an older one sent none', () => {
    const { desk: _, ...older } = project
    const body = bodyFor('queues', older, 'k'.repeat(16), 7, { change: 'pause' })
    expect(verbFor('queues')?.read(body).ok).toBe(false)
  })
})

// The conversation screen's own rules, as far as they can be asked offline.
//
// **What a browser is the only place for is named rather than claimed.** A tap
// on a real target, a real `Enter` on a focused button, and a `<textarea>`
// still holding its value after a `409` are `scripts/browser-desk.ts`'s, and that
// harness reports `unrun` with a reason on a machine with no browser. What is
// here is the three decisions that are functions: why there is no box, what a
// line says, and what survives a navigation.
describe('the conversation screen', () => {
  it('says why there is no box, and says a different thing for each reason', () => {
    // Three absences and three sentences, because what to do about each is
    // different: turn a setting on, pair again over https, or wait. A page that said
    // *you cannot do that* to all three would send somebody to the wrong
    // place twice out of three times.
    expect(reasonFor(null)).toContain('not turned on for this machine')
    expect(reasonFor({ mine: false, busy: false, rev: 'b0', whose: null })).toContain(
      'reads and never sends',
    )
    expect(reasonFor({ mine: true, busy: true, rev: 'b1', whose: 'you' })).toBe(
      'Tade is answering the person at the machine.',
    )
    expect(reasonFor({ mine: true, busy: true, rev: 'b1', whose: 'device aa11' })).toContain(
      'device aa11',
    )
    // And nothing at all where there is a box, so the reason cannot be left
    // over from the last frame.
    expect(reasonFor({ mine: true, busy: false, rev: 'b0', whose: null })).toBe('')
    // Before the first snapshot nothing has been read, and *not turned on* would
    // be the page's empty store said as the machine's setting.
    expect(reasonFor(undefined)).toBe('')
  })

  it('keeps a half-typed message across a navigation, and lets a send clear it', () => {
    // A navigation is the one moment the page replaces a region, which is
    // right — and losing a half-written message to it is the same failure as a
    // refusal clearing the box.
    const draft = draftStore()
    expect(draft.get()).toBe('')
    draft.set('is the refund flow still red')
    expect(draft.get()).toBe('is the refund flow still red')
    draft.set('')
    expect(draft.get()).toBe('')
    // Anything that is not words is nothing, so a cleared box cannot leave
    // `undefined` where a string is read.
    draft.set(undefined)
    expect(draft.get()).toBe('')
  })
})
