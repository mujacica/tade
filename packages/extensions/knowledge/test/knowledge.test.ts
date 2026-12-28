import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeDrafter, readAnswers } from '@tade/answers'
import { ExtensionHost } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { ScriptedJudge } from '@tade/judge-scripted'
import { indexCommit, Mirror, openKnowledgeDb } from '@tade/knowledge'
import { Memory } from '@tade/workbench/memory'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { OPEN_DOOR } from '../../../../test/fixtures/open-door.ts'
import { type KnowledgeParts, knowledgeExtension } from '../src/extension.ts'

const open: Array<{ close(): void }> = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

/** Everything the server would hand it, over two indexed repositories and real notes files. */
async function parts(
  over: Partial<KnowledgeParts> = {},
  settings: Record<string, Record<string, unknown>> = {},
) {
  const home = tmp('tade-knowledge-')
  const ledger = mkrepo()
  ledger.commit('ledger', {
    'package.json': '{"name":"@acme/ledger","version":"1.0.0"}\n',
    'src/server.ts': "app.get('/ledger/entries/:id', list)\nprocess.env.LEDGER_URL\n",
  })
  const payments = mkrepo()
  payments.commit('payments', {
    'package.json': '{"name":"payments","dependencies":{"@acme/ledger":"1"}}\n',
    'src/pay.ts':
      'await fetch(`http://ledger/ledger/entries/' + '$' + '{id}`)\nprocess.env.LEDGER_URL\n',
  })
  const db = openKnowledgeDb(':memory:')
  open.push(db)
  await indexCommit(
    db,
    await Mirror.ensure(join(home, 'mirrors'), 'acme/ledger', ledger.root),
    ledger.head(),
    { now: 1 },
  )
  await indexCommit(
    db,
    await Mirror.ensure(join(home, 'mirrors'), 'acme/payments', payments.root),
    payments.head(),
    {
      now: 2,
    },
  )
  const remembered: unknown[] = []
  const cites = (r: { prompt: string }) =>
    [...r.prompt.matchAll(/^\[(\d+)\]/gm)]
      .map((m) => `- payments reaches ledger here [${m[1]}].`)
      .join('\n')
  const given: KnowledgeParts = {
    db: () => db,
    drafter: async () =>
      makeDrafter('scripted', { answers: { cheap: cites, dear: cites } }, OPEN_DOOR),
    judge: () => new ScriptedJudge({ answers: { supported: 0.95, answers: 0.95, contradict: 0 } }),
    user: () => 'u_1',
    notes: {
      personal: (user) => Memory.open(join(home, 'users', user)),
      shared: () => Memory.open(home),
      remember: (opts) => {
        remembered.push(opts)
        const memory =
          opts.kind === 'personal' ? Memory.open(join(home, 'users', opts.by)) : Memory.open(home)
        return memory.remember(
          opts.text,
          opts.scope ?? null,
          opts.by,
          opts.now,
          opts.summary ?? null,
        )
      },
    },
    answersFile: (user) => join(home, 'users', user, 'answers.jsonl'),
    projectDir: (project) => join(home, 'projects', project),
    ...over,
  }
  const host = await ExtensionHost.load({
    builtin: [knowledgeExtension(given)],
    config: { extensions: settings, projects: { payments: { root: payments.root } } },
    home,
    env: {},
    fetch: async (input) => {
      throw new Error(`no network in tests: ${String(input)}`)
    },
  })
  return { host, home, remembered, given }
}

const asOrchestrator = { caller: { kind: 'orchestrator' as const } }
const asAgent = {
  caller: { kind: 'agent' as const, task: 'payments/fix', project: 'payments', cwd: '/nowhere' },
}

extensionConformance(
  () =>
    knowledgeExtension({
      db: () => {
        throw new Error('not in the conformance suite')
      },
      drafter: async () => 'none',
      judge: () => null,
      user: () => 'u_1',
      notes: {
        personal: () => ({ all: () => [] }),
        shared: () => ({ all: () => [] }),
        remember: () => null,
      },
      answersFile: () => '/nonexistent/answers.jsonl',
      projectDir: () => '/nonexistent',
    }),
  { project: mkdtempSync(join(tmpdir(), 'tade-conf-')) },
)

describe('knowledge_ask', () => {
  it('answers with citations at a commit, and keeps the answer under its id', async () => {
    const { host, home } = await parts()
    const got = await host.call(
      'knowledge_ask',
      {
        question: 'how does payments integrate with ledger?',
        repos: ['acme/payments', 'acme/ledger'],
        project: 'payments',
      },
      asOrchestrator,
    )
    expect(got.text).toMatch(/Sources \(at acme\/payments@[0-9a-f]{7}, acme\/ledger@[0-9a-f]{7}\)/)
    expect(got.text).toMatch(/confidence: high/)
    const kept = await readAnswers(join(home, 'users', 'u_1', 'answers.jsonl'))
    expect(kept).toHaveLength(1)
    expect(got.data).toMatchObject({ id: kept[0]?.id, kind: 'answered' })
  })

  it('says research is wanted when there is no model to draft with', async () => {
    const { host } = await parts({ drafter: async () => 'no route to a model is lent' })
    const got = await host.call(
      'knowledge_ask',
      {
        question: 'how does payments integrate with ledger?',
        repos: ['acme/payments', 'acme/ledger'],
      },
      asOrchestrator,
    )
    expect(got.text).toMatch(/there is no model to draft with: no route to a model is lent/)
    expect(got.said).toBe('That wants research.')
  })

  it('offers Save to Notion under an answer only where Notion is set up to save it', async () => {
    const question = {
      question: 'how does payments integrate with ledger?',
      repos: ['acme/payments', 'acme/ledger'],
    }
    const without = await (await parts()).host.call('knowledge_ask', question, asOrchestrator)
    expect(without.text).toMatch(/\[Go deeper\] \[Correct this\]$/)
    const off = await (await parts({ notion: () => false })).host.call(
      'knowledge_ask',
      question,
      asOrchestrator,
    )
    expect(off.text).not.toContain('Save to Notion')
    const on = await (await parts({ notion: () => true })).host.call(
      'knowledge_ask',
      question,
      asOrchestrator,
    )
    expect(on.text).toMatch(/\[Go deeper\] \[Save to Notion\] \[Correct this\]$/)
  })

  it('refuses a repository that is not owner/name', async () => {
    const { host } = await parts()
    await expect(
      host.call('knowledge_ask', { question: 'x', repos: ['../x'] }, asOrchestrator),
    ).rejects.toThrow(/owner\/name/)
  })
})

describe('an agent, while projects are linked to accounts', () => {
  const links = [{ account: 'northwind' }]
  const repos = async () => [
    { repo: 'acme/payments', projects: ['payments'] },
    { repo: 'acme/ledger', projects: ['ledger'] },
  ]
  const asking = (host: ExtensionHost, about: string[]) =>
    host.call('knowledge_ask', { question: 'who reads LEDGER_URL?', repos: about }, asAgent)

  it('is not answered where nobody can say whose a repository is', async () => {
    const { host } = await parts()
    host.useProjects({ payments: { root: '/p', links } })
    await expect(asking(host, [])).rejects.toThrow('cannot be told here')
  })

  it('of a project with no links is answered of everything but a linked one’s', async () => {
    const { host } = await parts({ repos })
    host.useProjects({ payments: { root: '/p' }, ledger: { root: '/l', links } })
    await expect(asking(host, ['acme/ledger'])).rejects.toThrow('no such repository here')
    expect((await asking(host, ['acme/payments'])).text).not.toContain('acme/ledger')
  })

  it('is held to what its person may read as well as to its project', async () => {
    const note = (text: string, scope: string | null, at: string) => ({ text, scope, by: 'u', at })
    const notes = [
      note('LEDGER_URL pears', 'payments', '2026-01-01T00:00:00Z'),
      note('LEDGER_URL plums', null, '2026-01-02T00:00:00Z'),
      note('LEDGER_URL quinces', 'ledger', '2026-01-03T00:00:00Z'),
    ]
    const prompts: string[] = []
    const heard = ({ prompt }: { prompt: string }) => {
      prompts.push(prompt)
      return 'It is read in payments [1].'
    }
    const person = { project: true }
    const { host } = await parts({
      repos,
      readable: async () => ({ repo: () => true, project: () => person.project }),
      drafter: async () =>
        makeDrafter('scripted', { answers: { cheap: heard, dear: heard } }, OPEN_DOOR),
      notes: {
        personal: () => ({ all: () => [] }),
        shared: () => ({ all: () => notes }),
        remember: () => null,
      },
    })
    host.useProjects({ payments: { root: '/p', links }, ledger: { root: '/l' } })
    const ask = () => host.call('knowledge_ask', { question: 'LEDGER_URL' }, asAgent)
    await ask()
    expect(prompts.join()).toContain('pears')
    expect(prompts.join()).not.toMatch(/plums|quinces/)
    // The project’s own, and not for this person.
    prompts.length = 0
    person.project = false
    await ask()
    expect(prompts.join()).not.toContain('pears')
  })

  it('may not propose a note about another project, in the words of one that is not there', async () => {
    const { host } = await parts({ repos })
    host.useProjects({ payments: { root: '/p', links }, ledger: { root: '/l' } })
    const propose = (scope: string) =>
      host.call('knowledge_propose_note', { text: 'x', kind: 'project', scope }, asAgent)
    await expect(propose('ledger')).rejects.toThrow('there is no such project here')
    expect((await propose('payments')).text).toContain('Proposed as')
  })
})

describe('Correct this', () => {
  it("writes the person's words as their own note, and the next answer is given it first", async () => {
    const { host, remembered } = await parts()
    const asked = await host.call(
      'knowledge_ask',
      {
        question: 'how does payments integrate with ledger?',
        repos: ['acme/payments', 'acme/ledger'],
        project: 'payments',
      },
      asOrchestrator,
    )
    const id = (asked.data as { id: string }).id
    await host.call(
      'knowledge_correct',
      { answer: id, words: 'payments talks to ledger over the refunds queue too' },
      asOrchestrator,
    )
    expect(remembered[0]).toMatchObject({
      by: 'u_1',
      kind: 'personal',
      text: 'payments talks to ledger over the refunds queue too',
      scope: 'payments',
    })
    const again = await host.call(
      'knowledge_ask',
      {
        question: 'how does payments integrate with ledger?',
        repos: ['acme/payments', 'acme/ledger'],
      },
      asOrchestrator,
    )
    expect(again.text).toMatch(/A note somebody told Tade is among the sources/)
  })

  it('refuses an answer that is not theirs, and a project correction naming no project', async () => {
    const { host } = await parts()
    await expect(
      host.call('knowledge_correct', { answer: 'a_nothere', words: 'x' }, asOrchestrator),
    ).rejects.toThrow(/no answer a_nothere/)
    const asked = await host.call(
      'knowledge_ask',
      { question: 'ledger entries', repos: ['acme/ledger'] },
      asOrchestrator,
    )
    const id = (asked.data as { id: string }).id
    await expect(
      host.call('knowledge_correct', { answer: id, words: 'x', for: 'project' }, asOrchestrator),
    ).rejects.toThrow(/which project/)
  })
})

describe('proposed notes', () => {
  it('an agent proposes, the orchestrator lists, and a kept one is a note in the person’s name, verbatim', async () => {
    const { host, remembered } = await parts()
    const made = await host.call(
      'knowledge_propose_note',
      {
        text: 'the integration tests need LEDGER_URL',
        kind: 'project',
        why: 'they failed without it',
      },
      asAgent,
    )
    const id = /np_[0-9a-f]+/.exec(made.text)?.[0] as string
    const listed = await host.call('knowledge_proposals', {}, asOrchestrator)
    expect(listed.text).toMatch(
      new RegExp(
        `${id} \\(project payments, from payments/fix\\): the integration tests need LEDGER_URL`,
      ),
    )
    expect(remembered).toEqual([])
    await host.call('knowledge_keep_note', { id, keep: true, said: 'keep it' }, asOrchestrator)
    expect(remembered[0]).toMatchObject({
      by: 'u_1',
      kind: 'project',
      scope: 'payments',
      text: 'the integration tests need LEDGER_URL',
    })
    expect((await host.call('knowledge_proposals', {}, asOrchestrator)).text).toBe(
      'No proposed note is waiting.',
    )
    await expect(
      host.call('knowledge_keep_note', { id, keep: false, said: 'no' }, asOrchestrator),
    ).rejects.toThrow(/already kept/)
  })

  it('is offered to agents and never to the orchestrator, and dropping writes no note', async () => {
    const { host, remembered } = await parts()
    await expect(
      host.call('knowledge_propose_note', { text: 'x', kind: 'organisation' }, asOrchestrator),
    ).rejects.toThrow()
    const made = await host.call(
      'knowledge_propose_note',
      { text: 'we deploy on Tuesdays', kind: 'organisation' },
      asAgent,
    )
    const id = /np_[0-9a-f]+/.exec(made.text)?.[0] as string
    expect(
      (await host.call('knowledge_keep_note', { id, keep: false, said: 'drop it' }, asOrchestrator))
        .text,
    ).toMatch(/Dropped/)
    expect(remembered).toEqual([])
  })
})

describe('knowledge_evals', () => {
  it("runs a project's questions and reports them against the run before", async () => {
    const { host, home } = await parts()
    const dir = join(home, 'projects', 'payments')
    expect((await host.call('knowledge_evals', { project: 'payments' }, asOrchestrator)).text).toBe(
      'payments has no eval runs yet.',
    )
    expect(
      (await host.call('knowledge_evals', { project: 'payments', run: true }, asOrchestrator)).text,
    ).toMatch(/no eval questions/)
    const { mkdirSync } = await import('node:fs')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'evals.yaml'),
      'questions:\n  - id: integrate\n    ask: how does payments integrate with ledger?\n    scope: [acme/payments, acme/ledger]\n    expect:\n      cites: ["acme/ledger:src/server.ts"]\n',
    )
    const first = await host.call(
      'knowledge_evals',
      { project: 'payments', run: true },
      asOrchestrator,
    )
    expect(first.text).toMatch(/1 of 1 questions passed \(no baseline/)
    const second = await host.call(
      'knowledge_evals',
      { project: 'payments', run: true },
      asOrchestrator,
    )
    expect(second.text).toMatch(/1 of 1 questions passed \(the run before 1 of 1\)/)
  })

  it('asks them again weekly on each route by itself, and says what passed at the pinned baseline and fails now', async () => {
    let wrong = false
    const cites = (r: { prompt: string }) =>
      wrong
        ? 'payments reaches ledger somehow.'
        : [...r.prompt.matchAll(/^\[(\d+)\]/gm)]
            .map((m) => `- payments reaches ledger here [${m[1]}].`)
            .join('\n')
    const { host, home } = await parts(
      {
        drafter: async () =>
          makeDrafter('scripted', { answers: { cheap: cites, dear: cites } }, OPEN_DOOR),
      },
      { knowledge: { eval_routes: ['glm-5.3-flash→default', 'not a route'] } },
    )
    const look = {
      project: 'payments',
      input: {},
      since: null,
      turnedOn: '2026-12-13T08:00:00.000Z',
    }
    expect(host.watches().find((one) => one.id === 'knowledge.evals')).toMatchObject({
      standing: true,
      every: '7d',
    })
    // No questions written: nothing asked, nothing spent, and said.
    expect(await host.look('knowledge.evals', look)).toMatchObject({
      found: [],
      said: 'no eval questions are written for payments',
    })
    const dir = join(home, 'projects', 'payments')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'evals.yaml'),
      'questions:\n  - id: integrate\n    ask: how does payments integrate with ledger?\n    scope: [acme/payments, acme/ledger]\n    expect:\n      cites: ["acme/ledger:src/server.ts"]\n',
    )
    // The first week: both routes pass, nothing to say but the route that does not read.
    const first = await host.look('knowledge.evals', look)
    expect(first.found).toEqual([])
    expect(first.said).toBe('eval_routes that do not read, and were not run: not a route')
    const report = await host.call('knowledge_evals', { project: 'payments' }, asOrchestrator)
    const run = Number(/\(run (\d+)\)/.exec(report.text)?.[1])
    expect(report.text).toContain('payments: 1 of 1 questions passed')
    expect(report.text).toContain('payments on glm-5.3-flash→default: 1 of 1 questions passed')
    // The person pins it; the next week every answer goes wrong.
    await host.call('knowledge_evals', { project: 'payments', accept: run }, asOrchestrator)
    wrong = true
    const second = await host.look('knowledge.evals', look)
    expect(second.found.map((one) => one.title)).toEqual([
      "payments's eval question integrate passed at the baseline and fails now",
      "payments's answers pass 0 of 1, under the baseline's 1 of 1",
      "payments's eval question integrate passed at the baseline and fails now on glm-5.3-flash→default",
      "payments's answers on glm-5.3-flash→default pass 0 of 1, under the baseline's 1 of 1",
    ])
    expect(second.found[0]?.detail).toContain('pinned baseline 1 of 1')
    await expect(
      host.call('knowledge_evals', { project: 'payments', accept: 7 }, asOrchestrator),
    ).rejects.toThrow('there is no eval run 7')
  })
})

describe('the mirrors watch', () => {
  const look = (rang?: string[]) => ({
    project: 'payments',
    input: {},
    since: null,
    turnedOn: '2026-12-13T08:00:00.000Z',
    ...(rang ? { rang } : {}),
  })

  it('is on by itself, rung by a push to the repository, and keeps the layer through what the server hands it', async () => {
    const asked: unknown[] = []
    const { host } = await parts(
      {
        keep: async (project, l) => {
          asked.push({ project: project.name, pushed: l.pushed, sync: l.settings.sync_repo })
          return {
            found: [{ key: 'sync:x', title: 'An edit to notes/organisation.md was not taken in' }],
          }
        },
      },
      { knowledge: { sync_repo: 'acme/knowledge' } },
    )
    expect(host.watches().find((one) => one.id === 'knowledge.mirrors')).toMatchObject({
      standing: true,
      every: '10m',
      doorbell: { source: 'github', events: ['push'] },
    })
    const rung = await host.look('knowledge.mirrors', look(['acme/payments']))
    expect(rung.found.map((one) => one.key)).toEqual(['sync:x'])
    await host.look('knowledge.mirrors', look())
    expect(asked).toEqual([
      { project: 'payments', pushed: true, sync: 'acme/knowledge' },
      { project: 'payments', pushed: false, sync: 'acme/knowledge' },
    ])
  })

  it('says nothing keeps the layer where the server hands it no way to, and throws what keeping could not do', async () => {
    const { host } = await parts()
    expect(await host.look('knowledge.mirrors', look())).toMatchObject({
      found: [],
      said: 'nothing keeps the knowledge layer here',
    })
    const failing = await parts({
      keep: async () => {
        throw new Error('the server has no room left for the mirror')
      },
    })
    await expect(failing.host.look('knowledge.mirrors', look())).rejects.toThrow(
      /no room left for the mirror/,
    )
  })
})

describe('who may be sent what an answer is written from', () => {
  const question = {
    question: 'how does payments integrate with ledger?',
    repos: ['acme/payments', 'acme/ledger'],
  }
  const agent = {
    caller: { kind: 'agent' as const, task: 'payments/fix', project: 'payments', cwd: '/nowhere' },
  }

  /** Every draft and every judgement, by the projects it said were in it. */
  async function asked(
    projectsIn: KnowledgeParts['projectsIn'] | null,
    call: typeof agent | typeof asOrchestrator,
  ) {
    const about: unknown[] = []
    const scripted = makeDrafter(
      'scripted',
      { answers: { cheap: 'It posts entries [1].', dear: 'It posts entries [1].' } },
      OPEN_DOOR,
    )
    const judge = new ScriptedJudge({ answers: { supported: 0.95, answers: 0.95, contradict: 0 } })
    const { host, home } = await parts({
      ...(projectsIn ? { projectsIn } : {}),
      drafter: async () => ({
        id: 'test',
        capabilities: scripted.capabilities,
        ready: () => null,
        models: () => scripted.models(),
        draft: (request) => {
          about.push(request.about)
          return scripted.draft(request)
        },
      }),
      judge: () => ({
        id: 'test',
        capabilities: judge.capabilities,
        ready: () => null,
        verify: async () => null,
        ask: (request) => {
          about.push(request.about)
          return judge.ask(request)
        },
      }),
    })
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'accounts:',
        '  northwind: { harness: durable }',
        'projects:',
        '  payments: { root: /src/payments, links: [{ account: northwind }] }',
        '  ledger: { root: /src/ledger }',
        '',
      ].join('\n'),
    )
    host.useWork(async () => false)
    await host.call('knowledge_ask', question, call)
    return about
  }

  it('is every project its excerpts were read in, told to the draft and to the judge', async () => {
    const about = await asked(async () => ({ projects: ['payments', 'ledger'] }), agent)
    expect(about.length).toBeGreaterThanOrEqual(2)
    for (const one of about) expect(one).toEqual({ projects: ['payments', 'ledger'], every: false })
  })

  it('may be any where the orchestrator asks, or nothing says whose a repository is', async () => {
    const here = async () => ({ projects: ['payments'] })
    for (const about of [await asked(here, asOrchestrator), await asked(null, agent)])
      for (const one of about) expect(one).toMatchObject({ every: true })
  })
})
