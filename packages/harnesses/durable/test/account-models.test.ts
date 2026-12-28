import { delimiter, join } from 'node:path'
import type { AccountModels } from '@tade/core/account-models'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  claudeHas,
  defaultOf,
  fakeClaude,
  OPUS_55,
  OPUS_56,
  SONNET_55,
} from '../../../../test/fixtures/fake-claude.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { AccountList } from '../src/account-list.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { askAnthropic, claudeProvider, modelsFromClaude } from '../src/claude-models.ts'
import { claudeNamed, placeClaude } from '../src/claude-named.ts'

// Each account's own models, asked of the account: a fake `claude` answers for two folders.

const OPUS = (id: string) => `claude-code/claude-opus-${id}`
const offline = process.env.PI_OFFLINE

let claude: ReturnType<typeof fakeClaude>
let modelsDir: string
let said: string[]

function account(name: string, dir: string): DurableAdapter {
  const home = tmp('tade-account-home-')
  return new DurableAdapter({
    runDir: tmp('tade-account-run-'),
    modelsDir,
    home,
    env: { HOME: home, PATH: `${claude.bin}${delimiter}${process.env.PATH}` },
    account: { name, dir, theirs: true, kind: 'subscription' },
    onWarning: (message) => said.push(message),
  })
}

const claudeIds = async (one: DurableAdapter) =>
  (await one.models()).filter((model) => model.provider === 'claude-code').map((model) => model.id)

beforeEach(() => {
  // The suite is offline; the only program asked here is the fake one.
  delete process.env.PI_OFFLINE
  claude = fakeClaude()
  modelsDir = tmp('tade-account-models-')
  said = []
})

afterEach(() => {
  if (offline !== undefined) process.env.PI_OFFLINE = offline
})

describe('two accounts with different lists', () => {
  it('each offers its own, and `opus` is the newest each has', async () => {
    const [one, two] = [tmp('tade-one-'), tmp('tade-two-')]
    claudeHas(one, 'one@example.com', [defaultOf(OPUS_56), OPUS_56, OPUS_55, SONNET_55])
    claudeHas(two, 'two@example.com', [defaultOf(SONNET_55), OPUS_55, SONNET_55])
    const first = account('one', one)
    const second = account('two', two)
    await Promise.all([first.refreshModels(), second.refreshModels()])

    expect(await claudeIds(first)).toEqual([
      OPUS('5-6'),
      OPUS('5-5'),
      'claude-code/claude-sonnet-5-5',
    ])
    expect(await claudeIds(second)).toEqual(['claude-code/claude-sonnet-5-5', OPUS('5-5')])
    expect(await first.resolveModel('opus')).toMatchObject({ ok: true, id: 'claude-opus-5-6' })
    expect(await second.resolveModel('opus')).toMatchObject({ ok: true, id: 'claude-opus-5-5' })
    expect(second.launchModel({ id: 'opus' })).toEqual({
      provider: 'claude-code',
      id: 'claude-opus-5-5',
    })

    const list = second.modelList()
    expect(list).toMatchObject({ account: 'two', problem: null })
    expect(list?.models[0]).toEqual({
      id: 'claude-code/claude-sonnet-5-5',
      provider: 'claude-code',
      name: 'Claude Sonnet 5.5',
      thinkingLevels: ['low', 'medium', 'high'],
      contextWindow: 1_000_000,
      default: true,
    })
    // Whose it is, as a mark: never the address itself.
    expect(JSON.stringify(list)).not.toContain('two@example.com')
    // Asked with `initialize`, and nothing a turn could answer.
    expect(claude.asked().some((line) => line.includes('"type":"user"'))).toBe(false)
  })
})

describe('a list that changes', () => {
  it('gains a model that appears and loses one that goes, saying what there is', async () => {
    const dir = tmp('tade-moves-')
    claudeHas(dir, 'me@example.com', [defaultOf(OPUS_55), OPUS_55])
    const one = account('work', dir)
    await one.refreshModels()
    expect(await one.resolveModel('opus')).toMatchObject({ id: 'claude-opus-5-5' })

    claudeHas(dir, 'me@example.com', [defaultOf(OPUS_56), OPUS_56])
    await one.refreshModels()
    expect(await one.resolveModel('opus')).toMatchObject({ id: 'claude-opus-5-6' })
    const gone = await one.settleModel({ provider: 'claude-code', id: 'claude-opus-5-5' })
    expect(gone.ok).toBe(false)
    if (!gone.ok) {
      expect(gone.reason).toContain('work does not have claude-code/claude-opus-5-5')
      expect(gone.reason).toContain('Claude Opus 5.6 (its default)')
    }
  })

  it('keeps the last list when a refresh fails, and says so once', async () => {
    const dir = tmp('tade-breaks-')
    claudeHas(dir, 'me@example.com', [OPUS_56])
    const one = account('work', dir)
    const read = await one.refreshModels()
    claudeHas(dir, 'me@example.com', null)
    const failed = await one.refreshModels()
    expect(failed?.models).toEqual(read?.models)
    expect(failed?.readAt).toBe(read?.readAt)
    expect(failed?.problem).toContain('the list is broken')
    await one.refreshModels()
    expect(said.filter((line) => line.includes('its last list stands'))).toHaveLength(1)
  })

  it('never keeps one person’s list for another signed in there', async () => {
    const dir = tmp('tade-swapped-')
    claudeHas(dir, 'me@example.com', [OPUS_56])
    const one = account('work', dir)
    await one.refreshModels()
    claudeHas(dir, 'somebody@example.com', null)
    expect(await one.refreshModels()).toMatchObject({ readAt: null, models: [] })
  })
})

describe('an account never read', () => {
  it('offers no Claude model, says why, and takes only one named outright', async () => {
    const one = account('work', tmp('tade-signed-out-'))
    expect(await claudeIds(one)).toEqual([])
    const alias = await one.settleModel({ id: 'opus' })
    expect(alias.ok).toBe(false)
    if (!alias.ok) expect(alias.reason).toContain('whose models were never read')
    const outright = { provider: 'claude-code', id: 'claude-opus-5-5' }
    expect(await one.settleModel(outright)).toEqual({ ok: true, model: outright })
  })
})

describe('a name placed on a list', () => {
  const list: AccountModels = {
    account: 'work',
    who: null,
    readAt: 1,
    triedAt: 1,
    problem: null,
    models: modelsFromClaude([OPUS_56, OPUS_55, SONNET_55] as never),
  }
  const place = (said: string) => {
    const named = claudeNamed(said, list)
    return named && placeClaude(list, named, 2)
  }

  it.each([
    ['opus', 'claude-opus-5-6'],
    ['Opus 5.5', 'claude-opus-5-5'],
    ['anthropic/opus', 'claude-opus-5-6'],
    ['claude-code/claude-opus-5-5', 'claude-opus-5-5'],
    ['sonnet 5', 'claude-sonnet-5-5'],
  ])('reads %s as %s', (said, id) => {
    expect(place(said)).toEqual({ ok: true, provider: 'claude-code', id })
  })

  it('asks which where a version could be two, and refuses one it lacks', () => {
    expect(place('opus 5')).toMatchObject({ ok: false, reason: expect.stringContaining('which?') })
    expect(place('claude-code/claude-opus-5')).toMatchObject({ ok: false, gone: true })
    expect(place('haiku')).toMatchObject({ ok: false, gone: true })
  })

  it('leaves alone what is no Claude model', () => {
    expect(claudeNamed('openrouter/anthropic/claude-opus-5.5', list)).toBeNull()
    expect(claudeNamed('gpt 6 astra', list)).toBeNull()
  })
})

describe('an API key’s list', () => {
  it('is Anthropic’s own, and a refusal never says the key', async () => {
    const calls: Headers[] = []
    const answering = (status: number, body: unknown) =>
      (async (_url: unknown, init?: RequestInit) => {
        calls.push(new Headers(init?.headers))
        return Response.json(body, { status })
      }) as typeof fetch
    const rows = { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6' }] }
    const models = await askAnthropic('echo sk-made-up', { fetch: answering(200, rows) })
    expect(models).toMatchObject([{ id: OPUS('5-6'), name: 'Claude Opus 5.6' }])
    expect(calls[0]?.get('x-api-key')).toBe('sk-made-up')
    const refused = askAnthropic('echo sk-made-up', {
      fetch: answering(401, { error: 'sk-made-up' }),
    })
    await expect(refused).rejects.toThrow(/^Anthropic answered 401 to its key$/)
    await expect(askAnthropic(undefined)).rejects.toThrow('no API key yet')
  })
})

describe('Claude Code’s provider on an account’s list', () => {
  it('runs a model released after this Tade, by its exact id', () => {
    const file = join(modelsDir, 'work.json')
    const list = new AccountList(file, 'work')
    list.keep({
      account: 'work',
      who: null,
      readAt: 1,
      triedAt: 1,
      problem: null,
      models: modelsFromClaude([
        {
          value: 'opus',
          resolvedModel: 'claude-opus-9-1[1m]',
          displayName: 'Opus',
          description: '',
        },
      ]),
    })
    const provider = claudeProvider({}, new AccountList(file, 'work'))
    const found = provider.getModels().find((one) => one.id === 'claude-opus-9-1')
    expect(found).toMatchObject({ route: 'claude-opus-9-1[1m]', contextWindow: 1_000_000 })
    // What a fallback may land on is what the account has.
    expect(provider.filterModels(provider.getModels()).map((one) => one.id)).toEqual([
      'claude-opus-9-1',
    ])
  })
})
