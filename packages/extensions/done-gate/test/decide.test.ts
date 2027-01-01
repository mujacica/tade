import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core'
import { ExtensionHost, type ExtensionWorkbench, type GateSaid } from '@tade/extensions-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { deciderOf, lookedAt, redsBefore } from '../src/decide.ts'
import { doneGateExtension } from '../src/extension.ts'
import { forgetJournals } from '../src/journal.ts'
import { type Finished, type Line, readRecord, writeLine } from '../src/record.ts'

// Who settles a red verdict. The runs here are written down rather than run:
// what is under test is who is asked, who is believed, and whose decision the
// record says it was.

afterEach(() => forgetJournals())

const TASK = 'shop/plans'
const AT = Date.parse('2026-12-30T10:00:00Z')

async function redRun(home: string, over: Partial<Finished> & { ask?: string } = {}) {
  const { ask = 'order the plans', ...rest } = over
  const run = rest.run ?? 'r1'
  const folder = join(home, 'runs', run)
  mkdirSync(join(folder, 'shots'), { recursive: true })
  writeFileSync(
    join(folder, 'verdict.json'),
    JSON.stringify({
      ask,
      points: [
        { id: 'p1', point: 'in order', grade: 'done', evidence: 'in order' },
        { id: 'p2', point: 'fits a phone', grade: 'looks wrong', evidence: 'clipped' },
        { id: 'p3', point: 'has a title', grade: 'not done', evidence: 'none' },
      ],
      shots: [{ file: 'plans-phone.png', size: 'phone' }],
    }),
  )
  const line: Finished = {
    kind: 'finished',
    at: AT,
    task: TASK,
    run,
    state: 'failed',
    summary: '1 done, 1 not done, 1 looks wrong',
    usd: null,
    folder,
    decides: 'orchestrator',
    ...rest,
  }
  await writeLine(home, line)
  return line
}

function journal(home: string, ...lines: [string, Record<string, unknown>, number?][]) {
  const text = lines.map(([type, detail, at = AT + 60_000], seq) =>
    JSON.stringify({ seq, ts: new Date(at).toISOString(), type, task: null, detail } as TadeEvent),
  )
  writeFileSync(join(home, 'events.jsonl'), `${text.join('\n')}\n`)
  forgetJournals()
}

async function world(settings: Record<string, unknown> = {}) {
  const home = tmp('tade-dg-decide-')
  const bin = join(home, 'bin')
  mkdirSync(join(home, 'runner', 'node_modules', '.bin'), { recursive: true })
  mkdirSync(bin)
  writeFileSync(join(home, 'runner', 'node_modules', '.bin', 'playwright-mcp'), '')
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 })
  const host = await ExtensionHost.load({
    builtin: [doneGateExtension],
    config: {
      extensions: { 'done-gate': { enabled: true, runner: join(home, 'runner'), ...settings } },
      projects: { shop: { root: home } },
    },
    home,
    env: { PATH: bin },
  })
  const questions: { question: string; options: readonly string[]; about?: string }[] = []
  const gates: GateSaid[] = []
  const sent: string[] = []
  const tade: ExtensionWorkbench = {
    pid: 1,
    lanes: () => [],
    agents: () => [],
    startAgent: async () => {
      throw new Error('it starts no agent')
    },
    ask: async (one) => {
      questions.push(one)
    },
    gate: async (_task, said) => {
      gates.push(said)
    },
    sendBack: async (task, words) => {
      sent.push(words)
      return { task, again: false }
    },
  }
  const look = () =>
    host.look('done-gate.finished', {
      project: 'shop',
      input: {},
      since: null,
      turnedOn: new Date(AT).toISOString(),
      tade,
    })
  const call = (tool: string, input: Record<string, unknown>) =>
    host.call(tool, { task: TASK, ...input }, { caller: { kind: 'orchestrator' }, tade })
  return { home, host, tade, questions, gates, sent, look, call }
}

describe('whose a red is', () => {
  it('is the orchestrator’s unless the setting says the person, and the person’s where it says neither', () => {
    expect(deciderOf({})).toBe('orchestrator')
    expect(deciderOf({ decides: 'orchestrator' })).toBe('orchestrator')
    expect(deciderOf({ decides: 'person' })).toBe('person')
    expect(deciderOf({ decides: 'nobody' })).toBe('person')
  })

  it('says a value it does not know rather than running on it', async () => {
    const { host } = await world({ decides: 'me' })
    expect(host.list()[0]).toMatchObject({ state: 'needs setup' })
    expect(host.list()[0]?.problem).toMatch(/say orchestrator or person/)
  })

  it('tells the orchestrator the points, where the evidence is and what each answer does', async () => {
    const w = await world()
    const run = await redRun(w.home)
    const [found] = (await w.look()).found
    expect(found?.detail).toContain('fits a phone: clipped')
    expect(found?.detail).toContain(`${run.folder}/verdict.json`)
    expect(found?.detail).toContain(`${run.folder}/shots`)
    for (const one of ['done_gate_send_back', 'done_gate_overrule', 'leave it', 'done_gate_pass'])
      expect(found?.yours).toContain(one)
    expect(w.questions).toEqual([])
    expect(w.host.orchestratorPrompt()).toMatch(/A red verdict is yours to decide/)
  })

  it('is an Inbox item where the person decides, one judged before the setting said so too', async () => {
    const w = await world({ decides: 'person' })
    await redRun(w.home, { run: 'theirs' })
    const [found] = (await w.look()).found
    expect(found?.yours).toBeUndefined()
    expect(w.questions).toHaveLength(1)
    expect(w.questions[0]).toMatchObject({ about: `blocked:${TASK}` })
    // It was the orchestrator's when it was judged: the task waits on the person from here.
    expect(w.gates).toMatchObject([{ kind: 'passed', run: 'theirs' }])
    expect(w.host.orchestratorPrompt()).toMatch(/A red verdict is the person’s to decide/)
    await expect(w.call('done_gate_send_back', { said: 'fix it' })).rejects.toThrow(/person's/)
    expect(w.sent).toEqual([])
  })
})

describe('settling one', () => {
  it('overrules as the orchestrator, naming what it looked at', async () => {
    const w = await world()
    await redRun(w.home)
    const over = { point: 'all', said: 'the clip is the scroll shadow' }
    await expect(w.call('done_gate_overrule', over)).rejects.toThrow(/plans-phone\.png/)
    await expect(w.call('done_gate_overrule', { ...over, looked: 'the shots' })).rejects.toThrow(
      /name what you looked at/,
    )
    await expect(
      w.call('done_gate_overrule', { point: 'all', looked: 'plans-phone.png' }),
    ).rejects.toThrow(/say why/)
    await w.call('done_gate_overrule', { ...over, looked: 'plans-phone.png' })
    const settled = (await readRecord(w.home)).at(-1)
    expect(settled).toMatchObject({
      kind: 'settled',
      how: 'overruled',
      decided: 'orchestrator',
      looked: 'plans-phone.png',
    })
    expect(w.gates.at(-1)).toMatchObject({ kind: 'settled', decided: 'orchestrator' })
    expect((await w.look()).found).toEqual([])
    await expect(w.call('done_gate_send_back', { said: 'fix it' })).rejects.toThrow(/already/)
    const status = await w.call('done_gate_status', {})
    expect(status.text).toMatch(/overruled by the orchestrator/)
  })

  it('is the person’s only on a line of theirs said since the verdict', async () => {
    const w = await world()
    await redRun(w.home)
    journal(
      w.home,
      ['said', { text: 'send that back' }, AT - 60_000],
      ['question_answered', { id: 'other', answer: 'Overrule it', picked: 1, by: 'you' }],
      ['question_answered', { id: 'q', answer: 'ship it', by: 'orchestrator' }],
    )
    for (const person of ['send that back', 'Overrule it', 'ship it'])
      await expect(w.call('done_gate_send_back', { person })).rejects.toThrow(/nothing the person/)
    journal(w.home, ['said', { text: 'Send that back, the title is missing' }])
    await w.call('done_gate_send_back', { person: 'send that back' })
    expect((await readRecord(w.home)).at(-1)).toMatchObject({
      kind: 'settled',
      decided: 'person',
      said: 'Send that back, the title is missing',
    })
    expect(w.sent[0]).toMatch(/The person sent this back/)
  })

  it('passes one to the person, which is then theirs until they hand it back', async () => {
    const w = await world()
    await redRun(w.home)
    await w.call('done_gate_pass', { why: 'whether the shadow looks right is taste' })
    expect(w.questions[0]?.question).toMatch(/passed this to you: whether the shadow/)
    expect(w.gates).toMatchObject([{ kind: 'passed' }])
    expect((await w.look()).found[0]?.yours).toBeUndefined()
    await expect(w.call('done_gate_pass', { why: 'again' })).rejects.toThrow(/already/)
    await expect(w.call('done_gate_send_back', { said: 'fix it' })).rejects.toThrow(/person's/)
    journal(w.home, ['inbox_handed', { keys: [`blocked:${TASK}`], said: 'you decide' }])
    await w.call('done_gate_send_back', { said: 'fix it' })
    expect((await readRecord(w.home)).at(-1)).toMatchObject({ decided: 'orchestrator' })
  })

  it('is never an agent’s to settle, its own least of all', async () => {
    const w = await world()
    await redRun(w.home)
    const agent = { kind: 'agent' as const, task: TASK, project: 'shop', cwd: w.home }
    const offered = w.host.specs('agent').map((one) => one.name)
    for (const tool of ['done_gate_overrule', 'done_gate_send_back', 'done_gate_pass']) {
      expect(offered).not.toContain(tool)
      await expect(
        w.host.call(tool, { task: TASK, point: 'all', why: 'x' }, { caller: agent }),
      ).rejects.toThrow(/not offered to agents/)
    }
    expect((await readRecord(w.home)).map((one) => one.kind)).toEqual(['finished'])
  })
})

describe('red again', () => {
  it('counts the reds before on the same ask, through a task made again from its record', async () => {
    const w = await world()
    await redRun(w.home, { run: 'r1' })
    await redRun(w.home, { run: 'other', ask: 'something else' })
    await writeLine(w.home, {
      kind: 'settled',
      at: AT,
      task: TASK,
      run: 'r1',
      how: 'sent back',
      said: '',
      by: 'orchestrator',
      to: `${TASK}-again`,
    })
    await redRun(w.home, { run: 'r2', task: `${TASK}-again` })
    const record: Line[] = await readRecord(w.home)
    const before = await redsBefore(record, `${TASK}-again`, 'order the plans', 'r2')
    expect(before.map((one) => one.run)).toEqual(['r1'])
    const found = (await w.look()).found.find((one) => one.key === 'done-gate:r2')
    expect(found?.yours).toMatch(/second red on the same ask/)
    expect(w.sent).toEqual([])
    expect(readFileSync(join(w.home, 'done-gate', 'runs.jsonl'), 'utf8')).toContain('"r2"')
  })
})

describe('two looks at one commit', () => {
  const began = (run: string, at: number, task = TASK): Line => ({ kind: 'started', at, task, run })

  it('counts two runs that went on at once as one red, and one after the other as two', async () => {
    // `tade/background-jobs-open`, 1 Jan 2027: one commit, two runs 4 seconds apart, both red.
    const home = tmp('tade-dg-twins-')
    await writeLine(home, began('r1', AT))
    await writeLine(home, began('r2', AT + 4_000))
    await redRun(home, { run: 'r1', at: AT + 120_000 })
    await redRun(home, { run: 'r2', at: AT + 125_000 })
    const reds = async (run?: string) =>
      (await redsBefore(await readRecord(home), TASK, 'order the plans', run)).map((one) => one.run)
    expect(await reds()).toEqual(['r1'])
    // The second is not "red again": its twin is the same red.
    expect(await reds('r2')).toEqual([])
    // Red after it was worked on again really is a second one.
    await writeLine(home, began('r3', AT + 600_000))
    await redRun(home, { run: 'r3', at: AT + 700_000 })
    expect(await reds('r3')).toEqual(['r1'])
    expect(await reds()).toEqual(['r1', 'r3'])
  })

  it('finds the verdict a commit has for an ask, and none for another ask, a look that could not, or work sent back', async () => {
    const home = tmp('tade-dg-looked-')
    await redRun(home, { run: 'r1', commit: 'abc' })
    const at = async (commit: string, ask: string) =>
      (await lookedAt(await readRecord(home), commit, ask))?.run.run ?? null
    expect(await at('abc', 'order the plans')).toBe('r1')
    expect(await at('abc', 'something else')).toBeNull()
    expect(await at('def', 'order the plans')).toBeNull()
    await redRun(home, { run: 'r2', commit: 'def', state: 'cancelled' })
    expect(await at('def', 'order the plans')).toBeNull()
    await writeLine(home, {
      kind: 'settled',
      how: 'sent back',
      by: 'the orchestrator',
      at: AT + 1,
      task: TASK,
      run: 'r1',
      said: 'again',
      to: TASK,
    })
    expect(await at('abc', 'order the plans')).toBeNull()
  })

  it('settles every task one verdict is on, and tells it once', async () => {
    const w = await world()
    await redRun(w.home, { commit: 'abc' })
    await redRun(w.home, { commit: 'abc', task: 'shop/twin', at: AT + 1_000 })
    const settled: string[] = []
    const gate = w.tade.gate
    w.tade.gate = async (task, said) => {
      if (said.kind === 'settled') settled.push(task)
      await gate?.(task, said)
    }
    expect((await w.look()).found).toHaveLength(1)
    await w.call('done_gate_overrule', {
      point: 'all',
      said: 'the clip is the shot’s own edge',
      looked: 'plans-phone.png',
    })
    expect(settled).toEqual([TASK, 'shop/twin'])
    expect((await w.look()).found).toEqual([])
  })
})
