import type { Ui } from '@tade/app'
import { type ReadinessFacts, readiness, type StepId } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { checklist, walkSteps } from '../src/commands/setup-steps.ts'

// Which steps a run asks: the first run only the three, `tade setup` by hand
// the rest as well.

const FRESH: ReadinessFacts = {
  configExists: false,
  projects: [],
  cwd: '/src/shop',
  cwdIsRepo: true,
  loggedIn: false,
  apiKeys: [],
  orchestratorModel: null,
  driver: 'pty',
  driverOk: true,
  missing: [
    { command: 'git', title: 'git', why: 'every task', optional: false, install: { cannot: '' } },
  ],
  extensions: [{ name: 'deps', title: 'Dependencies', chosen: false }],
  keysWanted: [{ extension: 'sentry', title: 'Sentry', problem: 'it needs a token' }],
  unattended: { user: 'you', linger: false, unit: null },
}

/** What answering a step makes true. */
const DONE: Partial<Record<StepId, Partial<ReadinessFacts>>> = {
  programs: { missing: [] },
  project: { projects: ['shop'] },
  model: { loggedIn: true, orchestratorModel: 'claude-opus-5' },
  judge: { judgeChosen: true },
  extensions: { extensions: [{ name: 'deps', title: 'Dependencies', chosen: true }] },
  keys: { keysWanted: [] },
}

async function walk(
  over: Partial<ReadinessFacts>,
  how: { firstRun?: boolean; more?: number; stopAt?: StepId } = {},
) {
  let facts = { ...FRESH, ...over }
  const asked: string[] = []
  const questions: string[] = []
  const ui = {
    say: () => {},
    choose: async (question: string) => {
      questions.push(question)
      return how.more ?? 0
    },
  } as unknown as Ui
  const ended = await walkSteps(ui, how.firstRun ?? false, {
    steps: () => readiness(facts),
    ask: async (id) => {
      asked.push(id)
      facts = { ...facts, ...DONE[id] }
      return id === how.stopAt ? 'stop' : undefined
    },
    watches: async () => {
      asked.push('watches')
    },
  })
  return { asked, questions, ended }
}

const THREE = { ...DONE.programs, ...DONE.project, ...DONE.model }

describe('the first run', () => {
  it('asks a fresh machine for programs, a project and a model, and nothing else', async () => {
    const { asked, questions, ended } = await walk({}, { firstRun: true })
    expect(asked).toEqual(['programs', 'project', 'model'])
    expect(questions).toEqual([])
    expect(ended).toBe('later')
  })

  it('skips what is done already', async () => {
    const some = await walk({ ...DONE.programs, ...DONE.project }, { firstRun: true })
    expect(some.asked).toEqual(['model'])
    expect((await walk(THREE, { firstRun: true })).asked).toEqual([])
  })

  it('stops where nothing after a trouble can work', async () => {
    const native = [
      { module: 'node-pty', blocking: true, clause: 'it cannot run', fix: 'pnpm rebuild' },
    ]
    const { asked, ended } = await walk({ native }, { firstRun: true, stopAt: 'native' })
    expect(asked).toEqual(['native'])
    expect(ended).toBe('stopped')
  })
})

describe('`tade setup` by hand', () => {
  const REST = ['judge', 'extensions', 'keys', 'unattended', 'watches']

  it('offers the rest after the three', async () => {
    const { asked, questions, ended } = await walk({})
    expect(questions).toEqual(['Go through the rest of setting up now?'])
    expect(asked).toEqual(['programs', 'project', 'model', ...REST])
    expect(ended).toBe('all')
  })

  it('leaves the rest for another time when told to', async () => {
    const { asked, ended } = await walk({}, { more: 1 })
    expect(asked).toEqual(['programs', 'project', 'model'])
    expect(ended).toBe('later')
  })

  it('goes straight to the rest where the three are done', async () => {
    const { asked, questions } = await walk(THREE)
    expect(questions).toEqual([])
    expect(asked).toEqual(REST)
  })

  it('asks nothing of a machine that has answered everything', async () => {
    const all = { ...THREE, ...DONE.judge, ...DONE.extensions, ...DONE.keys, unattended: undefined }
    expect(await walk(all)).toEqual({ asked: [], questions: [], ended: 'all' })
  })
})

describe('the checklist', () => {
  it('lists the three on a first run, and anything else only where Tade cannot run', () => {
    const ids = (over: Partial<ReadinessFacts>, short: boolean) =>
      checklist(readiness({ ...FRESH, ...over }), short).map((step) => step.id)
    expect(ids({}, true)).toEqual(['native', 'programs', 'project', 'model'])
    expect(ids({ driverOk: false }, true)).toContain('workspace')
    expect(ids({}, false)).toContain('judge')
  })
})
