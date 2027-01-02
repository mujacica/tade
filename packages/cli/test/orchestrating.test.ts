import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Thinker } from '@tade/app/wire/context'
import {
  type Arm,
  ConfigSchema,
  conversationsPath,
  ORCHESTRATOR_SAID,
  readFreshStarts,
  TADE,
} from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { ORCHESTRATOR_RUN } from '@tade/orchestrator'
import { makeCollector, type StatusCollector } from '@tade/status'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { call } from '../../orchestrator/test/host-harness.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import {
  type Holding,
  type Orchestrating,
  type OrchestratingOptions,
  orchestrating,
} from '../src/orchestrating.ts'
import { TOOLS_AGAIN } from '../src/tools-again.ts'

// The orchestrator and the way back for its tools, as `tade app` and
// `tade serve` hold them, in process: a real workbench and a real tool socket,
// with what holds the home (the window, or the heart alone) a recording of
// what it was asked, and the orchestrator's harness scripted (`FakeAdapter`),
// so what it is started with, asked and started again on is what can be read.

const WITHOUT = 'needs the Tade window, and this test has none'

const SUMMARY = [
  '## Open questions to the person',
  '- none',
  '## Decisions awaiting the person',
  '- none',
  '## Agents waiting on an answer',
  '- none',
].join('\n')

const REMOTE: Arm = { how: 'remote', device: 'phone' }

const opened: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of opened.splice(0).reverse()) await close().catch(() => {})
})

async function until(what: string, check: () => boolean | Promise<boolean>, ms = 60_000) {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** A method of the orchestrator's tools, over their socket as its own tools call it: what it answered, or thrown why not. */
async function over(tools: Orchestrating, method: string, params: Record<string, unknown>) {
  const answer = await call(tools.tools.path, method, params)
  if (answer.error) throw new Error(answer.error.message)
  return answer.result
}

/**
 * A harness that answers every prompt with `answer` at once, and keeps a
 * record Tade can measure where it `records` (`conversation` on the adapter).
 */
function harness(
  home: string,
  answer: () => string = () => 'Noted.',
  records = false,
): FakeAdapter {
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  const record = join(home, 'record.jsonl')
  writeFileSync(record, 'x'.repeat(4_096))
  Object.assign(adapter, {
    ...(records ? { conversation: { recordFor: async () => record } } : {}),
    modelOf: async () => ({ provider: 'fake', id: 'picked' }),
    resolveModel: async (said: string) =>
      said === 'nowhere'
        ? { ok: false as const, reason: 'the fake has no model called nowhere' }
        : { ok: true as const, provider: 'fake', id: said },
  })
  const prompt = adapter.prompt.bind(adapter)
  adapter.prompt = async (run, message, images, opts) => {
    await prompt(run, message, images, opts)
    setImmediate(() => {
      adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: answer() })
      adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    })
  }
  return adapter
}

/** A look that always knows, and has nothing in it. */
const looking: StatusCollector = {
  id: 'scripted',
  collect: async () => ({ known: false, why: 'the scripted look has nothing to say' }),
  close: async () => {},
}

type Asked = Array<[string, unknown]>

/** An object whose every method records what it was asked and answers its own name. */
function recorder<K extends string>(
  asked: Asked,
  prefix: string,
  names: readonly K[],
): Record<K, (req?: unknown) => Promise<string>> {
  return Object.fromEntries(
    names.map((name) => [
      name,
      async (req?: unknown) => {
        asked.push([`${prefix}.${name}`, req])
        return `${prefix}.${name} done`
      },
    ]),
  ) as Record<K, (req?: unknown) => Promise<string>>
}

/** What holds the home, as a recording: every part of it, or only the four it must have. */
function holding(asked: Asked, whole = true) {
  const thinkers: Thinker[] = []
  const failed: string[] = []
  const kept: unknown[] = []
  const moved: Array<[unknown, string]> = []
  const refused: Array<[string, string]> = []
  const queue = recorder(asked, 'queue', ['describe', 'change', 'plan', 'schedule', 'decide'])
  const settings = {
    ...recorder(asked, 'settings', [
      'settings',
      'change',
      'openProject',
      'closeProject',
      'renameProject',
      'reorderProjects',
      'configureProject',
      'syncProject',
    ]),
    ownModelAsked: async () => {
      asked.push(['settings.ownModelAsked', null])
    },
    ownProviderHeld: (model: unknown) => {
      asked.push(['settings.ownProviderHeld', model])
    },
  }
  const parts = {
    queueTools: () => queue,
    configTools: () => settings,
    watchTools: () => recorder(asked, 'watches', ['watches', 'change']),
    // A method reading `this`, as the window's is, so one taken off what holds it breaks here too.
    heart: {
      removeAgents: async (tasks: readonly string[]) => {
        asked.push(['agents.remove', tasks])
        return [null, 'git said no']
      },
    },
    removeAgents(tasks: readonly string[]) {
      return this.heart.removeAgents(tasks)
    },
    awayTools: () => ({
      arm: () => ({ how: 'local' }) as Arm,
      seen: async (arm: Arm) => {
        asked.push(['away.seen', arm])
        return 'what the phone sees'
      },
      refused: (_arm: Arm, method: string, why: string) => {
        refused.push([method, why])
      },
    }),
    attachThinker: (thinker: Thinker) => {
      thinkers.push(thinker)
    },
    keepThinkerModel: (model: unknown) => {
      kept.push(model)
    },
    thinkerMovedTo: (model: unknown, said = '') => {
      moved.push([model, said])
    },
    thinkerFailed: (reason: string) => {
      failed.push(reason)
    },
  }
  const optional = {
    updateTools: () => recorder(asked, 'updates', ['read', 'run', 'reload']),
    inventoryTools: () => recorder(asked, 'inventory', ['read', 'move']),
    serverTools: () => recorder(asked, 'servers', ['read', 'conversation', 'act', 'say']),
    threadTools: () => recorder(asked, 'threads', ['act', 'list']),
  }
  const held = (whole ? { ...parts, ...optional } : parts) as unknown as Holding
  return {
    held,
    thinkers,
    failed,
    kept,
    moved,
    refused,
  }
}

/** A home with a workbench open on it, and the orchestrator's tools listening there. */
async function opening(
  adapter?: (home: string) => FakeAdapter,
  more: Partial<Pick<OrchestratingOptions, 'env' | 'looking'>> = {},
  config?: string,
) {
  const home = tmp('tade-orchestrating-')
  const configPath = join(home, 'config.yaml')
  writeFileSync(configPath, config ?? `projects:\n  app:\n    root: ${home}\n`)
  const client = await Workbench.open({ home })
  opened.push(() => client.close())
  const fake = adapter?.(home)
  const tools: Orchestrating = await orchestrating({
    client,
    home,
    configPath,
    config: config === undefined ? ConfigSchema.parse({}) : client.config,
    safe: true,
    looking,
    extensions: ExtensionHost.empty(home),
    forExtensions: () => null,
    without: WITHOUT,
    ownTools: false,
    ...(fake ? { adapter: fake } : {}),
    ...more,
  })
  opened.push(async () => {
    for (const one of tools.closes()) await one.close()
  })
  const journal = async (type: string) =>
    (await client.events({ limit: 2_000 })).filter((event) => event.type === type)
  return { home, client, tools, fake, journal }
}

type Journal = (type: string) => Promise<{ detail: unknown }[]>

/**
 * The events of a type once there are `count` of them. Everything here is
 * written as it happens and not waited on (`void client.log.append`), so
 * what is counted is waited for, never assumed to have landed by the time
 * something else has.
 */
async function written(journal: Journal, type: string, count = 1) {
  await until(`${count} ${type}`, async () => (await journal(type)).length >= count)
  return journal(type)
}

/** Once a warning saying `text` is in the journal: every warning, in its words. */
async function warned(journal: Journal, text: string) {
  const all = async () =>
    (await journal('warning')).map((event) =>
      String((event.detail as { message?: unknown }).message),
    )
  await until(`a warning saying ${text}`, async () =>
    (await all()).some((one) => one.includes(text)),
  )
  return all()
}

describe('the orchestrator for whatever holds the home', () => {
  it('says every tool is still opening until something holds the home, and names a part it does not have', async () => {
    const { tools } = await opening()
    await expect(over(tools, 'queue/list', {})).rejects.toThrow('Tade is still opening')
    await expect(tools.toldNow()).rejects.toThrow('Tade is still opening')
    expect(await tools.freshLook()).toBeNull()
    expect((await tools.models()).why).toBe('is still starting: ask again in a moment')

    // Held by the heart alone: no updating, no inventory.
    tools.hold(holding([], false).held)
    await expect(over(tools, 'updates/read', {})).rejects.toThrow(
      `updating and reloading Tade ${WITHOUT}`,
    )
    await expect(over(tools, 'machines/read', {})).rejects.toThrow(
      `what each machine has ${WITHOUT}`,
    )
    await expect(over(tools, 'servers/read', {})).rejects.toThrow(
      `the linked Tade Servers ${WITHOUT}`,
    )
    // And the orchestrator's model is nobody's to change before one is running.
    await expect(over(tools, 'orchestrator/model', { model: 'one' })).rejects.toThrow(
      'Tade is still opening',
    )
  })

  it('hands every tool call to what holds the home, as it was asked', async () => {
    const { tools } = await opening()
    const asked: Asked = []
    const it = holding(asked)
    tools.hold(it.held)
    const calls: Array<[string, Record<string, unknown>, string]> = [
      ['queue/list', {}, 'queue.describe'],
      ['queue/change', { task: 'app/one', change: 'remove' }, 'queue.change'],
      ['queue/plan', { project: 'app', said: 'plan it', agents: [] }, 'queue.plan'],
      ['queue/schedule', { name: 'weekly', project: 'app' }, 'queue.schedule'],
      ['queue/decide', { task: 'app/one', decision: 'start' }, 'queue.decide'],
      ['config/settings', { find: 'model' }, 'settings.settings'],
      ['config/change', { path: 'a', value: 'b' }, 'settings.change'],
      ['project/open', { path: '/somewhere' }, 'settings.openProject'],
      ['project/close', { project: 'app' }, 'settings.closeProject'],
      ['project/rename', { project: 'app', name: 'web' }, 'settings.renameProject'],
      ['project/reorder', { order: ['app'] }, 'settings.reorderProjects'],
      ['project/configure', { project: 'app', setting: 's' }, 'settings.configureProject'],
      ['project/sync', { project: 'app' }, 'settings.syncProject'],
      ['watch/list', {}, 'watches.watches'],
      ['watch/change', { watch: 'w', project: 'app', on: true }, 'watches.change'],
      ['updates/read', {}, 'updates.read'],
      ['updates/run', { which: ['tade'] }, 'updates.run'],
      ['window/reload', {}, 'updates.reload'],
      ['machines/read', {}, 'inventory.read'],
      ['machines/env-move', { move: true }, 'inventory.move'],
      ['servers/read', {}, 'servers.read'],
      ['servers/conversation', { server: 'ipax' }, 'servers.conversation'],
      ['servers/act', { verb: 'steer', said: 'tell it' }, 'servers.act'],
      ['servers/say', { text: 'hi', said: 'say hi' }, 'servers.say'],
      ['threads/act', { act: 'start', title: 't' }, 'threads.act'],
    ]
    for (const [method, params, answered] of calls) {
      expect(await over(tools, method, params), method).toBe(`${answered} done`)
    }
    expect(asked.map(([name]) => name)).toEqual(calls.map(([, , name]) => name))

    // A paired device's look is its own projection, and what it may not do is said back.
    expect(await tools.tools.act('status/read', {}, REMOTE)).toBe('what the phone sees')
    expect(asked.at(-1)).toEqual(['away.seen', REMOTE])
    expect(await tools.tools.act('origin/allow', { tool: 'tade_config_change' }, REMOTE)).toEqual(
      expect.objectContaining({ allow: false }),
    )
    expect(it.refused.map(([tool]) => tool)).toEqual(['tade_config_change'])

    // A local look that could not be had is said, never an empty workspace.
    await expect(over(tools, 'status/read', {})).rejects.toThrow(
      'the scripted look has nothing to say',
    )
    // An extension tool is the extensions' to answer.
    await expect(over(tools, 'extension/call', { tool: 'jev_ask' })).rejects.toThrow(
      'no extension has a tool called jev_ask',
    )
  })

  it('answers a finished task as finished to tade_status, and a held one as held', async () => {
    const at = (name: string) => ({
      id: `app/${name}`,
      state: 'blocked',
      reason: 'agent idle, waiting for input',
    })
    const workspace = {
      generatedAt: '',
      projects: [{ name: 'app', tasks: [at('done'), at('held'), at('idle')] }],
      elsewhere: [],
      warnings: [],
    }
    const seeing = { ...looking, collect: async () => ({ known: true, workspace }) }
    const { client, tools } = await opening(undefined, {
      looking: seeing as unknown as StatusCollector,
    })
    tools.hold(holding([]).held)
    const say = (type: 'task_done' | 'gate_judged', task: string, detail = {}) =>
      client.log.append({ type, task, detail: { by: 'agent', summary: 'did it', ...detail } })
    await say('task_done', 'app/done')
    await say('task_done', 'app/held')
    await say('gate_judged', 'app/held', { gate: 'done-gate', run: 'r1', state: 'failed' })
    const seen = (await over(tools, 'status/read', {})) as typeof workspace
    expect(seen.projects[0]?.tasks).toMatchObject([
      { id: 'app/done', state: 'finished', reason: 'finished', finished: { summary: 'did it' } },
      { id: 'app/held', state: 'blocked', reason: expect.stringMatching(/^held · done-gate/) },
      { id: 'app/idle', state: 'blocked', reason: 'agent idle, waiting for input' },
    ])
  })

  it('hands a cleanup batch to the window’s own removal path', async () => {
    const { tools } = await opening()
    const asked: Asked = []
    const it = holding(asked)
    class CleanupHolding {
      queueTools = it.held.queueTools
      configTools = it.held.configTools
      watchTools = it.held.watchTools
      awayTools = it.held.awayTools
      attachThinker = it.held.attachThinker
      keepThinkerModel = it.held.keepThinkerModel
      thinkerMovedTo = it.held.thinkerMovedTo
      thinkerFailed = it.held.thinkerFailed
      heart = {
        removeAgents: async (tasks: readonly string[]) => {
          asked.push(['agents.remove', tasks])
          return [null, 'git said no']
        },
      }
      // Like App.removeAgents, this needs its receiver: extracting the method loses `heart`.
      removeAgents(tasks: readonly string[]) {
        return this.heart.removeAgents(tasks)
      }
    }
    tools.hold(new CleanupHolding())
    expect(await over(tools, 'worker/remove', { tasks: ['app/one', 'app/two'] })).toEqual([
      null,
      'git said no',
    ])
    expect(asked).toEqual([['agents.remove', ['app/one', 'app/two']]])
  })

  it('starts on what holds the home, and everything asked of it goes to the one running', async () => {
    const { home, client, tools, fake, journal } = await opening((home) =>
      harness(home, () => SUMMARY, true),
    )
    const adapter = fake as FakeAdapter
    client.remember('ship on fridays', null, 'you')
    const asked: Asked = []
    const it = holding(asked)
    tools.hold(it.held)
    tools.start()
    await until('the orchestrator to be attached', () => it.thinkers.length === 1)
    const thinker = it.thinkers[0] as Thinker
    // Nothing was chosen, so what its harness picked is kept.
    await until('its model to be kept', () => it.kept.length === 1)
    expect(it.kept).toEqual([{ provider: 'fake', id: 'picked' }])
    expect((await written(journal, 'orchestrator_started')).map((one) => one.detail)).toEqual([
      { again: false },
    ])

    // What the window asks of it reaches the one running.
    expect(await thinker.ask('where are we')).toBe(SUMMARY)
    expect(adapter.prompted.at(-1)?.message).toContain('where are we')
    // Every note is said once, and that it was is written down.
    expect(adapter.prompted.at(-1)?.message).toContain('ship on fridays')
    expect((await written(journal, 'orchestrator_heard')).map((one) => one.detail)).toEqual([
      { notes: [expect.any(String)] },
    ])
    // By its key: a note's words are never in the journal.
    expect(JSON.stringify(await journal('orchestrator_heard'))).not.toContain('ship on fridays')
    await thinker.tell?.('a thing happened')
    await thinker.setThinking?.('high')
    await thinker.interrupt?.()
    expect(thinker.arm?.()).toEqual({ how: 'local' })
    // What it was told is a turn of its own, which ends.
    await until('the told turn to end', () => thinker.busy?.() === false)
    // A scripted harness given its tools as neither extension nor its own: why a turn from away is refused.
    expect(thinker.unarmed?.()).toContain('cannot tell one of them from a tool of the harness')
    expect(thinker.context?.()).toBeNull()
    expect(thinker.told?.()).toEqual(expect.objectContaining({ known: true }))
    await thinker.compact?.()
    expect(adapter.compacted).toEqual([ORCHESTRATOR_RUN])
    const off = thinker.onEvent?.(() => {})
    off?.()
    expect(thinker.offers).toBeDefined()
    await expect(thinker.askFrom?.('from the phone', REMOTE)).rejects.toThrow(
      'Tade cannot answer a paired device here',
    )

    // Its own harness's answer, not the config's name for one.
    expect((await tools.models()).harness).toBe('fake')
    expect(await tools.toldNow()).toEqual(
      expect.objectContaining({ instructions: expect.any(String) }),
    )
    expect(await tools.freshLook()).toEqual(expect.objectContaining({ bytes: 4_096 }))

    // A model among its harness's, kept, and live: no start again.
    const starts = adapter.starts.length
    expect(await over(tools, 'orchestrator/model', { model: 'quick', said: 'use quick' })).toEqual({
      provider: 'fake',
      id: 'quick',
    })
    expect(it.moved).toEqual([[{ provider: 'fake', id: 'quick' }, 'use quick']])
    expect(asked.map(([name]) => name)).toEqual([
      // The queue's own words, in what it was started with and what it would be told now.
      'queue.describe',
      'queue.describe',
      'settings.ownModelAsked',
      'settings.ownProviderHeld',
    ])
    expect(adapter.starts.length).toBe(starts)
    await expect(over(tools, 'orchestrator/model', { model: 'nowhere' })).rejects.toThrow(
      'the fake has no model called nowhere',
    )
    // One taken only at a start is started again on it, on the same conversation.
    adapter.capabilities.model = 'restart'
    await over(tools, 'orchestrator/model', { model: 'deep' })
    expect(adapter.starts.length).toBe(starts + 1)
    expect(adapter.starts.at(-1)?.task).toBe(adapter.starts[0]?.task)
    expect(it.thinkers).toHaveLength(2)
    expect((await written(journal, 'orchestrator_started', 2)).map((one) => one.detail)).toEqual([
      { again: false },
      { again: true },
    ])

    // Going on fresh: written down, and started again on the next conversation.
    expect(await tools.fresh()).toContain('went on in a fresh conversation')
    const [start] = await readFreshStarts(home)
    expect(start?.summary).toBe(SUMMARY)
    expect((await written(journal, 'orchestrator_fresh')).map((one) => one.detail)).toEqual([
      expect.objectContaining({ session: start?.session, why: 'size', bytes: 4_096 }),
    ])
    expect(adapter.starts.at(-1)?.task).toBe(start?.session)
  })

  it('starts its harness in the environment it is lent, asked again at every start', async () => {
    const lends: string[] = []
    const { tools, fake } = await opening((home) => harness(home, () => SUMMARY, true), {
      // What a server's node lends: a base URL and the server's own key, by the harness it is for.
      env: async (config) => {
        lends.push(config.orchestrator.harness)
        return { PATH: process.env.PATH, ANTHROPIC_BASE_URL: `http://127.0.0.1:9/${lends.length}` }
      },
    })
    const adapter = fake as FakeAdapter
    const it = holding([])
    tools.hold(it.held)
    tools.start()
    await until('the orchestrator to be attached', () => it.thinkers.length === 1)
    expect(lends).toEqual(['durable'])
    expect(adapter.starts.at(-1)?.env?.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:9/1')
    // Started again — a key kept since, a node linked since — it is asked again.
    await tools.restart()
    expect(lends).toEqual(['durable', 'durable'])
    expect(adapter.starts.at(-1)?.env?.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:9/2')
  })

  it('writes no usage of its own while it runs on a lent way, whose egress proxy writes every call', async () => {
    let lent = true
    const { tools, fake, journal } = await opening((home) => harness(home), {
      env: async () => (lent ? { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9/lent' } : undefined),
    })
    const adapter = fake as FakeAdapter
    const it = holding([])
    tools.hold(it.held)
    tools.start()
    await until('the orchestrator to be attached', () => it.thinkers.length === 1)
    const turn = (tokens: number) =>
      adapter.emit(ORCHESTRATOR_RUN, {
        type: 'usage',
        model: 'picked',
        input: tokens,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        tokens,
        usd: 0,
      })
    turn(111)
    // Nothing lent any more — its node gone — and its harness's own line is the only one there is.
    lent = false
    await tools.restart()
    turn(222)
    const rows = await written(journal, 'usage')
    expect(rows.map((row) => (row.detail as { tokens?: unknown }).tokens)).toEqual([222])
  })

  it('writes its usage under the account it runs as', async () => {
    const { tools, fake, journal } = await opening(
      (home) => harness(home),
      {},
      'accounts:\n  work:\n    harness: durable\norchestrator:\n  account: work\n',
    )
    const it = holding([])
    tools.hold(it.held)
    tools.start()
    await until('the orchestrator to be attached', () => it.thinkers.length === 1)
    ;(fake as FakeAdapter).emit(ORCHESTRATOR_RUN, {
      type: 'usage',
      model: 'picked',
      input: 1,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      tokens: 1,
      usd: 0,
    })
    const [row] = await written(journal, 'usage')
    expect(row?.detail).toMatchObject({ by: 'orchestrator', account: 'work' })
  })

  it('starts again for its tools once the turn is over, and only so often', async () => {
    const { tools, fake, journal } = await opening((home) => harness(home))
    const adapter = fake as FakeAdapter
    const it = holding([])
    tools.hold(it.held)
    tools.start()
    await until('the orchestrator to be attached', () => it.thinkers.length === 1)
    const problems: string[] = []
    const listen = (thinker: Thinker) =>
      thinker.onEvent?.((event) => {
        if (event.type === 'problem') problems.push(event.text)
      })
    listen(it.thinkers[0] as Thinker)
    // Tade's own tool server, by the name it is given (`launch.ts`'s `TOOLS_SERVER`).
    const missing = { type: 'server_down', server: 'tade', why: 'exited' }
    const first = adapter.starts.length
    adapter.emit(ORCHESTRATOR_RUN, missing)
    await until('a start again', () => adapter.starts.length === first + 1)
    await until('attached again', () => it.thinkers.length === 2)
    expect(problems.at(-1)).toContain(`once this turn is over (1 of ${TOOLS_AGAIN})`)
    // The scripted harness tells every orchestrator started on this run, the
    // stopped one too, so this one is heard twice: the last start it may have,
    // and the one past it, refused.
    listen(it.thinkers.at(-1) as Thinker)
    adapter.emit(ORCHESTRATOR_RUN, missing)
    await until('the refusal to be said', () =>
      problems.some((one) => one.includes('so it will not again by itself')),
    )
    expect(problems.some((one) => one.includes(`(${TOOLS_AGAIN} of ${TOOLS_AGAIN})`))).toBe(true)
    await until('the last start again', () => adapter.starts.length === first + TOOLS_AGAIN)
    const missed = `${ORCHESTRATOR_SAID}its tools server did not connect (exited), so it started without Tade's own tools`
    expect(await warned(journal, missed)).toContain(missed)
  })

  it('says why it could not start, where it is waited for', async () => {
    const { tools } = await opening(() => new FakeAdapter())
    const it = holding([])
    tools.hold(it.held)
    tools.start()
    await until('it to fail', () => it.failed.length === 1)
    expect(it.failed[0]).toContain("cannot be given Tade's own tools")
  })

  it('talks in its first conversation where which one it talks in cannot be read, and says so', async () => {
    const { home, tools, journal } = await opening((home) => harness(home))
    mkdirSync(conversationsPath(home), { recursive: true })
    const it = holding([])
    tools.hold(it.held)
    tools.start()
    await until('the orchestrator to be attached', () => it.thinkers.length === 1)
    // Said once, and waited for as itself: the warning is written as it is
    // found and nothing waits on the write, so the orchestrator coming up is
    // no sign that it has landed.
    const unread = 'which conversation it talks in could not be read, so it talks in its first'
    expect((await warned(journal, unread)).filter((one) => one.includes(unread))).toHaveLength(1)
  })

  it('asked what it would be told once the journal has closed, rejects nothing nobody holds', async () => {
    // The window closing under a refresh (`keeping.ts`): what it is told is read on a journal that
    // has shut, and the warning that says so cannot be written either. That second refusal, left
    // to itself, was an unhandled rejection that ended `tade app` with 1 under a plain SIGTERM.
    const { client, tools } = await opening((home) => harness(home))
    tools.hold(holding([]).held)
    await client.close()
    const loose: unknown[] = []
    const hold = (reason: unknown) => loose.push(reason)
    process.on('unhandledRejection', hold)
    try {
      await tools.toldNow().catch(() => null)
      // Past every turn a dropped rejection is reported on.
      await new Promise((resolve) => setTimeout(resolve, 50))
    } finally {
      process.removeListener('unhandledRejection', hold)
    }
    expect(loose).toEqual([])
  })
})

describe('an orchestrator for each company', () => {
  // Northwind has `ledger`, Bluefin has `tides`, and `notebook` is nobody's. Each has words of its
  // own that no other may be sent, in everything an orchestrator is told or can ask for.
  const MARKERS = { ledger: 'quokka-ledger', tides: 'axolotl-tides', notebook: 'pangolin-notes' }
  type Project = keyof typeof MARKERS

  async function companies(
    over: { per_company?: boolean; reaches?: boolean; unset?: boolean; own?: boolean } = {},
  ) {
    const roots = Object.fromEntries(
      Object.entries(MARKERS).map(([name, marker]) => {
        const { root } = mkrepo()
        writeFileSync(join(root, 'marker.txt'), marker)
        return [name, root]
      }),
    ) as Record<Project, string>
    const config = {
      projects: {
        ledger: { root: roots.ledger, group: 'northwind', links: [{ account: 'nw-agents' }] },
        tides: { root: roots.tides, group: 'bluefin', links: [{ account: 'bf-team' }] },
        notebook: { root: roots.notebook },
      },
      groups: {
        northwind: {
          title: 'Northwind',
          company: true,
          tade_reaches: over.reaches === true,
          ...(over.unset ? {} : { orchestrator: { account: 'nw-thinks' } }),
        },
        bluefin: { title: 'Bluefin', company: true, orchestrator: { account: 'bf-team' } },
      },
      accounts: {
        'nw-agents': { harness: 'durable', company: 'northwind' },
        'nw-thinks': { harness: 'durable', company: 'northwind' },
        'bf-team': { harness: 'durable', company: 'bluefin' },
      },
      workers: { own_every_project: true },
      // Several accounts, so which one Tade's own runs as is said: nothing picks it.
      orchestrator: { account: 'default', per_company: over.per_company ?? true },
    }
    const collector = makeCollector('here')
    opened.push(() => collector.close())
    const one = await opening(
      // `own`: the harness the config names, for what is read off the disk and starts nothing.
      over.own ? undefined : (home) => harness(home),
      { looking: collector },
      JSON.stringify(config),
    )
    for (const [project, marker] of Object.entries(MARKERS)) {
      const task = await one.client.createTask({
        project,
        slug: 'fix',
        intent: `the ${marker} one`,
      })
      one.client.remember(`${marker} is written in cents`, project)
      await one.client.log.append({
        type: 'warning',
        task: task.id,
        detail: { message: `${marker} went wrong` },
      })
    }
    const it = holding([])
    one.tools.hold(it.held)
    return { ...one, it, roots }
  }

  /** Everything an orchestrator can be told by asking: each of its reading tools, over its own socket. */
  async function asksEverything(home: string, id: string, roots: Record<Project, string>) {
    const path = join(home, 'runs', `tools-${process.pid}${id === TADE ? '' : `-${id}`}.sock`)
    const answers: string[] = []
    for (const [method, params] of [
      ['status/read', {}],
      ['memory/read', {}],
      ['events/read', { limit: 500 }],
      ['worker/list', {}],
      ['worker/pending', {}],
      ['documents/list', {}],
      ['inbox/list', {}],
      ['plan/limits', {}],
      ...Object.entries(roots).flatMap(([project, root]) => [
        ['file/read', { path: join(root, 'marker.txt') }],
        ['events/read', { task: `${project}/fix` }],
        ['worker/steer', { task: `${project}/fix`, message: 'what is it?' }],
        ['task/rename', { task: `${project}/fix`, title: 'mine now' }],
      ]),
    ] as Array<[string, Record<string, unknown>]>)
      answers.push(JSON.stringify(await call(path, method, params)))
    return answers.join('\n')
  }

  const others = (own: readonly Project[]) =>
    (Object.keys(MARKERS) as Project[])
      .filter((one) => !own.includes(one))
      .map((one) => MARKERS[one])

  it('tells each of its own projects and of nobody else’s, whatever it asks for', async () => {
    const { home, tools, fake, it, roots } = await companies()
    const adapter = fake as FakeAdapter
    tools.start()
    await until('Tade to be attached', () => it.thinkers.length === 1)
    // A company's costs nothing until it is needed.
    expect(adapter.starts).toHaveLength(1)
    await tools.need('northwind')
    await tools.need('bluefin')
    expect(it.thinkers).toHaveLength(3)
    const own: Array<[string, Project[]]> = [
      [TADE, ['notebook']],
      ['northwind', ['ledger']],
      ['bluefin', ['tides']],
    ]
    for (const [at, [id, projects]] of own.entries()) {
      const answers = await asksEverything(home, id, roots)
      const started = JSON.stringify(adapter.starts[at])
      const limitation =
        'You have no shell, terminals or background jobs, and #general is Tade’s: say so, or start an agent in one of your projects.'
      if (id === TADE) expect(started).not.toContain(limitation)
      else expect(started).toContain(limitation)
      for (const mine of projects) expect(answers, id).toContain(MARKERS[mine])
      for (const theirs of others(projects)) {
        expect(answers, `${id} was answered with ${theirs}`).not.toContain(theirs)
        expect(started, `${id} was started with ${theirs}`).not.toContain(theirs)
      }
    }
    // What each was sent as it began, its notes and briefing with it.
    const thinkers = it.thinkers as Thinker[]
    for (const [at, [id, projects]] of own.entries()) {
      const before = adapter.prompted.length
      await thinkers[at]?.ask('where are we?')
      const sent = JSON.stringify(adapter.prompted.slice(before))
      for (const theirs of others(projects)) expect(sent, id).not.toContain(theirs)
    }
  }, 120_000)

  it('lets Tade hear of a company the person opened to it, and of no other', async () => {
    const { home, tools, it, roots } = await companies({ reaches: true })
    tools.start()
    await until('Tade to be attached', () => it.thinkers.length === 1)
    const answers = await asksEverything(home, TADE, roots)
    expect(answers).toContain(MARKERS.ledger)
    expect(answers).not.toContain(MARKERS.tides)
  }, 60_000)

  it('lists the skills of all its projects before it has started, and starts nothing for it', async () => {
    const { client, home, tools, it, roots, journal } = await companies({ own: true })
    const skill = (root: string, name: string) => {
      mkdirSync(join(root, '.claude', 'skills', name), { recursive: true })
      writeFileSync(
        join(root, '.claude', 'skills', name, 'SKILL.md'),
        `---\nname: ${name}\ndescription: does ${name}\n---\nDo it.\n`,
      )
    }
    skill(roots.ledger, 'close-books')
    skill(roots.tides, 'read-tides')
    skill(roots.notebook, 'tidy')
    // A second project of the company's: every one it hears of, not only the first.
    const { root } = mkrepo()
    skill(root, 'pay-run')
    client.config = {
      ...client.config,
      projects: {
        ...client.config.projects,
        payroll: { ...client.config.projects.ledger, root } as never,
      },
    }
    const words = async (id: string, projects: Record<string, string>) =>
      (await tools.skills(id, projects, [])).skills.map((one) => one.word)
    const theirs = await words('northwind', { ledger: roots.ledger, payroll: root })
    expect(theirs).toEqual(expect.arrayContaining(['close-books', 'pay-run']))
    for (const other of ['read-tides', 'tidy']) expect(theirs).not.toContain(other)
    expect(it.thinkers).toEqual([])
    expect(await journal('orchestrator_started')).toEqual([])
    expect(existsSync(join(home, 'orchestrator-for-northwind'))).toBe(false)
  }, 60_000)

  it('says what is missing where a company’s cannot run, never that it is starting', async () => {
    const { tools, roots } = await companies({ unset: true, own: true })
    const here = await tools.skills('northwind', { ledger: roots.ledger }, [])
    expect(here.skills).toEqual([])
    expect(here.why).toContain('has no account to run on yet')
    expect((await tools.skills('nobody', {}, [])).why).toContain('no orchestrator of its own')
  }, 60_000)

  it('is one for every project where the person has not asked for more', async () => {
    const { home, tools, it, roots } = await companies({ per_company: false })
    tools.start()
    await until('the orchestrator to be attached', () => it.thinkers.length === 1)
    const answers = await asksEverything(home, TADE, roots)
    for (const marker of Object.values(MARKERS)) expect(answers).toContain(marker)
    await expect(tools.need('northwind')).rejects.toThrow('no orchestrator of its own')
  }, 60_000)

  it('keeps every conversation when it is switched, both ways', async () => {
    const { client, home, tools, fake, it } = await companies({ per_company: false })
    const adapter = fake as FakeAdapter
    tools.start()
    await until('the orchestrator to be attached', () => it.thinkers.length === 1)
    const session = (at: number) => adapter.starts.at(at)?.task
    const single = session(-1)
    const set = async (per_company: boolean) => {
      client.config = {
        ...client.config,
        orchestrator: { ...client.config.orchestrator, per_company },
      }
      // As a saved setting does: the file first, which each start reads again.
      const path = join(home, 'config.yaml')
      const saved = JSON.parse(readFileSync(path, 'utf8'))
      saved.orchestrator.per_company = per_company
      writeFileSync(path, JSON.stringify(saved))
      await tools.configured()
    }
    await set(true)
    await until('Tade to be started again on its own', () => it.thinkers.length === 2)
    await tools.need('northwind')
    expect(readFileSync(join(home, 'orchestrator-for-northwind', 'heard.json'), 'utf8')).toContain(
      'ledger',
    )
    expect(
      readFileSync(join(home, 'orchestrator-for-northwind', 'heard.json'), 'utf8'),
    ).not.toContain('tides')
    await set(false)
    await until('the one for every project to come back', () => it.thinkers.length === 4)
    expect(session(-1)).toBe(single)
    // The company's was stopped, and is kept where it was.
    await expect(tools.need('northwind')).rejects.toThrow('no orchestrator of its own')
    await set(true)
    await tools.need('northwind')
    expect(existsSync(join(home, 'orchestrator-for-northwind', 'heard.json'))).toBe(true)
  }, 120_000)
})
