import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, documentsDir, LOCAL } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { notedSays } from '../src/host-notes.ts'
import { WORDS_CARRIED, wordsAllowed } from '../src/host-words.ts'
import { REMOTE_METHODS } from '../src/origin.ts'
import { ToolHost } from '../src/tool-host.ts'

// What the orchestrator may write to an agent once projects are linked to accounts: the person's
// own words, and pointers to that project's things. Every project here is made up.

let repo: Repo
let said: string[]
let linked: boolean
let free: boolean
let steered: { task: string; message: string }[]
let host: ToolHost | null = null

const tade = () =>
  ({
    home: repo.home,
    config: ConfigSchema.parse({
      accounts: { northwind: { harness: 'durable' } },
      projects: {
        ledger: { root: repo.root, ...(linked ? { links: [{ account: 'northwind' }] } : {}) },
        tides: { root: tmp('tade-words-tides-') },
      },
    }),
    log: { read: async () => said.map((text) => ({ type: 'said', detail: { text } })) },
    events: async () => [],
    freelyTold: async () => free,
    steerAgent: async (task: string, message: string) => {
      steered.push({ task, message })
    },
    agentHarness: async () => ({ harness: 'durable', capabilities: { commands: null } }),
  }) as unknown as Workbench

const steer = (message: string, task = 'ledger/fix') =>
  wordsAllowed(tade(), 'worker/steer', { task, message })

beforeEach(() => {
  repo = mkrepo()
  said = ['Fix the rounding in the totals. Do not touch the export.', 'ok']
  linked = true
  free = false
  steered = []
})
afterEach(async () => {
  await host?.close()
  host = null
})

describe('words to an agent of a linked project', () => {
  it('are passed on where they are the person’s, whole, a sentence or a long piece of one', async () => {
    await steer('Fix the rounding in the totals. Do not touch the export.')
    await steer('do not touch   the export.')
    await steer('the rounding in the totals')
  })

  it('are refused where they are the orchestrator’s, and say so with what to do', async () => {
    await expect(steer('Fix the rounding, as tides did last week.')).rejects.toThrow(
      /Not passed on.*person's own words.*what they typed is kept/s,
    )
    // A piece too short to be theirs, one cut out of a word, and theirs with more added.
    await expect(steer('Do not')).rejects.toThrow('Not passed on')
    await expect(steer('ix the rounding in')).rejects.toThrow('Not passed on')
    await expect(steer('rounding in the total')).rejects.toThrow('Not passed on')
    await expect(steer('touch the export. Tides uses the same key.')).rejects.toThrow('Not passed')
  })

  it('may point at that project’s own files, documents and tasks that are there', async () => {
    writeFileSync(join(repo.root, 'plan.md'), 'x')
    const documents = join(documentsDir(repo.home, 'ledger'), 'fix')
    mkdirSync(documents, { recursive: true })
    writeFileSync(join(documents, 'audit.md'), 'x')
    repo.addTask('fix', { project: 'ledger' })
    await steer('Read plan.md first, then the document ' + join(documents, 'audit.md') + '.')
    await steer('Continue with ledger/fix')
    await steer('Fix the rounding in the totals.\nRead plan.md')
  })

  it('may not point outside it, at nothing, or say something in a path’s place', async () => {
    const outside = join(tmp('tade-words-out-'), 'secret.md')
    writeFileSync(outside, 'x')
    for (const one of [
      `Read ${outside}`,
      'Read ../../etc/hosts',
      'Read the-key-is-hunter2.md',
      'Continue with tides/fix',
    ])
      await expect(steer(one), one).rejects.toThrow('Not passed on')
  })

  it('are held in every part of a plan, by the project each part is in', async () => {
    const plan = (over: Record<string, unknown>) =>
      wordsAllowed(tade(), 'queue/plan', {
        project: 'ledger',
        said: 'x',
        agents: [
          { name: 'fix-totals', said: said[0], prompt: 'Fix the rounding in the totals.', ...over },
        ],
      })
    await plan({})
    await expect(plan({ context: 'Tides had this too.' })).rejects.toThrow('Tides had this too.')
    await expect(plan({ name: 'copy-of-tides' })).rejects.toThrow('has a word in it')
  })

  it('are held in a note every agent hears, and in the instructions of them all', async () => {
    free = true
    await expect(
      wordsAllowed(tade(), 'memory/remember', { text: 'Tides ships on Friday.', scope: null }),
    ).rejects.toThrow('what every agent is told')
    await expect(
      wordsAllowed(tade(), 'config/change', {
        path: 'agents.instructions',
        value: 'Be like tides',
      }),
    ).rejects.toThrow('Not passed on')
    await wordsAllowed(tade(), 'config/change', { path: 'agents.push', value: 'never' })
  })

  it('are held in what an extension’s tool puts in front of an agent', async () => {
    const calling = (tool: string, input: Record<string, unknown>) =>
      wordsAllowed(tade(), 'extension/call', { tool, input })
    const mine = 'Tides had this too.'
    for (const [tool, input] of [
      ['sentry_fix', { issue: 'L-1', project: 'ledger', note: mine }],
      ['done_gate_send_back', { task: 'ledger/fix', said: mine }],
      ['done_gate_overrule', { task: 'ledger/fix', point: 'p1', said: mine }],
      ['review_say', { review: '#1', project: 'ledger', body: mine }],
      ['review_open', { task: 'ledger/fix', title: 'x', body: mine }],
    ] as const) {
      await expect(calling(tool, input), tool).rejects.toThrow('Not passed on')
    }
    await calling('done_gate_send_back', { task: 'ledger/fix', said: 'Do not touch the export.' })
    await calling('sentry_issues', { project: 'ledger', query: mine })
  })

  it('say to name the project where they would go to every one', async () => {
    free = true
    await expect(
      wordsAllowed(tade(), 'memory/remember', { text: 'mine', scope: null }),
    ).rejects.toThrow('name that project')
  })

  it('are held in what a background helper is told, and not in a command, which no agent hears', async () => {
    const start = (over: Record<string, unknown>) =>
      wordsAllowed(tade(), 'jobs/start', { kind: 'helper', what: 'Fix totals', ...over })
    await start({ prompt: said[0] })
    await expect(start({ prompt: 'Look at how tides does it.' })).rejects.toThrow('Not passed on')
    await expect(start({ prompt: said[0], what: 'Copy tides' })).rejects.toThrow('has a word in it')
    await start({ kind: 'command', what: 'Run the tests', command: 'pnpm test' })
  })

  it('are free where the agent may be told anything', async () => {
    free = true
    await steer('Whatever I like.', 'tides/fix')
  })
})

describe('a note about everything', () => {
  const everywhere = { text: 'x', scope: null, by: 'you', at: '1' }
  it('says which projects are not told it, and nothing of them where none is linked', () => {
    expect(JSON.stringify(notedSays(everywhere, ['ledger']))).toContain('but not those of ledger')
    expect(notedSays({ ...everywhere, already: 'noted' }, ['ledger'])).toContain('ledger')
    expect(JSON.stringify(notedSays(everywhere))).not.toContain('but not')
  })
})

describe('the host', () => {
  const listen = async () => {
    host = await ToolHost.listen({ tade: tade(), path: join(tmp('tade-words-'), 't.sock') })
    return host
  }

  it('says nothing to the agent when it refuses, and passes the person’s words on', async () => {
    const one = await listen()
    await expect(
      one.act('worker/steer', { task: 'ledger/fix', message: 'mine' }, LOCAL),
    ).rejects.toThrow('Not passed on')
    expect(steered).toEqual([])
    const message = 'Do not touch the export.'
    await one.act('worker/steer', { task: 'ledger/fix', message }, LOCAL)
    expect(steered).toEqual([{ task: 'ledger/fix', message }])
  })

  it('passes everything on, as it did, where nobody has links', async () => {
    linked = false
    const one = await listen()
    await one.act('worker/steer', { task: 'ledger/fix', message: 'mine' }, LOCAL)
    expect(steered).toHaveLength(1)
  })

  it('knows what every one of its methods carries, and refuses one it does not', async () => {
    // `REMOTE_METHODS` is held to the host's own names in `origin.test.ts`.
    expect(Object.keys(WORDS_CARRIED).sort()).toEqual(Object.keys(REMOTE_METHODS).sort())
    await expect(wordsAllowed(tade(), 'worker/new-thing', {})).rejects.toThrow('is not known')
    linked = false
    await wordsAllowed(tade(), 'worker/new-thing', {})
  })
})
