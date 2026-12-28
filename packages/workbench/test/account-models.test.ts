import { existsSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { accountModelsFile, MODELS_EVERY_MS } from '@tade/core'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { durableLaunchOf, endDurableHost } from '../../../test/fixtures/durable.ts'
import {
  claudeHas,
  defaultOf,
  fakeClaude,
  OPUS_55,
  OPUS_56,
  SONNET_55,
} from '../../../test/fixtures/fake-claude.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Workbench } from '../src/workbench.ts'

// Two accounts with different models over a real workbench: what a start, a plan and a move run
// on is what the account it is for has, and what it does not have is said before anything starts.

const { PATH, PI_OFFLINE } = process.env
let home: string
let client: Workbench
let claude: ReturnType<typeof fakeClaude>
let team: string
let solo: string

beforeEach(async () => {
  claude = fakeClaude()
  process.env.PATH = `${claude.bin}${delimiter}${PATH}`
  delete process.env.PI_OFFLINE
  home = tmp('tade-models-')
  team = tmp('tade-team-')
  solo = tmp('tade-solo-')
  claudeHas(team, 'team@example.com', [defaultOf(OPUS_56), OPUS_56, OPUS_55])
  claudeHas(solo, 'solo@example.com', [defaultOf(OPUS_55), OPUS_55, SONNET_55])
  writeFileSync(
    join(home, 'config.yaml'),
    `accounts:
  team: { harness: durable, folder: ${team} }
  solo: { harness: durable, folder: ${solo} }
projects:
  app: { root: ${mkrepo().root}, accounts: { durable: team } }
  site: { root: ${mkrepo().root}, accounts: { durable: solo } }
workers:
  routes:
    default: { harness: durable, model: opus }
`,
  )
  client = await Workbench.open({ home, version: '9.9.9', harnessHome: tmp('tade-models-own-') })
})

afterEach(async () => {
  await client.stopEverything().catch(() => {})
  endDurableHost(home)
  process.env.PATH = PATH
  if (PI_OFFLINE !== undefined) process.env.PI_OFFLINE = PI_OFFLINE
})

async function start(project: string, slug: string) {
  const task = await client.createTask({ project, slug, intent: 'x' })
  const lane = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'go' })
  return { task, launch: durableLaunchOf(lane.spec.args) }
}

it('starts `opus` on the newest each project’s account has', async () => {
  expect((await start('app', 'one')).launch.model?.modelId).toBe('claude-opus-5-6')
  expect((await start('site', 'one')).launch.model?.modelId).toBe('claude-opus-5-5')
  // And a name said for work in a project is that project's account's.
  expect(await client.resolveModel('opus', undefined, 'site')).toMatchObject({
    id: 'claude-opus-5-5',
  })
}, 60_000)

it('says before a start that the account lost the model, and starts nothing', async () => {
  const task = await client.createTask({ project: 'site', slug: 'gone', intent: 'x' })
  await expect(
    client.startAgent({
      task: task.id,
      cwd: task.worktree,
      prompt: 'go',
      model: { provider: 'claude-code', id: 'claude-opus-5-6' },
    }),
  ).rejects.toThrow(/was not started: solo does not have .*claude-opus-5-6.*Claude Opus 5\.5/)
  expect(client.lanes(task.id)).toEqual([])
}, 60_000)

it('asks each account again a day after it answered, and not before', async () => {
  expect(await client.refreshDueModels()).toBe(true)
  const now = Date.now()
  expect((await client.accounts()).find((one) => one.name === 'team')?.models?.models).toHaveLength(
    2,
  )
  claudeHas(team, 'team@example.com', [defaultOf(OPUS_56), OPUS_56, OPUS_55, SONNET_55])
  await client.refreshDueModels(now)
  expect((await client.harnessModels('durable', 'team')).models.map((one) => one.id)).not.toContain(
    'claude-code/claude-sonnet-5-5',
  )
  expect(await client.refreshDueModels(now + MODELS_EVERY_MS + 1_000)).toBe(true)
  expect((await client.harnessModels('durable', 'team')).models.map((one) => one.id)).toContain(
    'claude-code/claude-sonnet-5-5',
  )
}, 60_000)

it('asks an account as it is added, and forgets its list with it', async () => {
  const dir = tmp('tade-added-')
  claudeHas(dir, 'new@example.com', [OPUS_55])
  await client.addAccount({ name: 'extra', harness: 'durable', folder: dir })
  const file = accountModelsFile(home, 'extra')
  await expect.poll(() => existsSync(file), { timeout: 20_000 }).toBe(true)
  await client.removeAccount('extra')
  expect(existsSync(file)).toBe(false)
}, 60_000)
