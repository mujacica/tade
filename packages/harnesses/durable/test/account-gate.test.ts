import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels, type Models } from '@earendil-works/pi-ai/models'
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
} from '@earendil-works/pi-ai/providers/faux'
import {
  type Conversation,
  createRegistry,
  Harness,
  MemoryStorage,
} from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { type Sender, senderOfTask } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { AccountGate, gated, heldBy, holdsToo } from '../src/account-gate.ts'
import type { DurableLaunch } from '../src/launch.ts'
import { CLAUDE_CODE } from '../src/models.ts'
import { PlainRequests, plainModels } from '../src/plain.ts'
import { openLaunchRoot } from '../src/resume.ts'

// The gate on a real Pi Durable Harness, in memory, on pi-ai's faux provider standing where Claude
// Code's is: what reached the provider is counted, and a refused request must never add to it.
// Every project and account is made up.

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close(context)
})

const CONFIG = [
  'accounts:',
  '  northwind: { harness: durable }',
  '  bluefin-team: { harness: durable }',
  '  bluefin-pro: { harness: durable }',
  'projects:',
  '  ledger: { root: /src/ledger, links: [{ account: northwind }] }',
  '  tides: { root: /src/tides, links: [{ account: bluefin-team }, { account: bluefin-pro }] }',
  '',
].join('\n')

interface World {
  home: string
  root: Conversation
  harness: Harness
  gate: AccountGate
  /** How many requests reached the provider. */
  sent: () => number
  say: (words: string) => Promise<{ status: string; detail?: string }>
  write: (yaml: string) => void
}

async function world(opts: {
  yaml?: string
  account: string | null
  sender?: Sender
  steps?: FauxResponseStep[]
  keepRecentTokens?: number
  /** With no attribution, as `Agent` and the orchestrator's process put the two together. */
  plain?: boolean
}): Promise<World> {
  const home = tmp('tade-gate-')
  const write = (yaml: string) => writeFileSync(join(home, 'config.yaml'), yaml)
  if (opts.yaml !== undefined) write(opts.yaml)
  const faux = fauxProvider({
    provider: CLAUDE_CODE,
    models: [{ id: 'm', contextWindow: 200_000 }],
  })
  faux.setResponses(
    opts.steps ?? Array.from({ length: 6 }, () => fauxAssistantMessage(fauxText('Done.'))),
  )
  const models = createModels()
  models.setProvider(faux.provider)
  const launch = {
    store: join(home, 'runs', 'durable', 'x.sqlite'),
    limits: join(home, 'limits.json'),
    account: opts.account,
    endpoint: false,
    models: null,
    model: { provider: CLAUDE_CODE, modelId: 'm' },
    modelGiven: true,
    family: null,
    fallback: null,
    thinking: null,
    instructions: '',
    skills: [],
    auth: null,
    modules: [],
    withoutOwnTools: false,
    compactAt: null,
    recordCommits: null,
    looks: null,
    plain: opts.plain === true,
  } as DurableLaunch
  const gate = new AccountGate({
    launch,
    sender: opts.sender ?? senderOfTask('ledger/fix'),
    env: opts.account ? { CLAUDE_CONFIG_DIR: join(home, 'accounts', opts.account) } : {},
  })
  const cwd = tmp('tade-gate-cwd-')
  const asked = opts.plain
    ? plainModels(new PlainRequests([], { skills: [], cwd }))
    : (one: Models) => one
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models: () => gated(asked(models), gate),
      registry: createRegistry(),
      env: () => new NodeExecutionEnv({ cwd }),
      settings: {
        retry: { enabled: true, maxRetries: 2, baseDelayMs: 1 },
        ...(opts.keepRecentTokens === undefined
          ? {}
          : { compaction: { keepRecentTokens: opts.keepRecentTokens } }),
      },
    },
    context,
  )
  opened.push(harness)
  const root = await openLaunchRoot(harness, launch, cwd, context, undefined, gate.sender)
  gate.watch(harness, root, context)
  return {
    home,
    root,
    harness,
    gate,
    sent: () => faux.state.callCount,
    say: async (words) => {
      const submission = await root.submit({ type: 'input', content: words }, context)
      return (await submission.wait(context)) as { status: string; detail?: string }
    },
    write,
  }
}

/** Everything the conversation holds, as text. */
async function told(one: World): Promise<string> {
  return JSON.stringify(await one.root.context(context))
}

describe('a turn', () => {
  it('is sent where the account is linked to its project', async () => {
    const one = await world({ yaml: CONFIG, account: 'northwind' })
    expect((await one.say('fix it')).status).toBe('done')
    expect(one.sent()).toBe(1)
  })

  it('is sent on each of several accounts its project links', async () => {
    for (const account of ['bluefin-team', 'bluefin-pro']) {
      const one = await world({ yaml: CONFIG, account, sender: senderOfTask('tides/fix') })
      expect((await one.say('fix it')).status).toBe('done')
      expect(one.sent()).toBe(1)
    }
  })

  it('is not sent on another, says what to do, and keeps what was typed', async () => {
    const one = await world({ yaml: CONFIG, account: 'bluefin-team' })
    expect((await one.say('the words I typed')).status).toBe('unanswered')
    expect(one.sent()).toBe(0)
    const said = await told(one)
    expect(said).toContain('the words I typed')
    // Linked since, the next word carries on, with everything still there.
    one.write(CONFIG.replace('{ account: northwind }', '{ account: bluefin-team }'))
    expect((await one.say('go on')).status).toBe('done')
    expect(one.sent()).toBe(1)
    expect(await told(one)).toContain('the words I typed')
  })

  it('is asked with no attribution on as well, and what it refuses is not sent', async () => {
    const one = await world({ yaml: CONFIG, account: 'bluefin-team', plain: true })
    expect((await one.say('fix it')).status).toBe('unanswered')
    expect(one.sent()).toBe(0)
    const linked = await world({ yaml: CONFIG, account: 'northwind', plain: true })
    expect((await linked.say('fix it')).status).toBe('done')
    expect(linked.sent()).toBe(1)
  })

  it('reads the links at each request: one unlinked mid-conversation is refused next', async () => {
    const one = await world({ yaml: CONFIG, account: 'northwind' })
    await one.say('one')
    one.write(CONFIG.replace('{ account: northwind }', '{ account: bluefin-pro }'))
    expect(await one.gate.refused(CLAUDE_CODE)).toContain('ledger is linked to bluefin-pro')
    expect((await one.say('two')).status).toBe('unanswered')
    expect(one.sent()).toBe(1)
  })

  it('is held to the models linked on that account, read at each request', async () => {
    const named = (model: string) =>
      CONFIG.replace('{ account: northwind }', `{ account: northwind, model: ${model} }`)
    const one = await world({ yaml: named('m'), account: 'northwind' })
    expect((await one.say('one')).status).toBe('done')
    one.write(named('claude-opus-5-6'))
    expect((await one.say('two')).status).toBe('unanswered')
    expect(one.sent()).toBe(1)
    expect(await one.gate.refused(CLAUDE_CODE, 'm')).toContain('ledger links only claude-opus-5-6')
    expect(await one.gate.refused(CLAUDE_CODE, 'claude-opus-5-6')).toBeNull()
  })

  it('is refused however often it is tried, by a name that reads like a failure to retry', async () => {
    const yaml = CONFIG.replaceAll('ledger', 'network-error-timeout')
    const one = await world({
      yaml,
      account: 'bluefin-team',
      sender: senderOfTask('network-error-timeout/fix'),
    })
    expect((await one.say('fix it')).status).toBe('unanswered')
    expect(one.sent()).toBe(0)
  })
})

describe('a config without links', () => {
  it('sends as it always did, on any account, and with no config at all', async () => {
    const plain = CONFIG.replace(/, links: \[.*\] }/g, ' }')
    expect(plain).not.toContain('links')
    for (const yaml of [plain, undefined]) {
      const one = await world({ ...(yaml ? { yaml } : {}), account: 'bluefin-team' })
      expect((await one.say('fix it')).status).toBe('done')
      expect(one.sent()).toBe(1)
      expect(one.gate.inUse()).toBe(false)
    }
  })
})

describe('what cannot be told is refused', () => {
  it('a config that was readable and is not now', async () => {
    const one = await world({ yaml: CONFIG, account: 'northwind' })
    await one.say('one')
    one.write('projects: [')
    expect(await one.gate.refused(CLAUDE_CODE)).toContain('does not load')
    rmSync(join(one.home, 'config.yaml'))
    expect(await one.gate.refused(CLAUDE_CODE)).toContain('could not be read')
    expect((await one.say('two')).status).toBe('unanswered')
    expect(one.sent()).toBe(1)
  })

  it('a conversation with no record, and one whose record cannot be read', async () => {
    const one = await world({ yaml: CONFIG, account: 'northwind' })
    const bare = new AccountGate({
      launch: { store: join(one.home, 'runs', 'durable', 'x.sqlite'), account: 'northwind' },
      sender: senderOfTask('ledger/fix'),
      env: { CLAUDE_CONFIG_DIR: join(one.home, 'accounts', 'northwind') },
    })
    expect(await bare.refused(CLAUDE_CODE)).toContain('never written down')
    bare.watch(
      { snapshot: () => Promise.reject(new Error('the disk went')) } as never,
      one.root,
      context,
    )
    expect(await bare.refused(CLAUDE_CODE)).toContain('the disk went')
  })

  it('an account that is not one Tade has, and another provider’s sign-in', async () => {
    const one = await world({ yaml: CONFIG, account: 'northwind' })
    one.write(
      CONFIG.replace('  northwind: { harness: durable }\n', '').replace('northwind', 'bluefin-pro'),
    )
    expect(await one.gate.refused(CLAUDE_CODE)).toContain('not one Tade has in that folder')
    one.write(CONFIG)
    expect(await one.gate.refused('openai-codex')).toContain('openai-codex sign-in')
  })
})

describe('the record of what a conversation holds', () => {
  it('is only ever added to, and everything in it has to be linked', async () => {
    const one = await world({ yaml: CONFIG, account: 'northwind' })
    await holdsToo(one.root, { projects: ['tides'] }, context)
    await holdsToo(one.root, { projects: ['ledger'] }, context)
    expect(await heldBy(one.harness, one.root, context)).toEqual({
      projects: ['ledger', 'tides'],
      every: false,
    })
    expect((await one.say('fix it')).status).toBe('unanswered')
    expect(one.sent()).toBe(0)
    expect(await one.gate.refused(CLAUDE_CODE)).toContain('has ledger and tides in it')
  })

  it('says every project once it could be told of any, and stays so', async () => {
    const marked = [
      'accounts:',
      '  spare: { harness: durable, every_project: true }',
      '  northwind: { harness: durable }',
      'projects:',
      '  ledger: { root: /src/ledger, links: [{ account: northwind }] }',
      '  notebook: { root: /src/notebook }',
      '',
    ].join('\n')
    const one = await world({
      yaml: marked,
      account: 'spare',
      sender: senderOfTask('notebook/idea'),
    })
    expect((await one.say('hello')).status).toBe('done')
    expect((await heldBy(one.harness, one.root, context))?.every).toBe(true)
    one.write(marked.replace(', every_project: true', ''))
    expect(await one.gate.refused(CLAUDE_CODE)).toContain('may have every project in it')
  })
})

describe('one company’s account', () => {
  // `northwind` is linked by `ledger` alone; `spare` by nobody, and is Northwind's too.
  const COMPANIES = [
    'accounts:',
    '  northwind: { harness: durable, company: nw }',
    '  spare: { harness: durable, company: nw }',
    '  bluefin: { harness: durable, company: bf }',
    'groups: { nw: { company: true }, bf: { company: true } }',
    'projects:',
    '  ledger: { root: /src/ledger, group: nw, links: [{ account: northwind }] }',
    '  tides: { root: /src/tides, group: bf, links: [{ account: bluefin }] }',
    '',
  ].join('\n')
  const thinks = { projects: ['ledger'] }

  it('is sent the company’s projects without a link, for a conversation that is no agent’s', async () => {
    const one = await world({ yaml: COMPANIES, account: 'spare', sender: thinks })
    expect((await one.say('hello')).status).toBe('done')
    expect(one.sent()).toBe(1)
    // An agent there still needs the link.
    const agent = await world({ yaml: COMPANIES, account: 'spare' })
    expect((await agent.say('hello')).detail).toContain('ledger is linked to northwind')
    expect(agent.sent()).toBe(0)
  })

  it('is sent nothing of another’s, however it came to be in the conversation', async () => {
    const one = await world({ yaml: COMPANIES, account: 'spare', sender: thinks })
    await holdsToo(one.root, { projects: ['tides'] }, context)
    expect((await one.say('hello')).detail).toContain("carries only nw's projects")
    expect(one.sent()).toBe(0)
  })

  it('is sent a thread of that company’s channel, and no other account is', async () => {
    const own = await world({
      yaml: COMPANIES,
      account: 'spare',
      sender: senderOfTask('here/n1', 'nw'),
    })
    expect((await own.say('hello')).status).toBe('done')
    // Not one that may see every project either: it is nobody's company.
    const every = COMPANIES.replace(
      'groups:',
      '  any: { harness: durable, every_project: true }\ngroups:',
    )
    for (const account of ['bluefin', 'any', null]) {
      const one = await world({ yaml: every, account, sender: senderOfTask('here/n1', 'nw') })
      expect((await one.say('hello')).detail, String(account)).toContain('Not sent')
      expect(one.sent()).toBe(0)
    }
    // And one of a channel that is Tade's stays refused a company's account, as it was.
    const tades = await world({
      yaml: COMPANIES,
      account: 'spare',
      sender: senderOfTask('here/g1'),
    })
    expect((await tades.say('hello')).detail).toContain("carries only nw's projects")
    expect(tades.sent()).toBe(0)
  })

  it('and nothing at all while the file that says whose it is does not load', async () => {
    const one = await world({ yaml: 'groups: { nw: { company: true }\n', account: null })
    expect((await one.say('hello')).detail).toContain('does not load')
    expect(one.sent()).toBe(0)
  })
})

describe('a compaction', () => {
  const long = 'word '.repeat(400)

  it('is sent on a linked account, and keeps the whole record', async () => {
    const one = await world({ yaml: CONFIG, account: 'northwind', keepRecentTokens: 1 })
    await one.say(long)
    await one.say(long)
    const before = one.sent()
    const id = await one.root.compact('Keep it.', context)
    expect((await one.harness.waitForTask(id, context)).state.outcome.status).toBe('completed')
    expect(one.sent()).toBe(before + 1)
    expect((await heldBy(one.harness, one.root, context))?.projects).toEqual(['ledger'])
  })

  it('is refused on one that is not, and nothing is lost by it', async () => {
    const one = await world({ yaml: CONFIG, account: 'northwind', keepRecentTokens: 1 })
    await one.say(`kept ${long}`)
    await one.say(long)
    const before = one.sent()
    one.write(CONFIG.replace('{ account: northwind }', '{ account: bluefin-pro }'))
    const id = await one.root.compact('Keep it.', context)
    const { outcome } = (await one.harness.waitForTask(id, context)).state
    expect(outcome.status).toBe('failed')
    expect(JSON.stringify(outcome)).toContain('Not sent.')
    expect(one.sent()).toBe(before)
    expect(await told(one)).toContain('kept word')
  })
})

describe('the door itself', () => {
  it('lets nothing send past it: not a deferred answer, an image, or a provider handed out', async () => {
    const one = await world({ yaml: CONFIG, account: 'bluefin-team' })
    const faux = fauxProvider({ provider: CLAUDE_CODE, models: [{ id: 'm' }] })
    faux.setResponses([fauxAssistantMessage(fauxText('sent'))])
    const inner = createModels()
    inner.setProvider(faux.provider)
    const models = gated(inner, one.gate)
    const model = models.getModel(CLAUDE_CODE, 'm')
    if (!model) throw new Error('no model')
    const asked = { messages: [] }
    for (const answer of [
      models.complete(model, asked),
      models.completeSimple(model, asked),
      models.stream(model, asked).result(),
      models.streamSimple(model, asked).result(),
      models.fetchDeferred(model, {} as never),
      models.streamDeferred(model, {} as never).result(),
    ]) {
      const said = await answer
      expect(said.stopReason).toBe('error')
      expect(said.errorMessage).toMatch(/^Not sent\. ledger is linked to northwind/)
    }
    await expect(models.generateImages(model as never, {} as never)).rejects.toThrow('Not sent.')
    await expect(models.classify(model as never, {} as never)).rejects.toThrow('Not sent.')
    for (const provider of [models.getProvider(CLAUDE_CODE), ...models.getProviders()])
      expect(() => provider?.streamSimple(model, asked as never)).toThrow('never a provider')
    expect(faux.state.callCount).toBe(0)
    expect(gated(inner, null)).toBe(inner)
  })
})
