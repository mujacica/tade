import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { LaneId, TaskId } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { durableConversation, endDurableHost } from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { openChat } from '../src/chats.ts'
import type { LinkChange } from '../src/linking.ts'
import { Workbench } from '../src/workbench.ts'

// Linking accounts to projects over a real workbench: what each act says it would stop, that
// nothing is saved until that was read, and what starts, moves and is refused after. `claude` is a
// script signed in where a folder holds a file called `signed-in`. Every name is made up.

const PATH = process.env.PATH
let home: string
let client: Workbench
let repo: ReturnType<typeof mkrepo>

const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))
const signIn = (account: string, who: string) => {
  const dir = join(home, 'accounts', account)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'signed-in'), who)
}

beforeEach(async () => {
  repo = mkrepo()
  home = tmp('tade-linking-')
  const bin = tmp('tade-linking-bin-')
  writeFileSync(
    join(bin, 'claude'),
    `#!/bin/sh
dir="\${CLAUDE_CONFIG_DIR:-${home}/own}"
if [ "$1" = --version ]; then echo '2.1.0 (Claude Code)'; exit 0; fi
if [ -f "$dir/signed-in" ]; then
  echo "{\\"loggedIn\\":true,\\"email\\":\\"$(cat "$dir/signed-in")\\",\\"subscriptionType\\":\\"max\\",\\"authMethod\\":\\"claude.ai\\"}"
else echo '{"loggedIn":false}'; exit 1; fi
`,
  )
  chmodSync(join(bin, 'claude'), 0o755)
  process.env.PATH = `${bin}${delimiter}${PATH}`
  const other = mkrepo()
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      `  ledger: { root: ${repo.root} }`,
      `  tides: { root: ${other.root} }`,
      'accounts:',
      '  northwind: { harness: durable }',
      '  bluefin-team: { harness: durable }',
      '  bluefin-pro: { harness: durable }',
      '',
    ].join('\n'),
  )
  for (const one of ['northwind', 'bluefin-team', 'bluefin-pro']) signIn(one, `me@${one}.test`)
  client = await Workbench.open({ home, version: '9.9.9', harnessHome: tmp('tade-linking-own-') })
})

afterEach(async () => {
  await client.stopEverything().catch(() => {})
  await client.close().catch(() => {})
  endDurableHost(home)
  process.env.PATH = PATH
})

const change = async (one: LinkChange) => client.link(one, await client.linkingSays(one))
const link = (project: string, account: string) => change({ do: 'link', project, account })
const task = (project: string, slug = 'fix') =>
  client.createTask({ project, slug, intent: 'fix it' })

describe('making a link', () => {
  it('says what would stop, and saves nothing until that was read', async () => {
    const asked = { do: 'link', project: 'ledger', account: 'northwind' } as const
    const before = config()
    const says = await client.linkingSays(asked)
    expect(says).toContain('The code of ledger will be sent to Anthropic, on northwind.')
    expect(says).toContain('northwind carries only the projects linked to it')
    expect(says).toContain('This stops because of it:')
    expect(says).toContain('your orchestrator, which runs as your own sign-in')
    expect(config()).toEqual(before)
    await expect(client.link(asked, 'something else')).rejects.toThrow('nothing was saved')
    expect(config()).toEqual(before)
    expect(await client.link(asked, says)).toBe('ledger is linked to northwind.')
    expect(config().projects.ledger.links).toEqual([
      { account: 'northwind', who: expect.any(String) },
    ])
    // Written down as the person's.
    const [line] = (await client.events({ types: ['config_changed'] })).slice(-1)
    expect(line?.detail).toMatchObject({ path: 'projects.ledger.links', by: 'window' })
  })

  it('names a working agent it would stop', async () => {
    const made = await task('tides')
    await client.startAgent({ task: made.id, cwd: made.worktree, prompt: 'go' })
    expect(
      await client.linkingSays({ do: 'link', project: 'tides', account: 'bluefin-team' }),
    ).toContain(`${made.id}, working now as your own sign-in`)
  }, 60_000)

  it('is refused for an account that is not there, paid by key, or not signed in', async () => {
    const says = (account: string) => client.linkingSays({ do: 'link', project: 'ledger', account })
    await expect(says('nobody')).rejects.toThrow('no account called nobody')
    await client.addAccount({ name: 'keyed', harness: 'durable', kind: 'api-key' })
    await expect(says('keyed')).rejects.toThrow('agents do not run on its key yet')
    await client.addAccount({ name: 'fresh', harness: 'durable' })
    await expect(link('ledger', 'fresh')).rejects.toThrow('sign it in first')
    expect(config().projects.ledger.links).toBeUndefined()
  })

  it('is taken away one at a time, never the last by accident, and all together', async () => {
    await link('tides', 'bluefin-team')
    await link('tides', 'bluefin-pro')
    expect(await change({ do: 'unlink', project: 'tides', account: 'bluefin-team' })).toBe(
      'tides is linked to bluefin-pro.',
    )
    await expect(
      client.linkingSays({ do: 'unlink', project: 'tides', account: 'bluefin-pro' }),
    ).rejects.toThrow('tade links clear tides')
    expect(await client.linkingSays({ do: 'clear', project: 'tides' })).toContain(
      'nothing is held to links any more',
    )
    await change({ do: 'clear', project: 'tides' })
    expect(config().projects.tides.links).toBeUndefined()
  })

  it('keeps a linked account from being removed, or made another project’s own', async () => {
    await link('ledger', 'northwind')
    await expect(client.removeAccount('northwind')).rejects.toThrow(
      'tade links remove ledger northwind',
    )
    await expect(client.useAccount('durable', 'bluefin-pro', 'ledger')).rejects.toThrow(
      'ledger is linked to northwind',
    )
  })
})

describe('starting and moving after', () => {
  it('a project of several accounts starts on the first and moves among its own', async () => {
    await link('tides', 'bluefin-team')
    await link('tides', 'bluefin-pro')
    const made = await task('tides')
    await durableConversation(home, made.id, made.worktree)
    const lane = await client.startAgent({ task: made.id, cwd: made.worktree, prompt: '' })
    expect(lane.account).toBe('bluefin-team')
    const move = (account: string | null) =>
      client.setAgentAccount({ task: made.id, worktree: made.worktree, account })
    expect((await move('bluefin-pro')).account).toBe('bluefin-pro')
    await expect(move('northwind')).rejects.toThrow(
      'tides is linked to bluefin-team and bluefin-pro',
    )
    await expect(move(null)).rejects.toThrow('your own sign-in')
    // Where it was, and still working.
    const now = client.lane(`${made.id}/agent` as LaneId)
    expect(now).toMatchObject({ account: 'bluefin-pro', alive: true })
  }, 60_000)

  it('starts nothing on an account that is not linked, whoever chose it', async () => {
    await link('ledger', 'northwind')
    const made = await task('ledger')
    await expect(
      client.startAgent({
        task: made.id,
        cwd: made.worktree,
        prompt: 'go',
        account: 'bluefin-pro',
      }),
    ).rejects.toThrow(`${made.id} was not started. ledger is linked to northwind`)
    const plain = await task('tides')
    await expect(
      client.startAgent({
        task: plain.id,
        cwd: plain.worktree,
        prompt: 'go',
        account: 'northwind',
      }),
    ).rejects.toThrow('northwind carries only the projects linked to it (ledger)')
    expect(client.lanes().filter((one) => one.alive)).toEqual([])
  }, 60_000)

  it('starts no chat on a linked account', async () => {
    await link('ledger', 'northwind')
    await client.useAccount('durable', 'northwind')
    await expect(openChat(client, { cwd: tmp('tade-linking-chat-') })).rejects.toThrow(
      'about none of them',
    )
  }, 60_000)

  it('starts as it always did where nobody has links', async () => {
    await client.useAccount('durable', 'bluefin-pro', 'ledger')
    const made = await task('ledger')
    const lane = await client.startAgent({ task: made.id, cwd: made.worktree, prompt: 'go' })
    expect(lane.account).toBe('bluefin-pro')
    expect(await client.freelyTold(made.id)).toBe(true)
  }, 60_000)
})

describe('the mark', () => {
  it('lets the orchestrator run, never an agent, and is said first too', async () => {
    await link('ledger', 'northwind')
    const mark = { do: 'every', account: 'bluefin-pro', on: true } as const
    expect(await client.linkingSays(mark)).toContain('every project’s content'.replace('’', "'"))
    await change(mark)
    expect(config().accounts['bluefin-pro'].every_project).toBe(true)
    const made = await task('ledger')
    expect(await client.freelyTold(made.id)).toBe(false)
    await expect(
      client.startAgent({
        task: made.id as TaskId,
        cwd: made.worktree,
        prompt: 'go',
        account: 'bluefin-pro',
      }),
    ).rejects.toThrow('ledger is linked to northwind')
    await change({ ...mark, on: false })
    expect(config().accounts['bluefin-pro'].every_project).toBeUndefined()
  }, 60_000)
})

describe('what is sent outside the harness', () => {
  it('is said to stop with the rest: speaking on a web service, and Jev', async () => {
    const { TYPESAFE_API_KEY } = process.env
    process.env.TYPESAFE_API_KEY = 'k'
    try {
      const at = join(home, 'config.yaml')
      writeFileSync(
        at,
        `${readFileSync(at, 'utf8')}surfaces: { voice: { stt: { driver: groq } } }\n`,
      )
      await client.close()
      client = await Workbench.open({
        home,
        version: '9.9.9',
        harnessHome: tmp('tade-linking-own-'),
      })
      const says = await client.linkingSays({ do: 'link', project: 'ledger', account: 'northwind' })
      expect(says).toContain('speaking to Tade, which is heard on groq')
      expect(says).toContain('Jev in ledger: it reads nothing there')
      expect(says).not.toContain('Jev in tides')
      expect(says).toContain('a sentence typed into search')
    } finally {
      if (TYPESAFE_API_KEY === undefined) delete process.env.TYPESAFE_API_KEY
      else process.env.TYPESAFE_API_KEY = TYPESAFE_API_KEY
    }
  })
})
