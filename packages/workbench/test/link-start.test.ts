import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { ConfigSchema, type LaneId, type TaskSize } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import {
  durableConversation,
  durableLaunchOf,
  endDurableHost,
} from '../../../test/fixtures/durable.ts'
import {
  claudeHas,
  defaultOf,
  fakeClaude,
  OPUS_55,
  OPUS_56,
  SONNET_55,
} from '../../../test/fixtures/fake-claude.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { HARNESS_ADAPTERS } from '../src/harnesses.ts'
import { NoLinkRuns } from '../src/link-start.ts'
import type { LinkChange } from '../src/linking.ts'
import { Workbench } from '../src/workbench.ts'

// Which link a new agent of a linked project starts on, over a real workbench: the first for its
// size that can run, what is said of the ones that could not, and nothing at all where none can.
// `claude` is a script, each account's plan is what the test says it is, and every name is made up.

const { PATH, PI_OFFLINE } = process.env
const HOUR = 3_600_000
let home: string
let client: Workbench
let team: string
let pro: string
/** How full each account's five hours are; absent has said nothing. */
let used: Record<string, number>

const LINKS = `
      - { account: bluefin-team, model: claude-opus-5-6, for: [large], thinking: high }
      - { account: bluefin-pro, model: opus, for: [large], when: always }
      - { account: bluefin-team, model: claude-sonnet-5-5, for: [medium] }`

async function open(links = LINKS, more = '') {
  writeFileSync(
    join(home, 'config.yaml'),
    `accounts:
  bluefin-team: { harness: durable, folder: ${team} }
  bluefin-pro: { harness: durable, folder: ${pro} }
  spare: { harness: durable }
projects:
  tides:
    root: ${mkrepo().root}
    links:${links}
${more}  notebook: { root: ${mkrepo().root}, accounts: { durable: spare } }
`,
  )
  const make = HARNESS_ADAPTERS.durable
  if (!make) throw new Error('no durable in the registry')
  client = await Workbench.open({
    home,
    version: '9.9.9',
    harnessHome: tmp('tade-link-start-own-'),
    harnesses: {
      durable: (opts) => {
        const adapter = make(opts)
        adapter.limits = () => {
          const full = used[opts.account?.name ?? '']
          return full === undefined
            ? null
            : {
                at: Date.now() - 1_000,
                windows: [{ minutes: 300, used: full, resetsAt: Date.now() + HOUR }],
              }
        }
        return adapter
      },
    },
  })
}

beforeEach(() => {
  const claude = fakeClaude()
  process.env.PATH = `${claude.bin}${delimiter}${PATH}`
  delete process.env.PI_OFFLINE
  home = tmp('tade-link-start-')
  team = tmp('tade-link-team-')
  pro = tmp('tade-link-pro-')
  used = {}
  claudeHas(team, 'team@bluefin.test', [defaultOf(OPUS_56), OPUS_56, SONNET_55])
  claudeHas(pro, 'pro@bluefin.test', [defaultOf(OPUS_55), OPUS_55, SONNET_55])
})

afterEach(async () => {
  await client.stopEverything().catch(() => {})
  await client.close().catch(() => {})
  endDurableHost(home)
  process.env.PATH = PATH
  if (PI_OFFLINE !== undefined) process.env.PI_OFFLINE = PI_OFFLINE
})

let made = 0
const task = (size?: TaskSize) =>
  client.createTask({
    project: 'tides',
    slug: `work-${++made}`,
    intent: 'fix it',
    ...(size ? { size } : {}),
  })

/** Start new work of a size, and what it started on. */
async function start(
  size?: TaskSize,
  over: { account?: string; model?: { id: string; provider?: string } } = {},
) {
  const { id, worktree } = await task(size)
  const lane = await client.startAgent({ task: id, cwd: worktree, prompt: 'go', ...over })
  const { model, thinking } = durableLaunchOf(lane.spec.args)
  return { id, lane, on: [lane.account, model?.modelId], thinking, passed: lane.passed }
}

/** Why a start did not happen, held to nothing having started. */
async function refused(starting: Promise<unknown>): Promise<NoLinkRuns> {
  const why = await starting.then(
    () => null,
    (err: unknown) => err,
  )
  expect(why).toBeInstanceOf(NoLinkRuns)
  expect(client.lanes().filter((one) => one.alive)).toEqual([])
  return why as NoLinkRuns
}

describe('the link a start takes', () => {
  it('is the first for its size, with its model and thinking, and no size is normal work', async () => {
    await open()
    const heavy = await start('large')
    expect(heavy.on).toEqual(['bluefin-team', 'claude-opus-5-6'])
    expect(heavy.thinking).toBe('high')
    expect(heavy.passed).toBeUndefined()
    const normal = await start()
    expect(normal.on).toEqual(['bluefin-team', 'claude-sonnet-5-5'])
    // Which one it was is written down with the start.
    const [line] = await client.events({ types: ['run_started'], task: heavy.id })
    expect(line?.detail.link).toEqual({ at: 1, skipped: [] })
  }, 60_000)

  it('passes over a full plan, says so, and takes the newest of a line the next account has', async () => {
    used = { 'bluefin-team': 97 }
    await open()
    const heavy = await start('large')
    expect(heavy.on).toEqual(['bluefin-pro', 'claude-opus-5-5'])
    expect(heavy.passed).toMatch(
      /bluefin-pro · opus, as bluefin-team · claude-opus-5-6: 5h plan 97% used, back in/,
    )
    const [line] = await client.events({ types: ['run_started'], task: heavy.id })
    expect(line?.detail.link).toMatchObject({ at: 2 })
  }, 60_000)

  it('passes over an account signed out, signed in as another, or without the model', async () => {
    await open(`
      - { account: bluefin-team, model: claude-opus-5-5 }
      - { account: bluefin-pro, model: opus, who: somebody-else, when: always }
      - { account: spare, model: sonnet, when: always }
      - { account: bluefin-pro, model: sonnet, when: always }`)
    // The third is signed out, and the fourth is the one account's other link.
    const { on, passed } = await start('small')
    expect(on).toEqual(['bluefin-pro', 'claude-sonnet-5-5'])
    expect(passed).toContain('does not have')
    expect(passed).toContain('signed in as somebody else than when it was linked')
    expect(passed).toContain('tade accounts sign-in spare')
  }, 60_000)

  it('passes over an account of another company, and takes the next', async () => {
    await open()
    const { projects, accounts, ...rest } = client.config
    const own = (name: string, company: string) => ({ ...accounts[name], company })
    client.config = ConfigSchema.parse({
      ...rest,
      accounts: {
        ...accounts,
        'bluefin-team': own('bluefin-team', 'other'),
        'bluefin-pro': own('bluefin-pro', 'bluefin'),
      },
      groups: { bluefin: { title: 'Bluefin', company: true }, other: { company: true } },
      projects: { ...projects, tides: { ...projects.tides, group: 'bluefin' } },
    })
    const { on, passed } = await start('large')
    expect(on).toEqual(['bluefin-pro', 'claude-opus-5-5'])
    expect(passed).toContain("it is other's")
  }, 60_000)

  it('is, shared evenly, the least used of those with the first one’s model', async () => {
    used = { 'bluefin-team': 60, 'bluefin-pro': 8 }
    const rows = `
      - { account: bluefin-team, model: sonnet }
      - { account: bluefin-pro, model: sonnet }
      - { account: bluefin-pro, model: opus }`
    await open(rows, '    share: evenly\n')
    expect((await start()).on).toEqual(['bluefin-pro', 'claude-sonnet-5-5'])
    used = { 'bluefin-team': 20 }
    // One that has said nothing comes after one that has.
    expect((await start()).on[0]).toBe('bluefin-team')
  }, 60_000)

  it('is only ever one that covers a model or an account somebody named', async () => {
    await open()
    expect((await start('medium', { account: 'bluefin-pro' })).on).toEqual([
      'bluefin-pro',
      'claude-opus-5-5',
    ])
    expect((await start('small', { model: { id: 'claude-sonnet-5-5' } })).on).toEqual([
      'bluefin-team',
      'claude-sonnet-5-5',
    ])
    const { id, worktree } = await task('large')
    const other = client.startAgent({
      task: id,
      cwd: worktree,
      prompt: 'go',
      model: { id: 'claude-haiku-5-5' },
    })
    await expect(other).rejects.toThrow('tides does not link claude-haiku-5-5')
    expect(client.lane(`${id}/agent` as LaneId)?.alive).not.toBe(true)
  }, 60_000)

  it('is nothing in a project without links, which starts as it did', async () => {
    claudeHas(join(home, 'accounts', 'spare'), 'spare@example.test', [OPUS_55])
    await open()
    const plain = await client.createTask({ project: 'notebook', slug: 'plain', intent: 'x' })
    const lane = await client.startAgent({ task: plain.id, cwd: plain.worktree, prompt: 'go' })
    expect(lane.account).toBe('spare')
    const [line] = await client.events({ types: ['run_started'], task: plain.id })
    expect(line?.detail.link).toBeUndefined()
    expect(client.linkWait(plain.id)).toBeNull()
  }, 60_000)
})

describe('where none can run', () => {
  it('starts nothing, says why of each and what to do, and is tried again once there is room', async () => {
    used = { 'bluefin-team': 97 }
    rmSync(join(pro, 'signed-in'))
    await open()
    const { id, worktree } = await task('large')
    const why = await refused(client.startAgent({ task: id, cwd: worktree, prompt: 'go' }))
    expect(why.message).toContain('tides, heavy (large) work: no linked account can run this now')
    expect(why.message).toMatch(
      /bluefin-team · claude-opus-5-6: 5h plan 97% used, back in (1h 0m|\d+m)/,
    )
    expect(why.message).toContain('bluefin-pro · opus: not signed in')
    expect(why.message).toContain('nothing was started')
    expect(client.linkWait(id)).toBe(why.message)
    await expect(client.linkReady('tides', 'large')).rejects.toBeInstanceOf(NoLinkRuns)
    await client.linkReady('notebook', 'large')
    // Signed in again, and the accounts looked at: worth trying, and it starts.
    writeFileSync(join(pro, 'signed-in'), 'pro@bluefin.test')
    await client.accounts()
    expect(client.linkWait(id)).toBeNull()
    const lane = await client.startAgent({ task: id, cwd: worktree, prompt: 'go' })
    expect(lane.account).toBe('bluefin-pro')
  }, 60_000)

  it('reads the same trouble as the same, whatever its figures', () => {
    const key = (said: string) => new NoLinkRuns(said).key
    expect(key('5h plan 97% used, back in 1h 10m')).toBe(key('5h plan 98% used, back in 9m'))
    expect(key('5h plan 97% used')).not.toBe(key('not signed in'))
  })

  it('says a size nothing is linked for, with the command that links one', async () => {
    await open()
    const { id, worktree } = await task('small')
    const why = await refused(client.startAgent({ task: id, cwd: worktree, prompt: 'go' }))
    expect(why.message).toContain('tides links nothing for easy (small) work')
    expect(why.message).toContain('--for small')
  }, 60_000)
})

describe('the models of a linked project', () => {
  it('are its links and nothing else, by account, those elsewhere said as such', async () => {
    await open()
    const { id } = await start('large')
    const offered = await client.agentModels(id)
    expect(offered.linked).toBe(true)
    expect(
      offered.models.map(({ id: model, link }) => [link?.account, model, link?.use, link?.here]),
    ).toEqual([
      ['bluefin-team', 'claude-code/claude-opus-5-6', 'heavy', true],
      ['bluefin-team', 'claude-code/claude-sonnet-5-5', 'normal', true],
      ['bluefin-pro', 'claude-code/claude-opus-5-5', 'heavy', false],
    ])
    expect(offered.models.at(-1)?.link?.off).toContain('another account')
    await expect(client.setAgentModel(id, 'haiku')).rejects.toThrow('tides does not link haiku')
  }, 60_000)

  it('are what a name said for its work is found among', async () => {
    await open()
    expect(await client.resolveModel('sonnet', undefined, 'tides')).toMatchObject({
      id: 'claude-sonnet-5-5',
    })
    await expect(client.resolveModel('haiku', undefined, 'tides')).rejects.toThrow(
      'tides does not link haiku',
    )
    expect(client.plannedAgentModel({ project: 'tides', size: 'large' })?.id).toBe(
      'bluefin-team · claude-opus-5-6, then bluefin-pro · opus',
    )
  }, 60_000)
})

describe('a conversation', () => {
  it('goes on where it is, and is never put on a model that is not linked', async () => {
    await open()
    const { id, worktree } = await task('large')
    await durableConversation(home, id, worktree)
    const model = { provider: 'claude-code', id: 'claude-haiku-5-5' }
    await expect(
      client.startAgent({ task: id, cwd: worktree, prompt: '', model }),
    ).rejects.toThrow()
    used = { 'bluefin-team': 97 }
    const lane = await client.startAgent({ task: id, cwd: worktree, prompt: '' })
    expect(lane.account).toBe('bluefin-team')
  }, 60_000)
})

describe('linking a model', () => {
  const change = async (one: LinkChange) => client.link(one, await client.linkingSays(one))
  const links = () =>
    parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8')).projects.tides.links as {
      account: string
      model?: string
    }[]

  it('says the order they are tried in, saves the row, and refuses what the account lacks', async () => {
    await open()
    const row = {
      do: 'link',
      project: 'tides',
      account: 'bluefin-pro',
      model: 'claude-sonnet-5-5',
      for: ['small'],
      first: true,
    } satisfies LinkChange
    expect(await client.linkingSays(row)).toContain(
      '1. bluefin-pro · claude-sonnet-5-5 for easy work; 2. bluefin-team',
    )
    await change(row)
    expect(links()[0]).toMatchObject({ account: 'bluefin-pro', model: 'claude-sonnet-5-5' })
    await expect(client.linkingSays({ ...row, model: 'claude-opus-5-6' })).rejects.toThrow(
      'does not have',
    )
    await expect(client.linkingSays({ ...row, thinking: 'max' })).rejects.toThrow('not max')
    await change({
      do: 'unlink',
      project: 'tides',
      account: 'bluefin-pro',
      model: 'claude-sonnet-5-5',
    })
    expect(links()).toHaveLength(3)
  }, 60_000)

  it('changes one link’s model and thinking where it stands, once it was read', async () => {
    await open()
    const [was] = links() as { account: string; model: string; thinking?: string }[]
    if (!was) throw new Error('no link')
    const row = {
      do: 'relink',
      project: 'tides',
      row: 1,
      account: was.account,
      was: was.model,
      model: was.model,
      thinking: was.thinking === 'low' ? 'high' : 'low',
    } satisfies LinkChange
    const says = await client.linkingSays(row)
    expect(says).toContain(`will run ${was.model}, thinking ${row.thinking}`)
    expect(links()[0]).toEqual(was)
    await expect(client.link(row, 'something else')).rejects.toThrow('nothing was saved')
    expect(await client.link(row, says)).toContain(`thinking ${row.thinking} on ${was.account}`)
    expect(links()[0]).toEqual({ ...was, thinking: row.thinking })
    expect(links()).toHaveLength(3)
    // Its account has to have the model, and the model the level.
    await expect(client.linkingSays({ ...row, thinking: 'max' })).rejects.toThrow('not max')
    await expect(client.linkingSays({ ...row, was: 'claude-nought-1' })).rejects.toThrow(
      'have changed since you looked',
    )
  }, 60_000)

  it('says a size that would be left with nothing', async () => {
    await open()
    expect(
      await client.linkingSays({
        do: 'unlink',
        project: 'tides',
        account: 'bluefin-team',
        model: 'claude-sonnet-5-5',
      }),
    ).toContain('new agents in tides for normal (medium) work: nothing is linked for it')
  }, 60_000)
})
