import { describe, expect, it } from 'vitest'
import type { From } from '../src/acting.ts'
import { QUESTION, verbFor } from '../src/verbs.ts'
import {
  DISCARD,
  FINISHED,
  HARNESS,
  PERSONA,
  PRESS_VERBS,
  PROPOSAL,
  PUSH,
  RUN,
  SCHEDULE,
  SERVER,
  SKILL,
  WHERE,
} from '../src/verbs-presses.ts'
import { actingStub } from './harness.ts'

// The presses a device was missing, each read the way every verb is: a closed
// body, the target, `was`, and a closure that reaches exactly one method. The
// cross-products every verb is held to (a body of nothing, an extra field, no
// `was`) are `verbs.test.ts`'s; what is here is each one's own rules.

const KEYED = { key: 'abcdefgh12345678', rev: 4 }
const TASK = { task: 'tade/plan', was: 'p0', ...KEYED }
const PROJECT = { project: 'tade', was: 'o1', ...KEYED }
const MACHINE = { machine: 'here', was: 'r1', ...KEYED }

const parses = (verb: { read(body: unknown): { ok: boolean } }, body: object) => verb.read(body).ok

describe('the presses’ verbs', () => {
  it('are in the one table, so a route is built for each', () => {
    for (const verb of PRESS_VERBS) expect(verbFor(verb.name), verb.name).toBe(verb)
  })

  it('name a harness and nothing that could be run', () => {
    expect(parses(HARNESS, { ...TASK, harness: 'claude-code' })).toBe(true)
    for (const harness of ['', '../pi', 'pi; rm -rf ~', '-x', 'a b']) {
      expect(parses(HARNESS, { ...TASK, harness }), harness).toBe(false)
    }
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

  it('name a lesson and an action by the names the machine has, and nothing else', () => {
    expect(parses(SKILL, { ...MACHINE, name: 'small-commits', change: 'reject' })).toBe(true)
    expect(parses(SKILL, { ...MACHINE, name: '../x', change: 'activate' })).toBe(false)
    expect(parses(SKILL, { ...MACHINE, name: 'x', change: 'delete' })).toBe(false)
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

  it('use or leave a proposed persona by its name, and nothing else', () => {
    expect(parses(PERSONA, { ...MACHINE, name: 'researcher', decision: 'use' })).toBe(true)
    expect(parses(PERSONA, { ...MACHINE, name: 'researcher', decision: 'leave' })).toBe(true)
    expect(parses(PERSONA, { ...MACHINE, name: 'researcher', decision: 'delete' })).toBe(false)
    for (const name of ['', '../x', 'Researcher', 'a'.repeat(49)]) {
      expect(parses(PERSONA, { ...MACHINE, name, decision: 'use' }), name).toBe(false)
    }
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
    const got = HARNESS.read({ ...TASK, harness: 'pi' })
    if (!got.ok) throw new Error('that body did not parse')
    expect(got.asked).toMatchObject({ verb: 'harness', task: 'tade/plan', project: 'tade' })
    await got.asked.run(acting, from)
    expect(seen).toEqual([
      { verb: 'harness', call: { task: 'tade/plan', was: 'p0', harness: 'pi' }, from },
    ])
    const question = QUESTION.read({ ...MACHINE, id: 'a1b2c3d4', picked: 2, words: '' })
    if (!question.ok) throw new Error('that body did not parse')
    await question.asked.run(actingStub({ question: record('question') }), from)
    expect(seen.at(-1)).toEqual({
      verb: 'question',
      call: { was: 'r1', id: 'a1b2c3d4', picked: 2, words: '' },
      from,
    })
    const machine = FINISHED.read({ ...MACHINE, confirm: true })
    if (!machine.ok) throw new Error('that body did not parse')
    expect(machine.asked).toMatchObject({ machine: true, task: '', project: '' })
  })
})
