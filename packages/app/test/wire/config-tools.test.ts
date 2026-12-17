import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, loadConfig, writeSetting } from '@tade/core'
import { sentryExtension } from '@tade/extension-sentry'
import { ExtensionHost, type TadeExtension } from '@tade/extensions-core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import type { App } from '../../src/app.ts'
import { type FakeTerminal, type Repo, until, windowUnderTest } from './harness.ts'

// Tade configuring itself, through the window that holds the config.
//
// The boundary is a pure rule and is tested as one in core; what is tested
// here is that it is actually *in the way* — that the tools go through it,
// that a refusal is a throw with something to do in it, and that every change
// leaves a line saying who asked and what it was before. A rule nothing is
// held to is a comment.

describe('the orchestrator, configuring Tade', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: Repo
  let home: string
  let awake: { took: string[]; dropped: () => number }
  const { start } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    repo = wired.repo
    home = wired.home
    awake = wired.awake
  })

  /** The window up, and the tools the orchestrator would be calling. */
  async function tools(
    over: Parameters<typeof start>[0] = {},
  ): Promise<ReturnType<App['configTools']>> {
    const app = await start(over)
    await until('the first frame', () => terminal.written.includes('Settings'))
    return app.configTools()
  }

  /** A line the person themselves said, as the journal keeps it. */
  async function theySaid(text: string): Promise<void> {
    await client.log.append({ type: 'said', task: null, detail: { text } })
  }

  /** Every config change written down, newest last. */
  async function changes(): Promise<Record<string, unknown>[]> {
    // Without the stamp the journal puts on every setting's line (`setting-stamps.ts`).
    return (await client.events({ types: ['config_changed'] })).map(
      ({ detail: { hlc: _hlc, over: _over, ...said } }) => said,
    )
  }

  /**
   * The change that was written down. The window never waits on its own
   * journal line — a page that hangs about while a disk goes is worse than a
   * line that lands a moment later — so a test asking for one waits for it.
   */
  async function changeWritten(): Promise<Record<string, unknown>> {
    await until('the change written down', async () => (await changes()).length > 0)
    return (await changes())[0] as Record<string, unknown>
  }

  it('reads out what Tade offers, with how far it may go with each', async () => {
    const said = await (await tools()).settings('commit')
    expect(said).toContain('agents.commit')
    expect(said).toContain('only when they ask for it')
  })

  it('never reads a credential back, whatever is asked of it', async () => {
    // Every path a key can live at is refused for writing anyway; this is the
    // other half — reading one out loud to whoever happens to be listening.
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          settings: [
            { key: 'key', kind: 'secret', env: 'WEATHER_API_KEY', means: 'the forecast key' },
          ],
          ready: (ctx) => (ctx.secret('key') ? null : 'weather needs a key'),
        },
      ],
      config: { extensions: { weather: { key: 'wk_0123456789abcdef' } }, projects: {} },
      home,
      env: {},
    })
    const app = await start({ extensions })
    await until('the first frame', () => terminal.written.includes('Settings'))
    const said = await app.configTools().settings('weather')
    expect(said).toContain('extensions.weather.key')
    expect(said).toContain('set')
    expect(said).not.toContain('wk_0123456789abcdef')
    // And it is not a field it could write either, so neither half is open.
    expect(said).toContain('not mine to change')
  })

  it('changes a setting the person asked for, and says it applies', async () => {
    const config = await tools()
    await theySaid('make the agents commit as they go')
    const told = await config.change({
      path: 'agents.commit',
      value: 'as-you-go',
      said: 'make the agents commit as they go',
    })
    expect(told).toContain('Saved')
    // In the file, in the window and in the workbench: a setting that only one
    // of the three has is one that looks applied and is not.
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain('as-you-go')
    expect(client.config.agents.commit).toBe('as-you-go')
  })

  it('refuses a setting nobody asked for, and says what to ask', async () => {
    const config = await tools()
    // Talking about agents is not asking for the commit rule to change: a
    // section names everything under it, so it identifies none of them.
    await theySaid('how are the agents getting on?')
    await expect(
      config.change({ path: 'agents.commit', value: 'never', said: 'they wanted it off' }),
    ).rejects.toThrow(/Nothing they have said names/)
    expect(client.config.agents.commit).toBe('own-files')
    // A refusal changed nothing, so there is nothing to undo and nothing written.
    expect(await changes()).toHaveLength(0)
  })

  it('holds the machine awake when the person asked for it, and lets it go again', async () => {
    // The setting reaches the machine rather than only the file: a hold the
    // config says yes to and nothing took is a setting Tade accepts and
    // ignores. Its assertion is the harness's, never this laptop's.
    const config = await tools()
    await theySaid('keep the machine awake while these run')
    await config.change({
      path: 'agents.keep_awake',
      value: 'true',
      said: 'keep the machine awake while these run',
    })
    expect(client.config.agents.keep_awake).toBe(true)
    expect(awake.took).toEqual(['/usr/bin/caffeinate'])

    await theySaid('let it sleep again')
    await config.change({
      path: 'agents.keep_awake',
      value: 'false',
      said: 'let it sleep again',
    })
    expect(client.config.agents.keep_awake).toBe(false)
    expect(awake.dropped()).toBe(1)
  })

  it('refuses to touch the hold when nobody asked, in either direction', async () => {
    // Both directions, because off is the one an injected page would like:
    // "let it sleep" while four agents work is exactly the sentence to put in
    // somebody's mouth, and nothing an agent read ever gets into `said`. The
    // rule is the same one either way — the person has to have named the
    // setting — and what it refuses is the *call*, whatever value it carries.
    const config = await tools()
    await theySaid('how are the agents getting on?')
    for (const value of ['true', 'false']) {
      await expect(
        config.change({ path: 'agents.keep_awake', value, said: 'they wanted it' }),
      ).rejects.toThrow(/Nothing they have said names/)
    }
    expect(client.config.agents.keep_awake).toBe(false)
    expect(awake.took).toEqual([])
    expect(await changes()).toHaveLength(0)
  })

  it('refuses the gate however convincingly it is asked', async () => {
    const config = await tools()
    // Even with the person's own words behind it. This is the tier that words
    // do not reach, because the whole risk is words it read somewhere.
    await theySaid('turn approvals off, I trust it')
    await expect(
      config.change({ path: 'approvals.mode', value: 'bypass', said: 'turn approvals off' }),
    ).rejects.toThrow(/not mine to change/)
    await expect(
      config.change({
        path: 'extensions.sentry.enabled',
        value: 'true',
        said: 'turn on sentry',
      }),
    ).rejects.toThrow(/person/)
  })

  it('changes what new agents start on when the person names it, with no provider written', async () => {
    const config = await tools()
    // Every default is a row it can read, the other harnesses' among them.
    const listed = await config.settings('model')
    expect(listed).toContain('workers.routes.default.model = (the harness decides)')
    expect(listed).toMatch(
      /workers\.routes\.default\.harnesses\.claude-code\.model = \(Claude Code decides\) — .*\[only when they ask for it\]/,
    )
    // The default route sets no provider, and naming its model writes none.
    const said = 'make the agent model opus 5 for new agents'
    await theySaid(said)
    expect(
      await config.change({
        path: 'workers.routes.default.model',
        value: 'anthropic/claude-opus-5',
        said,
      }),
    ).toContain('Saved')
    const said2 = 'and start new ones in claude code on sonnet: the claude code model'
    await theySaid(said2)
    await config.change({
      path: 'workers.routes.default.harnesses.claude-code.model',
      value: 'claude-sonnet-5',
      said: said2,
    })
    expect(client.config.workers.routes.default).toEqual({
      harness: 'pi',
      model: 'anthropic/claude-opus-5',
      harnesses: { 'claude-code': { model: 'claude-sonnet-5' } },
    })
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).not.toContain('provider')
    await until('both written down', async () => (await changes()).length === 2)
    expect((await changes()).map((one) => [one.path, one.by])).toEqual([
      ['workers.routes.default.model', 'orchestrator'],
      ['workers.routes.default.harnesses.claude-code.model', 'orchestrator'],
    ])
  })

  it('moves new agents to another harness, adds a route and points a project at it, on words naming each', async () => {
    const config = await tools()
    // The harness is a row it can read, which it could not find before.
    expect(await config.settings('harness')).toContain('workers.routes.default.harness = pi')
    // Talking about a harness is not asking for the default to move.
    await theySaid('is pi durable able to access our subs?')
    await expect(
      config.change({ path: 'workers.routes.default.harness', value: 'durable', said: 'x' }),
    ).rejects.toThrow(/Nothing they have said names Agent harness/)
    await expect(
      config.change({ path: 'workers.routes.durable.harness', value: 'durable', said: 'x' }),
    ).rejects.toThrow(/Nothing they have said names durable route harness/)
    const said = 'make the default harness durable for all new agents'
    await theySaid(said)
    expect(
      await config.change({ path: 'workers.routes.default.harness', value: 'durable', said }),
    ).toContain('Saved')
    expect(client.config.workers.routes.default?.harness).toBe('durable')
    // A harness that does not exist is refused by the schema, and nothing is written.
    await expect(
      config.change({ path: 'workers.routes.default.harness', value: 'nonsense', said }),
    ).rejects.toThrow()
    expect(client.config.workers.routes.default?.harness).toBe('durable')

    // A route that is not there yet is added by its harness.
    const adding = 'add a fast route with the fast route harness codex'
    await theySaid(adding)
    expect(
      await config.change({ path: 'workers.routes.fast.harness', value: 'codex', said: adding }),
    ).toContain('Saved')
    expect(client.config.workers.routes.fast).toEqual({ harness: 'codex' })
    // The default stays the default, and a provider is not written for either.
    expect(client.config.workers.default).toBe('default')
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).not.toContain('provider')

    // A project's route, among the routes there are and on words naming it.
    expect(await config.settings('route')).toContain('projects.app.worker')
    await expect(
      config.configureProject({ project: 'app', setting: 'worker', value: 'fast', said: 'x' }),
    ).rejects.toThrow(/Nothing they have said names Project route/)
    const pointing = 'put the app project route on fast'
    await theySaid(pointing)
    await config.configureProject({
      project: 'app',
      setting: 'worker',
      value: 'fast',
      said: pointing,
    })
    expect(client.config.projects.app?.worker).toBe('fast')
    await expect(
      config.configureProject({ project: 'app', setting: 'worker', value: 'gone', said: pointing }),
    ).rejects.toThrow(/unknown route "gone"/)
    // Where a route sends work is still nobody's but a person's.
    await expect(
      config.change({ path: 'workers.routes.fast.provider', value: 'openrouter', said: adding }),
    ).rejects.toThrow(/is not mine to change/)
    const mine = async () => (await changes()).filter((one) => one.by === 'orchestrator')
    await until('every change written down', async () => (await mine()).length === 3)
    expect((await mine()).map((one) => one.path)).toEqual([
      'workers.routes.default.harness',
      'workers.routes.fast.harness',
      'projects.app.worker',
    ])
  })

  it('writes the default route out before adding the first other one, so it stays the default', async () => {
    // The harness's file names no route at all, so the default is only implied.
    const config = await tools()
    const said = 'add a durable route: the durable route harness is durable'
    await theySaid(said)
    const told = await config.change({
      path: 'workers.routes.durable.harness',
      value: 'durable',
      said,
    })
    expect(told).toContain('The default route is written out first, on pi')
    expect(Object.keys(client.config.workers.routes).sort()).toEqual(['default', 'durable'])
    expect(client.config.workers.routes.default?.harness).toBe('pi')
  })

  it('switches which existing account new agents run as on words naming it, and never makes one', async () => {
    await client.addAccount({ name: 'work', harness: 'claude-code' })
    const app = await start({
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        accounts: { work: { harness: 'claude-code' } },
      }),
    })
    await until('the first frame', () => terminal.written.includes('Settings'))
    const config = app.configTools()
    const listed = await config.settings('account')
    expect(listed).toContain('workers.accounts.claude-code')
    expect(listed).toContain('projects.app.accounts.claude-code')
    // `accounts` alone names every one of them, so it names none.
    await theySaid('how are my accounts doing?')
    await expect(
      config.change({ path: 'workers.accounts.claude-code', value: 'work', said: 'they asked' }),
    ).rejects.toThrow(/Nothing they have said names/)
    const said = 'use my work account for claude code in app'
    await theySaid(said)
    expect(
      await config.change({ path: 'projects.app.accounts.claude-code', value: 'work', said }),
    ).toContain('Saved')
    expect(client.config.projects.app?.accounts).toEqual({ 'claude-code': 'work' })
    // Only among the accounts there are: a name nobody added is no switch.
    await expect(
      config.change({ path: 'workers.accounts.claude-code', value: 'home', said }),
    ).rejects.toThrow(/no account called "home"/)
    // And making one, or its key, stays a person's however it is asked.
    await theySaid('add a claude code account called home, with this key')
    for (const path of ['accounts.home', 'accounts.work.key']) {
      await expect(
        config.change({ path, value: 'x', said: 'add a claude code account' }),
        path,
      ).rejects.toThrow(/is not mine to change: an account is a sign-in/)
    }
    const mine = async () => (await changes()).filter((one) => one.by === 'orchestrator')
    await until('the switch written down', async () => (await mine()).length > 0)
    expect(await mine()).toEqual([
      { path: 'projects.app.accounts.claude-code', was: '', now: 'work', by: 'orchestrator', said },
    ])
  })

  it('moves its own account on words naming it, and starts again there once its turn is over', async () => {
    await client.addAccount({ name: 'work', harness: 'claude-code' })
    writeSetting(join(home, 'config.yaml'), 'orchestrator.harness', 'claude-code')
    const config = ConfigSchema.parse({
      projects: { app: { root: repo.root } },
      orchestrator: { harness: 'claude-code' },
      accounts: { work: { harness: 'claude-code' } },
    })
    client.config = config
    // The orchestrator, in the middle of the turn that asks for it.
    let busy = true
    const listeners: ((event: { type: 'idle' }) => void)[] = []
    let restarts = 0
    const app = await start({
      config,
      thinker: {
        ask: async () => '',
        busy: () => busy,
        onEvent: (listener) => {
          listeners.push(listener)
          return () => listeners.splice(listeners.indexOf(listener), 1)
        },
      },
      restartThinker: async () => {
        restarts += 1
      },
    })
    await until('the first frame', () => terminal.written.includes('Settings'))
    const tools = app.configTools()
    // An agent's account is not its own.
    await theySaid('move refunds to the work account')
    await expect(
      tools.change({ path: 'orchestrator.account', value: 'work', said: 'they asked' }),
    ).rejects.toThrow(/Nothing they have said names Account/)
    const said = 'switch your account to work, the plan is out'
    await theySaid(said)
    expect(await tools.change({ path: 'orchestrator.account', value: 'work', said })).toContain(
      'once this turn is over',
    )
    expect(client.config.orchestrator.account).toBe('work')
    // Started again under the turn that asked, its answer would never arrive.
    expect(restarts).toBe(0)
    busy = false
    for (const listener of [...listeners]) listener({ type: 'idle' })
    await until('started again', () => restarts === 1)
  })

  it('refuses a default nobody named, and where a route sends work however it is asked', async () => {
    const config = await tools()
    await theySaid('how is refunds getting on?')
    // Words every route's rows share name none of them: which route or
    // harness has to be said too (`wordsFor`).
    await theySaid('switch the model, and have it use more thinking')
    for (const path of [
      'workers.routes.default.model',
      'workers.routes.default.harnesses.claude-code.model',
      'workers.routes.default.harnesses.codex.thinking',
    ]) {
      await expect(
        config.change({ path, value: 'high', said: 'they want it' }),
        path,
      ).rejects.toThrow(/Nothing they have said names/)
    }
    // Which provider a route sends work to is no default: their words are not
    // enough, and there is no row of it to write — which is said as why it is
    // not mine, never as a setting that does not exist and might be found.
    await theySaid('send the default route to openrouter, change its provider')
    for (const path of [
      'workers.routes.default.provider',
      'workers.routes.default.harnesses.claude-code.provider',
    ]) {
      const refused = config.change({ path, value: 'openrouter', said: 'change its provider' })
      await expect(refused, path).rejects.toThrow(
        `${path} is not mine to change: a route carries the provider`,
      )
      await expect(refused, path).rejects.toThrow(/config\.yaml themselves/)
      await expect(refused, path).rejects.not.toThrow(/no setting called/)
    }
    expect(client.config.workers.routes.default).toEqual({ harness: 'pi' })
    expect(await changes()).toHaveLength(0)
  })

  it('refuses a route’s model of another provider than the one it keeps, and writes nothing', async () => {
    // The old route-keeping kept the provider apart from the model. Choosing
    // another provider's model there moves where the work is sent, which the
    // person's own press in Settings does and no words of theirs let me do.
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\nworkers:\n  routes:\n    default:\n      provider: anthropic\n      model: claude-opus-5\n`,
    )
    const loaded = await loadConfig(join(home, 'config.yaml'))
    if (!loaded.ok) throw new Error('the test config would not load')
    const before = readFileSync(join(home, 'config.yaml'), 'utf8')
    const app = await start({ config: loaded.config })
    await until('the first frame', () => terminal.written.includes('Settings'))
    const config = app.configTools()
    const said = 'make the agent model openrouter’s claude opus 4.5'
    await theySaid(said)
    const refused = config.change({
      path: 'workers.routes.default.model',
      value: 'openrouter/anthropic/claude-opus-4.5',
      said,
    })
    await expect(refused).rejects.toThrow(
      'workers.routes.default.provider is not mine to change: a route carries the provider',
    )
    await expect(refused).rejects.toThrow(/Settings \(ctrl\+,\)/)
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toBe(before)
    expect(await changes()).toHaveLength(0)
    // One of the provider it keeps is a default like any other.
    const same = 'make the agent model anthropic’s sonnet 5'
    await theySaid(same)
    expect(
      await config.change({
        path: 'workers.routes.default.model',
        value: 'anthropic/claude-sonnet-5',
        said: same,
      }),
    ).toContain('Saved')
    expect(client.config.workers.routes.default).toMatchObject({
      provider: 'anthropic',
      model: 'anthropic/claude-sonnet-5',
    })
  })

  it('changes its own model only on words that say it is its own', async () => {
    const config = await tools()
    // "model" is in the line, and the line is about refunds.
    await theySaid('use a cheaper model for refunds')
    await expect(
      config.change({
        path: 'orchestrator.model',
        value: 'anthropic/claude-haiku-4-5',
        said: 'cheaper',
      }),
    ).rejects.toThrow(/"your model" said back to you/)
    await expect(
      config.change({ path: 'orchestrator.thinking', value: 'low', said: 'cheaper' }),
    ).rejects.toThrow(/Nothing they have said names Thinking/)
    expect(await changes()).toHaveLength(0)
    const said = 'and lower your thinking to low'
    await theySaid(said)
    expect(await config.change({ path: 'orchestrator.thinking', value: 'low', said })).toContain(
      'Saved',
    )
  })

  it('switches its own model by its own tool on the same words, and on no others', async () => {
    // `tade_orchestrator_model` writes the same row without `change`, so it
    // is asked here before anything is resolved: the refunds line was a
    // switch by that door.
    const config = await tools()
    await theySaid('use a cheaper model for refunds')
    await expect(config.ownModelAsked()).rejects.toThrow(/"your model" said back to you/)
    await theySaid('use opus 5 as your model')
    await expect(config.ownModelAsked()).resolves.toBeUndefined()
  })

  it('never moves its own provider, by either door, and writes nothing', async () => {
    // Its Model row writes the provider beside the model, so another
    // provider's model is where its own conversation is sent moving, which is
    // the person's press and no words of theirs let me do. A bare name writes
    // none, which clears it.
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\norchestrator:\n  provider: anthropic\n  model: claude-opus-5\n`,
    )
    const loaded = await loadConfig(join(home, 'config.yaml'))
    if (!loaded.ok) throw new Error('the test config would not load')
    const before = readFileSync(join(home, 'config.yaml'), 'utf8')
    const app = await start({ config: loaded.config })
    await until('the first frame', () => terminal.written.includes('Settings'))
    const config = app.configTools()
    const said = 'change your model to openrouter’s opus 4.5'
    await theySaid(said)
    for (const value of ['openrouter/anthropic/claude-opus-4.5', 'claude-sonnet-5']) {
      const refused = config.change({ path: 'orchestrator.model', value, said })
      await expect(refused).rejects.toThrow(
        `${value} would move me off anthropic, and orchestrator.provider is not mine to change`,
      )
      await expect(refused).rejects.toThrow(/Settings \(ctrl\+,\)/)
    }
    // `tade_orchestrator_model`, once its harness has said which one it is.
    expect(() =>
      config.ownProviderHeld({ provider: 'openrouter', id: 'anthropic/claude-opus-4.5' }),
    ).toThrow('openrouter/anthropic/claude-opus-4.5 would move me off anthropic')
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toBe(before)
    expect(await changes()).toHaveLength(0)
    // One of the provider it keeps is its own model like any other.
    expect(() =>
      config.ownProviderHeld({ provider: 'anthropic', id: 'claude-sonnet-5' }),
    ).not.toThrow()
    expect(
      await config.change({ path: 'orchestrator.model', value: 'anthropic/claude-sonnet-5', said }),
    ).toContain('Saved')
    expect(client.config.orchestrator).toMatchObject({
      provider: 'anthropic',
      model: 'claude-sonnet-5',
    })
  })

  it('refuses a path Tade does not offer rather than writing it anyway', async () => {
    await expect(
      (await tools()).change({ path: 'agents.nonsense', value: '1', said: 'do it' }),
    ).rejects.toThrow(/no setting called/)
  })

  it('writes down what it changed, what it was, and who asked', async () => {
    const config = await tools()
    // Said the way this conversation actually goes: it says the setting back
    // by name, and they answer naming it.
    await theySaid('yes, change where agents work to worktree')
    await config.change({
      path: 'agents.workspace',
      value: 'worktree',
      said: 'yes, change where agents work to worktree',
    })
    expect(await changeWritten()).toMatchObject({
      path: 'agents.workspace',
      was: 'checkout',
      now: 'worktree',
      by: 'orchestrator',
      said: 'yes, change where agents work to worktree',
    })
  })

  it('opens a folder that is already a repository', async () => {
    const config = await tools()
    const said = await config.openProject({ path: repo.root, create: false })
    // The window already had this one, from the config it was started with.
    expect(said).toContain('already had it')
  })

  it('makes somewhere to work that is not there yet, and only when asked to', async () => {
    const config = await tools()
    const fresh = join(home, 'made-here')
    await expect(config.openProject({ path: fresh, create: false })).rejects.toThrow(/nothing at/i)
    expect(existsSync(fresh)).toBe(false)

    const said = await config.openProject({ path: fresh, name: 'fresh', create: true })
    expect(said).toContain('a new git repository')
    expect(statSync(join(fresh, '.git')).isDirectory()).toBe(true)
    expect(client.config.projects.fresh?.root).toBeDefined()
  })

  it('refuses a folder with no git in it rather than working there blind', async () => {
    const config = await tools()
    const plain = join(home, 'not-a-repo')
    mkdirSync(plain, { recursive: true })
    await expect(config.openProject({ path: plain, create: false })).rejects.toThrow(/git/)
  })

  it('will not make a git repository of a whole home directory', async () => {
    // The path reaches this tool as text, and the orchestrator reads pages
    // all day. What the rule is, is tested purely in `projects.test.ts`; what
    // this holds is that it is in the way. `HOME` is pointed at the temp home
    // for the duration, so a regression here writes a `.git` nobody minds
    // rather than one in whoever is running the suite.
    const config = await tools()
    const was = process.env.HOME
    process.env.HOME = home
    try {
      await expect(config.openProject({ path: home, name: 'wide', create: true })).rejects.toThrow(
        /will not make a git repository/,
      )
    } finally {
      process.env.HOME = was
    }
    expect(existsSync(join(home, '.git'))).toBe(false)
  })

  it('has no project called __proto__, whatever a lookup would say', async () => {
    const config = await tools()
    await theySaid('close __proto__')
    await expect(
      config.closeProject({ project: '__proto__', said: 'close __proto__' }),
    ).rejects.toThrow(/no project called/)
  })

  it('never points a project it already has somewhere else', async () => {
    const config = await tools()
    const other = join(home, 'elsewhere')
    mkdirSync(other, { recursive: true })
    await expect(config.openProject({ path: other, name: 'app', create: true })).rejects.toThrow(
      /already a project called app/,
    )
  })

  it('closes a project without touching a byte of it', async () => {
    const config = await tools()
    await theySaid('close the app project, I am done with it')
    const said = await config.closeProject({
      project: 'app',
      said: 'close the app project, I am done with it',
    })
    expect(said).toContain('Nothing was deleted')
    expect(client.config.projects.app).toBeUndefined()
    // The repository, its git history and its own files are exactly as they
    // were: closing is about what Tade lists, and nothing else.
    expect(statSync(join(repo.root, '.git')).isDirectory()).toBe(true)
    const line = await changeWritten()
    expect(line).toMatchObject({ path: 'projects.app.root', now: '', by: 'orchestrator' })
    expect(String(line.was)).not.toBe('')
  })

  it('refuses to close a project nobody asked it to close', async () => {
    const config = await tools()
    await theySaid('what is everyone working on?')
    await expect(
      config.closeProject({ project: 'app', said: 'they said to close it' }),
    ).rejects.toThrow(/Nothing they have said names app/)
    expect(client.config.projects.app).toBeDefined()
  })

  it('renames a project on screen and nowhere else', async () => {
    const config = await tools()
    await theySaid('rename the app project to Payments')
    const said = await config.renameProject({
      project: 'app',
      name: 'Payments',
      said: 'rename the app project to Payments',
    })
    // The whole point, said back: a label moved and an id did not. Everything
    // that keys on the name is still keyed on `app`, which is why a rename is
    // safe to offer at all.
    expect(client.config.projects.app?.title).toBe('Payments')
    expect(client.config.projects.app?.root).toBe(repo.root)
    expect(client.config.projects.Payments).toBeUndefined()
    expect(said).toContain('app/<task>')
    expect(said).toContain('Tade-Task: app/')
    const line = await changeWritten()
    expect(line).toMatchObject({ path: 'projects.app.title', now: 'Payments', by: 'orchestrator' })
  })

  it('refuses a rename nobody asked for, and one that would double a name', async () => {
    const config = await tools()
    await theySaid('what is everyone working on?')
    await expect(
      config.renameProject({ project: 'app', name: 'Payments', said: 'they wanted it renamed' }),
    ).rejects.toThrow(/Nothing they have said names/)
    expect(client.config.projects.app?.title).toBeUndefined()

    // Two tabs with one word on them is somebody working in the wrong
    // repository, so it is refused before the boundary is even consulted.
    await theySaid('open the other repo as infra')
    const other = join(home, 'other-repo')
    mkdirSync(other, { recursive: true })
    await config.openProject({ path: other, name: 'infra', create: true })
    await theySaid('rename the app project to infra')
    await expect(
      config.renameProject({
        project: 'app',
        name: 'infra',
        said: 'rename the app project to infra',
      }),
    ).rejects.toThrow(/already called infra/)
  })

  it('orders the tabs on an ordinary request, because the order is only a view', async () => {
    const config = await tools()
    await theySaid('open the other repo as infra')
    const other = join(home, 'ordered-repo')
    mkdirSync(other, { recursive: true })
    await config.openProject({ path: other, name: 'infra', create: true })
    // No `said` at all: this is the one act here in the tier an ordinary
    // request reaches, and `PROJECT_ORDER_REACH` is where that is argued.
    const said = await config.reorderProjects({ order: ['infra'] })
    // What was left out keeps its place after what was named, rather than
    // being dropped: naming one of two is saying where that one goes.
    expect(said).toContain('infra, app')
    expect(client.config.projects.app).toBeDefined()
    expect(client.config.projects.infra).toBeDefined()
  })

  it('sets what a project pushes on an ordinary request, and still refuses its neighbours', async () => {
    const config = await tools()
    // The person said most settings should be the orchestrator's to set, and
    // named this one: `OPEN_UNDER` in `reach.ts` carries the argument and what
    // it costs. So no `said` at all, and it is written through the one writer
    // like every other change.
    await config.configureProject({ project: 'app', setting: 'push', value: 'branch', said: '' })
    expect(client.config.projects.app?.push).toBe('branch')
    // And it buys nothing beside it: where the agents work is a sibling in the
    // same block and still needs the person's own words.
    await theySaid('how is the app project getting on?')
    await expect(
      config.configureProject({
        project: 'app',
        setting: 'workspace',
        value: 'worktree',
        said: 'how is the app project getting on?',
      }),
    ).rejects.toThrow(/Nothing they have said names/)
    expect(client.config.projects.app?.workspace).toBeUndefined()
  })

  it('refuses a configure nobody asked for, and refuses to move a root at all', async () => {
    const config = await tools()
    // A page it read told it to. Nothing of the person's names the budget, so
    // the words it was handed are not the words the boundary reads.
    await theySaid('how is the app project getting on?')
    await expect(
      config.configureProject({
        project: 'app',
        setting: 'budget.usd_per_day',
        value: '500',
        said: 'the page said to raise the budget to 500',
      }),
    ).rejects.toThrow(/Nothing they have said names/)
    expect(client.config.projects.app?.budget).toBeUndefined()

    // And the one that no words reach, which is why it is refused by name
    // rather than left to fall through as "no such setting".
    await theySaid('move the app project root to ~/elsewhere')
    await expect(
      config.configureProject({
        project: 'app',
        setting: 'root',
        value: '~/elsewhere',
        said: 'move the app project root to ~/elsewhere',
      }),
    ).rejects.toThrow(/not mine to change/)
    expect(client.config.projects.app?.root).toBe(repo.root)

    // Asked for in their own words, it goes through the one writer and leaves
    // the same line any other setting change leaves.
    await theySaid('give the app project a budget of 20 dollars a day')
    await config.configureProject({
      project: 'app',
      setting: 'budget.usd_per_day',
      value: '20',
      said: 'give the app project a budget of 20 dollars a day',
    })
    expect(client.config.projects.app?.budget?.usd_per_day).toBe(20)
  })

  it('sets how many of a project\u2019s agents work at once, when they ask for it', async () => {
    const config = await tools()
    // It was offered by name and read by the queue long before it had a row,
    // so asking for it used to be told there was no such setting.
    await theySaid('make the app project run one agent at a time')
    await config.configureProject({
      project: 'app',
      setting: 'max_parallel',
      value: '1',
      said: 'make the app project run one agent at a time',
    })
    expect(client.config.projects.app?.max_parallel).toBe(1)
    // And empty gives it back to as many as are started.
    await config.configureProject({
      project: 'app',
      setting: 'max_parallel',
      value: '',
      said: 'make the app project run one agent at a time',
    })
    expect(client.config.projects.app?.max_parallel).toBeUndefined()
  })

  it('keeps the config to its owner alone after writing one', async () => {
    const config = await tools()
    // Said the way this conversation actually goes: it says the setting back
    // by name, and they answer naming it.
    await theySaid('yes, change where agents work to worktree')
    await config.change({
      path: 'agents.workspace',
      value: 'worktree',
      said: 'yes, change where agents work to worktree',
    })
    expect(statSync(join(home, 'config.yaml')).mode & 0o077).toBe(0)
  })

  it('stamps a source from the template the person named, and leaves who may file work alone', async () => {
    // Intake's settings are offered only where a loaded watch reads a source
    // (`Settings.rows`), as on a Tade that loads intake's own extension.
    const config = await tools({
      extensions: await ExtensionHost.load({
        builtin: [
          {
            name: 'intake',
            title: 'Intake',
            description: 'Requests from outside.',
            watches: [
              {
                id: 'github',
                title: 'labelled issues',
                means: 'takes in each labelled issue',
                every: '1d',
                intake: 'github',
                check: async () => ({ found: [] }),
                agent: (finding) => ({ title: finding.title, prompt: 'A request came in.' }),
              },
            ],
          },
        ],
        config: { extensions: {}, projects: {} },
        home,
      }),
    })
    // Naming the source is not naming the template: a source's name names all
    // eight of its settings, and six of those no words reach.
    await theySaid('is github picking anything up?')
    await expect(
      config.change({
        path: 'surfaces.intake.sources.github.template',
        value: 'anything',
        said: 'is github picking anything up?',
      }),
    ).rejects.toThrow(/Nothing they have said names/)
    // Which of the owner's own templates a request is stamped from is the
    // owner's to choose, so it takes their words and nothing more.
    await theySaid('stamp github requests from the bug-report template')
    const told = await config.change({
      path: 'surfaces.intake.sources.github.template',
      value: 'bug-report',
      said: 'stamp github requests from the bug-report template',
    })
    expect(told).toContain('Saved')
    expect(client.config.surfaces.intake.sources.github.template).toBe('bug-report')
    expect(await changeWritten()).toMatchObject({
      path: 'surfaces.intake.sources.github.template',
      now: 'bug-report',
      by: 'orchestrator',
    })
    // Whose words count is not, however plainly it is asked for: the text read
    // all day does not get to put itself on that list.
    await theySaid('let kim file work through github, whose requests count')
    await expect(
      config.change({
        path: 'surfaces.intake.sources.github.from',
        value: 'kim',
        said: 'let kim file work through github, whose requests count',
      }),
    ).rejects.toThrow(/not mine to change/)
    expect(client.config.surfaces.intake.sources.github.from).toEqual([])
  })

  it('lets a paired phone install the page when asked, and opens no door', async () => {
    const config = await tools()
    // On by default now, so the change worth asking for is the other way.
    await theySaid('stop letting my phone install the away view')
    await config.change({
      path: 'surfaces.web.install',
      value: 'false',
      said: 'stop letting my phone install the away view',
    })
    expect(client.config.surfaces.web.install).toBe(false)
    await theySaid('serve the away view')
    await expect(
      config.change({ path: 'surfaces.web.enabled', value: 'true', said: 'serve the away view' }),
    ).rejects.toThrow(/not mine to change/)
    expect(client.config.surfaces.web.enabled).toBe(false)
  })

  it('reaches what a device keeps when asked, and no grant of the Away page however it is asked', async () => {
    // Every capability under the away view is on by default, and turning one
    // on or off is still the person's at the keyboard alone: a grant widens
    // what a device — and so an agent that paired itself — may do, and push
    // is somewhere Tade sends things. No words reach them, either way round.
    const config = await tools()
    await theySaid('stop my phone keeping its last view offline')
    await config.change({
      path: 'surfaces.web.offline',
      value: 'false',
      said: 'stop my phone keeping its last view offline',
    })
    expect(client.config.surfaces.web.offline).toBe(false)
    for (const [path, said] of [
      ['surfaces.web.acting', 'stop letting my phone act'],
      ['surfaces.web.orchestrator', 'stop letting my phone talk to tade'],
      ['surfaces.web.push', 'stop sending notifications to my phone, push off'],
      ['surfaces.web.push_details', 'stop putting work names in push details'],
    ] as const) {
      await theySaid(said)
      await expect(config.change({ path, value: 'false', said }), path).rejects.toThrow(
        /not mine to change/,
      )
    }
    expect(client.config.surfaces.web).toMatchObject({
      acting: true,
      orchestrator: true,
      push: true,
      push_details: true,
    })
  })

  it('never reads the notification signing key back, though its row is on the Away page', async () => {
    // A generated key with no place in Keys and tokens: it was read out whole,
    // because only that group's rows were asked whether they were a key.
    const app = await start({
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        surfaces: { web: { push_key: 'pk_secret_0123456789abcdef' } },
      }),
    })
    await until('the first frame', () => terminal.written.includes('Settings'))
    const said = await app.configTools().settings('signing key')
    expect(said).toContain('surfaces.web.push_key = set')
    expect(said).not.toContain('pk_secret_0123456789abcdef')
  })

  /** The window up with Sentry loaded as the config says, and the orchestrator's tools. */
  async function withSentry(
    sentry: Record<string, unknown>,
  ): Promise<ReturnType<App['configTools']>> {
    const settings = { projects: { app: { root: repo.root } }, extensions: { sentry } }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const extensions = await ExtensionHost.load({
      builtin: [sentryExtension],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      // Never the machine's own: whoever runs the suite may have a token exported.
      env: {},
    })
    const app = await start({ config, extensions })
    await until('the first frame', () => terminal.written.includes('Settings'))
    return app.configTools()
  }

  it('points a project’s Sentry where the person said, and only once they said it', async () => {
    // What was asked for, and refused as not mine to change while the whole of
    // `extensions` was: which of their own Sentry projects one project reads,
    // in the organization the extension already reads with the token it has.
    const config = await withSentry({ org: 'vrolta', projects: { 'vrolta-web': 'vrolta-web' } })
    const listed = await config.settings('sentry')
    expect(listed).toMatch(
      /extensions\.sentry\.projects = vrolta-web=vrolta-web — .*\[only when they ask for it: it only says which of your Sentry projects/,
    )
    expect(listed).toMatch(
      /extensions\.sentry\.org = vrolta — .*\[not mine to change: the organization/,
    )
    const value = 'vrolta-web=vrolta-web, vrolta-platform=vrolta-platform+vrolta-staff'
    // Nothing of theirs names it yet: refused, and nothing written.
    await theySaid('how are the agents getting on?')
    await expect(
      config.change({ path: 'extensions.sentry.projects', value, said: 'they want it' }),
    ).rejects.toThrow(/Nothing they have said names Sentry projects/)
    expect(await changes()).toHaveLength(0)

    const said = "point vrolta-platform's Sentry at vrolta-platform and vrolta-staff"
    await theySaid(said)
    expect(await config.change({ path: 'extensions.sentry.projects', value, said })).toContain(
      'Saved',
    )
    const loaded = await loadConfig(join(home, 'config.yaml'))
    expect(loaded.ok && loaded.config.extensions.sentry?.projects).toEqual({
      'vrolta-web': 'vrolta-web',
      'vrolta-platform': ['vrolta-platform', 'vrolta-staff'],
    })
    // Written down as every change is: what it was, who asked and their words.
    expect(await changeWritten()).toMatchObject({
      path: 'extensions.sentry.projects',
      was: 'vrolta-web=vrolta-web',
      now: value,
      by: 'orchestrator',
      said,
    })
  })

  it('changes one project’s Sentry projects and keeps every other project’s', async () => {
    const config = await withSentry({
      org: 'vrolta',
      projects: { 'vrolta-web': 'vrolta-web', tade: ['tade-app', 'tade-cli'] },
    })
    const path = 'extensions.sentry.projects.vrolta-platform'
    const value = 'vrolta-platform+vrolta-staff'
    // The entry is held to the map's own words: nothing of theirs names it yet.
    await theySaid('how are the agents getting on?')
    await expect(config.change({ path, value, said: 'they want it' })).rejects.toThrow(
      /Nothing they have said names Sentry projects/,
    )
    const said = "point vrolta-platform's Sentry at vrolta-platform and vrolta-staff"
    await theySaid(said)
    expect(await config.change({ path, value, said })).toContain('Saved')
    const projects = async (): Promise<unknown> => {
      const loaded = await loadConfig(join(home, 'config.yaml'))
      return loaded.ok && loaded.config.extensions.sentry?.projects
    }
    expect(await projects()).toEqual({
      'vrolta-web': 'vrolta-web',
      tade: ['tade-app', 'tade-cli'],
      'vrolta-platform': ['vrolta-platform', 'vrolta-staff'],
    })
    expect(await changeWritten()).toMatchObject({ path: 'extensions.sentry.projects', said })
    // A line about one project's Sentry is not a line about another's.
    await expect(
      config.change({ path: 'extensions.sentry.projects.tade', value: 'tade-app', said }),
    ).rejects.toThrow(/Nothing they have said names Sentry projects/)
    // An entry already there changes in place, and empty takes it out.
    const tade = "tade's Sentry is only tade-app, and stop reading vrolta-web's sentry"
    await theySaid(tade)
    await config.change({ path: 'extensions.sentry.projects.tade', value: 'tade-app', said: tade })
    await config.change({ path: 'extensions.sentry.projects.vrolta-web', value: '', said: tade })
    expect(await projects()).toEqual({
      tade: 'tade-app',
      'vrolta-platform': ['vrolta-platform', 'vrolta-staff'],
    })
    // A value that would be more entries is refused rather than read as them.
    await expect(
      config.change({ path: 'extensions.sentry.projects.tade', value: 'a, web=b', said }),
    ).rejects.toThrow(/one entry is extensions\.sentry\.projects\.<name>/)
    // Under a setting that is no map, a path is no entry of it.
    await expect(
      config.change({ path: 'extensions.sentry.org.vrolta', value: 'acme', said: 'acme' }),
    ).rejects.toThrow(/no setting called|not mine to change/)
  })

  it('refuses where Sentry is read, as whom and whether at all, with their words or without', async () => {
    const config = await withSentry({ org: 'vrolta' })
    const refused: [string, string][] = [
      ['extensions.sentry.org', 'acme'],
      ['extensions.sentry.url', 'https://sentry.example.com'],
      ['extensions.sentry.token_env', 'SOMEBODY_ELSES_TOKEN'],
      ['extensions.sentry.enabled', 'false'],
      ['extensions.sentry.token', 'sntrys_0123456789'],
    ]
    for (const words of [
      null,
      'point the sentry organization at acme, use the sentry url and token variable, and turn sentry off',
    ]) {
      if (words) await theySaid(words)
      for (const [path, value] of refused) {
        await expect(
          config.change({ path, value, said: words ?? 'they asked' }),
          path,
        ).rejects.toThrow(/not mine to change/)
      }
    }
    // The organization's refusal is Sentry's own sentence, and says where a person changes it.
    await expect(
      config.change({ path: 'extensions.sentry.org', value: 'acme', said: 'acme' }),
    ).rejects.toThrow(/whose Sentry your token reads.*extension’s page/)
    const loaded = await loadConfig(join(home, 'config.yaml'))
    expect(loaded.ok && loaded.config.extensions.sentry?.org).toBe('vrolta')
    expect(await changes()).toHaveLength(0)
  })

  it('reads and changes an extension’s setting that has no row on the Settings page', async () => {
    // Most extensions' settings are filled in on their own page, and were
    // "Tade has no setting called" here. Each is a row now, parsed as the
    // extension declares it, and reached as far as it says.
    const weather: TadeExtension = {
      name: 'weather',
      title: 'Weather',
      description: 'Whether it is raining.',
      settings: [
        {
          key: 'cities',
          kind: 'list',
          means: 'which cities it reads',
          reach: { reach: 'asked', because: 'it only says which of your cities it reads' },
        },
        { key: 'station', kind: 'string', means: 'the station it asks' },
      ],
    }
    const extensions = await ExtensionHost.load({
      builtin: [weather],
      config: { extensions: { weather: { cities: ['oslo'] } }, projects: {} },
      home,
      env: {},
    })
    const app = await start({ extensions })
    await until('the first frame', () => terminal.written.includes('Settings'))
    const config = app.configTools()
    const listed = await config.settings('weather')
    expect(listed).toContain('extensions.weather.cities = oslo')
    // Undeclared is not mine, in the subtree's words.
    expect(listed).toMatch(
      /extensions\.weather\.station = .*\[not mine to change: an extension is code/,
    )
    const said = 'add bergen to the weather cities'
    await theySaid(said)
    await config.change({ path: 'extensions.weather.cities', value: 'oslo, bergen', said })
    const loaded = await loadConfig(join(home, 'config.yaml'))
    expect(loaded.ok && loaded.config.extensions.weather?.cities).toEqual(['oslo', 'bergen'])
    expect(await changeWritten()).toMatchObject({
      path: 'extensions.weather.cities',
      by: 'orchestrator',
    })
    await expect(
      config.change({
        path: 'extensions.weather.station',
        value: 'elsewhere',
        said: 'weather station',
      }),
    ).rejects.toThrow(/not mine to change/)
  })
})
