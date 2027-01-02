import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { LaneId, TadeEvent, TaskId } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import {
  durableConversation,
  durableLaunchOf,
  endDurableHost,
} from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { openChat } from '../src/chats.ts'
import { reachedSays } from '../src/given.ts'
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
      'workers: { accounts: { durable: default } }',
      'orchestrator: { account: default }',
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

describe('companies', () => {
  const groups = async () => {
    await client.close()
    const text = readFileSync(join(home, 'config.yaml'), 'utf8')
    writeFileSync(
      join(home, 'config.yaml'),
      `${text
        .replace(/ledger: \{/, 'ledger: { group: nw,')
        .replace(
          /tides: \{/,
          'tides: { group: bf,',
        )}groups:\n  nw: { title: Northwind }\n  bf: { title: Bluefin }\n`,
    )
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnessHome: tmp('tade-linking-own-'),
    })
  }

  it('is said and then saved: its linked accounts go along, and more are given', async () => {
    await groups()
    await link('ledger', 'northwind')
    const mark = { do: 'company', group: 'nw', on: true } as const
    const says = await client.linkingSays(mark)
    expect(says).toContain('Northwind will be a company: ledger.')
    expect(says).toContain('Its own from now on, being linked to its projects: northwind.')
    expect(config().groups.nw.company).toBeUndefined()
    expect(await client.link(mark, says)).toBe('Northwind is a company.')
    expect(config().accounts.northwind).toMatchObject({ company: 'nw', who: expect.any(String) })
    const said = await change({ do: 'give', account: 'bluefin-pro', company: 'nw' })
    expect(said).toBe("bluefin-pro is Northwind's.")
    // No link, so no agent; the same company, so its content may go there.
    await link('ledger', 'bluefin-pro')
    expect(config().projects.ledger.links).toHaveLength(2)
  }, 60_000)

  it('refuses an account another project links, and one that may see every project', async () => {
    await groups()
    await link('ledger', 'northwind')
    await link('tides', 'northwind')
    // `tides` is no company's yet, so it goes on sharing the account.
    const says = await client.linkingSays({ do: 'company', group: 'nw', on: true })
    expect(says).toContain('tides, of no company, goes on using them.')
    await change({ do: 'company', group: 'nw', on: true })
    await expect(client.linkingSays({ do: 'company', group: 'bf', on: true })).rejects.toThrow(
      "northwind is Northwind's",
    )
    await change({ do: 'clear', project: 'tides' })
    await change({ do: 'every', account: 'bluefin-pro', on: true })
    await change({ do: 'company', group: 'bf', on: true })
    const refused = (one: LinkChange) => expect(client.linkingSays(one)).rejects
    await refused({ do: 'give', account: 'bluefin-pro', company: 'nw' }).toThrow(
      'see every project',
    )
    await refused({ do: 'give', account: 'northwind', company: 'bf' }).toThrow('one company')
    await refused({ do: 'link', project: 'tides', account: 'northwind' }).toThrow("is Northwind's")
    await refused({ do: 'link', project: 'tides', account: 'bluefin-team' }).toThrow(
      'tade companies add bf bluefin-team',
    )
    await refused({ do: 'every', account: 'northwind', on: true }).toThrow('sees only')
    await expect(client.useAccount('durable', 'northwind')).rejects.toThrow("is Northwind's")
  }, 60_000)

  it('starts nothing in a company’s project until it links an account of its own', async () => {
    await groups()
    const says = await client.linkingSays({ do: 'company', group: 'nw', on: true })
    expect(says).toContain("Nothing of ledger runs until you link an account of Northwind's")
    await change({ do: 'company', group: 'nw', on: true })
    const made = await task('ledger')
    const start = () => client.startAgent({ task: made.id, cwd: made.worktree, prompt: 'go' })
    await expect(start()).rejects.toThrow('links no account yet')
    await change({ do: 'give', account: 'northwind', company: 'nw' })
    await expect(start()).rejects.toThrow('links no account yet')
    await link('ledger', 'northwind')
    expect((await start()).account).toBe('northwind')
  }, 60_000)

  it('is a plain group again when it is taken away, its accounts nobody’s', async () => {
    await groups()
    await link('ledger', 'northwind')
    await change({ do: 'company', group: 'nw', on: true })
    expect(await change({ do: 'company', group: 'nw', on: false })).toBe(
      'Northwind is no company any more.',
    )
    expect(config().accounts.northwind.company).toBeUndefined()
    expect(config().projects.ledger.links).toHaveLength(1)
  }, 60_000)
})

describe('what a linked project’s agents are given', () => {
  const allow = (what: 'env' | 'connections' | 'notes' | 'folders', name: string) =>
    ({ do: 'allow', project: 'ledger', what, name }) as const
  afterEach(() => {
    delete process.env.TIDES_TEST_KEY
  })

  it('is said before the first link is made, by name and never by value', async () => {
    process.env.TIDES_TEST_KEY = 'sesame'
    client.remember('Ship on Fridays', null)
    const first = { do: 'link', project: 'ledger', account: 'northwind' } as const
    const says = await client.linkingSays(first)
    expect(says).toContain("ledger's agents are no longer given:")
    expect(says).toContain('TIDES_TEST_KEY')
    expect(says).toContain('Ship on Fridays')
    expect(says).toContain('tade links allow ledger')
    expect(says).not.toContain('sesame')
    await change(first)
    // Nothing more is taken away by the next, so it is not said again.
    expect(
      await client.linkingSays({ do: 'link', project: 'ledger', account: 'bluefin-pro' }),
    ).not.toContain('no longer given')
    expect(await client.givenSays('ledger')).toContain('TIDES_TEST_KEY')
    expect(await client.givenSays('tides')).toContain('given everything here')
  })

  it('is allowed one by one, taken away again, and gone with the links', async () => {
    process.env.TIDES_TEST_KEY = 'sesame'
    await expect(client.linkingSays(allow('env', 'TIDES_TEST_KEY'))).rejects.toThrow(
      'given everything already',
    )
    await link('ledger', 'northwind')
    expect(await client.linkingSays(allow('connections', 'linear'))).toContain(
      'read everything its sign-in can read',
    )
    await expect(client.linkingSays(allow('notes', '2026-01-01T00:00:00Z'))).rejects.toThrow(
      'no note about everything was taken at',
    )
    await change(allow('env', 'TIDES_TEST_KEY'))
    await change(allow('connections', 'linear'))
    expect(config().projects.ledger.allow).toEqual({
      env: ['TIDES_TEST_KEY'],
      connections: ['linear'],
    })
    await expect(client.linkingSays(allow('env', 'TIDES_TEST_KEY'))).rejects.toThrow('already')
    expect(await client.givenSays('ledger')).toContain('You allowed: TIDES_TEST_KEY, linear.')
    await change({ ...allow('connections', 'linear'), do: 'disallow' })
    expect(config().projects.ledger.allow).toEqual({ env: ['TIDES_TEST_KEY'] })
    await change({ do: 'clear', project: 'ledger' })
    expect(config().projects.ledger.allow).toBeUndefined()
  })

  it('is not said to lack a connection it reads already, only to change things through it', async () => {
    await client.close()
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnessHome: tmp('tade-linking-own-'),
      extensions: {
        extras: () => undefined,
        call: async () => '',
        caution: async () => ({ caution: null, problems: [] }),
        connections: () => ['linear', 'Tickets'],
        connectionsRead: () => ['Tickets'],
      },
    })
    await link('ledger', 'northwind')
    const said = await client.givenSays('ledger')
    expect(said).toContain('connections, each of which reads all its sign-in can: linear\n')
    expect(said).toContain('changing anything through Tickets: they read each as the account')
    const means = await client.linkingSays(allow('connections', 'Tickets'))
    expect(means).toContain('can change things through Tickets, as the account they run on')
    expect(means).not.toContain('everything its sign-in can read')
    await change(allow('connections', 'Tickets'))
    expect(await client.givenSays('ledger')).not.toContain('changing anything')
    expect(
      await client.linkingSays({ ...allow('connections', 'Tickets'), do: 'disallow' }),
    ).toContain('They still read it')
  })

  it('can read other folders until the person blocks them, and is said to', async () => {
    const block = { do: 'folders', project: 'ledger', mode: 'block' } as const
    await expect(client.linkingSays(block)).rejects.toThrow('link it first')
    const first = { do: 'link', project: 'ledger', account: 'northwind' } as const
    const held = process.platform === 'darwin'
    const now = held ? 'nothing is stopped until you' : 'nothing is blocked or reported'
    expect(await client.linkingSays(first)).toContain(now)
    await change(first)
    expect(await client.givenSays('ledger')).toContain(now)
    if (held) expect(await client.linkingSays(block)).toContain('swift build')
    await change(block)
    expect(config().projects.ledger.other_folders).toBe('block')
    await expect(client.linkingSays(allow('folders', join(home, 'nowhere')))).rejects.toThrow(
      'there is nothing at',
    )
    await change(allow('folders', home))
    expect(config().projects.ledger.allow).toEqual({ folders: [home] })
    await change({ do: 'clear', project: 'ledger' })
    expect(config().projects.ledger).not.toHaveProperty('other_folders')
  })

  it('has what it reached for listed for the person, once each', () => {
    const line = (task: string, name: string, blocked: boolean) =>
      ({
        type: 'folder_reached',
        task,
        detail: { place: 'project', name, program: 'cat', path: `/src/${name}/a`, blocked },
      }) as unknown as TadeEvent
    const said = reachedSays(
      [
        line('ledger/fix', 'tides', false),
        line('ledger/fix', 'tides', false),
        line('ledger/fix', 'harbor', true),
        line('tides/x', 'ledger', false),
      ],
      'ledger',
    )
    expect(said.slice(1, -1)).toEqual([
      '  - tides, by cat (reported, not stopped): /src/tides/a',
      '  - harbor, by cat (blocked): /src/harbor/a',
    ])
    expect(reachedSays([], 'ledger')).toEqual([])
  })

  it('is told no note about everything, and the person is told of a name in what it is told', async () => {
    client.remember('Ship on Fridays', null)
    client.remember('Totals are in cents', 'ledger')
    await link('ledger', 'northwind')
    const start = async (project: string) => {
      const made = await client.createTask({
        project,
        slug: 'fix',
        intent: 'round as tides does, unlike ledger',
      })
      const lane = await client.startAgent({ task: made.id, cwd: made.worktree, prompt: 'go' })
      return { task: made.id, told: durableLaunchOf(lane.spec.args).instructions }
    }
    const linked = await start('ledger')
    expect(linked.told).toContain('Totals are in cents')
    expect(linked.told).not.toContain('Ship on Fridays')
    expect(linked.told).toContain('You are not given every environment variable')
    const plain = await start('tides')
    expect(plain.told).toContain('Ship on Fridays')
    const warned = (await client.events({ types: ['warning'] })).filter((one) => one.detail.theirs)
    expect(warned.map((one) => one.task)).toEqual([linked.task])
    expect(warned[0]?.detail.message).toContain('its request (tides)')
  }, 90_000)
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

describe('Tade on an account that may not carry what it hears of', () => {
  it('is said before a link is made, and no longer once every project links it', async () => {
    const says = (project: string, account: string) =>
      client.linkingSays({ do: 'link', project, account })
    await change({ do: 'orchestrators', each: true })
    await client.close()
    const now = config()
    now.orchestrator.account = 'northwind'
    now.workers = { own_sign_in: false }
    writeFileSync(join(home, 'config.yaml'), JSON.stringify(now))
    client = await Workbench.open({ home, version: '9.9.9', harnessHome: tmp('tade-linking-own-') })
    // The first link leaves the other project where Tade's account may not go.
    const first = await says('ledger', 'northwind')
    expect(first).toContain('Tade runs on northwind, which may not be sent tides')
    expect(first).toContain('`tade links add tides northwind`')
    await link('ledger', 'northwind')
    // One that does not put it right says it still.
    expect(await says('tides', 'bluefin-pro')).toContain('which may not be sent tides')
    expect(await says('tides', 'northwind')).not.toContain('Tade cannot answer')
  }, 60_000)
})

describe('a company’s own orchestrator', () => {
  const saved = (yaml: string) => {
    writeFileSync(join(home, 'config.yaml'), yaml)
  }
  /** Northwind has `ledger`, Bluefin has `tides`, and each has the accounts named after it. */
  async function companies(): Promise<void> {
    const { projects, accounts } = config()
    projects.ledger.group = 'northwind'
    projects.tides.group = 'bluefin'
    await client.close()
    saved(
      JSON.stringify({
        projects,
        accounts,
        groups: { northwind: { title: 'Northwind' }, bluefin: { title: 'Bluefin' } },
      }),
    )
    client = await Workbench.open({ home, version: '9.9.9', harnessHome: tmp('tade-linking-own-') })
    await change({ do: 'company', group: 'northwind', on: true })
    await change({ do: 'company', group: 'bluefin', on: true })
    await change({ do: 'give', account: 'northwind', company: 'northwind' })
    await change({ do: 'give', account: 'bluefin-team', company: 'bluefin' })
    await change({ do: 'give', account: 'bluefin-pro', company: 'bluefin' })
  }

  it('runs on one of its accounts while its agents run on another, linked or not', async () => {
    await companies()
    await link('tides', 'bluefin-team')
    await expect(
      client.linkingSays({ do: 'runs-on', company: 'bluefin', account: 'northwind' }),
    ).rejects.toThrow('which is not Bluefin')
    await change({ do: 'runs-on', company: 'bluefin', account: 'bluefin-pro' })
    const each = { do: 'orchestrators', each: true } as const
    expect(await client.linkingSays(each)).toContain('which starts empty')
    expect(config().orchestrator?.per_company).toBeUndefined()
    await change(each)
    expect(config().orchestrator.per_company).toBe(true)
    expect(client.orchestratorSignIn('bluefin')).toBe('bluefin-pro')
    const made = await task('tides')
    // It writes freely to its own project's agents, and Tade does not.
    expect(await client.freelyTold(made.id, 'bluefin')).toBe(true)
    expect(await client.freelyTold(made.id)).toBe(false)
    const run = await client.startAgent({ task: made.id, cwd: made.worktree, prompt: 'go' })
    expect(run.account).toBe('bluefin-team')
    await expect(client.removeAccount('bluefin-pro')).rejects.toThrow('Bluefin')
  }, 90_000)

  it('runs a project that links several of its accounts on any of them, and no other', async () => {
    await companies()
    await link('tides', 'bluefin-team')
    await link('tides', 'bluefin-pro')
    const on = async (slug: string, account: string) => {
      const made = await task('tides', slug)
      return client.startAgent({ task: made.id, cwd: made.worktree, prompt: 'go', account })
    }
    expect((await on('one', 'bluefin-team')).account).toBe('bluefin-team')
    expect((await on('two', 'bluefin-pro')).account).toBe('bluefin-pro')
    await expect(on('three', 'northwind')).rejects.toThrow('tides is linked to')
  }, 90_000)

  it('is heard of by Tade only from an account marked for every project, and goes back to one', async () => {
    await companies()
    await change({ do: 'orchestrators', each: true })
    const reach = { do: 'reach', company: 'northwind', on: true } as const
    await expect(client.linkingSays(reach)).rejects.toThrow(
      'tade accounts every-project default on',
    )
    await change({ do: 'every', account: 'default', on: true })
    expect(await client.linkingSays(reach)).toContain(
      'Everything of Northwind’s that Tade hears of is sent to',
    )
    await change(reach)
    expect(config().groups.northwind.tade_reaches).toBe(true)
    await change({ ...reach, on: false })
    expect(config().groups.northwind.tade_reaches).toBeUndefined()
    await change({ do: 'orchestrators', each: false })
    expect(config().orchestrator?.per_company).toBeUndefined()
  }, 60_000)
})

describe('what is sent outside the harness', () => {
  it('is said to stop with the rest: Jev', async () => {
    const { TYPESAFE_API_KEY } = process.env
    process.env.TYPESAFE_API_KEY = 'k'
    try {
      await client.close()
      client = await Workbench.open({
        home,
        version: '9.9.9',
        harnessHome: tmp('tade-linking-own-'),
      })
      const says = await client.linkingSays({ do: 'link', project: 'ledger', account: 'northwind' })
      expect(says).toContain('Jev in ledger: it reads nothing there')
      expect(says).not.toContain('Jev in tides')
      expect(says).toContain('a sentence typed into search')
    } finally {
      if (TYPESAFE_API_KEY === undefined) delete process.env.TYPESAFE_API_KEY
      else process.env.TYPESAFE_API_KEY = TYPESAFE_API_KEY
    }
  })
})
