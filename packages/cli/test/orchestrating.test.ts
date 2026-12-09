import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Thinker } from '@tade/app/wire/context'
import type { ConversationPlace } from '@tade/app/wire/conversation'
import {
  type Arm,
  ConfigSchema,
  conversationsPath,
  ORCHESTRATOR_SAID,
  readFreshStarts,
} from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { ORCHESTRATOR_RUN } from '@tade/orchestrator'
import type { StatusCollector } from '@tade/status'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { call } from '../../orchestrator/test/host-harness.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import { type Holding, type Orchestrating, orchestrating } from '../src/orchestrating.ts'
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

const REMOTE: Arm = { how: 'remote', device: 'phone', projects: [], may: [] }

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
 * record Tade can measure where it `records` (`conversation.replicate`).
 */
function harness(
  home: string,
  answer: () => string = () => 'Noted.',
  records = false,
): FakeAdapter {
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  adapter.capabilities.conversation = { replicate: records }
  const record = join(home, 'record.jsonl')
  writeFileSync(record, 'x'.repeat(4_096))
  Object.assign(adapter, {
    conversation: { format: {}, recordFor: async () => record, take: async () => {} },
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
  let runner: ((method: string, params: Record<string, unknown>, arm: Arm) => unknown) | null = null
  const queue = {
    ...recorder(asked, 'queue', ['describe', 'change', 'plan', 'schedule', 'decide']),
    race: recorder(asked, 'race', ['start', 'standing', 'pick']),
    replay: recorder(asked, 'replay', ['start', 'standing']),
  }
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
    remoteTools: () =>
      recorder(asked, 'remotes', ['tell', 'move', 'status', 'documents', 'intake', 'tool']),
    machineActs: () => ({
      ...recorder(asked, 'acts', ['act']),
      useRunner: (given: typeof runner) => {
        runner = given
      },
    }),
  }
  const held = (whole ? { ...parts, ...optional } : parts) as unknown as Holding
  return {
    held,
    thinkers,
    failed,
    kept,
    moved,
    refused,
    runner: () => runner,
  }
}

/** A home with a workbench open on it, and the orchestrator's tools listening there. */
async function opening(adapter?: (home: string) => FakeAdapter) {
  const home = tmp('tade-orchestrating-')
  const configPath = join(home, 'config.yaml')
  writeFileSync(configPath, `projects:\n  app:\n    root: ${home}\n`)
  const client = await Workbench.open({ home })
  opened.push(() => client.close())
  const fake = adapter?.(home)
  const tools: Orchestrating = await orchestrating({
    client,
    home,
    configPath,
    config: ConfigSchema.parse({}),
    safe: true,
    looking,
    extensions: ExtensionHost.empty(home),
    forExtensions: () => null,
    without: WITHOUT,
    ownTools: false,
    ...(fake ? { adapter: fake } : {}),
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

    // Held by the heart alone: no updating, no links, no acting, no inventory.
    tools.hold(holding([], false).held)
    await expect(over(tools, 'updates/read', {})).rejects.toThrow(
      `updating and reloading Tade ${WITHOUT}`,
    )
    await expect(over(tools, 'remote/tell', { machine: 'ipax' })).rejects.toThrow(
      `linking to other machines ${WITHOUT}`,
    )
    await expect(over(tools, 'remote/act', { machine: 'ipax' })).rejects.toThrow(
      `acting on another machine ${WITHOUT}`,
    )
    await expect(over(tools, 'machines/read', {})).rejects.toThrow(
      `what each machine has ${WITHOUT}`,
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
    const local: Arm = { how: 'local' }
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
      ['race/start', { project: 'app', name: 'r', entrants: [] }, 'race.start'],
      ['race/standing', { race: 'r' }, 'race.standing'],
      ['race/pick', { race: 'r', task: 'app/r-1' }, 'race.pick'],
      ['replay/start', { project: 'app', name: 'p', ceiling_usd: 5 }, 'replay.start'],
      ['replay/standing', {}, 'replay.standing'],
      ['remote/tell', { machine: 'ipax', said: 'hi' }, 'remotes.tell'],
      ['remote/move', { task: 'app/one', machine: 'ipax' }, 'remotes.move'],
      ['remote/status', { machine: 'ipax' }, 'remotes.status'],
      ['remote/documents', { machine: 'ipax' }, 'remotes.documents'],
      ['remote/intake', { machine: 'ipax' }, 'remotes.intake'],
      ['remote/tool', { machine: 'ipax', tool: 't' }, 'remotes.tool'],
      ['remote/act', { machine: 'ipax', method: 'queue/list' }, 'acts.act'],
      ['updates/read', {}, 'updates.read'],
      ['updates/run', { which: ['tade'] }, 'updates.run'],
      ['window/reload', {}, 'updates.reload'],
      ['machines/read', {}, 'inventory.read'],
      ['machines/env-move', { move: true }, 'inventory.move'],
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

    // Another machine's act is run through this machine's own gate.
    expect(await it.runner()?.('queue/list', {}, local)).toBe('queue.describe done')
    // A local look that could not be had is said, never an empty workspace.
    await expect(over(tools, 'status/read', {})).rejects.toThrow(
      'the scripted look has nothing to say',
    )
    // An extension tool is the extensions' to answer.
    await expect(over(tools, 'extension/call', { tool: 'jev_ask' })).rejects.toThrow(
      'no extension has a tool called jev_ask',
    )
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

  it('starts none where another machine owns its conversation, and says so to whatever asks', async () => {
    const { tools, fake } = await opening((home) => harness(home))
    const adapter = fake as FakeAdapter
    const it = holding([])
    const place = { owner: async () => 'hub' } as unknown as ConversationPlace
    tools.hold({ ...it.held, conversationPlace: () => place })
    tools.start()
    await until(
      'it to be owned',
      async () =>
        (await tools.models()).why !== undefined &&
        (await tools.models()).why?.includes('hub') === true,
    )
    expect((await tools.models()).why).toBe(
      'runs on hub, which owns the conversation: its model is chosen there',
    )
    await expect(tools.fresh()).rejects.toThrow('it runs on hub')
    await expect(over(tools, 'orchestrator/model', { model: 'one' })).rejects.toThrow(
      'the orchestrator runs on hub: its model is changed there',
    )
    expect(adapter.starts).toHaveLength(0)
    expect(it.thinkers).toHaveLength(0)
  })

  it('starts its own where who owns it cannot be settled, and says why', async () => {
    const { tools } = await opening((home) => harness(home))
    const it = holding([])
    const warned: string[] = []
    const used: unknown[] = []
    let up = 0
    const place = {
      owner: async () => {
        throw new Error('the hub did not answer')
      },
      warn: (text: string) => warned.push(text),
      use: (one: unknown) => used.push(one),
      ownUp: () => {
        up++
      },
    } as unknown as ConversationPlace
    tools.hold({ ...it.held, conversationPlace: () => place })
    tools.start()
    await until('its own to be up', () => up === 1)
    expect(warned).toEqual([
      "who owns it could not be settled, so this machine's own orchestrator answers: the hub did not answer",
    ])
    expect(it.thinkers).toHaveLength(1)
    // Its harness keeps no conversation across machines: it is this one's alone.
    expect(used).toEqual([null])
  })

  it('says why it could not start, where it is waited for', async () => {
    const { tools } = await opening(() => new FakeAdapter())
    const it = holding([])
    const used: unknown[] = []
    const place = { use: (one: unknown) => used.push(one) } as unknown as ConversationPlace
    tools.hold({ ...it.held, conversationPlace: () => place })
    tools.start()
    await until('it to fail', () => it.failed.length === 1)
    expect(it.failed[0]).toContain("cannot be given Tade's own tools")
    expect(used).toEqual([null])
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
})
