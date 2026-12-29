import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { LaneId, TaskId } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parse as parseYaml } from 'yaml'
import {
  durableConversation,
  durableLaunchOf,
  endDurableHost,
} from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { planSources } from '../src/accounts.ts'
import { openChat } from '../src/chats.ts'
import { lookAtHarnesses } from '../src/machine.ts'
import { Workbench } from '../src/workbench.ts'

// An account in a folder the person already has, the own sign-in's label moved
// to one, and the own sign-in turned off — over a real workbench, with every
// folder a temporary one and `claude` a script that is signed in where a folder
// holds a file called `signed-in`.

const PATH = process.env.PATH

/** Everything under a folder, by its path, as it is on the disk. */
function contents(dir: string, at = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const one of readdirSync(join(dir, at), { withFileTypes: true })) {
    const path = join(at, one.name)
    if (one.isDirectory()) Object.assign(out, contents(dir, path))
    else out[path] = one.isSymbolicLink() ? 'a link' : readFileSync(join(dir, path), 'utf8')
  }
  return out
}

/** A folder somebody keeps, signed in unless said. */
function theirs(signedIn = true): string {
  const dir = tmp('tade-their-folder-')
  mkdirSync(join(dir, 'skills', 'theirs'), { recursive: true })
  writeFileSync(join(dir, 'CLAUDE.md'), 'Say please.\n')
  writeFileSync(join(dir, 'settings.json'), '{"theme":"dark"}')
  writeFileSync(
    join(dir, 'skills', 'theirs', 'SKILL.md'),
    '---\nname: theirs\ndescription: Theirs.\n---\n',
  )
  if (signedIn) writeFileSync(join(dir, 'signed-in'), 'me@example.com')
  return dir
}

let home: string
let own: string
let client: Workbench
let repo: ReturnType<typeof mkrepo>
let asked: string

const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))
const open = async (yaml: string) => {
  writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n${yaml}`)
  client = await Workbench.open({ home, version: '9.9.9', harnessHome: own })
}
/** The folders `claude` was run in, and what it was asked. */
const ran = () => (existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(Boolean) : [])

beforeEach(() => {
  repo = mkrepo()
  home = tmp('tade-folders-')
  own = tmp('tade-folders-own-')
  const bin = tmp('tade-folders-bin-')
  asked = join(bin, 'asked')
  writeFileSync(
    join(bin, 'claude'),
    `#!/bin/sh
dir="\${CLAUDE_CONFIG_DIR:-own}"
echo "$dir $*" >> '${asked}'
if [ "$2" = logout ]; then rm -f "$dir/signed-in"; exit 0; fi
if [ "$1" = --version ]; then echo '2.1.0 (Claude Code)'; exit 0; fi
if [ -f "$dir/signed-in" ]; then
  echo "{\\"loggedIn\\":true,\\"email\\":\\"$(cat "$dir/signed-in")\\",\\"subscriptionType\\":\\"max\\",\\"authMethod\\":\\"claude.ai\\"}"
else echo '{"loggedIn":false}'; exit 1; fi
`,
  )
  chmodSync(join(bin, 'claude'), 0o755)
  process.env.PATH = `${bin}${delimiter}${PATH}`
})

afterEach(async () => {
  vi.restoreAllMocks()
  await client?.stopEverything().catch(() => {})
  await client?.close().catch(() => {})
  endDurableHost(home)
  process.env.PATH = PATH
})

describe('an account in a folder the person has', () => {
  it('is that folder everywhere, with nothing linked, made or changed in it', async () => {
    await open('')
    mkdirSync(join(own, '.claude'), { recursive: true })
    writeFileSync(join(own, '.claude', 'keybindings.json'), '{}')
    const dir = theirs()
    const before = contents(dir)
    await client.addAccount({ name: 'work', harness: 'durable', folder: dir })
    expect(config().accounts.work).toEqual({
      harness: 'durable',
      kind: 'subscription',
      share: false,
      folder: dir,
    })
    expect(client.signInFor('durable', 'work').launch.env).toEqual({ CLAUDE_CONFIG_DIR: dir })
    const row = (await client.accounts()).find((one) => one.name === 'work')
    expect(row).toMatchObject({ folder: dir, status: { signedIn: true, who: 'me@example.com' } })
    await client.useAccount('durable', 'work')
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    const lane = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'go' })
    expect(lane.spec.env?.CLAUDE_CONFIG_DIR).toBe(dir)
    // What it tells an agent is read out of it as the agent starts.
    expect(durableLaunchOf(lane.spec.args).folder).toEqual({ name: 'work', dir })
    const chat = await openChat(client, { cwd: tmp('tade-chat-') })
    expect(client.lane(chat.id as LaneId)?.spec.env?.CLAUDE_CONFIG_DIR).toBe(dir)
    expect(contents(dir)).toEqual(before)
    expect(existsSync(join(home, 'accounts', 'work'))).toBe(false)
  }, 60_000)

  it('stays, signed in, when the account is removed', async () => {
    await open('')
    const dir = theirs()
    const before = contents(dir)
    await client.addAccount({ name: 'work', harness: 'durable', folder: dir })
    await client.removeAccount('work')
    expect(contents(dir)).toEqual(before)
    expect(ran().filter((line) => line.includes('logout'))).toEqual([])
    expect(config().accounts ?? {}).toEqual({})
  })

  it('is refused where it is another’s by its real path, the own one, or not there', async () => {
    await open('')
    const dir = theirs()
    await client.addAccount({ name: 'work', harness: 'durable', folder: dir })
    const link = join(tmp('tade-links-'), 'link')
    symlinkSync(dir, link)
    const add = (folder: string) => client.addAccount({ name: 'two', harness: 'durable', folder })
    await expect(add(link)).rejects.toThrow(/is work's folder already/)
    const plain = join(homedir(), '.claude')
    mkdirSync(plain, { recursive: true })
    await expect(add('~/.claude')).rejects.toThrow(/your own sign-in's folder/)
    rmSync(plain, { recursive: true })
    const gone = join(tmp('tade-none-'), 'nope')
    await expect(add(gone)).rejects.toThrow(`CLAUDE_CONFIG_DIR='${gone}' claude auth login`)
    expect(existsSync(gone)).toBe(false)
    await client.addAccount({ name: 'made', harness: 'durable' })
    await expect(add(join(home, 'accounts', 'made'))).rejects.toThrow(/is one Tade made/)
    expect(Object.keys(config().accounts)).toEqual(['work', 'made'])
  })

  it('starts nothing where it is gone or signed out, and never as another account', async () => {
    await open('')
    const dir = theirs(false)
    await client.addAccount({ name: 'work', harness: 'durable', folder: dir })
    await client.useAccount('durable', 'work')
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    const start = () => client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'go' })
    await expect(start()).rejects.toThrow(/tade accounts sign-in work/)
    rmSync(dir, { recursive: true })
    await expect(start()).rejects.toThrow(/is not there/)
    const row = (await client.accounts()).find((one) => one.name === 'work')
    expect(row?.status).toMatchObject({ signedIn: false })
    expect(row?.status.problem).toContain('is not there')
    expect(existsSync(dir)).toBe(false)
    expect(client.lane(`${task.id}/agent` as LaneId)?.alive ?? false).toBe(false)
  }, 60_000)

  it('is changed with its agents started again there, their conversation kept', async () => {
    await open('')
    const [first, second] = [theirs(), theirs()]
    const before = [contents(first), contents(second)]
    await client.addAccount({ name: 'work', harness: 'durable', folder: first })
    await client.useAccount('durable', 'work')
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    const store = await durableConversation(home, task.id, task.worktree)
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    const lane = `${task.id}/agent` as LaneId
    const turn = vi.spyOn(client.workers, 'turnOf').mockReturnValue('running')
    await expect(client.setAccountFolder('work', second)).rejects.toThrow(/once its turn is over/)
    expect(client.lane(lane)?.spec.env?.CLAUDE_CONFIG_DIR).toBe(first)
    turn.mockReturnValue('idle')
    // Nor into one that is not signed in: it could not go on there.
    await expect(client.setAccountFolder('work', theirs(false))).rejects.toThrow(/Sign it in first/)
    const said = await client.setAccountFolder('work', second)
    expect(said).toContain('left as they are')
    expect(said).toContain('was started again there, conversation included')
    const now = client.lane(lane)
    expect(now?.alive).toBe(true)
    expect(now?.spec.env?.CLAUDE_CONFIG_DIR).toBe(second)
    expect(durableLaunchOf(now?.spec.args ?? []).store).toBe(store)
    expect([contents(first), contents(second)]).toEqual(before)
  }, 60_000)

  it('goes back to the one Tade makes, and takes one over that Tade made, leaving both', async () => {
    await open('')
    await client.addAccount({ name: 'work', harness: 'durable' })
    const made = join(home, 'accounts', 'work')
    writeFileSync(join(made, 'signed-in'), 'old@example.com')
    const dir = theirs()
    await client.setAccountFolder('work', dir)
    expect(readFileSync(join(made, 'signed-in'), 'utf8')).toBe('old@example.com')
    expect((await client.accounts()).find((one) => one.name === 'work')?.status.who).toBe(
      'me@example.com',
    )
    await client.setAccountFolder('work', null)
    expect(config().accounts.work.folder).toBeUndefined()
    expect(client.signInFor('durable', 'work').launch.env).toEqual({ CLAUDE_CONFIG_DIR: made })
    // Removed while in theirs: what Tade made goes, signed out, and theirs stays.
    await client.setAccountFolder('work', dir)
    await client.removeAccount('work')
    expect(existsSync(made)).toBe(false)
    expect(existsSync(join(dir, 'signed-in'))).toBe(true)
  })

  it('does not show the plan its last folder said', async () => {
    await open('')
    await client.addAccount({ name: 'work', harness: 'durable', folder: theirs() })
    await client.log.append({
      type: 'plan_said',
      detail: {
        at: Date.now() - 1_000,
        harness: 'durable',
        account: 'work',
        windows: [{ minutes: 300, used: 80, resetsAt: Date.now() + 9e6 }],
      },
    })
    const said = () => client.planUsage({ harness: 'durable', account: 'work' })[0]?.said
    await vi.waitFor(() => expect(said()).not.toBeNull())
    await client.setAccountFolder('work', theirs())
    expect(said()).toBeNull()
  })
})

const LABELLED = `    accounts:
      durable: home
  shop:
    root: ROOT
    accounts:
      durable: default
  quiet:
    root: ROOT
  other:
    root: ROOT
    accounts:
      durable: second
accounts:
  second:
    harness: durable
workers:
  default_names:
    durable: home
  accounts:
    durable: second
  sizes:
    small:
      account: home
extensions:
  done-gate:
    enabled: false
    account: home
`

describe('the own sign-in’s label moved to an account of that name', () => {
  it('points everything that ran as it at the account in one step, agents included', async () => {
    await open(LABELLED.replaceAll('ROOT', repo.root))
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    const store = await durableConversation(home, task.id, task.worktree)
    await client.startAgent({ task: task.id as TaskId, cwd: task.worktree, prompt: '' })
    const saved = await client.createTask({ project: 'shop', slug: 'two', intent: 'x' })
    await client.setAgentAccount({ task: saved.id, worktree: saved.worktree, account: null })
    vi.spyOn(client.workers, 'turnOf').mockReturnValue('idle')
    const dir = theirs()
    const before = contents(dir)
    const said = await client.moveOwnSignIn({ folder: dir })
    expect(said).toContain('2 agents with it')
    const now = config()
    expect(now.accounts.home).toMatchObject({ folder: dir, share: false })
    expect(now.workers.default_names?.durable).toBeUndefined()
    expect(now.projects.app.accounts).toEqual({ durable: 'home' })
    expect(now.projects.shop.accounts).toEqual({ durable: 'home' })
    expect(now.projects.other.accounts).toEqual({ durable: 'second' })
    expect(now.projects.quiet.accounts).toBeUndefined()
    expect(now.workers.accounts.durable).toBe('second')
    expect(now.workers.sizes.small.account).toBe('home')
    expect(now.orchestrator.account).toBe('home')
    expect(now.extensions['done-gate'].account).toBe('home')
    const lane = client.lane(`${task.id}/agent` as LaneId)
    expect(lane).toMatchObject({ alive: true, account: 'home' })
    expect(lane?.spec.env?.CLAUDE_CONFIG_DIR).toBe(dir)
    expect(durableLaunchOf(lane?.spec.args ?? []).store).toBe(store)
    expect((await client.agentHarness(saved.id)).account).toBe('home')
    expect(contents(dir)).toEqual(before)
    // And then nothing is left on it: it can be turned off.
    expect(await client.useOwnSignIn(false)).toContain('is off')
  }, 60_000)

  it('changes nothing where the folder cannot be used, or the name is an account already', async () => {
    await open(LABELLED.replaceAll('ROOT', repo.root))
    const before = readFileSync(join(home, 'config.yaml'), 'utf8')
    await expect(client.moveOwnSignIn({ folder: theirs(false) })).rejects.toThrow(
      /not signed in yet/,
    )
    await expect(client.moveOwnSignIn({ folder: join(home, 'nope') })).rejects.toThrow(
      /is not there/,
    )
    await expect(client.moveOwnSignIn({ folder: theirs(), name: 'second' })).rejects.toThrow(
      /already an account called second/,
    )
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toBe(before)
  })

  it('takes over from a spare account of the same sign-in, leaving one', async () => {
    // A label on the own sign-in, and an added account of the same person that
    // new agents and the orchestrator run as: what somebody ends up with while
    // they wait for the label to be movable.
    await open(`    accounts:
      durable: home
accounts:
  spare:
    harness: durable
orchestrator:
  account: spare
workers:
  default_names:
    durable: home
  accounts:
    durable: spare
`)
    mkdirSync(join(home, 'accounts', 'spare'), { recursive: true })
    writeFileSync(join(home, 'accounts', 'spare', 'signed-in'), 'me@example.com')
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    await client.setAgentAccount({ task: task.id, worktree: task.worktree, account: 'spare' })
    const dir = theirs()
    await client.moveOwnSignIn({ folder: dir })
    // The orchestrator and new agents named the spare one, so they still do.
    expect(config().orchestrator.account).toBe('spare')
    await expect(client.removeAccount('spare', undefined, 'home')).rejects.toThrow(
      /the orchestrator runs as spare/,
    )
    client.config = {
      ...client.config,
      orchestrator: { ...client.config.orchestrator, account: 'home' },
    }
    writeFileSync(
      join(home, 'config.yaml'),
      readFileSync(join(home, 'config.yaml'), 'utf8').replace('account: spare', 'account: home'),
    )
    await client.useAccount('durable', 'home')
    await client.useOwnSignIn(false)
    await client.removeAccount('spare', undefined, 'home')
    expect(Object.keys(config().accounts)).toEqual(['home'])
    expect((await client.agentHarness(task.id)).account).toBe('home')
    expect((await client.accounts()).map((one) => one.name)).toEqual(['home'])
    expect(existsSync(join(home, 'accounts', 'spare'))).toBe(false)
    expect(existsSync(join(dir, 'signed-in'))).toBe(true)
  }, 60_000)
})

describe('the own sign-in turned off', () => {
  const BOTH = (dir: string) =>
    `accounts:\n  work:\n    harness: durable\n    folder: ${dir}\nworkers:\n  accounts:\n    durable: work\norchestrator:\n  account: work\n`

  it('is refused while anything runs as it, each named with how to move it', async () => {
    await open(
      LABELLED.replaceAll('ROOT', repo.root).replace(
        'durable: second\n  sizes',
        'durable: home\n  sizes',
      ),
    )
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    await client.setAgentAccount({ task: task.id, worktree: task.worktree, account: null })
    const refused = await client.useOwnSignIn(false).then(
      () => '',
      (err: Error) => err.message,
    )
    for (const one of [
      'new agents: `tade accounts use <account>`',
      'the orchestrator: ',
      'project app: `tade accounts use <account> --project app`',
      'project shop: ',
      'small tasks: ',
      'the done-gate extension: ',
      `saved agents ${task.id}: `,
    ])
      expect(refused).toContain(one)
    expect(refused).not.toContain('project other')
    expect(config().workers.own_sign_in).toBeUndefined()
  }, 60_000)

  it('is no account anywhere, and nothing asks it anything', async () => {
    const dir = theirs()
    await open(BOTH(dir))
    mkdirSync(join(own, '.claude'), { recursive: true })
    writeFileSync(join(own, '.claude', 'settings.json'), '{"mine":true}')
    const before = contents(own)
    await client.useOwnSignIn(false)
    rmSync(asked, { force: true })
    expect((await client.accounts()).map((one) => one.name)).toEqual(['work'])
    expect(client.planUsage().map((one) => one.account)).toEqual(['work'])
    expect(
      planSources(client.config, { adapterFor: () => client.workers.adapterOf('x') }),
    ).toHaveLength(1)
    expect((await lookAtHarnesses(client.config, home))[0]).toMatchObject({
      signedIn: true,
      who: 'me@example.com',
    })
    expect(ran().filter((line) => line.startsWith('own '))).toEqual([])
    expect(() => client.signInFor('durable', null)).toThrow(/turned off/)
    await expect(client.signOut('durable', null)).rejects.toThrow(/turned off/)
    expect(contents(own)).toEqual(before)
    await client.useOwnSignIn(true)
    expect((await client.accounts()).map((one) => one.name)).toEqual([null, 'work'])
  })

  it('lends its old name to nothing: no plan, account or usage line is labelled with it', async () => {
    // The usage panel said `@personal, @pickleball` for one plan, where
    // `pickleball` was only the off sign-in's name (`ownSignInLabel`).
    const dir = theirs()
    await open(
      BOTH(dir).replace(
        'workers:\n',
        'workers:\n  own_sign_in: false\n  default_names:\n    durable: pickleball\n',
      ),
    )
    expect(client.config.workers.default_names.durable).toBe('pickleball')
    expect(client.planUsage().map((one) => one.ownName ?? null)).toEqual([null])
    const shown = await client.accounts()
    expect(shown.map((one) => one.ownName)).toEqual([null])
    expect(JSON.stringify([client.planUsage(), shown])).not.toContain('pickleball')
  })

  it('refuses a start, a move and a config change that would run as it, with the reason', async () => {
    const dir = theirs()
    await open(BOTH(dir))
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    await client.useOwnSignIn(false)
    await expect(
      client.setAgentAccount({ task: task.id, worktree: task.worktree, account: null }),
    ).rejects.toThrow(/turned off/)
    await expect(client.useAccount('durable', null)).rejects.toThrow(/leave new agents running/)
    await expect(client.useAccount('durable', null, 'app')).rejects.toThrow(/leave project app/)
    // Its last account: nothing would be left for new agents to run as.
    await expect(client.removeAccount('work')).rejects.toThrow(/the orchestrator runs as work/)
    expect(config().workers.accounts.durable).toBe('work')
    // The file edited by hand past all of that: still nothing starts as it.
    client.config = {
      ...client.config,
      workers: { ...client.config.workers, accounts: {} },
    }
    await expect(
      client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'go' }),
    ).rejects.toThrow(/would run as your own sign-in, which is turned off/)
    await expect(openChat(client, { cwd: tmp('tade-chat-') })).rejects.toThrow(/turned off/)
  }, 60_000)

  it('moves the agents still on it when asked, and says what a sharing account keeps', async () => {
    const dir = theirs()
    await open(BOTH(dir).replace('workers:', '  made:\n    harness: durable\nworkers:'))
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    await client.setAgentAccount({ task: task.id, worktree: task.worktree, account: null })
    await expect(client.useOwnSignIn(false)).rejects.toThrow(/saved agents app\/one/)
    const said = await client.useOwnSignIn(false, { agentsTo: 'work' })
    expect(said).toContain('made has no folder of its own and still links its settings')
    expect((await client.agentHarness(task.id)).account).toBe('work')
  }, 60_000)

  it('starts agents on an account where there is no own sign-in at all', async () => {
    const dir = theirs()
    await open(BOTH(dir).replace('workers:\n', 'workers:\n  own_sign_in: false\n'))
    expect(existsSync(join(own, '.claude'))).toBe(false)
    const task = await client.createTask({ project: 'app', slug: 'one', intent: 'x' })
    const lane = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'go' })
    expect(lane).toMatchObject({ alive: true, account: 'work' })
    expect((await client.accounts()).map((one) => one.name)).toEqual(['work'])
    expect(existsSync(join(own, '.claude'))).toBe(false)
  }, 60_000)
})
