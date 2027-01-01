import { join } from 'node:path'
import { ConfigSchema, LOCAL, TADE } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { notedSays } from '../src/host-notes.ts'
import { passedByThem, WORDS_CARRIED, wordsAllowed } from '../src/host-words.ts'
import { REMOTE_METHODS } from '../src/origin.ts'
import { ToolHost } from '../src/tool-host.ts'

// What the orchestrator may write to an agent once projects are linked to accounts: anything,
// unless it names another company's work, which waits for the person's yes. Every project,
// company and account here is made up.

let repo: Repo
let lines: { type: string; detail: Record<string, unknown> }[]
let linked: boolean
let free: boolean
let steered: { task: string; message: string }[]
let host: ToolHost | null = null
let harbourRoot: string

const tade = () =>
  ({
    home: repo.home,
    config: ConfigSchema.parse({
      ...(linked
        ? {
            groups: {
              northwind: { company: true },
              bluefin: { title: 'Bluefin Labs', company: true },
            },
            accounts: {
              northwind: { harness: 'durable', company: 'northwind' },
              'bf-team': { harness: 'durable', company: 'bluefin', folder: '~/.claude-bf' },
            },
          }
        : {}),
      projects: {
        ledger: {
          root: repo.root,
          ...(linked ? { group: 'northwind', links: [{ account: 'northwind' }] } : {}),
        },
        tides: { root: tmp('tade-words-tides-') },
        harbour: { root: harbourRoot, ...(linked ? { group: 'bluefin' } : {}) },
      },
    }),
    log: { read: async () => lines },
    events: async () => [],
    freelyTold: async () => free,
    steerAgent: async (task: string, message: string) => {
      steered.push({ task, message })
    },
    agentHarness: async () => ({ harness: 'durable', capabilities: { commands: null } }),
  }) as unknown as Workbench

const steer = (message: string, task = 'ledger/fix') =>
  wordsAllowed(tade(), 'worker/steer', { task, message })

/** The orchestrator asked, and the person answered: pressed an option, or typed. */
const asked = (question: string, options = ['yes', 'no']) =>
  lines.push({
    type: 'question_asked',
    detail: { id: 'q1', question, options, by: 'orchestrator' },
  })
const answered = (detail: Record<string, unknown>) =>
  lines.push({ type: 'question_answered', detail: { id: 'q1', ...detail } })

beforeEach(() => {
  repo = mkrepo()
  harbourRoot = tmp('tade-words-harbour-')
  lines = [{ type: 'said', detail: { text: 'Fix the rounding in the totals.' } }]
  linked = true
  free = false
  steered = []
})
afterEach(async () => {
  await host?.close()
  host = null
})

describe('words to an agent of a linked project', () => {
  it('are passed on in the orchestrator’s own words, where they name nothing of another company', async () => {
    await steer('Fix the rounding, as we discussed: the totals drift on refunds. See PR #96.')
    await steer('Copy the old totals code, and keep the export as it is.')
    await steer('Ledger’s own northwind account is fine to name.')
  })

  it('are refused where they name another company’s project, folder, company or account', async () => {
    for (const one of [
      'Copy what harbour does.',
      `Read ${harbourRoot}/notes.md`,
      'Bluefin Labs wrote this up.',
      'Run it on bf-team.',
      'Their sign-in is in ~/.claude-bf.',
      'Their sign-in is in /Users/someone/.claude-bf/.',
    ])
      await expect(steer(one), one).rejects.toThrow(/Not passed on.*another company's.*tade_ask/s)
  })

  it('never say in the refusal what they named, which the orchestrator may not be told of either', async () => {
    const refused = await steer('Copy what harbour does.').catch((err: Error) => err.message)
    expect(refused).not.toContain('harbour')
    expect(await steer('harbour and bluefin').catch((err: Error) => err.message)).toContain(
      '2 things',
    )
  })

  it('go on once the person says yes to the question quoting them, pressed or typed', async () => {
    await expect(steer('Copy what harbour does.')).rejects.toThrow('Not passed on')
    asked('May "Copy what harbour does." go to ledger’s agent?')
    await expect(steer('Copy what harbour does.')).rejects.toThrow('Not passed on')
    answered({ answer: 'yes', picked: 0, by: 'you' })
    await steer('Copy what harbour does.')
  })

  it('stay held where the person said no, the orchestrator answered for them, or another question came between', async () => {
    asked('May "harbour" go to ledger?')
    answered({ answer: 'no', picked: 1, by: 'device abc' })
    await expect(steer('Copy what harbour does.')).rejects.toThrow('Not passed on')

    lines = []
    asked('May "harbour" go to ledger?')
    answered({ answer: 'yes', by: 'orchestrator', said: 'yes' })
    await expect(steer('Copy what harbour does.')).rejects.toThrow('Not passed on')

    lines = []
    asked('May "harbour" go to ledger?')
    lines.push({ type: 'question_asked', detail: { id: 'q2', question: 'x', by: 'orchestrator' } })
    lines.push({ type: 'said', detail: { text: 'yes' } })
    await expect(steer('Copy what harbour does.')).rejects.toThrow('Not passed on')
  })

  it('take a yes typed after the question, and only to a question naming all they name', () => {
    lines = []
    asked('May harbour go?')
    lines.push({ type: 'said', detail: { text: 'Yes, go ahead' } })
    expect(passedByThem(['harbour'], lines)).toBe(true)
    expect(passedByThem(['harbour', 'bluefin'], lines)).toBe(false)
    expect(passedByThem(['harbour'], [])).toBe(false)
  })

  it('take a yes only in the writing orchestrator’s own conversation, never a thread’s or another’s', async () => {
    asked('May "harbour" go to ledger?')
    lines.push({ type: 'said', detail: { text: 'yes', thread: 'topic:refunds' } })
    await expect(steer('Copy what harbour does.')).rejects.toThrow('Not passed on')

    lines = []
    asked('May "harbour" go to ledger?')
    lines.push({ type: 'said', detail: { text: 'yes' } })
    const asCompany = (config: Workbench['config']) =>
      ({
        ...tade(),
        config: { ...config, orchestrator: { ...config.orchestrator, per_company: true } },
      }) as Workbench
    const one = asCompany(tade().config)
    const call = { task: 'ledger/fix', message: 'Copy what harbour does.' }
    // Said to Tade's own: Tade's words may go, and northwind's may not ride on that yes.
    await wordsAllowed(one, 'worker/steer', call, one, TADE)
    await expect(wordsAllowed(one, 'worker/steer', call, one, 'northwind')).rejects.toThrow(
      'Not passed on',
    )
    lines = []
    lines.push({
      type: 'question_asked',
      detail: {
        id: 'q1',
        question: 'May harbour go?',
        options: ['yes', 'no'],
        by: 'orchestrator',
        with: 'northwind',
      },
    })
    lines.push({ type: 'said', detail: { text: 'yes', with: 'northwind' } })
    await expect(wordsAllowed(one, 'worker/steer', call, one, TADE)).rejects.toThrow(
      'Not passed on',
    )
  })

  it('are held in every part of a plan, by the project each part is in', async () => {
    const plan = (over: Record<string, unknown>) =>
      wordsAllowed(tade(), 'queue/plan', {
        project: 'ledger',
        said: 'x',
        agents: [{ name: 'fix-totals', prompt: 'Fix the rounding in the totals.', ...over }],
      })
    await plan({ context: 'The totals drift on refunds.' })
    await expect(plan({ context: 'Harbour had this too.' })).rejects.toThrow('Not passed on')
    await expect(plan({ name: 'copy-of-harbour' })).rejects.toThrow('Not passed on')
  })

  it('are held in a note every agent hears, and in the instructions of them all', async () => {
    free = true
    await wordsAllowed(tade(), 'memory/remember', { text: 'Ship on Fridays.', scope: null })
    await expect(
      wordsAllowed(tade(), 'memory/remember', { text: 'Ledger ships on Friday.', scope: null }),
    ).rejects.toThrow('every agent')
    await expect(
      wordsAllowed(tade(), 'config/change', {
        path: 'agents.instructions',
        value: 'Be like harbour',
      }),
    ).rejects.toThrow('Not passed on')
    await wordsAllowed(tade(), 'config/change', { path: 'agents.push', value: 'never' })
  })

  it('are held in what an extension’s tool puts in front of an agent', async () => {
    const calling = (tool: string, input: Record<string, unknown>) =>
      wordsAllowed(tade(), 'extension/call', { tool, input })
    const theirs = 'Harbour had this too.'
    for (const [tool, input] of [
      ['sentry_fix', { issue: 'L-1', project: 'ledger', note: theirs }],
      ['done_gate_send_back', { task: 'ledger/fix', said: theirs }],
      ['done_gate_overrule', { task: 'ledger/fix', point: 'p1', said: theirs }],
      ['review_say', { review: '#1', project: 'ledger', body: theirs }],
      ['review_open', { task: 'ledger/fix', title: 'x', body: theirs }],
    ] as const) {
      await expect(calling(tool, input), tool).rejects.toThrow('Not passed on')
    }
    await calling('done_gate_send_back', { task: 'ledger/fix', said: 'The export is wrong.' })
    await calling('sentry_issues', { project: 'ledger', query: theirs })
  })

  it('say to name the project where they would go to every one', async () => {
    free = true
    await expect(
      wordsAllowed(tade(), 'memory/remember', { text: 'About harbour.', scope: null }),
    ).rejects.toThrow('name that project')
  })

  it('are held in what a background helper is told, and not in a command, which no agent hears', async () => {
    const start = (over: Record<string, unknown>) =>
      wordsAllowed(tade(), 'jobs/start', { kind: 'helper', what: 'Fix totals', ...over })
    await start({ prompt: 'Look at how the totals round.' })
    await expect(start({ prompt: 'Look at how harbour does it.' })).rejects.toThrow('Not passed')
    await expect(start({ prompt: 'x', what: 'Copy harbour' })).rejects.toThrow('Not passed on')
    await start({ kind: 'command', what: 'Run the tests', command: 'pnpm test harbour' })
  })

  it('keep a company’s work from a project of no company, and one its accounts may not carry from a company’s', async () => {
    await expect(steer('Ledger did this already.', 'tides/fix')).rejects.toThrow('Not passed on')
    // A company's account carries its own projects and those linked to it, and tides links none.
    await expect(steer('Tides did this already.', 'ledger/fix')).rejects.toThrow('Not passed on')
    await steer('Tides did this already.', 'tides/fix')
  })

  it('are free to a thread of the writer’s own, asked by that thread and never by one not started', async () => {
    const about: string[] = []
    const own = {
      ...tade(),
      freelyTold: async (task: string) => {
        about.push(task)
        return task === 'here/n1'
      },
    } as unknown as Workbench
    const say = (method: string, p: Record<string, unknown>, id = 'northwind') =>
      wordsAllowed(own, method, { prompt: 'Northwind’s ledger drifts.', ...p }, own, id)
    await say('thread/agent', { thread: 'topic:n1' })
    await say('threads/act', { act: 'post', thread: 'topic:n1' })
    expect(about).toEqual(['here/n1', 'here/n1'])
    await expect(say('thread/agent', { thread: 'topic:b1' })).rejects.toThrow('Not passed on')
    // One it starts is in a channel of its own; Tade's may have heard of more.
    await say('threads/act', { act: 'start' })
    await expect(say('threads/act', { act: 'start' }, TADE)).rejects.toThrow('Not passed on')
  })

  it('are free where the agent may be told anything', async () => {
    free = true
    await steer('Copy what harbour does.', 'ledger/fix')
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

  it('says nothing to the agent when it refuses, and passes the rest on', async () => {
    const one = await listen()
    await expect(
      one.act('worker/steer', { task: 'ledger/fix', message: 'Copy harbour.' }, LOCAL),
    ).rejects.toThrow('Not passed on')
    expect(steered).toEqual([])
    const message = 'The totals drift on refunds.'
    await one.act('worker/steer', { task: 'ledger/fix', message }, LOCAL)
    expect(steered).toEqual([{ task: 'ledger/fix', message }])
  })

  it('passes everything on, as it did, where nobody has links', async () => {
    linked = false
    const one = await listen()
    await one.act('worker/steer', { task: 'ledger/fix', message: 'Copy harbour.' }, LOCAL)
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
