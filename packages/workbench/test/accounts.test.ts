import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, type InstallersHere, type LaneId, planStandings } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  harnessAccount,
  identityOf,
  listAccounts,
  planSources,
  signInKindOf,
} from '../src/accounts.ts'
import { HARNESS_ADAPTERS } from '../src/harnesses.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

/** Turn the event loop until `ready` holds: a subscriber is handed its lines a turn or so after they are written. */
async function until(ready: () => boolean): Promise<void> {
  for (let turn = 0; turn < 1000 && !ready(); turn++)
    await new Promise((done) => setImmediate(done))
  expect(ready()).toBe(true)
}

// Accounts over a real workbench: named, made ready, chosen for new agents and
// for one agent, and taken away again. Every harness's own sign-in is looked
// for in a home made for the test, so nothing here reads or writes yours.

describe('accounts', () => {
  let home: string
  let client: Workbench
  let repo: ReturnType<typeof mkrepo>

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-accounts-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home, version: '9.9.9', harnessHome: tmp('tade-own-home-') })
  })

  afterEach(async () => {
    await client.close().catch(() => {})
  })

  const config = () => parseYaml(readFileSync(join(home, 'config.yaml'), 'utf8'))

  it('lists each harness’s own sign-in, and says why one cannot have more', async () => {
    const all = await client.accounts()
    expect(all.find((one) => one.harness === 'durable')).toMatchObject({
      name: null,
      canAdd: true,
      forNewAgents: true,
      canSignIn: true,
    })
    // One with a single set of sign-ins is refused another, in its own words.
    await client.close()
    class OneSet extends FakeAdapter {}
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnessHome: tmp('tade-own-home-'),
      harnesses: { durable: () => new OneSet() },
    })
    const one = (await client.accounts()).find((row) => row.harness === 'durable')
    expect(one).toMatchObject({ name: null, canAdd: false })
    await expect(client.addAccount({ name: 'two', harness: 'durable' })).rejects.toThrow(
      /^durable /,
    )
  })

  it('adds one, ready to sign in to, and has new agents use it when asked', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    expect(config().accounts.work).toEqual({
      harness: 'durable',
      kind: 'subscription',
      share: true,
    })
    const folder = join(home, 'accounts', 'work')
    expect(existsSync(join(folder, '.claude.json'))).toBe(true)
    // Its sign-in is Claude Code's own, pointed at its folder.
    expect(client.signInFor('durable', 'work').launch).toMatchObject({
      args: ['auth', 'login', '--claudeai'],
      env: { CLAUDE_CONFIG_DIR: folder },
    })

    await client.useAccount('durable', 'work')
    expect(config().workers.accounts.durable).toBe('work')
    const rows = (await client.accounts()).filter((one) => one.harness === 'durable')
    expect(rows.map((one) => [one.name, one.forNewAgents])).toEqual([
      [null, false],
      ['work', true],
    ])

    await expect(client.useAccount('nope', 'work')).rejects.toThrow(/not a nope account/)
    await expect(client.addAccount({ name: 'work', harness: 'durable' })).rejects.toThrow(/already/)
    await expect(client.addAccount({ name: 'Bad Name!', harness: 'durable' })).rejects.toThrow(
      /cannot name an account/,
    )
  })

  it('renames one everywhere, its folder kept where it is, and the old name read as the new', async () => {
    await client.addAccount({ name: 'claude-work', harness: 'durable' })
    await client.useAccount('durable', 'claude-work')
    const folder = join(home, 'accounts', 'claude-work')
    const said = await client.renameAccount('claude-work', 'Work')
    expect(said).toContain('is called work now')
    // The folder Tade made is where it was, pinned, so its sign-in goes on.
    expect(config().accounts['claude-work']).toBeUndefined()
    expect(config().accounts.work).toMatchObject({ harness: 'durable', folder })
    expect(existsSync(join(folder, '.claude.json'))).toBe(true)
    expect(config().workers.accounts.durable).toBe('work')
    // Written down, never rewritten: the old name now means the new.
    const lines = await client.log.read({ types: ['account_renamed'] })
    expect(lines.map((one) => one.detail)).toEqual([{ from: 'claude-work', to: 'work', by: 'you' }])
    expect(client.accountNow('claude-work')).toBe('work')
    // Refused before anything is written.
    await client.addAccount({ name: 'side', harness: 'durable' })
    const before = readFileSync(join(home, 'config.yaml'), 'utf8')
    await expect(client.renameAccount('work', 'side')).rejects.toThrow(/already an account/)
    await expect(client.renameAccount('work', 'default')).rejects.toThrow(/own sign-in/)
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toBe(before)
  })

  it('reads no conversation for a task no agent ran, as an empty page rather than a throw', async () => {
    const task = await client.createTask({ project: 'app', slug: 'quiet', intent: 'nothing yet' })
    expect(await client.agentHistory(task.id, { limit: 20 })).toEqual({ items: [], earlier: null })
  })

  it('runs one task’s agent as another account, and only as one of its own harness', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: 'fix it' })
    // An account of another harness — one a newer Tade's config names — is
    // refused rather than half done.
    client.config = {
      ...client.config,
      accounts: {
        ...client.config.accounts,
        other: { harness: 'elsewhere', kind: 'subscription', share: true } as never,
      },
    }
    await expect(
      client.setAgentAccount({ task: task.id, worktree: task.worktree, account: 'other' }),
    ).rejects.toThrow(/other is not a durable account/)

    const moved = await client.setAgentAccount({
      task: task.id,
      worktree: task.worktree,
      account: 'work',
    })
    expect(moved).toEqual({ account: 'work', restarted: false, carried: false, ownName: null })
    expect(await client.agentHarness(task.id)).toMatchObject({
      harness: 'durable',
      account: 'work',
    })
  })

  it('remembers which account a project’s new agents run as, over the machine’s', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    await client.addAccount({ name: 'home', harness: 'durable' })
    await client.useAccount('durable', 'work')
    await client.useAccount('durable', 'home', 'app')
    expect(config().projects.app.accounts).toEqual({ durable: 'home' })
    // A task in the project starts there without anybody choosing for it.
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: 'fix it' })
    expect((await client.agentHarness(task.id)).account).toBe('home')
    // Every surface reads the same answer: whose new agents run as which.
    const rows = (await client.accounts()).filter((one) => one.harness === 'durable')
    expect(rows.map((one) => [one.name, one.forNewAgents, one.projects])).toEqual([
      [null, false, []],
      ['work', true, []],
      ['home', false, ['app']],
    ])
    expect(client.planUsage().find((one) => one.account === 'home')?.uses).toEqual({
      newAgents: false,
      projects: ['app'],
    })
    // Its own sign-in is an answer of its own, over a machine on another.
    await client.useAccount('durable', null, 'app')
    expect(config().projects.app.accounts['durable']).toBe('default')
    expect((await client.agentHarness(task.id)).account).toBeNull()
    // And nothing said gives it back to the machine.
    await client.useAccount('durable', undefined, 'app')
    expect(config().projects.app.accounts?.['durable']).toBeUndefined()
    expect((await client.agentHarness(task.id)).account).toBe('work')
    await expect(client.useAccount('durable', 'home', 'ghost')).rejects.toThrow(/no project/)
    const lines = (await client.events({ types: ['config_changed'] })).map(({ detail }) =>
      unstamped(detail),
    )
    expect(lines.filter((one) => String(one.path).startsWith('projects.'))).toEqual([
      { path: 'projects.app.accounts.durable', was: '', now: 'home', by: 'window' },
      { path: 'projects.app.accounts.durable', was: 'home', now: 'default', by: 'window' },
      { path: 'projects.app.accounts.durable', was: 'default', now: '', by: 'window' },
    ])
  })

  it('brings an agent that has run back on the account its conversation is in, after a switch', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    await client.addAccount({ name: 'home', harness: 'durable' })
    await client.useAccount('durable', 'work', 'app')
    const task = await client.createTask({ project: 'app', slug: 'ran', intent: 'fix it' })
    // Its agent ran as work and is gone — closed with Tade, or finished a turn
    // — and its lane's record is what is left of where it ran.
    await client.spawn({
      id: `${task.id}/agent` as LaneId,
      task: task.id,
      kind: 'agent',
      cwd: task.worktree,
      command: 'true',
      args: [],
      harness: 'durable',
      account: 'work',
    })
    await client.useAccount('durable', 'home', 'app')
    // The switch is for new agents: this one goes back where its conversation is.
    expect((await client.agentHarness(task.id)).account).toBe('work')
    // A new task in the project is a new agent, and starts on the switch.
    const next = await client.createTask({ project: 'app', slug: 'next', intent: 'fix it' })
    expect((await client.agentHarness(next.id)).account).toBe('home')
    // What somebody chose for the task itself is over both.
    await client.setAgentAccount({ task: task.id, worktree: task.worktree, account: null })
    expect((await client.agentHarness(task.id)).account).toBeNull()
  })

  it('calls a harness’s own sign-in by a name, and takes that name as the own sign-in wherever one is chosen', async () => {
    await client.addAccount({ name: 'personal', harness: 'durable' })
    expect(await client.nameOwnSignIn('durable', ' Sentry ')).toBe('sentry')
    expect(config().workers.default_names).toEqual({ durable: 'sentry' })
    // Shown by it, and still the own sign-in underneath: no folder, no account.
    const rows = (await client.accounts()).filter((one) => one.harness === 'durable')
    expect(rows.map((one) => [one.name, one.ownName])).toEqual([
      [null, 'sentry'],
      ['personal', null],
    ])
    expect(config().accounts.sentry).toBeUndefined()
    expect(existsSync(join(home, 'accounts', 'sentry'))).toBe(false)
    expect(client.planUsage().find((one) => one.harness === 'durable')).toMatchObject({
      account: null,
      ownName: 'sentry',
    })
    // Chosen by it: written as the own sign-in, so a later name strands nothing.
    await client.useAccount('durable', 'personal')
    await client.useAccount('durable', 'sentry')
    expect(config().workers.accounts?.['durable']).toBe('default')
    await client.useAccount('durable', 'sentry', 'app')
    expect(config().projects.app.accounts['durable']).toBe('default')
    const task = await client.createTask({ project: 'app', slug: 'named', intent: 'fix it' })
    await client.setAgentAccount({ task: task.id, worktree: task.worktree, account: 'personal' })
    const back = await client.setAgentAccount({
      task: task.id,
      worktree: task.worktree,
      account: 'sentry',
    })
    expect(back.account).toBeNull()
    // Said back by the name it was given, rather than as "its own sign-in".
    expect(back.ownName).toBe('sentry')
    expect((await client.agentHarness(task.id)).account).toBeNull()
    // One name is one sign-in, either way round.
    await expect(client.addAccount({ name: 'sentry', harness: 'durable' })).rejects.toThrow(
      /own sign-in is called/,
    )
    await expect(client.nameOwnSignIn('durable', 'personal')).rejects.toThrow(
      /already a durable account/,
    )
    await expect(client.nameOwnSignIn('durable', 'Not A Name!')).rejects.toThrow(
      /cannot name a sign-in/,
    )
    await expect(client.nameOwnSignIn('clod', 'x')).rejects.toThrow(/no harness called clod/)
    // And no name takes it away.
    expect(await client.nameOwnSignIn('durable', null)).toBeNull()
    expect(config().workers.default_names?.['durable']).toBeUndefined()
  })

  it('keeps a task on its own sign-in when one is chosen for it, whatever new agents use', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    await client.useAccount('durable', 'work')
    const task = await client.createTask({ project: 'app', slug: 'mine', intent: 'fix it' })
    expect((await client.agentHarness(task.id)).account).toBe('work')
    await client.setAgentAccount({ task: task.id, worktree: task.worktree, account: null })
    expect((await client.agentHarness(task.id)).account).toBeNull()
  })

  it('says what every account can report about its plan, and none of it as money', async () => {
    const usage = client.planUsage()
    // A fresh window has heard nothing. That is not zero used, and the
    // declaration is what makes the difference readable: it can say, and has
    // not yet — only as its agents reply, which it says in its own words.
    const own = usage.find((source) => source.harness === 'durable')
    expect(own).toMatchObject({ account: null, can: 'while-working', said: null })
    expect(own?.why).toContain('plan')
    // A harness that cannot be told what a plan has left says so too, rather
    // than being left out or reported as nothing used.
    await client.close()
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnessHome: tmp('tade-own-home-'),
      harnesses: { durable: () => new FakeAdapter() },
    })
    expect(client.planUsage().find((one) => one.harness === 'durable')).toMatchObject({
      account: null,
      can: 'none',
      said: null,
    })
    // No money anywhere in it: a plan is a share of a window, and the two are
    // never added up.
    expect(JSON.stringify(usage)).not.toContain('usd')
  })

  it('reports an added account’s plan apart from its harness’s own sign-in', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: 'fix it' })
    await client.setAgentAccount({ task: task.id, worktree: task.worktree, account: 'work' })
    const rows = client.planUsage().filter((one) => one.harness === 'durable')
    expect(rows.map((one) => one.account).sort()).toEqual([null, 'work'])
  })

  it('reports every sign-in there is, before anything has run as one', async () => {
    await client.addAccount({ name: 'reviews', harness: 'durable' })
    await client.addAccount({ name: 'paid', harness: 'durable', kind: 'api-key' })
    // Nothing has been started as either. An account that exists and has said
    // nothing is somewhere somebody could go when a plan is nearly gone, and an
    // absent row is one nobody can suggest.
    const usage = client.planUsage()
    expect(usage.map((one) => `${one.harness}${one.account ? `@${one.account}` : ''}`)).toEqual([
      'durable',
      'durable@reviews',
      'durable@paid',
    ])
    // What pays for each. An added account is what a person wrote down: a
    // subscription is charged nothing per turn, which is the only kind of thing
    // a rolling window can be used up of; an API-key account is money instead.
    // The own sign-in has only the harness's declaration, and Pi Durable prices
    // the turns a key pays for, so it is not read as a plan.
    expect(usage.map((one) => one.pays)).toEqual(['per-token', 'plan', 'per-token'])
  })

  it('reads the own sign-in as a plan by what it says it is, not by its harness’s money', async () => {
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    const now = Date.now()
    const own = tmp('tade-own-home-')
    const adapter = make({ runDir: own, socketDir: own, approvals: 'bypass', home: own })
    const ownOf = (opts: Parameters<typeof planSources>[1]) =>
      planSources(client.config, opts).find((one) => one.account === null)
    // Asked who it is, it said a plan: a subscription, whatever Pi Durable prices.
    const status = { signedIn: true, who: 'a@b.c', plan: 'max', method: 'claude.ai', problem: null }
    expect(signInKindOf(status)).toBe('subscription')
    expect(ownOf({ adapterFor: () => adapter, kind: () => signInKindOf(status) })?.pays).toBe(
      'plan',
    )
    // Signed in by key: money per token.
    const keyed = { ...status, plan: null, method: 'api-key' }
    expect(ownOf({ adapterFor: () => adapter, kind: () => signInKindOf(keyed) })?.pays).toBe(
      'per-token',
    )
    // Signed out says nothing of its kind.
    expect(signInKindOf({ ...status, signedIn: false })).toBeNull()
    // Never asked, but it reported a plan window once — even one that has reset
    // since: only a subscription has a window to report, and a reset window is
    // room nobody has measured yet, never per token.
    const reset = {
      at: now - 6 * 86_400_000,
      windows: [{ label: '7d', used: 40, resetsAt: now - 86_400_000 }],
    }
    const source = ownOf({ adapterFor: () => adapter, remembered: () => reset })
    expect(source?.pays).toBe('plan')
    const [standing] = planStandings(source ? [source] : [], now)
    expect(standing).toMatchObject({ pays: 'plan', windows: [], reset: [{ label: '7d' }] })
  })

  it('writes an API-key account’s key beside the account, and hands out a command', async () => {
    await client.addAccount({ name: 'paid', harness: 'durable', kind: 'api-key' })
    expect(await client.saveAccountKey('paid', '  sk-ant-0123456789  ')).toBe('config.yaml')
    // In the config, next to the account it pays for, as it was typed.
    expect(config().accounts.paid.key).toBe('sk-ant-0123456789')
    // What the harness is given is still a command that prints it: a key in a
    // launch line is a key in the process table.
    const account = harnessAccount(client.config, home, 'paid')
    expect(account.key).toContain('print-secret.ts')
    expect(account.key).not.toContain('sk-ant')
    // And it goes when the account does, because it is one of its fields.
    await client.removeAccount('paid')
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).not.toContain('sk-ant')
    await expect(client.saveAccountKey('paid', 'sk-ant-other')).rejects.toThrow(/API key/)
  })

  it('writes every change it makes to the config down, by the window, and never the key', async () => {
    await client.addAccount({ name: 'paid', harness: 'durable', kind: 'api-key' })
    await client.saveAccountKey('paid', '  sk-ant-0123456789  ')
    await client.useAccount('durable', 'paid')
    await client.saveAccountKey('paid', '')
    await client.removeAccount('paid')
    const lines = (await client.events({ types: ['config_changed'] })).map(({ detail }) =>
      unstamped(detail),
    )
    // What it was, what it is and who asked: what makes a change somebody was
    // not watching one they can find and undo. A key only as whether there is one.
    expect(lines).toEqual([
      { path: 'accounts.paid', was: '', now: 'set', by: 'window' },
      { path: 'accounts.paid.key', was: 'not set', now: 'set', by: 'window' },
      { path: 'workers.accounts.durable', was: '', now: 'paid', by: 'window' },
      { path: 'accounts.paid.key', was: 'set', now: 'not set', by: 'window' },
      { path: 'workers.accounts.durable', was: 'paid', now: '', by: 'window' },
      { path: 'accounts.paid', was: 'set', now: '', by: 'window' },
    ])
    expect(JSON.stringify(await client.events())).not.toContain('sk-ant')
    // A key saved again as it is changes nothing, and says nothing.
    await client.addAccount({ name: 'again', harness: 'durable', kind: 'api-key' })
    await client.saveAccountKey('again', 'sk-ant-same')
    await client.saveAccountKey('again', 'sk-ant-same')
    const keyLines = (await client.events({ types: ['config_changed'] })).filter(
      ({ detail }) => detail.path === 'accounts.again.key',
    )
    expect(keyLines).toHaveLength(1)
  })

  it('takes one away, and nothing is left pointing at it', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    await client.useAccount('durable', 'work')
    await client.useAccount('durable', 'work', 'app')
    await client.removeAccount('work')
    expect(config().accounts ?? {}).toEqual({})
    expect(config().workers?.accounts?.['durable']).toBeUndefined()
    expect(config().projects.app.accounts?.['durable']).toBeUndefined()
    expect(existsSync(join(home, 'accounts', 'work'))).toBe(false)
    await expect(client.removeAccount('work')).rejects.toThrow(/no account called work/)
  })

  it('removes one once, however many times it is asked while it is removing', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    // A second press while the first signs out and deletes the folder joins
    // it: both answer, and one removal is written down.
    await Promise.all([client.removeAccount('work'), client.removeAccount('work')])
    const removed = (await client.events({ types: ['state_change'] })).filter(
      ({ detail }) => detail.account === 'work' && detail.removed === true,
    )
    expect(removed).toHaveLength(1)
    expect(config().accounts ?? {}).toEqual({})
    // Once it has answered, asking again is asking about an account that has gone.
    await expect(client.removeAccount('work')).rejects.toThrow(/no account called work/)
  })

  it('says which sign-in the orchestrator runs as, and keeps that one until it is moved', async () => {
    await client.addAccount({ name: 'work', harness: 'durable' })
    client.config = ConfigSchema.parse({
      ...config(),
      orchestrator: { harness: 'durable', account: 'work' },
    })
    const all = await client.accounts()
    expect(
      all.filter((one) => one.harness === 'durable').map((one) => [one.name, one.forOrchestrator]),
    ).toEqual([
      [null, false],
      ['work', true],
    ])
    // Its conversation is in that folder, in another process.
    await expect(client.removeAccount('work')).rejects.toThrow(/the orchestrator runs as work/)
    expect(existsSync(join(home, 'accounts', 'work'))).toBe(true)
  })
})

describe('a custom endpoint on the Accounts page', () => {
  it('says the model it runs where nothing names one', async () => {
    const config = ConfigSchema.parse({
      accounts: {
        box: {
          harness: 'durable',
          kind: 'endpoint',
          endpoint: 'https://llm.example.com/v1',
          model: 'qwen3',
        },
      },
    })
    const views = await listAccounts(config, {
      adapterFor: () => new FakeAdapter(),
      env: { PATH: '' },
      machine: { platform: 'linux', managers: [] },
    })
    expect(views.find((one) => one.name === 'box')).toMatchObject({
      endpoint: 'https://llm.example.com/v1',
      model: 'qwen3',
    })
  })
})

describe('a harness that is not installed, on the Accounts page', () => {
  // "Claude Code is not installed" with nothing beside it was what Settings ›
  // Accounts and `tade accounts` said: setup's harness lines had the install
  // line, and the Accounts surfaces did not. Asked on a PATH with nothing on
  // it, against each kind of machine.
  const own = tmp('tade-accounts-install-')
  const env = { PATH: tmp('tade-empty-path-'), HOME: own }
  const config = ConfigSchema.parse({ accounts: { work: { harness: 'durable' } } })
  const views = (machine: InstallersHere) =>
    listAccounts(config, {
      adapterFor: (harness) => {
        const make = HARNESS_ADAPTERS[harness]
        if (!make) throw new Error(`no harness called ${harness}`)
        return make({ runDir: own, socketDir: own, approvals: 'bypass', home: own, env })
      },
      env,
      machine,
    })
  const claude = async (machine: InstallersHere) =>
    (await views(machine)).filter((one) => one.harness === 'durable')

  it('says this machine’s line on a Mac, and on a server', async () => {
    for (const machine of [
      { platform: 'darwin', managers: ['brew', 'npm'] },
      { platform: 'linux', managers: ['apt-get', 'npm'] },
    ]) {
      const [mine] = await claude(machine)
      expect(mine?.status.signedIn).toBe(false)
      expect(mine?.install).toEqual({ command: 'npm install --global @anthropic-ai/claude-code' })
    }
  })

  it('gives its makers’ own installer where this machine has no npm', async () => {
    const [mine] = await claude({ platform: 'linux', managers: ['dnf'] })
    expect(mine?.install).toEqual({ command: 'curl -fsSL https://claude.ai/install.sh | bash' })
  })

  it('says it once, on the harness’s own row, and never where the program is here', async () => {
    const all = await views({ platform: 'darwin', managers: ['brew', 'npm'] })
    // An added account is the same program, already said on its harness's row.
    expect(all.find((one) => one.name === 'work')?.install).toBeNull()
    expect(all.find((one) => one.name === null)?.install).not.toBeNull()
    // And where the program is here, nothing is said at all.
    const bin = tmp('tade-accounts-claude-bin-')
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 })
    const here = await listAccounts(config, {
      adapterFor: (harness) => {
        const make = HARNESS_ADAPTERS[harness]
        if (!make) throw new Error(`no harness called ${harness}`)
        return make({ runDir: own, socketDir: own, approvals: 'bypass', home: own, env })
      },
      env: { ...env, PATH: bin },
      machine: { platform: 'darwin', managers: ['brew', 'npm'] },
    })
    expect(here.find((one) => one.name === null)?.install).toBeNull()
  })
})

describe('a harness made the way the workbench is told', () => {
  it('answers for its own sign-in and for an account added beside it', async () => {
    const repo = mkrepo()
    const home = tmp('tade-accounts-made-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    const asked: string[] = []
    const client = await Workbench.open({
      home,
      harnessHome: tmp('tade-own-home-'),
      harnesses: {
        // The real adapter, asking nobody: an added account's is made the
        // first time it is needed, and must be made this way too.
        durable: (opts) => {
          const adapter = make(opts)
          adapter.account = async () => {
            asked.push(opts.account?.name ?? 'own')
            return {
              signedIn: true,
              who: 'made@example.com',
              plan: null,
              method: null,
              problem: null,
            }
          }
          return adapter
        },
      },
    })
    try {
      await client.addAccount({ name: 'work', harness: 'durable' })
      const rows = (await client.accounts()).filter((one) => one.harness === 'durable')
      expect(rows.map((one) => [one.name, one.status.who])).toEqual([
        [null, 'made@example.com'],
        ['work', 'made@example.com'],
      ])
      expect(asked.sort()).toEqual(['own', 'work'])
    } finally {
      await client.close()
    }
  })
})

/** A line's detail without the stamp the journal puts on every setting's line (`setting-stamps.ts`). */
function unstamped(detail: Record<string, unknown>): Record<string, unknown> {
  const { hlc: _hlc, over: _over, ...said } = detail
  return said
}

describe('whose subscription a plan is, as the workbench keeps it', () => {
  it('rides on each plan once its accounts were asked, and goes when it is signed out', async () => {
    const repo = mkrepo()
    const home = tmp('tade-accounts-whose-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    let signedIn = true
    const client = await Workbench.open({
      home,
      harnessHome: tmp('tade-own-home-'),
      harnesses: {
        durable: (opts) => {
          const adapter = make(opts)
          adapter.account = async () => ({
            signedIn,
            who: 'made@example.com',
            plan: 'max',
            method: 'claude.ai',
            problem: null,
          })
          return adapter
        },
      },
    })
    const mark = () => client.planUsage().find((one) => one.harness === 'durable')?.identity
    try {
      // Nobody has asked who it is: no mark, never a guess.
      expect(mark()).toBeUndefined()
      await client.accounts()
      expect(mark()).toBe(
        identityOf('durable', {
          signedIn: true,
          who: 'made@example.com',
          plan: 'max',
          method: 'claude.ai',
          problem: null,
        }),
      )
      signedIn = false
      await client.accounts()
      expect(mark()).toBeUndefined()
    } finally {
      await client.close()
    }
  })
})

describe('a plan nothing is talking to, as the workbench remembers it', () => {
  it('reads the last reading back after a restart, marked remembered, until a harness says more', async () => {
    const repo = mkrepo()
    const home = tmp('tade-accounts-remembered-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    // What the own sign-in's adapter holds: nothing, until a test says it heard.
    let heard: {
      at: number
      windows: { minutes: number; used: number; resetsAt: number }[]
    } | null = null
    const open = () =>
      Workbench.open({
        home,
        harnessHome: tmp('tade-own-home-'),
        harnesses: {
          durable: (opts) => {
            const adapter = make(opts)
            if (!opts.account) adapter.limits = () => heard
            return adapter
          },
        },
      })
    const now = Date.now()
    const first = await open()
    try {
      // Nothing said yet: nothing remembered, and nothing made up.
      expect(first.planUsage().find((one) => one.harness === 'durable')?.said).toBeNull()
      // A turn's end, as `notePlan` writes it.
      await first.log.append({
        type: 'plan_said',
        task: 'app/a',
        run: 'app/a/agent',
        detail: {
          at: now - 60_000,
          windows: [
            { minutes: 300, used: 0, resetsAt: now - 1_000 },
            { minutes: 10_080, used: 42, resetsAt: now + 86_400_000 },
          ],
          // As an older Tade wrote it: Claude Code's sign-in, which is durable's now (`signsInAs`).
          harness: 'claude-code',
          provider: 'anthropic',
        },
      })
    } finally {
      await first.close()
    }
    const again = await open()
    try {
      const own = () => again.planUsage().find((one) => one.harness === 'durable' && !one.account)
      expect(own()?.said).toEqual({
        at: now - 60_000,
        remembered: true,
        windows: [
          { label: '5h', used: 0, resetsAt: now - 1_000 },
          { label: '7d', used: 42, resetsAt: now + 86_400_000 },
        ],
      })
      // Only the sign-in it was said for.
      expect(
        again
          .planUsage()
          .filter((one) => one.said !== null && (one.account || one.harness !== 'durable')),
      ).toEqual([])
      // A harness that has heard something newer is the answer, and it is not remembered.
      heard = { at: now, windows: [{ minutes: 10_080, used: 43, resetsAt: now + 86_400_000 }] }
      expect(own()?.said).toEqual({
        at: now,
        windows: [{ label: '7d', used: 43, resetsAt: now + 86_400_000 }],
      })
    } finally {
      await again.close()
    }
  })

  it('keeps each reading as it is written, with nobody asked and no restart', async () => {
    const repo = mkrepo()
    const home = tmp('tade-accounts-kept-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const make = HARNESS_ADAPTERS.durable
    if (!make) throw new Error('no durable in the registry')
    let asked = 0
    const client = await Workbench.open({
      home,
      harnessHome: tmp('tade-own-home-'),
      harnesses: {
        durable: (opts) => {
          const adapter = make(opts)
          // Heard nothing itself: a reading another adapter wrote is the one to keep.
          adapter.limits = () => null
          adapter.askLimits = async () => {
            asked++
            return null
          }
          return adapter
        },
      },
    })
    try {
      const own = () => client.planUsage().find((one) => one.harness === 'durable' && !one.account)
      expect(own()?.said).toBeNull()
      const now = Date.now()
      const say = (at: number, used: number) =>
        client.log.append({
          type: 'plan_said',
          task: 'app/a',
          run: 'app/a/agent',
          // A durable agent on its own sign-in.
          detail: {
            at,
            windows: [{ minutes: 300, used, resetsAt: now + 3_600_000 }],
            harness: 'durable',
          },
        })
      await say(now - 1_000, 30)
      await until(() => own()?.said?.windows[0]?.used === 30)
      await say(now, 55)
      await until(() => own()?.said?.windows[0]?.used === 55)
      // An older reading arriving late never goes over a newer one.
      await say(now - 5_000, 10)
      await new Promise((done) => setImmediate(done))
      expect(own()?.said?.windows[0]?.used).toBe(55)
      expect(asked, 'no harness was asked for its plan').toBe(0)
    } finally {
      await client.close()
    }
  })
})

describe('a plan an older Tade heard on a sign-in that is durable’s now', () => {
  it('is on that sign-in after a restart, and what durable hears newer is the answer', async () => {
    const repo = mkrepo()
    const home = tmp('tade-accounts-borrowed-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const durable = HARNESS_ADAPTERS.durable
    if (!durable) throw new Error('no durable in the registry')
    type Heard = { at: number; windows: { minutes: number; used: number; resetsAt: number }[] }
    // What the own sign-in's adapter holds: nothing, until a test says it heard.
    let heard: Heard | null = null
    const now = Date.now()
    const open = () =>
      Workbench.open({
        home,
        harnessHome: tmp('tade-own-home-'),
        harnesses: {
          durable: (opts) => {
            const adapter = durable(opts)
            if (!opts.account) adapter.limits = () => heard
            return adapter
          },
        },
      })
    const first = await open()
    try {
      // A Claude Code agent's answer, as an older Tade wrote it down.
      await first.log.append({
        type: 'plan_said',
        task: 'app/a',
        run: 'app/a/agent',
        detail: {
          at: now - 1_000,
          windows: [{ minutes: 300, used: 9, resetsAt: now + 60_000 }],
          harness: 'claude-code',
          provider: 'anthropic',
        },
      })
    } finally {
      await first.close()
    }
    const client = await open()
    const own = () =>
      client.planUsage().find((one) => one.harness === 'durable' && !one.account)?.said
    try {
      // On the sign-in it was heard on, which is durable's now.
      expect(own()).toMatchObject({ at: now - 1_000, remembered: true })
      // Never a row of its own: the harness that heard it has no sign-ins to list.
      expect(client.planUsage().some((one) => one.harness === 'claude-code')).toBe(false)
      // Durable's own reading, older, is not the answer; a newer one is, at once.
      heard = { at: now - 5_000, windows: [{ minutes: 300, used: 2, resetsAt: now + 60_000 }] }
      expect(own()?.at).toBe(now - 1_000)
      heard = { at: now + 1_000, windows: [{ minutes: 300, used: 20, resetsAt: now + 60_000 }] }
      expect(own()).toEqual({
        at: now + 1_000,
        windows: [{ label: '5h', used: 20, resetsAt: now + 60_000 }],
      })
    } finally {
      await client.close()
    }
  })
})

describe('whose subscription a sign-in is', () => {
  const status = (who: string | null, signedIn = true, method: string | null = 'claude.ai') => ({
    signedIn,
    who,
    plan: 'max',
    method,
    problem: null,
  })

  it('is one mark for one address however it is written, and never the address', () => {
    const mark = identityOf('claude-code', status('Amir@Example.invalid'))
    expect(mark).toMatch(/^[0-9a-f]{16}$/)
    expect(identityOf('claude-code', status(' amir@example.invalid '))).toBe(mark)
    expect(mark).not.toContain('example')
  })

  it('is another mark for another harness, another way in, or another address', () => {
    const mark = identityOf('claude-code', status('amir@example.invalid'))
    expect(identityOf('codex', status('amir@example.invalid'))).not.toBe(mark)
    expect(identityOf('claude-code', status('amir@example.invalid', true, 'api-key'))).not.toBe(
      mark,
    )
    expect(identityOf('claude-code', status('other@example.invalid'))).not.toBe(mark)
  })

  it('is nothing where it is not signed in, or did not say who', () => {
    expect(identityOf('claude-code', status('amir@example.invalid', false))).toBeNull()
    expect(identityOf('claude-code', status(null))).toBeNull()
    expect(identityOf('claude-code', status('  '))).toBeNull()
  })
})
