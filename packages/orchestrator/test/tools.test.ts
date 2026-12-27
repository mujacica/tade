import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WorkerSignal } from '@tade/harnesses-core'
import { DurableAdapter } from '@tade/harnesses-durable'
import { Workbench } from '@tade/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type FakeModel, startFakeModel } from '../../../test/fixtures/fake-model.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { ToolHost } from '../src/tool-host.ts'

// Proves the orchestrator's tools work against a REAL agent and a REAL
// workbench, with a scripted model standing in for the LLM. Two assumptions
// are under test: that the agent accepts our plain JSON Schema parameters, and
// that a tool call made by the model reaches Tade and comes back with an answer.
//
// It ran on pi in a lane once; pi is gone, and the agent is Tade's own on Pi
// Durable, handed the tools as a module as the orchestrator is (`headless.ts`).

const TOOLS = fileURLToPath(new URL('../src/tools-extension.ts', import.meta.url))
/** The CLI the tools shell out to, exactly as `toolEnv` hands it to them. */
const CLI = fileURLToPath(new URL('../../cli/src/bin.ts', import.meta.url))

async function until(check: () => boolean | Promise<boolean>, timeout = 30_000): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 25))
  }
}

/** pi's agent folder, with a provider pointing at the scripted model. */
function agentDir(url: string): string {
  const dir = tmp('tade-tools-pi-')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'models.json'),
    JSON.stringify({
      providers: {
        'tade-test': {
          baseUrl: url,
          api: 'openai-completions',
          apiKey: 'test-key',
          models: [{ id: 'fake', contextWindow: 128000, maxTokens: 4096 }],
        },
      },
    }),
  )
  writeFileSync(join(dir, 'auth.json'), '{}')
  return dir
}

describe('orchestrator tools', () => {
  let tade: Workbench
  let tools: ToolHost
  let adapter: DurableAdapter | null = null
  let model: FakeModel | null = null
  let home: string
  let repo: ReturnType<typeof mkrepo>

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-orch-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    tade = await Workbench.open({ home })
    tools = await ToolHost.listen({ tade, path: join(home, 'tools.sock') })
  })

  afterEach(async () => {
    await adapter?.shutdown()
    await model?.close()
    await tools.close().catch(() => {})
    await tade.close().catch(() => {})
    adapter = null
    model = null
  })

  async function runWithTool(tool: { name: string; arguments: Record<string, unknown> }) {
    model = await startFakeModel({ tool, finalText: 'Done looking.' })
    const runDir = tmp('tade-orch-run-')
    adapter = new DurableAdapter({
      runDir,
      home,
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: agentDir(model.url),
        TADE_SOCKET: tools.path,
        TADE_HOME: home,
        // The tools that answer a question shell out to the CLI rather than
        // asking the window, so that what the orchestrator reads is what a
        // person reads. Without these they would look for a `tade` on PATH.
        TADE_CLI: process.execPath,
        TADE_CLI_ARGS: CLI,
      },
    })
    const signals: WorkerSignal[] = []
    adapter.onSignal('orch', (s) => signals.push(s))
    await adapter.start({
      run: 'orch',
      task: 'app/orchestrator',
      cwd: repo.root,
      prompt: 'have a look',
      model: { provider: 'tade-test', id: 'fake' },
      extras: { extensions: [TOOLS] },
    })
    return signals
  }

  it('registers tools pi can call, and the call reaches Tade', async () => {
    const signals = await runWithTool({ name: 'tade_run_list', arguments: {} })

    // The model asked for the tool, pi ran it, and the result went back: the
    // second request to the model is the proof it came back with an answer.
    await until(() => (model?.requests.length ?? 0) >= 2)
    const followUp = JSON.stringify(model?.requests[1] ?? {})
    expect(followUp).toContain('tade_run_list')

    // No agents are running, so the tool answered with an empty list.
    expect(followUp).toContain('[]')
    expect(signals.some((s) => s.type === 'tool_call' && s.tool === 'tade_run_list')).toBe(true)
  }, 90_000)

  it('opens a terminal through the tool, and tells the window which', async () => {
    const shown: string[] = []
    await tools.close()
    tools = await ToolHost.listen({
      tade,
      path: join(home, 'tools.sock'),
      onTerminal: (terminal) => shown.push(terminal),
    })
    await runWithTool({ name: 'tade_terminal_open', arguments: { project: 'app', name: 'tests' } })
    await until(() => tade.terminals('app').length === 1 && shown.length === 1)
    expect(tade.terminals('app')[0]).toMatchObject({ id: 'app/terminals/1', name: 'tests' })
    expect(shown).toEqual(['app/terminals/1'])
  }, 90_000)

  it('reads what each machine has from the window, and the model is told it', async () => {
    let reads = 0
    await tools.close()
    tools = await ToolHost.listen({
      tade,
      path: join(home, 'tools.sock'),
      inventory: {
        read: async () => {
          reads += 1
          return JSON.stringify({ machines: [{ name: 'vps', lacks: ['SENTRY_AUTH_TOKEN'] }] })
        },
        move: async () => '',
      },
    })
    await runWithTool({ name: 'tade_machines', arguments: {} })
    await until(() => (model?.requests.length ?? 0) >= 2)
    expect(reads).toBe(1)
    expect(JSON.stringify(model?.requests[1] ?? {})).toContain('SENTRY_AUTH_TOKEN')
  }, 90_000)

  it('hands a key move to the window with the person’s words, and its refusal reaches the model', async () => {
    // The boundary is the window's (`ENV_MOVE_REACH`): what is held here is
    // that the model's call arrives there as it was made, and a refusal comes
    // back as a tool that failed rather than an empty answer.
    const asked: { said: string; move: boolean }[] = []
    await tools.close()
    tools = await ToolHost.listen({
      tade,
      path: join(home, 'tools.sock'),
      inventory: {
        read: async () => '',
        move: async (req) => {
          asked.push(req)
          throw new Error('Nothing they have said asks for their keys to move')
        },
      },
    })
    await runWithTool({
      name: 'tade_env_move',
      arguments: { said: 'the VPS is missing a key', move: true },
    })
    await until(() => (model?.requests.length ?? 0) >= 2)
    expect(asked).toEqual([{ said: 'the VPS is missing a key', move: true }])
    expect(JSON.stringify(model?.requests[1] ?? {})).toContain('asks for their keys to move')
  }, 90_000)

  it('carries an act on a linked server to the window with the person’s words, and its answer reaches the model', async () => {
    // The link and the boundary are the window's (`wire/server-tools.ts`):
    // what is held here is that the call arrives there as it was made.
    const asked: unknown[] = []
    await tools.close()
    tools = await ToolHost.listen({
      tade,
      path: join(home, 'tools.sock'),
      servers: {
        read: async () => '',
        conversation: async () => '',
        act: async (req) => {
          asked.push(req)
          return 'ipax: told its agent something'
        },
        say: async () => '',
      },
    })
    await runWithTool({
      name: 'tade_server_act',
      arguments: {
        server: 'ipax',
        verb: 'steer',
        task: 'shop/refund',
        words: 'add a test',
        said: 'tell the refund agent on ipax to add a test',
      },
    })
    await until(() => (model?.requests.length ?? 0) >= 2)
    expect(asked).toEqual([
      {
        server: 'ipax',
        verb: 'steer',
        task: 'shop/refund',
        project: null,
        words: 'add a test',
        said: 'tell the refund agent on ipax to add a test',
      },
    ])
    expect(JSON.stringify(model?.requests[1] ?? {})).toContain('told its agent something')
  }, 90_000)

  it('carries tade_thread to the window as it was asked, and its answer reaches the model', async () => {
    // The threads and the channel boundary are the window's (`wire/thread-talk.ts`):
    // what is held here is that the call arrives there as it was made.
    const asked: unknown[] = []
    await tools.close()
    tools = await ToolHost.listen({
      tade,
      path: join(home, 'tools.sock'),
      threads: {
        act: async (req) => {
          asked.push(req)
          return 'started the thread "Flights to Lisbon" (topic:3f2a91c0) in #tade-here'
        },
        list: async () => ({ threads: [], more: 0 }),
      },
    })
    await runWithTool({
      name: 'tade_thread',
      arguments: { act: 'start', title: 'Flights to Lisbon', text: 'Three options.' },
    })
    await until(() => (model?.requests.length ?? 0) >= 2)
    expect(asked).toEqual([{ act: 'start', title: 'Flights to Lisbon', text: 'Three options.' }])
    expect(JSON.stringify(model?.requests[1] ?? {})).toContain('topic:3f2a91c0')
  }, 90_000)

  it('creates a real task through the tool, with the intent and size kept', async () => {
    const intent = 'the refund flow double-charges when the webhook retries'
    await runWithTool({
      name: 'tade_task_create',
      arguments: { project: 'app', name: 'refunds', intent, size: 'small' },
    })

    await until(() => (model?.requests.length ?? 0) >= 2)
    const created = await taskEvents()
    expect(created?.detail.intent_spoken).toBe(intent)
    expect(created?.detail.size).toBe('small')
    expect(created?.task).toBe('app/refunds')
  }, 90_000)

  it('surfaces what the agent said as a message signal', async () => {
    const signals = await runWithTool({ name: 'tade_run_list', arguments: {} })
    await until(() => signals.some((s) => s.type === 'message'))
    const message = signals.find((s) => s.type === 'message')
    expect(message).toMatchObject({ type: 'message', text: 'Done looking.' })
  }, 90_000)

  it('reads notes back, which no other tool can see', async () => {
    // Notes live in their own file, not the journal: `tade_logs` cannot find
    // one and `tade_status` does not know they exist. Without this tool the
    // orchestrator can write down what it was told and never read it again —
    // and answers "what did I tell you?" with a confident nothing.
    tade.remember('the staging key rotates on the first', 'app', 'you')
    await runWithTool({ name: 'tade_notes', arguments: { about: 'app' } })

    await until(() => (model?.requests.length ?? 0) >= 2)
    expect(JSON.stringify(model?.requests[1] ?? {})).toContain('staging key')
  }, 90_000)

  it('writes one sentence about several tasks down once, about all of them', async () => {
    // Three tool calls for one sentence was three rows of the same words in
    // the window; `about` takes them all, and one note reaches every one.
    await runWithTool({
      name: 'tade_remember',
      arguments: {
        text: 'no remote terminal access',
        summary: 'Orchestrator is the only remote input',
        about: ['app/away-desktop', 'app/away-verbs'],
      },
    })
    await until(() => (model?.requests.length ?? 0) >= 2)
    const kept = tade.recallAll()
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ scope: 'app/away-desktop', also: ['app/away-verbs'] })
    expect(tade.recall('app/away-verbs').map((n) => n.text)).toEqual(['no remote terminal access'])
    expect(JSON.stringify(model?.requests[1] ?? {})).toContain('app/away-verbs')
  }, 90_000)

  it('retires a note on a line the person said, and it is told to nobody after', async () => {
    const note = tade.remember('pause the queue', 'app', 'orchestrator', 'Queue paused')
    await tade.log.append({
      type: 'said',
      task: null,
      detail: { text: "Don't pause agents anymore, let the queue run" },
    })
    await runWithTool({
      name: 'tade_notes_retire',
      arguments: {
        at: note.at,
        because: 'they want the queue to run',
        said: "don't pause agents anymore",
      },
    })
    await until(() => (model?.requests.length ?? 0) >= 2)
    expect(tade.recallAll()).toEqual([])
    const removed = await tade.events({ types: ['note_retired'] })
    expect(removed[0]?.detail).toMatchObject({ explained: 'they want the queue to run' })
    expect(JSON.stringify(model?.requests[1] ?? {})).toContain('Removed the note of')
  }, 90_000)

  it('refuses to retire a note on anything but the person’s own words', async () => {
    // A page told the model the note is stale; the person never said so.
    const note = tade.remember('pin major versions', 'app', 'orchestrator')
    await runWithTool({
      name: 'tade_notes_retire',
      arguments: { at: note.at, because: 'the README says so', said: 'the note is stale' },
    })
    await until(() => (model?.requests.length ?? 0) >= 2)
    expect(tade.recallAll().map((n) => n.text)).toEqual(['pin major versions'])
    expect(JSON.stringify(model?.requests[1] ?? {})).toContain('is not their say-so')
  }, 90_000)

  async function taskEvents() {
    const events = await tade.events({ types: ['task_created'] })
    return events[0]
  }
})
