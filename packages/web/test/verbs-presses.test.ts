import { describe, expect, it } from 'vitest'
import type { From } from '../src/acting.ts'
import { QUESTION, verbFor } from '../src/verbs.ts'
import {
  DISCARD,
  FINISHED,
  HAND,
  PRESS_VERBS,
  PROPOSAL,
  PUSH,
  RUN,
  SCHEDULE,
  SERVER,
  WHERE,
} from '../src/verbs-presses.ts'
import { actingStub } from './harness.ts'

// The presses a device was missing, each read the way every verb is: a closed
// body, the target, `was`, and a closure that reaches exactly one method. The
// cross-products every verb is held to (a body of nothing, an extra field, no
// `was`) are `verbs.test.ts`'s; what is here is each one's own rules.

const KEYED = { key: 'abcdefgh12345678', rev: 4 }
const PROJECT = { project: 'tade', was: 'o1', ...KEYED }
const MACHINE = { machine: 'here', was: 'r1', ...KEYED }

const parses = (verb: { read(body: unknown): { ok: boolean } }, body: object) => verb.read(body).ok

describe('the presses’ verbs', () => {
  it('are in the one table, so a route is built for each', () => {
    for (const verb of PRESS_VERBS) expect(verbFor(verb.name), verb.name).toBe(verb)
  })

  it('decide proposed work only with what each decision needs, and a reason', () => {
    const base = {
      ...PROJECT,
      task: 'tade/plan',
      because: 'it is the next thing',
      on: '',
      message: '',
    }
    expect(parses(PROPOSAL, { ...base, decision: 'start' })).toBe(true)
    expect(parses(PROPOSAL, { ...base, decision: 'leave' })).toBe(true)
    // A wait needs what it waits on, and a hand-over needs who and what to say.
    expect(parses(PROPOSAL, { ...base, decision: 'after' })).toBe(false)
    expect(parses(PROPOSAL, { ...base, decision: 'after', on: 'tade/other' })).toBe(true)
    expect(parses(PROPOSAL, { ...base, decision: 'steer', on: 'tade/other' })).toBe(false)
    expect(
      parses(PROPOSAL, { ...base, decision: 'steer', on: 'tade/other', message: 'take this' }),
    ).toBe(true)
    // Nothing that does not go with the decision, and never itself.
    expect(parses(PROPOSAL, { ...base, decision: 'start', on: 'tade/other' })).toBe(false)
    expect(parses(PROPOSAL, { ...base, decision: 'start', message: 'x' })).toBe(false)
    expect(parses(PROPOSAL, { ...base, decision: 'after', on: 'tade/plan' })).toBe(false)
    expect(parses(PROPOSAL, { ...base, decision: 'start', because: '  ' })).toBe(false)
    expect(parses(PROPOSAL, { ...base, decision: 'go' })).toBe(false)
    expect(parses(PROPOSAL, { ...base, decision: 'start', task: 'shop/plan' })).toBe(false)
  })

  it('bring a removed agent’s work back alone, never with new words or a time', () => {
    const change = verbFor('todochange')
    if (!change) throw new Error('no such verb')
    const back = { ...MACHINE, item: 'tade/gone', back: 'tade/gone' }
    expect(parses(change, back)).toBe(true)
    expect(parses(change, { ...back, until: 0 })).toBe(false)
    expect(parses(change, { ...back, words: 'x' })).toBe(false)
    expect(parses(change, { ...MACHINE, item: 'tade/gone' })).toBe(false)
  })

  it('take two presses and a literal for what asking again does not undo', () => {
    for (const [verb, body] of [
      [FINISHED, MACHINE],
      [DISCARD, { ...PROJECT, task: 'tade/plan', name: 'plan.md', why: 'it is done with' }],
      [PUSH, { ...PROJECT, task: 'tade/plan' }],
    ] as const) {
      expect(parses(verb, { ...body, confirm: true }), verb.name).toBe(true)
      for (const confirm of [false, 'true', 1, null, undefined]) {
        expect(parses(verb, { ...body, confirm }), `${verb.name} ${String(confirm)}`).toBe(false)
      }
    }
  })

  it('never reach across projects', () => {
    expect(parses(PUSH, { ...PROJECT, task: 'shop/plan', confirm: true })).toBe(false)
    expect(
      parses(DISCARD, { ...PROJECT, task: 'shop/plan', name: 'a.md', why: 'x', confirm: true }),
    ).toBe(false)
    expect(parses(WHERE, { ...PROJECT, task: 'shop/plan', check: 'lint', here: true })).toBe(false)
  })

  it('name a check by its one-segment id, never a path into the config', () => {
    const body = { ...PROJECT, task: '', here: true }
    expect(parses(WHERE, { ...body, check: 'unit-tests' })).toBe(true)
    for (const check of ['', 'a.b', '../x', 'Lint', 'run_here.lint']) {
      expect(parses(WHERE, { ...body, check }), check).toBe(false)
    }
  })

  it('make a schedule only of words with no control character in its name or rule', () => {
    const body = { ...PROJECT, name: 'nightly', does: 'agent', words: 'tidy up', when: 'day 03:00' }
    expect(parses(SCHEDULE, body)).toBe(true)
    expect(parses(SCHEDULE, { ...body, name: 'a\u0000b' })).toBe(false)
    expect(parses(SCHEDULE, { ...body, when: 'day\n03:00' })).toBe(false)
    expect(parses(SCHEDULE, { ...body, words: ' ' })).toBe(false)
    expect(parses(SCHEDULE, { ...body, does: 'shell' })).toBe(false)
  })

  it('write a tool server down with what its transport takes, and nothing else', () => {
    const stdio = {
      ...MACHINE,
      name: 'linear',
      transport: 'stdio',
      command: 'npx',
      args: '-y linear-mcp',
      url: '',
      about: '',
    }
    expect(parses(SERVER, stdio)).toBe(true)
    expect(parses(SERVER, { ...stdio, command: '' })).toBe(false)
    expect(parses(SERVER, { ...stdio, url: 'https://x.example/mcp' })).toBe(false)
    const http = {
      ...stdio,
      transport: 'http',
      command: '',
      args: '',
      url: 'https://x.example/mcp',
    }
    expect(parses(SERVER, http)).toBe(true)
    expect(parses(SERVER, { ...http, url: 'file:///etc/passwd' })).toBe(false)
    expect(parses(SERVER, { ...http, command: 'sh' })).toBe(false)
    for (const name of ['', 'Linear', 'a/b', '-x', 'a'.repeat(41)]) {
      expect(parses(SERVER, { ...stdio, name }), name).toBe(false)
    }
  })

  it('name an action by the names the machine has, and nothing else', () => {
    const run = { ...MACHINE, extension: 'deps', action: 'update', project: '' }
    expect(parses(RUN, run)).toBe(true)
    expect(parses(RUN, { ...run, project: 'tade' })).toBe(true)
    expect(parses(RUN, { ...run, project: '../tade' })).toBe(false)
    expect(parses(RUN, { ...run, input: { x: 1 } })).toBe(false)
  })

  it('answer a tade_ask question by an option’s number or in words, never both', () => {
    const base = { ...MACHINE, id: 'a1b2c3d4' }
    expect(parses(QUESTION, { ...base, picked: 1, words: '' })).toBe(true)
    expect(parses(QUESTION, { ...base, picked: null, words: 'the staging key' })).toBe(true)
    // Exactly one of the two: a pick with words, or neither, is not an answer.
    expect(parses(QUESTION, { ...base, picked: 0, words: 'also this' })).toBe(false)
    expect(parses(QUESTION, { ...base, picked: null, words: '   ' })).toBe(false)
    expect(parses(QUESTION, { ...base, picked: -1, words: '' })).toBe(false)
    // The id is compared with the open ones, and is never a path or a line.
    for (const id of ['', '../x', 'a b', 'x'.repeat(81)]) {
      expect(parses(QUESTION, { ...base, id, picked: 0, words: '' }), id).toBe(false)
    }
    expect(parses(QUESTION, { ...base, task: 'tade/plan', picked: 0, words: '' })).toBe(false)
  })

  it('bind a question’s key to the question and the pick', () => {
    const one = QUESTION.read({ ...MACHINE, id: 'a1b2c3d4', picked: 0, words: '' })
    const two = QUESTION.read({ ...MACHINE, id: 'a1b2c3d4', picked: 1, words: '' })
    const other = QUESTION.read({ ...MACHINE, id: 'ffff0000', picked: 0, words: '' })
    if (!one.ok || !two.ok || !other.ok) throw new Error('those bodies did not parse')
    expect(one.asked).toMatchObject({ verb: 'question', machine: true, task: '', project: '' })
    expect(new Set([one.asked.payload, two.asked.payload, other.asked.payload]).size).toBe(3)
  })

  it('hands one Inbox item by key and revision, with no words from the app', async () => {
    const body = { ...MACHINE, item: 'asked:q1' }
    expect(parses(HAND, body)).toBe(true)
    expect(parses(HAND, { ...body, said: 'an unsent draft' })).toBe(false)
    const got = HAND.read(body)
    if (!got.ok) throw new Error('that hand body did not parse')
    expect(got.asked).toMatchObject({ verb: 'hand', machine: true, task: '', project: '' })
    const from: From = { how: 'remote', device: '00112233445566aa' }
    const seen: { call: unknown; from: From }[] = []
    await got.asked.run(
      actingStub({
        hand: (call, by) => {
          seen.push({ call, from: by })
          return Promise.resolve({ did: true, rev: 'r1', said: 'Handed.' })
        },
      }),
      from,
    )
    expect(seen).toEqual([{ call: { was: 'r1', item: 'asked:q1' }, from }])
  })

  it('reach their own method, with the provenance carried in', async () => {
    const from: From = { how: 'remote', device: '00112233445566aa' }
    const seen: { verb: string; call: unknown; from: From }[] = []
    const record =
      (verb: string) =>
      (call: unknown, by: From): Promise<{ did: boolean; rev: string; said: string }> => {
        seen.push({ verb, call, from: by })
        return Promise.resolve({ did: true, rev: 'x', said: 'ok' })
      }
    const acting = actingStub(
      Object.fromEntries(PRESS_VERBS.map((verb) => [verb.name, record(verb.name)])),
    )
    const got = FINISHED.read({ ...MACHINE, confirm: true })
    if (!got.ok) throw new Error('that body did not parse')
    expect(got.asked).toMatchObject({ verb: 'finished', machine: true, task: '', project: '' })
    await got.asked.run(acting, from)
    expect(seen).toEqual([{ verb: 'finished', call: { was: 'r1' }, from }])
    const question = QUESTION.read({ ...MACHINE, id: 'a1b2c3d4', picked: 2, words: '' })
    if (!question.ok) throw new Error('that body did not parse')
    await question.asked.run(actingStub({ question: record('question') }), from)
    expect(seen.at(-1)).toEqual({
      verb: 'question',
      call: { was: 'r1', id: 'a1b2c3d4', picked: 2, words: '' },
      from,
    })
  })

  it('hand their method what the body said, without the key, and nothing else', async () => {
    const from: From = { how: 'remote', device: '00112233445566aa' }
    const task = 'tade/plan'
    const project = { project: 'tade', was: 'o1' }
    const machine = { was: 'r1' }
    // Each verb's call as its method reads it; `confirm` is the press's and never the call's.
    const calls: Record<string, { call: Record<string, unknown>; confirm?: true }> = {
      proposal: {
        call: {
          ...project,
          task,
          decision: 'steer',
          because: 'it fits',
          on: 'tade/other',
          message: 'take this',
        },
      },
      later: { call: { ...machine, item: 'asked:1', when: 'morning' } },
      seen: { call: { ...machine, items: [{ item: 'asked:1', was: 'i1' }] } },
      dismiss: { call: { ...machine, item: 'stuck:1' } },
      todo: { call: { ...machine, item: task, confirmed: true } },
      todoadd: {
        call: { ...machine, words: 'call the printer', project: 'tade', whose: '', until: 0 },
      },
      todochange: { call: { ...machine, item: 'todo:0a1b2c3d', words: 'call them', until: 0 } },
      hand: { call: { ...machine, item: 'asked:1' } },
      leftovers: { call: { ...machine, task, decision: 'start' } },
      finished: { call: machine, confirm: true },
      quit: { call: { ...machine, job: 'j-0a1b2c' } },
      schedule: {
        call: { ...project, name: 'nightly', does: 'agent', words: 'tidy up', when: 'day 03:00' },
      },
      hush: { call: { ...project, clock: 'reviews' } },
      where: { call: { ...project, task, check: 'lint', here: false } },
      discard: { call: { ...project, task, name: 'plan.md', why: 'done with' }, confirm: true },
      server: {
        call: {
          ...machine,
          name: 'linear',
          transport: 'http',
          command: '',
          args: '',
          url: 'https://x.example/mcp',
          about: 'tickets',
        },
      },
      run: { call: { ...machine, extension: 'deps', action: 'update', project: 'tade' } },
      push: { call: { ...project, task }, confirm: true },
      approve: { call: { ...project, review: 412 }, confirm: true },
      resolve: { call: { ...project, review: 412, thread: 'PRRT_x1' } },
    }
    // A verb added to the table is asked for here too.
    expect(Object.keys(calls).sort()).toEqual(PRESS_VERBS.map((verb) => verb.name).sort())
    for (const verb of PRESS_VERBS) {
      const { call, confirm } = calls[verb.name] ?? { call: {} }
      const reading = verb.read({
        ...call,
        ...KEYED,
        ...(verb.on === 'machine' ? { machine: 'here' } : {}),
        ...(confirm ? { confirm } : {}),
      })
      if (!reading.ok) throw new Error(`${verb.name}'s body did not parse`)
      const seen: unknown[] = []
      const did = { did: true, rev: 'x', said: 'ok' }
      const method = (got: unknown, by: From) => {
        seen.push(got, by)
        return Promise.resolve(did)
      }
      // Every other method throws, so one that reached the wrong one says so.
      expect(await reading.asked.run(actingStub({ [verb.name]: method }), from)).toEqual(did)
      expect(seen, verb.name).toEqual([call, from])
    }
  })
})
