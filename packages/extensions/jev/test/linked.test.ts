import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import { describe, expect, it } from 'vitest'
import { mkrepo } from '../../../../test/fixtures/mkrepo.ts'
import { host, NOW, typesafe } from './harness.ts'

// Jev once a project is linked to accounts: it is none of them, so nothing of that project reaches
// it, nor anything that may be about any project. What is counted is what reached the fake.

const orchestrator = { caller: { kind: 'orchestrator' as const } }
const signal = new AbortController().signal

async function world(opts: { freely?: (task: string) => Promise<boolean> } = {}) {
  const repo = mkrepo()
  const other = mkrepo()
  writeFileSync(
    join(repo.home, 'config.yaml'),
    [
      'accounts:',
      '  northwind: { harness: durable }',
      'projects:',
      `  ledger: { root: ${repo.root}, links: [{ account: northwind }] }`,
      `  notebook: { root: ${other.root} }`,
      '',
    ].join('\n'),
  )
  const seen: unknown[] = []
  const loaded = await host({
    home: repo.home,
    projects: { ledger: { root: repo.root }, notebook: { root: other.root } },
    env: { TYPESAFE_API_KEY: 'k' },
    fetch: typesafe({}, seen),
  })
  if (opts.freely) loaded.useWork(opts.freely)
  const agent = (project: string) => ({
    caller: {
      kind: 'agent' as const,
      task: `${project}/fix`,
      project,
      cwd: project === 'ledger' ? repo.root : other.root,
    },
  })
  return { loaded, seen, agent, repo, other }
}

const ASK = { state: 'x', questions: [{ id: 'one', ask: 'is it?' }] }
const own = async () => false

describe('what an agent asks', () => {
  it('is not sent from a linked project, and is from another', async () => {
    const { loaded, seen, agent } = await world({ freely: own })
    await expect(loaded.call('jev_ask', ASK, agent('ledger'))).rejects.toThrow(
      /^Not sent\. ledger is linked to northwind.*judge jev/,
    )
    expect(seen).toEqual([])
    await loaded.call('jev_ask', ASK, agent('notebook'))
    expect(seen).toHaveLength(1)
  })

  it('is not sent where its task could be told of any project, or nothing says', async () => {
    for (const freely of [async () => true, undefined]) {
      const { loaded, seen, agent } = await world(freely ? { freely } : {})
      await expect(loaded.call('jev_ask', ASK, agent('notebook'))).rejects.toThrow(
        /may have any project in it/,
      )
      expect(seen).toEqual([])
    }
  })

  it('counts what a file or the journal it reads is from', async () => {
    const { loaded, seen, agent, repo, other } = await world({ freely: own })
    writeFileSync(join(repo.root, 'a.txt'), 'one line\n')
    writeFileSync(join(other.root, 'a.txt'), 'one line\n')
    const line = (seq: number, task: string) =>
      `${JSON.stringify({ seq, ts: new Date(NOW).toISOString(), type: 'warning', urgency: 'routine', task, lane: null, run: null, detail: {} })}\n`
    writeFileSync(
      join(repo.home, 'events.jsonl'),
      line(1, 'ledger/fix') + line(2, 'notebook/other'),
    )
    const grep = (input: Record<string, unknown>, by = agent('notebook')) =>
      loaded.call('jev_grep', { question: 'is it?', ...input }, by)
    await grep({ source: 'file', file: join(other.root, 'a.txt') })
    // The journal as an agent reads it is its own project's lines, and no other's.
    await grep({ source: 'journal' })
    expect(seen).toHaveLength(2)
    expect(JSON.stringify(seen)).not.toContain('ledger')
    await expect(grep({ source: 'journal' }, agent('ledger'))).rejects.toThrow(/ledger is linked/)
    // The orchestrator reads every project's, so what it reads may be about any.
    const all = (input: Record<string, unknown>) =>
      loaded.call('jev_grep', { question: 'is it?', ...input }, orchestrator)
    await expect(all({ source: 'journal' })).rejects.toThrow(/any project/)
    for (const input of [
      { source: 'file', project: 'ledger', file: join(repo.root, 'a.txt') },
      { source: 'journal', task: 'ledger/fix' },
    ])
      await expect(all(input)).rejects.toThrow(/^Not sent\. /)
    expect(seen).toHaveLength(2)
  })

  it('counts an orchestrator that hears of some projects alone as holding those', async () => {
    const { loaded, seen } = await world({ freely: own })
    const hears = (projects: string[]) => ({
      caller: { kind: 'orchestrator' as const, projects },
    })
    await expect(loaded.call('jev_ask', ASK, hears(['ledger']))).rejects.toThrow(/ledger is linked/)
    expect(seen).toEqual([])
    await loaded.call('jev_ask', ASK, hears(['notebook']))
    expect(seen).toHaveLength(1)
  })

  it('counts what each task of its project was told, where one may have been told of any', async () => {
    const { loaded, seen, agent, repo } = await world({
      freely: async (task) => task === 'notebook/free',
    })
    writeFileSync(
      join(repo.home, 'events.jsonl'),
      `${JSON.stringify({ seq: 1, ts: new Date(NOW).toISOString(), type: 'warning', urgency: 'routine', task: 'notebook/free', lane: null, run: null, detail: {} })}\n`,
    )
    await expect(
      loaded.call('jev_grep', { question: 'is it?', source: 'journal' }, agent('notebook')),
    ).rejects.toThrow(/any project/)
    expect(seen).toEqual([])
  })
})

describe('what nobody asked for', () => {
  it('reads nothing of a linked project, and says so as a fact rather than a failure', async () => {
    const { loaded, seen } = await world({ freely: own })
    const tade = { agents: () => [] } as unknown as ExtensionWorkbench
    for (const id of ['jev.review', 'jev.circles']) {
      const looked = await loaded.look(id, {
        project: 'ledger',
        input: {},
        since: null,
        turnedOn: new Date(0).toISOString(),
        tade,
      })
      expect(looked.found).toEqual([])
      expect(looked.said).toMatch(/^Jev reads nothing here\. ledger is linked to northwind/)
    }
    expect(seen).toEqual([])
  })

  it('holds no start and no review for a reading that can never be made', async () => {
    const { loaded, seen } = await world({ freely: own })
    for (const act of ['start', 'review'] as const) {
      const held = await loaded.hold({
        act,
        project: 'ledger',
        task: 'ledger/fix',
        request: 'fix it',
        signal,
      })
      expect(held.hold).toBeNull()
      expect(held.problems.join()).toMatch(/ledger is linked to northwind/)
    }
    expect(seen).toEqual([])
  })

  it('reads no command of a linked project’s agent, and offers no rows for what was typed', async () => {
    const { loaded, seen } = await world({ freely: own })
    const read = await loaded.caution({
      project: 'ledger',
      task: 'ledger/fix',
      worktree: '/w',
      tool: 'Bash',
      command: 'terraform destroy',
      input: {},
      decided: { tier: 'soft', rule: 'default', reason: 'it changes things' },
      signal,
    })
    expect(read.caution).toBeNull()
    expect(read.problems.join()).toMatch(/ledger is linked/)
    const meant = await loaded.meant({
      said: 'the one about refunds',
      choices: [{ id: 'a', label: 'notebook/idea' }],
      signal,
    })
    expect(meant).toEqual({ ids: [], problems: [] })
    expect(seen).toEqual([])
  })
})

it('sends as it did while nothing is linked, whoever asks', async () => {
  const repo = mkrepo()
  const seen: unknown[] = []
  const loaded = await host({
    home: repo.home,
    projects: { ledger: { root: repo.root } },
    env: { TYPESAFE_API_KEY: 'k' },
    fetch: typesafe({}, seen),
  })
  await loaded.call('jev_ask', ASK, orchestrator)
  expect(seen).toHaveLength(1)
})
