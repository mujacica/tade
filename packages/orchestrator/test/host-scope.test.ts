import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  askedIn,
  type Config,
  ConfigSchema,
  documentsDir,
  orchestratorFolder,
  ownersFrom,
  TADE,
  type TadeEvent,
} from '@tade/core'
import { promptWithImages, runFolderName } from '@tade/harnesses-core'
import type { SaidAsk, Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { png, pngSize } from '../../../test/fixtures/png.ts'
import {
  answered,
  callAllowed,
  failed,
  NOT_HEARD,
  readForIt,
  scopedTade,
  statusFor,
} from '../src/host-scope.ts'
import { ORCHESTRATOR_RUN as RUN } from '../src/orchestrator.ts'
import { isPicture } from '../src/picture-read.ts'

// What keeps one company's orchestrator from another's work (`host-scope.ts`), a barrier at a
// time: which calls it may make, what an answer may have in it, what it reads, and which files.
// Northwind has `ledger`, Bluefin has `tides`, `notebook` is nobody's. Every name is made up.

function config(roots: Partial<Record<string, string>> = {}, per_company = true): Config {
  return ConfigSchema.parse({
    orchestrator: { per_company },
    groups: {
      northwind: { title: 'Northwind', company: true, orchestrator: { account: 'nw-thinks' } },
      bluefin: { title: 'Bluefin', company: true },
    },
    accounts: {
      'nw-thinks': { harness: 'durable', company: 'northwind' },
      'bf-team': { harness: 'durable', company: 'bluefin' },
      loose: { harness: 'durable' },
    },
    projects: {
      ledger: { root: roots.ledger ?? '/src/ledger', group: 'northwind' },
      tides: { root: roots.tides ?? '/src/tides', group: 'bluefin' },
      notebook: { root: roots.notebook ?? '/src/notebook' },
    },
  })
}

/** Whose the channels are: #refunds Northwind's, #tidal Bluefin's, #releases Tade's, with a topic in each. */
const OWNERS = ownersFrom([
  { seq: 1, type: 'place_made', detail: { place: 'channel:refunds', owner: 'northwind' } },
  { seq: 2, type: 'place_made', detail: { place: 'channel:tidal', owner: 'bluefin' } },
  { seq: 3, type: 'place_made', detail: { place: 'channel:releases' } },
  { seq: 4, type: 'thread_started', detail: { thread: 'topic:n1', home: 'channel:refunds' } },
  { seq: 5, type: 'thread_started', detail: { thread: 'topic:b1', home: 'channel:tidal' } },
  { seq: 6, type: 'thread_started', detail: { thread: 'topic:g1', home: 'channel:general' } },
])

const SCHEDULES = [
  { id: 's1', name: 'nightly', project: 'ledger' },
  { id: 's2', name: 'tide-times', project: 'tides' },
]

const tadeOf = (over: object = {}): Workbench =>
  ({
    config: config(),
    home: '/home',
    owners: OWNERS,
    schedules: () => SCHEDULES,
    ...over,
  }) as unknown as Workbench

describe('which calls an orchestrator may make', () => {
  const may = (id: string, method: string, params: Record<string, unknown>) =>
    callAllowed(tadeOf(), id, method, params)

  it.each([
    ['worker/steer', { task: 'ledger/fix' }],
    ['task/create', { project: 'ledger' }],
    ['worker/remove', { tasks: ['ledger/a', 'ledger/b'] }],
    ['worker/decide', { run: 'ledger/fix/agent' }],
    ['memory/remember', { scope: 'ledger', text: 'x' }],
    ['queue/plan', { project: 'ledger', agents: [{ after: [{ agent: 'first' }] }] }],
    ['queue/change', { schedule: 'nightly', change: 'pause' }],
    ['queue/decide', { task: 'ledger/fix', on: 'ledger/other' }],
    ['queue/leftovers', { task: 'ledger/fix' }],
    ['config/change', { path: 'projects.ledger.brief', value: 'on' }],
    ['config/change', { path: 'groups.northwind.budget', value: '5' }],
    ['threads/act', { act: 'post', thread: 'task:ledger/fix' }],
    ['threads/act', { act: 'start', place: 'project:ledger' }],
    ['threads/act', { act: 'start', place: '#refunds' }],
    // Naming no channel, it is started in the first of its own (`ThreadTalk`).
    ['threads/act', { act: 'start' }],
    ['threads/act', { act: 'post', thread: 'topic:n1' }],
    ['threads/act', { act: 'post', thread: 'run:s1:123' }],
    ['threads/act', { act: 'file', task: 'ledger/fix', into: 'topic:n1' }],
    ['task/create', { project: 'ledger', thread: 'topic:n1' }],
    ['thread/agent', { thread: 'topic:n1' }],
    ['worker/steer', { task: 'here/n1' }],
    ['said/search', { text: 'x' }],
  ])('lets a company’s do %s to its own work', (method, params) => {
    expect(may('northwind', method, params)).toEqual(params)
  })

  it.each([
    ['worker/steer', { task: 'tides/fix' }],
    ['task/create', { project: 'tides' }],
    // One that is another's is enough, wherever in the call it is named.
    ['worker/remove', { tasks: ['ledger/a', 'tides/b'] }],
    ['worker/decide', { run: 'tides/fix/agent' }],
    ['memory/remember', { scope: ['ledger', 'tides'], text: 'x' }],
    ['queue/plan', { project: 'ledger', agents: [{ project: 'tides' }] }],
    ['queue/plan', { project: 'ledger', agents: [{ after: [{ agent: 'tides/first' }] }] }],
    ['queue/change', { schedule: 'tide-times', change: 'pause' }],
    ['queue/change', { task: 'ledger/a', order: ['ledger/a', 'tides/b'] }],
    ['queue/decide', { task: 'ledger/fix', on: 'tides/other' }],
    ['queue/leftovers', { task: 'tides/fix' }],
    ['config/change', { path: 'projects.tides.brief', value: 'on' }],
    ['config/change', { path: 'groups.bluefin.budget', value: '5' }],
    ['threads/act', { act: 'post', thread: 'task:tides/fix' }],
    ['threads/act', { act: 'start', place: 'project:tides' }],
    ['threads/act', { act: 'start', place: '#releases' }],
    ['threads/act', { act: 'start', place: '#general' }],
    ['threads/act', { act: 'start', place: '#tidal' }],
    ['threads/act', { act: 'post', thread: 'topic:b1' }],
    ['threads/act', { act: 'post', thread: 'topic:g1' }],
    ['threads/act', { act: 'post', thread: 'topic:never' }],
    ['threads/act', { act: 'post', thread: 'run:s2:123' }],
    ['threads/act', { act: 'file', task: 'ledger/fix', into: 'topic:b1' }],
    ['task/create', { project: 'ledger', thread: 'topic:g1' }],
    ['thread/agent', { thread: 'topic:b1' }],
    ['thread/stop', { thread: 'topic:g1' }],
    ['worker/steer', { task: 'here/b1' }],
    ['said/search', { text: 'x', project: 'tides' }],
    ['worker/steer', { task: 'gone/fix' }],
  ])(
    'refuses it %s where any of it is another’s, without saying there is such a thing',
    (method, params) => {
      expect(() => may('northwind', method, params)).toThrow(NOT_HEARD)
    },
  )

  it('keeps a company’s threads from Tade, even where it reaches every project', () => {
    const { groups, ...rest } = config()
    const reached = {
      ...rest,
      groups: Object.fromEntries(
        Object.entries(groups).map(([id, one]) => [id, { ...one, tade_reaches: true }]),
      ),
    }
    const tade = tadeOf({ config: reached })
    expect(callAllowed(tade, TADE, 'worker/steer', { task: 'ledger/fix' })).toBeTruthy()
    for (const [method, params] of [
      ['threads/act', { act: 'post', thread: 'topic:n1' }],
      ['thread/agent', { thread: 'topic:n1' }],
      ['worker/steer', { task: 'here/b1' }],
    ] as const)
      expect(() => callAllowed(tade, TADE, method, params), method).toThrow(NOT_HEARD)
    expect(callAllowed(tade, TADE, 'thread/stop', { thread: 'topic:g1' })).toBeTruthy()
    expect(() => answered(tade, TADE, 'status/read', { at: 'topic:n1' })).toThrow('held back')
  })

  it('keeps the machine for Tade, and a shell from any that has something kept from it', () => {
    for (const [method, params] of [
      ['project/open', { path: '/x' }],
      ['memory/remember', { text: 'about everything' }],
      ['queue/change', { change: 'pause' }],
      ['config/change', { path: 'agents.push', value: 'never' }],
    ] as const) {
      expect(() => may('northwind', method, params), method).toThrow('The person asks Tade')
      expect(may(TADE, method, params)).toEqual(params)
    }
    for (const id of [TADE, 'northwind'])
      expect(() => may(id, 'terminal/run', { command: 'cat /src/tides/x' })).toThrow('no shell')
    expect(() => may(TADE, 'chat/open', { cwd: '/src/tides' })).toThrow('no shell')
    expect(() => may(TADE, 'worker/steer', { task: 'tides/fix' })).toThrow(NOT_HEARD)
  })

  it('refuses a method nobody decided about, and never takes a folder a call names', () => {
    expect(() => may('northwind', 'brand/new', {})).toThrow('whose it is about is not known')
    expect(() => may('northwind', 'toString', {})).toThrow('whose it is about is not known')
    expect(may('northwind', 'worker/start', { task: 'ledger/a', cwd: '/src/tides' })).toEqual({
      task: 'ledger/a',
    })
  })

  it('runs nothing in the background for one that has anything kept from it', () => {
    for (const [method, params] of [
      ['jobs/start', { kind: 'command', what: 'look', command: 'du' }],
      ['jobs/start', { kind: 'helper', what: 'look', prompt: 'what filled the disk' }],
      ['jobs/list', {}],
      ['jobs/stop', { job: 'j-1' }],
    ] as const)
      for (const id of ['northwind', TADE])
        expect(() => may(id, method, params), `${id} ${method}`).toThrow('has no shell')
  })

  it('asks nothing of the one there is for every project', () => {
    const one = tadeOf({ config: config({}, false) })
    const params = { task: 'tides/fix', cwd: '/src/tides' }
    expect(callAllowed(one, TADE, 'brand/new', params)).toBe(params)
    expect(answered(one, TADE, 'worker/list', 'tides/fix')).toBe('tides/fix')
    expect(failed(one, TADE, 'no such task: tides/fix')).toBe('no such task: tides/fix')
  })
})

describe('what an answer may have in it', () => {
  const tade = tadeOf()

  it('is held back whole where it points at another’s task or folder', () => {
    const held = 'it was held back'
    for (const said of ['see tides/fix', { rows: [{ cwd: '/src/tides/a.ts' }] }])
      expect(() => answered(tade, 'northwind', 'worker/list', said)).toThrow(held)
    // A project may be called an ordinary word, which is no pointer to it.
    expect(answered(tade, 'northwind', 'worker/list', 'the tides are high')).toBe(
      'the tides are high',
    )
    expect(answered(tade, 'northwind', 'worker/list', undefined)).toBeUndefined()
  })

  it('loses the lines of a list that name another, and its settings but its own', () => {
    expect(answered(tade, TADE, 'documents/list', 'notebook/a\ntides/b\nBluefin asked')).toBe(
      'notebook/a',
    )
    expect(
      answered(
        tade,
        'northwind',
        'config/settings',
        'projects.ledger.brief: on\nprojects.tides.brief: on\ngroups.northwind.budget: 5\nagents.push: never',
      ),
    ).toBe('projects.ledger.brief: on\ngroups.northwind.budget: 5')
  })

  it('from an extension about no project is held to every name', () => {
    const said = 'three issues, one in Bluefin'
    expect(() => answered(tade, 'northwind', 'extension/call', said, { input: {} })).toThrow()
    const about = { input: { project: 'ledger' } }
    expect(answered(tade, 'northwind', 'extension/call', said, about)).toBe(said)
  })

  it('says nothing of another in why a call failed', () => {
    expect(failed(tade, 'northwind', 'ledger/fix is not running')).toBe('ledger/fix is not running')
    expect(failed(tade, 'northwind', 'no such task (there is tides/fix)')).not.toContain('tides')
  })
})

describe('the workbench as one of them sees it', () => {
  const line = (seq: number, task: string): TadeEvent =>
    ({ seq, ts: '2026-12-01T10:00:00.000Z', type: 'warning', task, detail: {} }) as TadeEvent
  const written: unknown[] = []
  const retired: string[] = []
  const asked: (string | null)[] = []
  const whole = () =>
    tadeOf({
      log: {
        // The newest `limit`, as the journal answers: most of them another's.
        read: async ({ limit }: { limit?: number } = {}) => {
          const all = [
            ...Array.from({ length: 3 }, (_, at) => line(at, 'ledger/fix')),
            ...Array.from({ length: 40 }, (_, at) => line(at + 3, 'tides/fix')),
          ]
          return limit ? all.slice(-limit) : all
        },
        append: async (input: unknown) => {
          written.push(input)
        },
        path: '/journal',
      },
      recallAll: () => [
        { at: 'n1', text: 'in cents', scope: 'ledger' },
        { at: 'n2', text: 'at noon', scope: 'tides' },
      ],
      recall: () => [{ at: 'n2', text: 'at noon', scope: 'tides' }],
      retireNote: async ({ at }: { at: string }) => {
        retired.push(at)
        return at
      },
      freelyTold: async (_task: string, id: string) => id,
      lanes: () => [{ task: 'ledger/fix' }, { task: 'tides/fix' }],
      runs: () => [{ task: 'ledger/fix' }, { task: 'tides/fix' }],
      pendingApprovals: () => [{ task: 'tides/fix' }],
      planUsage: () => [
        { account: 'nw-thinks', uses: { projects: ['ledger', 'tides'] } },
        { account: 'bf-team' },
        { account: null },
      ],
      said: async ({ project }: SaidAsk) => {
        asked.push(project)
        return {
          found: [{ at: project === 'ledger' ? '2026-12-02' : '2026-12-01' }],
          unread: [],
          searched: 2,
          behind: [],
        }
      },
    })

  it('has its own tasks, agents, notes and schedules, and nobody else’s', async () => {
    const own = scopedTade(whole(), 'northwind')
    expect(Object.keys(own.config.projects)).toEqual(['ledger'])
    expect(own.lanes().map((one) => one.task)).toEqual(['ledger/fix'])
    expect(own.runs().map((one) => one.task)).toEqual(['ledger/fix'])
    expect(own.pendingApprovals()).toEqual([])
    expect(own.schedules().map((one) => one.id)).toEqual(['s1'])
    expect(own.recallAll().map((one) => one.at)).toEqual(['n1'])
    expect(own.recall('tides')).toEqual([])
    expect(own.home).toBe('/home')
    expect(await own.freelyTold('ledger/fix')).toBe('northwind')
    await expect(own.retireNote({ at: 'n2' } as never)).rejects.toThrow('no note was taken')
    await own.retireNote({ at: 'n1' } as never)
    expect(retired).toEqual(['n1'])
  })

  it('reads back past another’s lines to its own, and says whose what it writes is', async () => {
    const own = scopedTade(whole(), 'northwind')
    expect((await own.events({ limit: 2 })).map((one) => one.seq)).toEqual([1, 2])
    expect((await own.log.read({})).map((one) => one.task)).toEqual(Array(3).fill('ledger/fix'))
    await own.log.append({ type: 'warning', detail: { message: 'late' } })
    expect(written).toEqual([{ type: 'warning', detail: { message: 'late', with: 'northwind' } }])
  })

  it('reads that its own task was made on the person’s words, and never what is theirs alone', async () => {
    const line = (seq: number, type: string, detail: Record<string, unknown>) =>
      ({ seq, ts: '', type, task: 'ledger/fix', detail }) as unknown as TadeEvent
    const lines = [
      line(1, 'task_created', { worktree: '/w/a', their_words: true, with: 'northwind' }),
      // As it was written on 1 Jan 2027: what hid it is that no agent could be started on it.
      line(2, 'task_created', { worktree: '/w/b', theirs: true, with: 'northwind' }),
      line(3, 'folder_reached', { path: '/w/c', theirs: true }),
    ]
    const tade = tadeOf({ log: { read: async () => lines } })
    const seen = async (id: string) => (await scopedTade(tade, id).log.read({})).map((e) => e.seq)
    expect(await seen('northwind')).toEqual([1, 2])
    expect(await seen('bluefin')).toEqual([])
  })

  it('reads that its question was answered, though the answer never said whose it was', async () => {
    const line = (seq: number, type: string, detail: Record<string, unknown>) =>
      ({ seq, ts: new Date(seq).toISOString(), type, task: null, detail }) as unknown as TadeEvent
    const lines = [
      line(1, 'question_asked', { id: 'q1', question: 'Now?', to: 'person', with: 'northwind' }),
      line(2, 'question_answered', { id: 'q1', answer: 'Yes', picked: 0, by: 'device p' }),
    ]
    const tade = tadeOf({ log: { read: async () => lines } })
    const [mine] = askedIn(await scopedTade(tade, 'northwind').events({}))
    expect(mine?.answered?.answer).toBe('Yes')
    expect(await scopedTade(tade, 'bluefin').events({})).toEqual([])
  })

  it('knows the plans of its own accounts, and searches its own projects alone', async () => {
    const own = scopedTade(whole(), 'northwind')
    expect(own.planUsage()).toEqual([{ account: 'nw-thinks', uses: { projects: ['ledger'] } }])
    expect(scopedTade(whole(), TADE).planUsage()).toEqual([{ account: null }])
    const ask = { text: 'x', project: null, limit: 5 } as unknown as SaidAsk
    expect((await own.said?.(ask))?.searched).toBe(2)
    expect(asked).toEqual(['ledger'])
  })

  it('is the workbench itself where there is one orchestrator, moved with the config', () => {
    const tade = whole()
    const view = scopedTade(tade, TADE)
    expect(view.lanes()).toHaveLength(0)
    tade.config = config({}, false)
    expect(view.lanes()).toHaveLength(2)
    expect(view.config).toBe(tade.config)
  })

  it('hears where everything stands of its own, without what Tade wrote of a finished task', () => {
    const status = {
      projects: [
        {
          name: 'ledger',
          tasks: [
            { id: 'ledger/a', finished: { by: 'orchestrator', summary: 'as Bluefin did' } },
            { id: 'ledger/b', finished: { by: 'agent', summary: 'rounded' } },
          ],
        },
        { name: 'tides', tasks: [] },
        { name: 'notebook', tasks: [] },
      ],
      elsewhere: [{ cwd: '/src/tides' }, { cwd: '/src/loose' }],
      warnings: ['tides is behind', 'the disk is low'],
    }
    const own = statusFor(tadeOf(), 'northwind', status)
    expect(own.projects.map((one) => one.name)).toEqual(['ledger'])
    expect(JSON.stringify(own)).not.toContain('Bluefin')
    expect(JSON.stringify(own)).toContain('rounded')
    expect([own.elsewhere, own.warnings]).toEqual([[], []])
    // A branch of its own task may be called what another's task is, and nothing else may.
    const branched = (task: object) => ({ projects: [{ name: 'ledger', tasks: [task] }] })
    const branch = 'tides/a'
    const its = branched({ id: 'ledger/a', branch, git: { branch } })
    expect(answered(tadeOf(), 'northwind', 'status/read', its)).toEqual(its)
    expect(() =>
      answered(tadeOf(), 'northwind', 'status/read', branched({ id: 'ledger/a', why: branch })),
    ).toThrow('not yours to hear of')
    const input = { project: 'ledger' }
    expect(() => answered(tadeOf(), 'northwind', 'extension/call', { branch }, { input })).toThrow(
      'not yours to hear of',
    )
    const tades = statusFor(tadeOf(), TADE, status)
    expect(tades.projects.map((one) => one.name)).toEqual(['notebook'])
    expect(tades.elsewhere).toEqual([{ cwd: '/src/loose' }])
    expect(tades.warnings).toEqual(['the disk is low'])
  })
})

describe('the files one of them may read', () => {
  function folders() {
    const base = realpathSync(tmp('tade-scope-'))
    const home = join(base, 'home')
    const ledger = join(base, 'ledger')
    // Bluefin's project is kept inside Northwind's folder, and is still Bluefin's.
    const tides = join(ledger, 'vendor', 'tides')
    mkdirSync(tides, { recursive: true })
    writeFileSync(join(ledger, 'a.txt'), 'in cents')
    writeFileSync(join(tides, 'b.txt'), 'at noon')
    symlinkSync(join(tides, 'b.txt'), join(ledger, 'link.txt'))
    mkdirSync(documentsDir(home, 'ledger'), { recursive: true })
    writeFileSync(join(documentsDir(home, 'ledger'), 'plan.md'), '# Plan')
    const tade = tadeOf({ home, config: config({ ledger, tides, notebook: join(base, 'gone') }) })
    return {
      ledger,
      tides,
      home,
      read: (path: string, from?: number, find?: string) =>
        readForIt(tade, 'northwind', { path, from, find }),
    }
  }

  it('are its projects’ and what their tasks wrote', async () => {
    const { ledger, home, read } = folders()
    expect(await read(join(ledger, 'a.txt'))).toBe('in cents')
    expect(await read(join(ledger, 'a.txt'), 3)).toBe('cents')
    expect(await read(join(documentsDir(home, 'ledger'), 'plan.md'))).toBe('# Plan')
  })

  it('are never another’s, by a link, a way up, or a folder inside its own', async () => {
    const { ledger, tides, read } = folders()
    const not = 'there is no such file in your projects'
    for (const path of [
      join(tides, 'b.txt'),
      join(ledger, 'link.txt'),
      `${ledger}/../home`,
      join(ledger, 'missing.txt'),
      '/etc/hosts',
    ])
      await expect(read(path), path).rejects.toThrow(not)
    await expect(read(ledger)).rejects.toThrow('is not a file')
    await expect(read('a.txt')).rejects.toThrow('the whole path')
    await expect(read('')).rejects.toThrow('say which file')
  })

  it('says how much of a long one is left', async () => {
    const { ledger, read } = folders()
    writeFileSync(join(ledger, 'long.txt'), 'x'.repeat(16_010))
    expect(await read(join(ledger, 'long.txt'))).toContain(
      '(10 characters more: ask again with from 16000)',
    )
  })

  it('answers where a long one says something, and reads on from there', async () => {
    const { ledger, read } = folders()
    const path = join(ledger, 'long.go')
    const filler = 'line of code\n'.repeat(3_000)
    writeFileSync(path, `${filler}func ChargeOnce() {\n${filler}// chargeonce, again\n`)
    const found = String(await read(path, undefined, 'chargeOnce'))
    expect(found).toContain(`\n${filler.length}: func ChargeOnce() {\n`)
    expect(found).toContain(': // chargeonce, again')
    expect(found.length).toBeLessThan(200)
    expect(String(await read(path, filler.length)).startsWith('func ChargeOnce() {')).toBe(true)
    // From after the first, only the second.
    expect(await read(path, filler.length + 30, 'chargeonce')).not.toContain('func ChargeOnce')
    expect(await read(path, undefined, 'refund')).toContain('Nothing in it says “refund”')
  })

  it('shows a very long line around what was found, and says how many lines are left', async () => {
    const { ledger, read } = folders()
    const wide = join(ledger, 'page.html')
    writeFileSync(wide, `${'a'.repeat(50_000)}needle${'b'.repeat(50_000)}`)
    const around = String(await read(wide, undefined, 'needle'))
    expect(around).toContain('needle')
    expect(around.length).toBeLessThan(400)
    const at = Number(/\n(\d+): …/.exec(around)?.[1])
    expect(String(await read(wide, at)).slice(0, 200)).toContain('needle')

    // Past it in the same line, it is not found again.
    expect(await read(wide, 50_010, 'needle')).toContain('Nothing from 50010 on')

    const many = join(ledger, 'many.txt')
    writeFileSync(many, 'same\n'.repeat(45))
    const first = String(await read(many, undefined, 'same'))
    expect(first).toContain('(5 more lines: ask again with the same find and from 200)')
    const rest = String(await read(many, 200, 'same'))
    expect(rest.match(/: same/g)).toHaveLength(5)
    expect(rest).not.toContain('more lines')
  })

  it('are the pictures the person sent it, shown as pictures, and no other orchestrator’s', async () => {
    const home = join(realpathSync(tmp('tade-scope-')), 'home')
    const tade = tadeOf({ home })
    const sent = (id: string, bytes: Buffer) => {
      const dir = join(home, orchestratorFolder(tade.config, id), 'durable', runFolderName(RUN))
      const image = { data: bytes.toString('base64'), mimeType: 'image/png' }
      return /\[picture: (.+)\]/.exec(promptWithImages('look', [image], dir))?.[1] ?? ''
    }
    const read = (id: string, path: string) => readForIt(tade, id, { path })
    const own = sent(TADE, png(40, 30))
    const got = await read(TADE, own)
    if (!isPicture(got)) throw new Error('not a picture')
    expect(pngSize(Buffer.from(got.picture.data, 'base64'))).toEqual({ width: 40, height: 30 })
    // As it is answered: its bytes are not read for names, which they could spell by chance.
    const spells = { picture: { mimeType: 'image/png', data: 'a+tides/fix' } }
    expect(answered(tade, TADE, 'file/read', spells)).toBe(spells)
    expect(() => answered(tade, TADE, 'status/read', spells)).toThrow('not yours to hear of')

    const not = 'there is no such file in your projects'
    await expect(read(TADE, sent('northwind', png(4, 4)))).rejects.toThrow(not)
    await expect(read('northwind', own)).rejects.toThrow(not)
    // Its own folder is not opened by it: a picture alone, at the one shape Tade writes.
    writeFileSync(join(own, '..', 'notes.txt'), 'a line')
    await expect(read(TADE, join(own, '..', 'notes.txt'))).rejects.toThrow(not)
    const link = own.replace(/[0-9a-f-]{36}/, '00000000-0000-4000-8000-000000000000')
    symlinkSync(own, link)
    await expect(read(TADE, link)).rejects.toThrow('not kept any more')
    await expect(read(TADE, sent(TADE, Buffer.from('no picture')))).rejects.toThrow(
      'not a picture that can be opened',
    )
  })
})
