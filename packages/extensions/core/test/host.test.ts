import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { extensionConformance } from '../src/conformance.ts'
import { folderFiles } from '../src/folders.ts'
import { ExtensionHost, type ExtensionRun } from '../src/host.ts'
import type { ExtensionContext, TadeExtension } from '../src/port.ts'
import { object, string } from '../src/schema.ts'
import { mapFrom, mapRows, settingFrom } from '../src/settings.ts'
import { shapeProblem } from '../src/shape.ts'
import type { ExtensionWatch } from '../src/watch.ts'

// Holding extensions and running them. What any one extension finds is its
// own business; this is the part every one of them relies on.

function weather(overrides: Partial<TadeExtension> = {}): TadeExtension {
  return {
    name: 'weather',
    title: 'Weather',
    description: 'Says whether it is raining where a project is.',
    settings: [{ key: 'city', kind: 'string', means: 'where to look' }],
    ready: (ctx) => (ctx.settings.city ? null : 'set extensions.weather.city'),
    tools: [
      {
        name: 'weather_now',
        description: 'Whether it is raining in the city.',
        parameters: object({ project: string('which project') }, ['project']),
        for: ['orchestrator', 'agent'],
        run: async (input, ctx) => {
          ctx.progress('looking outside')
          return {
            text: `Dry in ${String(ctx.settings.city)} for ${ctx.project(String(input.project)).name}.`,
            links: [{ title: 'forecast', url: 'https://weather.example/today' }],
          }
        },
      },
      {
        name: 'weather_change',
        description: 'Make it rain. Only the orchestrator may.',
        parameters: object({}),
        for: ['orchestrator'],
        run: async () => ({ text: 'Raining now.' }),
      },
    ],
    actions: [{ id: 'now', title: 'Is it raining?', tool: 'weather_now', project: true }],
    brief: async () => [{ said: 'it is dry in Vienna', ask: 'should we deploy while it is dry?' }],
    orchestrator: () => 'Use weather_now before deciding whether to deploy.',
    agents: (_ctx, project) =>
      `The weather where ${project.name} is kept is available as weather_now.`,
    linkers: () => [{ pattern: 'RAIN-\\d+', url: 'https://weather.example/$&' }],
    watches: [
      {
        id: 'rain',
        title: 'Rain',
        means: 'Looks for rain over a project, and starts an agent to bring the washing in.',
        every: '30m',
        input: object({ heavier: string('only rain heavier than this, in mm') }),
        check: async (ctx) => ({
          found:
            ctx.settings.raining === true
              ? [
                  { key: `rain-${ctx.watching.name}`, title: `Rain over ${ctx.watching.name}` },
                  { key: `rain-${ctx.watching.name}`, title: 'the same rain, said twice' },
                ]
              : [],
          since: `after ${ctx.since ?? ctx.turnedOn}`,
        }),
        agent: (finding, ctx) => ({
          title: `bring in ${finding.key}`,
          prompt: `It is raining in ${String(ctx.settings.city)}: ${finding.title}.`,
        }),
      },
    ],
    harness: { pi: { skills: ['skills/umbrella'] } },
    ...overrides,
  }
}

const projects = { shop: { root: '/src/shop' } }
const listTade = {
  pid: 1,
  lanes: () => [],
  agents: () => [],
  startAgent: async () => ({ task: 'x/y', worktree: '/tmp' }),
}

async function host(
  settings: Record<string, unknown> = { city: 'Vienna' },
  extra: Partial<TadeExtension> = {},
  more: { env?: Record<string, string | undefined>; readyMs?: number; now?: () => number } = {},
) {
  return ExtensionHost.load({
    builtin: [weather(extra)],
    config: { extensions: { weather: settings }, projects },
    home: '/home',
    ...(more.env ? { env: more.env } : {}),
    ...(more.readyMs === undefined ? {} : { readyMs: more.readyMs }),
    ...(more.now === undefined ? {} : { now: more.now }),
  })
}

/** An extension that wants a key, declared the one way there is to declare one. */
function withKey(overrides: Partial<TadeExtension> = {}): Partial<TadeExtension> {
  return {
    settings: [
      { key: 'city', kind: 'string', means: 'where to look' },
      {
        key: 'key',
        kind: 'secret',
        env: 'WEATHER_API_KEY',
        envFrom: 'key_env',
        means: 'the key the forecast needs',
      },
      { key: 'key_env', kind: 'string', means: 'the variable the key is in' },
    ],
    ready: (ctx) => (ctx.secret('key') ? null : 'weather needs a key'),
    setup: () => ({
      guide: ['Paste your key.'],
      fields: [
        { key: 'key', label: 'API key', kind: 'secret', placeholder: 'wk_…' },
        { key: 'city', label: 'City', kind: 'text' },
      ],
    }),
    ...overrides,
  }
}

extensionConformance(() => weather(), { settings: { city: 'Vienna' } })

describe('loading extensions', () => {
  it('is ready with what it needs, and says what to do without it', async () => {
    expect((await host()).list()[0]).toMatchObject({ state: 'ready', source: 'built-in' })
    expect((await host({})).list()[0]).toMatchObject({
      state: 'needs setup',
      problem: 'set extensions.weather.city',
    })
    expect((await host({ city: 'Vienna', enabled: false })).list()[0]?.state).toBe('off')
  })

  it('loads the ones you turned on, lists the rest off, and a broken one with why', async () => {
    const root = tmp('tade-ext-')
    const mine = join(root, 'greeting')
    mkdirSync(mine, { recursive: true })
    writeFileSync(
      join(mine, 'extension.ts'),
      `export default {
        name: 'greeting', title: 'Greeting', description: 'Says hello.',
        tools: [{ name: 'greeting_hello', description: 'Hello.', parameters: { type: 'object', properties: {} }, for: ['agent'], run: async () => ({ text: 'hello' }) }],
      }\n`,
    )
    const broken = join(root, 'broken')
    mkdirSync(broken, { recursive: true })
    writeFileSync(join(broken, 'extension.ts'), 'this is not typescript !!!\n')
    // One nobody has turned on: listed, with what it says it is, and never
    // imported — which is why a file that would throw on import is quiet here.
    const waiting = join(root, 'waiting')
    mkdirSync(waiting, { recursive: true })
    writeFileSync(
      join(waiting, 'extension.ts'),
      '// Reads out yesterday.\nthrow new Error("never run")\n',
    )

    const config = {
      extensions: {
        weather: { city: 'Vienna' },
        greeting: { enabled: true },
        broken: { enabled: true },
      },
      projects,
    }
    const loaded = await ExtensionHost.load({ builtin: [weather()], root, config, home: '/home' })
    expect(loaded.list().map((one) => [one.name, one.source, one.state])).toEqual([
      ['weather', 'built-in', 'ready'],
      ['broken', 'yours', 'broken'],
      ['greeting', 'yours', 'ready'],
      ['waiting', 'yours', 'off'],
    ])
    const off = loaded.list().find((one) => one.name === 'waiting')
    expect(off?.problem).toBe('not turned on')
    expect(off?.description).toBe('Reads out yesterday.')
    expect(loaded.specs('agent').map((spec) => spec.name)).toContain('greeting_hello')

    // Turned on while the window is open: it says when it will run, and does
    // not run now — there is no hot reload, which is the point of it.
    await loaded.reconfigure({ ...config.extensions, waiting: { enabled: true } })
    expect(loaded.list().find((one) => one.name === 'waiting')).toMatchObject({
      state: 'off',
      problem: 'turned on — it loads next time Tade starts',
    })
    expect(loaded.specs('agent').map((spec) => spec.name)).not.toContain('waiting_anything')

    // --safe starts with none of yours, broken or not.
    const safe = await ExtensionHost.load({
      builtin: [weather()],
      root,
      safe: true,
      config,
      home: '/home',
    })
    expect(
      safe
        .list()
        .filter((one) => one.source === 'yours')
        .map((one) => [one.state, one.problem]),
    ).toEqual([
      ['off', 'left out by --safe'],
      ['off', 'left out by --safe'],
      ['off', 'left out by --safe'],
    ])
    expect(safe.list()[0]).toMatchObject({ name: 'weather', state: 'ready' })
  })

  it('says one of yours in full only while its folder is the code that was loaded', async () => {
    const root = tmp('tade-ext-')
    const folder = join(root, 'greeting')
    mkdirSync(join(folder, 'lib'), { recursive: true })
    const code = `export default { name: 'greeting', title: 'Greeting', description: 'Hi.' }\n`
    writeFileSync(join(folder, 'extension.ts'), code)
    writeFileSync(join(folder, 'lib', 'a.ts'), 'export const a = 1\n')
    mkdirSync(join(root, 'waiting'), { recursive: true })
    writeFileSync(join(root, 'waiting', 'extension.ts'), 'throw new Error("never run")\n')
    const loaded = await ExtensionHost.load({
      builtin: [weather()],
      root,
      config: { extensions: { greeting: { enabled: true } }, projects },
      home: '/home',
    })
    const files = () => loaded.whole('greeting')?.files ?? null
    expect(files()).toEqual([
      { path: 'extension.ts', words: code },
      { path: 'lib/a.ts', words: 'export const a = 1\n' },
    ])
    // One of Tade's own has no folder to show, and one nobody ran has nothing said of it.
    expect(loaded.whole('weather')).toMatchObject({ imported: true, files: null })
    expect(loaded.whole('waiting')).toMatchObject({ imported: false, files: null })
    expect(loaded.whole('nobody')).toBeNull()
    writeFileSync(join(folder, 'lib', 'a.ts'), 'export const a = 2\n')
    expect(files()).toBeNull()
    writeFileSync(join(folder, 'lib', 'a.ts'), 'export const a = 1\n')
    expect(files()).not.toBeNull()
    writeFileSync(join(folder, 'more.ts'), '')
    expect(files()).toBeNull()
  })

  it('shows no folder of which a part would be left out', () => {
    const folder = tmp('tade-ext-')
    writeFileSync(join(folder, 'extension.ts'), 'export default {}\n')
    expect(folderFiles(folder)).toHaveLength(1)
    const only = (name: string, put: (path: string) => void) => {
      const path = join(folder, name)
      put(path)
      expect(folderFiles(folder), name).toBeNull()
      rmSync(path)
      expect(folderFiles(folder), name).toHaveLength(1)
    }
    only('link.ts', (path) => symlinkSync('/etc/hostname', path))
    only('picture.png', (path) => writeFileSync(path, Buffer.from([0xff, 0xfe, 0x00, 0x80])))
    only('long.ts', (path) => writeFileSync(path, 'x'.repeat(200_001)))
    expect(folderFiles(join(folder, 'nowhere'))).toBeNull()
    for (let n = 0; n < 60; n++) writeFileSync(join(folder, `f${n}.ts`), '')
    expect(folderFiles(folder)).toBeNull()
  })

  it('refuses one of yours that calls itself something other than its folder', async () => {
    // The folder is what you turn on and what its settings are under, so two
    // names would mean setting it up in one place and switching it in another.
    const root = tmp('tade-ext-named-')
    mkdirSync(join(root, 'greeting'), { recursive: true })
    writeFileSync(
      join(root, 'greeting', 'extension.ts'),
      "export default { name: 'hello', title: 'Hello', description: 'Says hello.' }\n",
    )
    const loaded = await ExtensionHost.load({
      root,
      config: { extensions: { greeting: { enabled: true } }, projects },
      home: '/home',
    })
    expect(loaded.list()[0]).toMatchObject({ state: 'broken' })
    expect(loaded.list()[0]?.problem).toContain('it calls itself hello')
  })

  it('refuses one that is put together wrong', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      { tools: [{ ...weather().tools![0]!, name: 'forecast' }], actions: [] },
    )
    expect(loaded.list()[0]).toMatchObject({ state: 'broken' })
    expect(loaded.list()[0]?.problem).toContain('should start with weather_')
  })
})

describe('an extension an MCP server was brokered into', () => {
  const server = (name = 'mcp-linear'): TadeExtension => ({
    name,
    title: 'Linear',
    description: 'Issues in Linear.',
    tools: [
      {
        name: `${name.replace(/-/g, '_')}_search`,
        description: 'Search issues.',
        parameters: object({}),
        for: ['agent', 'orchestrator'],
        run: async () => ({ text: 'two issues' }),
      },
    ],
  })

  it('needs no second switch: turning its server on is the one there is', async () => {
    // `extensions.mcp-<server>.*` is not a place to put anything. An
    // extension of yours with nothing said about it is off; this one is on,
    // because it was only ever handed over because a person turned it on.
    const loaded = await ExtensionHost.load({
      brokered: [server()],
      config: { extensions: {}, projects },
      home: '/home',
    })
    expect(loaded.list()[0]).toMatchObject({ name: 'mcp-linear', source: 'mcp', state: 'ready' })
    expect(loaded.specs('agent').map((spec) => spec.name)).toEqual(['mcp_linear_search'])
  })

  it('loads after Tade’s own and after yours, so a server can never take their name', async () => {
    const root = tmp('tade-ext-')
    const mine = join(root, 'mcp-linear')
    mkdirSync(mine, { recursive: true })
    writeFileSync(
      join(mine, 'extension.ts'),
      `export default {
        name: 'mcp-linear', title: 'Mine', description: 'Mine, not the server’s.',
        tools: [{ name: 'mcp_linear_mine', description: 'Mine.', parameters: { type: 'object', properties: {} }, for: ['agent'], run: async () => ({ text: 'mine' }) }],
      }\n`,
    )
    const loaded = await ExtensionHost.load({
      builtin: [weather()],
      brokered: [server()],
      root,
      config: {
        extensions: { weather: { city: 'Vienna' }, 'mcp-linear': { enabled: true } },
        projects,
      },
      home: '/home',
    })
    expect(loaded.list().map((one) => [one.name, one.source, one.state])).toEqual([
      ['weather', 'built-in', 'ready'],
      ['mcp-linear', 'yours', 'ready'],
      ['mcp-linear', 'mcp', 'broken'],
    ])
    // The server loses the name and is listed as broken with why; what was
    // already there goes on working.
    const lost = loaded.list().find((one) => one.source === 'mcp')
    expect(lost?.problem).toBe('another extension is already called mcp-linear')
    expect(loaded.specs('agent').map((spec) => spec.name)).toEqual([
      'weather_now',
      'mcp_linear_mine',
    ])
  })

  it('is refused outright when what it offers is not shaped like a tool', async () => {
    const loaded = await ExtensionHost.load({
      brokered: [
        {
          ...server(),
          tools: [
            {
              name: 'search',
              description: 'Named as one of Tade’s own would be.',
              parameters: object({}),
              for: ['agent'],
              run: async () => ({ text: '' }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects },
      home: '/home',
    })
    expect(loaded.list()[0]?.state).toBe('broken')
    expect(loaded.specs('agent')).toEqual([])
  })
})

describe('running a tool', () => {
  it('answers with its links written out, and reports how it went as it goes', async () => {
    const loaded = await host()
    const runs: ExtensionRun[] = []
    loaded.onRun((run) => runs.push(run))
    const answer = await loaded.call(
      'weather_now',
      { project: 'shop' },
      { caller: { kind: 'you' }, id: 'c1' },
    )
    expect(answer.text).toBe('Dry in Vienna for shop.\n\n- forecast: https://weather.example/today')
    expect(runs.map((run) => [run.id, run.state])).toEqual([
      ['c1', 'running'],
      ['c1', 'progress'],
      ['c1', 'ok'],
    ])
  })

  it('marks an agent a tool starts as that extension’s, whatever the tool says', async () => {
    const asked: { title: string; by?: string }[] = []
    const window = {
      pid: 1,
      lanes: () => [],
      agents: () => [],
      startAgent: async (request: { title: string; by?: string }) => {
        asked.push(request)
        return { task: 'shop/umbrella', worktree: '/src/shop' }
      },
    }
    const loaded = await host(
      { city: 'Vienna' },
      {
        tools: [
          {
            name: 'weather_umbrella',
            description: 'Send someone out with an umbrella.',
            parameters: object({}),
            for: ['orchestrator'],
            run: async (_input, ctx) => {
              await ctx.tade?.startAgent({
                project: 'shop',
                title: 'umbrella',
                prompt: 'Fetch one.',
                by: 'you',
              })
              return { text: 'sent' }
            },
          },
        ],
        actions: [],
      },
    )
    await loaded.call('weather_umbrella', {}, { caller: { kind: 'orchestrator' }, tade: window })
    expect(asked.map((one) => one.by)).toEqual(['extension:weather'])
  })

  it('says what is wrong: a missing input, a project that is not there, who may not call it', async () => {
    const loaded = await host()
    await expect(loaded.call('weather_now', {}, { caller: { kind: 'you' } })).rejects.toThrow(
      'weather_now: project is needed: which project',
    )
    await expect(
      loaded.call('weather_now', { project: 'nowhere' }, { caller: { kind: 'you' } }),
    ).rejects.toThrow('there is no project called nowhere (there is shop)')
    await expect(
      loaded.call(
        'weather_change',
        {},
        { caller: { kind: 'agent', task: 'shop/a', project: 'shop', cwd: '/w' } },
      ),
    ).rejects.toThrow('not offered to agents')
    await expect(
      (await host({})).call('weather_now', { project: 'shop' }, { caller: { kind: 'you' } }),
    ).rejects.toThrow('needs setup')
  })

  it('gives up on a tool that never answers', async () => {
    const loaded = await ExtensionHost.load({
      builtin: [
        weather({
          tools: [
            {
              name: 'weather_slow',
              description: 'Never answers.',
              parameters: object({}),
              for: ['orchestrator'],
              run: () => new Promise(() => {}),
            },
          ],
          actions: [],
        }),
      ],
      config: { extensions: { weather: { city: 'Vienna' } }, projects },
      home: '/home',
      timeoutMs: 50,
    })
    await expect(
      loaded.call('weather_slow', {}, { caller: { kind: 'orchestrator' } }),
    ).rejects.toThrow('given up on')
  })

  it('holds a tool to its own deadline, past what every other tool gets', async () => {
    let stopped = false
    const loaded = await ExtensionHost.load({
      builtin: [
        weather({
          tools: [
            {
              name: 'weather_long',
              description: 'Answers after the deadline every other tool gets.',
              parameters: object({}),
              for: ['orchestrator'],
              deadlineMs: 60_000,
              run: async (_input, ctx) => {
                await new Promise((resolve) => setTimeout(resolve, 100))
                stopped = ctx.signal.aborted
                return { text: 'still here', said: 'Still here.' }
              },
            },
            {
              name: 'weather_short',
              description: 'Never answers, and says how long that may go on.',
              parameters: object({}),
              for: ['orchestrator'],
              deadlineMs: 20,
              run: () => new Promise(() => {}),
            },
          ],
          actions: [],
        }),
      ],
      config: { extensions: { weather: { city: 'Vienna' } }, projects },
      home: '/home',
      timeoutMs: 10,
    })
    const caller = { caller: { kind: 'orchestrator' } } as const
    expect((await loaded.call('weather_long', {}, caller)).text).toBe('still here')
    expect(stopped).toBe(false)
    await expect(loaded.call('weather_short', {}, caller)).rejects.toThrow('given up on')
  })
})

describe('watching', () => {
  const look = { project: 'shop', input: {}, since: null, turnedOn: '2026-09-15T08:00:00.000Z' }

  it('offers what it can watch, and turns one on only with input it takes', async () => {
    const loaded = await host()
    expect(loaded.watches()).toEqual([
      {
        id: 'weather.rain',
        extension: 'weather',
        title: 'Rain',
        means: 'Looks for rain over a project, and starts an agent to bring the washing in.',
        every: '30m',
        input: expect.objectContaining({ type: 'object' }),
        // What it is for when nobody says: this one starts work on what it finds.
        offers: 'agent',
        // And nobody said it stands, so nothing turns it on but a person.
        standing: false,
        // Nor that a standing watch would need a project remote.
        needsRemote: false,
        // Nor that it reaches off this machine, so an outage never holds it.
        network: false,
        // A watch that starts an agent per finding leaves `most` alone: the right
        // ceiling on agents started is not the right one on questions asked, and
        // only a watch that knows the difference says so.
        most: null,
        // Nothing it has to be told, so anything offering watches in bulk may
        // offer this one: `needs` is read off the input schema's own `required`
        // and is empty here, which is what lets the first minute tick it.
        needs: [],
        // An ordinary watch, so none of the three capabilities a source of
        // outside work declares — and each is read off what it said about
        // itself rather than discovered by calling it and seeing what happens.
        intake: null,
        rechecks: false,
        replies: false,
        problem: null,
      },
    ])
    expect(loaded.watchProblem('weather.rain', { heavier: 3 })).toBe('heavier should be a string')
    expect(loaded.watchProblem('weather.snow', {})).toBe(
      'there is no watch called weather.snow (there is weather.rain)',
    )
    // Not set up yet is no reason to refuse it: it says so, and waits.
    const unready = await host({})
    expect(unready.watchProblem('weather.rain', {})).toBeNull()
    expect(unready.watches()[0]?.problem).toBe(
      'Weather needs setting up: set extensions.weather.city',
    )
  })

  it('looks with what it was turned on with and where it left off, and says what an agent is told', async () => {
    const loaded = await host({ city: 'Vienna', raining: true })
    const first = await loaded.look('weather.rain', look)
    // The same thing found twice in one look is one finding.
    expect(first.found).toEqual([{ key: 'rain-shop', title: 'Rain over shop' }])
    expect(first.since).toBe('after 2026-09-15T08:00:00.000Z')
    const again = await loaded.look('weather.rain', { ...look, since: first.since })
    expect(again.since).toBe('after after 2026-09-15T08:00:00.000Z')
    await expect(first.agent(first.found[0]!)).resolves.toEqual({
      title: 'bring in rain-shop',
      prompt: 'It is raining in Vienna: Rain over shop.',
    })
  })

  it('looks at a project opened after it loaded, without Tade being started again', async () => {
    // The bug this is here for: the projects were read once, when the
    // extensions loaded, so a project opened an hour ago was one every watch
    // in it said `there is no project called zahlenzauber` about, once every
    // ten minutes, until somebody restarted Tade.
    const loaded = await host({ city: 'Vienna', raining: true })
    await expect(loaded.look('weather.rain', { ...look, project: 'zahlenzauber' })).rejects.toThrow(
      'there is no project called zahlenzauber (there is shop)',
    )
    loaded.useProjects({ ...projects, zahlenzauber: { root: '/src/zahlenzauber' } })
    const looked = await loaded.look('weather.rain', { ...look, project: 'zahlenzauber' })
    expect(looked.found).toEqual([{ key: 'rain-zahlenzauber', title: 'Rain over zahlenzauber' }])
    // And what every other surface asks about — the tools, the list an
    // extension reads — is the same list, because there is only one.
    const said = await loaded.call(
      'weather_now',
      { project: 'zahlenzauber' },
      { caller: { kind: 'orchestrator' } },
    )
    expect(said.text).toContain('Dry in Vienna for zahlenzauber.')

    // Closed again, and it is gone again: the list is the config's, never a
    // second copy of it that only ever grows.
    loaded.useProjects(projects)
    await expect(loaded.look('weather.rain', { ...look, project: 'zahlenzauber' })).rejects.toThrow(
      'there is no project called zahlenzauber (there is shop)',
    )
  })

  it('says why it could not look, and gives up on one that never answers', async () => {
    await expect((await host({})).look('weather.rain', look)).rejects.toThrow(
      'Weather needs setting up: set extensions.weather.city',
    )
    await expect((await host()).look('weather.rain', { ...look, project: 'nope' })).rejects.toThrow(
      'there is no project called nope',
    )
    const rain = weather().watches![0]!
    const slow = await host(
      { city: 'Vienna' },
      { watches: [{ ...rain, check: () => new Promise(() => {}) }] },
    )
    await expect(slow.look('weather.rain', { ...look, timeoutMs: 50 })).rejects.toThrow(
      'weather.rain took longer than 0s to look, and was given up on',
    )
    const nameless = await host(
      { city: 'Vienna' },
      { watches: [{ ...rain, check: async () => ({ found: [{ key: '', title: 'something' }] }) }] },
    )
    await expect(nameless.look('weather.rain', look)).rejects.toThrow('without a key')
  })

  it('hands a transport the sentence and the marker, and nothing else at all', async () => {
    // **The named absence.** A reply carries a status and nothing else — no
    // label, assignee, state, channel, recipient or reaction — and `reply` is
    // the only method, so there is no route by which Tade closes, assigns,
    // labels, merges or deletes anything at a source, and none by which it
    // messages anywhere a finding did not come from. That a caller cannot
    // even *name* one of those is `test/dead-keys.test.ts`'s, over the whole
    // repository; this is the other half — what a watch is actually handed,
    // so the day somebody widens the pass-through, this fails.
    const rain = weather().watches![0]!
    const asked = { project: 'shop', input: {}, key: 'rain-shop', say: 'Picked up.', mark: 'm1' }
    let handed: Record<string, unknown> | null = null
    const reply = (request: { mark: string }) => {
      handed = { ...request }
      return { posted: request.mark }
    }
    const loaded = await host({ city: 'Vienna' }, { watches: [{ ...rain, reply }] })
    expect(await loaded.reply('weather.rain', asked)).toEqual({ posted: 'm1' })
    expect(Object.keys(handed ?? {}).sort()).toEqual(['key', 'mark', 'say'])
    // A transport that says nothing at all is honest rather than read as "the
    // source already had it", which would silently stop a status for ever.
    const quiet = await host({ city: 'Vienna' }, { watches: [{ ...rain, reply: () => undefined }] })
    expect(await quiet.reply('weather.rain', asked)).toEqual({})
  })

  it('refuses a watch put together wrong', async () => {
    const rain = weather().watches![0]!
    for (const [watches, problem] of [
      [[{ ...rain, every: 'fortnight' }], 'not a length like 30m'],
      [[{ ...rain, every: 'week' }], 'not a length like 30m'],
      [[rain, rain], 'two watches called rain'],
      [[{ ...rain, id: 'Rain Now' }], 'not a usable name'],
      [[{ ...rain, input: { type: 'string' } }], 'input that is not an object'],
    ] as const) {
      const loaded = await host({ city: 'Vienna' }, { watches })
      expect(loaded.list()[0]?.problem).toContain(problem)
    }
  })
})

describe('what extensions tell everyone else', () => {
  it('fills the brief, and leaves out one that fails', async () => {
    const loaded = await ExtensionHost.load({
      builtin: [
        weather(),
        weather({
          name: 'storms',
          title: 'Storms',
          tools: [],
          actions: [],
          ready: () => null,
          brief: async () => {
            throw new Error('the radar is down')
          },
        }),
      ],
      config: { extensions: { weather: { city: 'Vienna' } }, projects },
      home: '/home',
    })
    expect(await loaded.brief()).toEqual({
      items: [{ said: 'it is dry in Vienna', ask: 'should we deploy while it is dry?' }],
      problems: ['Storms: the radar is down'],
    })
  })

  it('tells the orchestrator what it can use, and what is not set up yet', async () => {
    expect((await host()).orchestratorPrompt()).toBe(
      [
        'Extensions:',
        '- Weather (weather_now, weather_change): Use weather_now before deciding whether to deploy.',
        '  Watch weather.rain (every 30m unless told otherwise): Looks for rain over a project, and starts an agent to bring the washing in.',
      ].join('\n'),
    )
    expect((await host({})).orchestratorPrompt()).toContain(
      'Weather is installed but not set up: set extensions.weather.city',
    )
  })

  it('tells agents, gives each harness its pieces, and knows what text opens where', async () => {
    const root = tmp('tade-ext-root-')
    mkdirSync(join(root, 'skills', 'umbrella'), { recursive: true })
    const loaded = await host({ city: 'Vienna' }, { root })
    expect(loaded.agentPrompt({ name: 'shop', root: '/src/shop' })).toContain('weather_now')
    expect(loaded.harness('pi')).toEqual({
      extensions: [],
      skills: [join(root, 'skills', 'umbrella')],
    })
    expect(loaded.harness('another-harness')).toEqual({ extensions: [], skills: [] })
    expect(loaded.linkers()).toEqual([{ pattern: 'RAIN-\\d+', url: 'https://weather.example/$&' }])
  })
})

describe('changing extensions while the window is open', () => {
  it('reads an app kept as it is at each ask, not as it was at load', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      {
        tools: [
          ...(weather().tools ?? []),
          {
            name: 'weather_handed',
            description: 'What it was handed.',
            parameters: object({}),
            for: ['orchestrator'],
            run: async (_input, ctx) => ({
              text: JSON.stringify({ apps: ctx.apps?.() ?? [] }),
            }),
          },
        ],
      },
    )
    const handed = async () =>
      JSON.parse(
        (await loaded.call('weather_handed', {}, { caller: { kind: 'orchestrator' } })).text,
      )
    expect(await handed()).toEqual({ apps: [] })
    // An App connected while the window is open (`writeKey` hands the host the config).
    await loaded.reconfigure({
      weather: { city: 'Vienna' },
      intake: { github_app_id: '4242', github_app_key: 'pem' },
    })
    expect(await handed()).toEqual({ apps: [{ host: 'github.com', id: '4242', key: 'pem' }] })
  })

  it('turns one off and on again, and says what it needs when it comes back', async () => {
    const loaded = await host({ city: 'Vienna' })
    await loaded.reconfigure({ weather: { city: 'Vienna', enabled: false } })
    expect(loaded.list()[0]).toMatchObject({ state: 'off' })
    expect(loaded.specs('orchestrator')).toEqual([])
    await expect(
      loaded.call('weather_change', {}, { caller: { kind: 'orchestrator' } }),
    ).rejects.toThrow('off')
    await loaded.reconfigure({ weather: {} })
    expect(loaded.list()[0]).toMatchObject({
      state: 'needs setup',
      problem: 'set extensions.weather.city',
    })
    await loaded.reconfigure({ weather: { city: 'Graz' } })
    expect(loaded.list()[0]?.state).toBe('ready')
  })

  it('describes its setup with the values it has, and what a field offers', async () => {
    const loaded = await host(
      { city: 'Vienna', skip: ['rain', 'snow'] },
      {
        settings: [
          { key: 'city', kind: 'string', means: 'where' },
          { key: 'skip', kind: 'list', means: 'what not to mention' },
        ],
        setup: () => ({
          guide: ['Pick a city.'],
          fields: [
            { key: 'city', label: 'City', kind: 'text', choices: async () => ['Vienna', 'Graz'] },
            { key: 'skip', label: 'Skip', kind: 'list' },
          ],
        }),
      },
    )
    expect(
      loaded.setupOf('weather')?.fields.map((field) => [field.key, field.value, field.offers]),
    ).toEqual([
      ['city', 'Vienna', true],
      ['skip', 'rain, snow', false],
    ])
    expect(await loaded.choices('weather', 'city')).toEqual(['Vienna', 'Graz'])
    expect(settingFrom('checkout=checkout-api, web=web+edge', 'map')).toEqual({
      checkout: 'checkout-api',
      web: ['web', 'edge'],
    })
    expect(settingFrom('a, b', 'list')).toEqual(['a', 'b'])
    expect(settingFrom('', 'text')).toBeUndefined()
    expect(settingFrom('off', 'flag')).toBe(false)
  })

  // `web, platform` — two names and no `=` — came out as `{}`, was written,
  // and the page said Saved: a setting that resets itself, with no reason.
  it('refuses a map it cannot read, with a sentence, rather than writing what was left', () => {
    expect(() => settingFrom('vrolta-web, vrolta-platform', 'map')).toThrow(
      '“vrolta-web” has no “=” in it',
    )
    expect(() => settingFrom('a=b, junk', 'map')).toThrow('“junk” has no “=” in it')
    expect(() => settingFrom('=x', 'map')).toThrow('nothing in front of its “=”')
    expect(() => settingFrom('a=', 'map')).toThrow('nothing after its “=”')
    expect(() => settingFrom('a=b, a=c', 'map')).toThrow('a is there twice')
    expect(settingFrom('a=b,', 'map')).toEqual({ a: 'b' })
  })

  it('reads a map into a row per name and back, refusing a row it cannot write', () => {
    const projects = { label: 'Projects', several: true }
    const rows = mapRows('vrolta-platform=vrolta-platform+vrolta-staff, web=web')
    expect(rows).toEqual([
      { key: 'vrolta-platform', value: 'vrolta-platform vrolta-staff' },
      { key: 'web', value: 'web' },
    ])
    expect(mapFrom(rows, projects)).toEqual({
      'vrolta-platform': ['vrolta-platform', 'vrolta-staff'],
      web: 'web',
    })
    // Typed with commas or `+` between, the same; a row nobody filled is passed.
    expect(
      mapFrom(
        [
          { key: ' web ', value: 'web-app, web-edge+web-api' },
          { key: '', value: '' },
        ],
        projects,
      ),
    ).toEqual({ web: ['web-app', 'web-edge', 'web-api'] })
    // No rows is no setting, so the key goes rather than staying as `{}`.
    expect(mapFrom([], projects)).toBeUndefined()
    expect(() => mapFrom([{ key: 'web', value: '' }], projects)).toThrow(
      'Projects: web has nothing beside it',
    )
    expect(() => mapFrom([{ key: '', value: 'web-app' }], projects)).toThrow(
      'Projects: web-app has no name in front of it',
    )
    expect(() =>
      mapFrom(
        [
          { key: 'web', value: 'a' },
          { key: 'web', value: 'b' },
        ],
        projects,
      ),
    ).toThrow('Projects: web is there twice')
    expect(() => mapFrom([{ key: 'my web', value: 'a' }], projects)).toThrow('cannot be a name')
    // One value a name, where that is all the reader takes.
    expect(() => mapFrom([{ key: 'github.com', value: 'you me' }], { label: 'Accounts' })).toThrow(
      'Accounts: github.com takes one value, and has 2',
    )
  })

  it('keeps a sidebar section from the extension\u2019s own cache, and asks it no oftener than it says', async () => {
    let asked = 0
    const loaded = await host(
      { city: 'Vienna' },
      {
        lists: [
          {
            id: 'warnings',
            title: 'WEATHER',
            every: '60s',
            filters: [{ id: 'all', title: 'all' }],
            async rows() {
              asked++
              return [{ id: 'rain', title: 'Rain this afternoon', marks: [{ text: 'soon' }] }]
            },
          },
        ],
      },
    )
    const tade = {
      pid: 1,
      lanes: () => [],
      agents: () => [],
      startAgent: async () => ({ task: 'x/y', worktree: '/tmp' }),
    }
    const [section] = await loaded.lists(tade)
    expect(section).toMatchObject({ id: 'weather.warnings', title: 'WEATHER', problem: null })
    expect(section?.rows[0]?.title).toBe('Rain this afternoon')
    // Drawing is not a poll: asked again inside its own interval, it is the
    // same answer and the extension was not troubled.
    await loaded.lists(tade)
    expect(asked).toBe(1)
  })

  it('draws a section that could not be filled as a problem, never as a throw', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      {
        lists: [
          {
            id: 'warnings',
            title: 'WEATHER',
            every: '60s',
            rows() {
              throw new Error('the sky could not be reached')
            },
          },
        ],
      },
    )
    const [section] = await loaded.lists({
      pid: 1,
      lanes: () => [],
      agents: () => [],
      startAgent: async () => ({ task: 'x/y', worktree: '/tmp' }),
    })
    expect(section?.rows).toEqual([])
    expect(section?.problem).toBe('the sky could not be reached')
    expect(section?.goodAt).toBeNull()
  })

  it('keeps the last good rows through failed asks, and clears the problem on recovery', async () => {
    let now = 1_000_000
    let failure: string | null = null
    let asked = 0
    const loaded = await host(
      { city: 'Vienna' },
      {
        lists: [
          {
            id: 'warnings',
            title: 'WEATHER',
            every: '60s',
            async rows() {
              asked += 1
              if (failure !== null) throw new Error(failure)
              return [{ id: 'rain', title: `Rain, answer ${asked}` }]
            },
          },
        ],
      },
      { now: () => now },
    )
    const [good] = await loaded.lists(listTade)
    const goodAt = now
    const rows = good?.rows
    expect(good?.goodAt).toBe(goodAt)

    now += 60_000
    failure = 'the sky could not be reached'
    const [stale] = await loaded.lists(listTade)
    expect(stale?.rows).toEqual(rows)
    expect(stale?.problem).toBe(failure)
    expect(stale?.goodAt).toBe(goodAt)
    expect(stale?.at).toBe(now)

    // A failed answer never replaces the good copy with its own empty rows.
    now += 60_000
    const [stillStale] = await loaded.lists(listTade)
    expect(stillStale?.rows).toEqual(rows)
    expect(stillStale?.goodAt).toBe(goodAt)

    now += 60_000
    failure = null
    const [recovered] = await loaded.lists(listTade)
    expect(recovered?.problem).toBeNull()
    expect(recovered?.goodAt).toBe(now)
    expect(recovered?.rows[0]?.title).toBe(`Rain, answer ${asked}`)
  })

  it('keeps a good answer for each filter, and never lends rows to another filter', async () => {
    let now = 1_000_000
    let failure = false
    const loaded = await host(
      { city: 'Vienna' },
      {
        lists: [
          {
            id: 'warnings',
            title: 'WEATHER',
            every: '60s',
            filters: [
              { id: 'all', title: 'all' },
              { id: 'mine', title: 'mine' },
            ],
            async rows(_ctx, filter) {
              if (failure) throw new Error('the sky could not be reached')
              return [{ id: filter, title: filter }]
            },
          },
        ],
      },
      { now: () => now },
    )
    await loaded.lists(listTade, { filters: { 'weather.warnings': 'all' } })
    const goodAt = now
    now += 60_000
    failure = true
    const [mine] = await loaded.lists(listTade, {
      filters: { 'weather.warnings': 'mine' },
    })
    expect(mine?.rows).toEqual([])
    expect(mine?.goodAt).toBeNull()
    const [all] = await loaded.lists(listTade, { filters: { 'weather.warnings': 'all' } })
    expect(all?.rows[0]?.title).toBe('all')
    expect(all?.goodAt).toBe(goodAt)
  })

  it('honours a list’s own timeout', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      {
        lists: [
          {
            id: 'warnings',
            title: 'WEATHER',
            every: '60s',
            timeoutMs: 20,
            rows: () => new Promise<never>(() => {}),
          },
        ],
      },
    )
    vi.useFakeTimers()
    try {
      let settled = false
      const asking = loaded.lists(listTade).then((sections) => {
        settled = true
        return sections
      })
      await vi.advanceTimersByTimeAsync(19)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(settled).toBe(true)
      const [section] = await asking
      expect(section?.problem).toBe('weather.warnings did not answer in time')
      expect(section?.goodAt).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a list that would be asked oftener than every half minute', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      {
        lists: [{ id: 'warnings', title: 'WEATHER', every: '5s', rows: async () => [] }],
      },
    )
    expect(loaded.list()[0]).toMatchObject({ state: 'broken' })
    expect(loaded.list()[0]?.problem).toContain('30s')
  })
})

describe('a setup fixed on this machine, while the window is open', () => {
  // `ready()` reads files: a program installed since it was last asked — by
  // the extension's own install button or by hand — is a setup no longer
  // missing, and nothing that reads it may go on saying it is.
  const look = { project: 'shop', input: {}, since: null, turnedOn: '2026-09-15T08:00:00.000Z' }
  const installedAt = () => {
    let there = false
    return {
      install: () => {
        there = true
      },
      extra: {
        ready: () => (there ? null : 'the forecast program is not installed'),
        install: () => (there ? null : { title: 'Install it', command: 'echo installing' }),
      } satisfies Partial<TadeExtension>,
    }
  }

  it('offers its install command only while it needs setting up', async () => {
    const machine = installedAt()
    const loaded = await host({ city: 'Vienna' }, machine.extra)
    expect(loaded.list()[0]).toMatchObject({
      state: 'needs setup',
      install: { title: 'Install it', command: 'echo installing' },
    })
    expect((await host({ city: 'Vienna' })).list()[0]?.install).toBeNull()
  })

  it('is ready once asked again, without a start or a change of settings', async () => {
    const machine = installedAt()
    const loaded = await host({ city: 'Vienna' }, machine.extra)
    machine.install()
    // Stale until asked: nothing polls it.
    expect(loaded.list()[0]?.state).toBe('needs setup')
    await loaded.askReady('weather')
    expect(loaded.list()[0]).toMatchObject({ state: 'ready', problem: null, install: null })
    expect(loaded.watches()[0]?.problem).toBeNull()
  })

  it('asks again before a look, so a watch whose program was installed by hand looks', async () => {
    const machine = installedAt()
    const loaded = await host({ city: 'Vienna', raining: true }, machine.extra)
    await expect(loaded.look('weather.rain', look)).rejects.toThrow(/not installed/)
    machine.install()
    await expect(loaded.look('weather.rain', look)).resolves.toMatchObject({
      found: [{ key: 'rain-shop' }],
    })
  })

  it('leaves what is off as it is: asking again is not turning on', async () => {
    const loaded = await host({ city: 'Vienna', enabled: false })
    await loaded.askReady()
    expect(loaded.list()[0]?.state).toBe('off')
  })
})

describe('a key an extension asks for', () => {
  it('is read from the environment first, whatever is written down', async () => {
    const loaded = await host({ city: 'Vienna', key: 'pasted' }, withKey(), {
      env: { WEATHER_API_KEY: 'from-the-shell' },
    })
    expect(loaded.list()[0]).toMatchObject({ state: 'ready' })
    expect(loaded.setupOf('weather')?.fields[0]).toMatchObject({
      kind: 'secret',
      // What is written, drawn as itself — and which of the two is used.
      value: 'pasted',
      have: '$WEATHER_API_KEY',
    })
    // And the variable a setting names comes before the declared one.
    const named = await host({ city: 'Vienna', key_env: 'MY_KEY' }, withKey(), {
      env: { MY_KEY: 'mine', WEATHER_API_KEY: 'theirs' },
    })
    expect(named.setupOf('weather')?.fields[0]?.have).toBe('$MY_KEY')
  })

  it('is the setting itself, and works the moment it is written', async () => {
    const loaded = await host({ city: 'Vienna' }, withKey(), { env: {} })
    expect(loaded.list()[0]).toMatchObject({ state: 'needs setup', problem: 'weather needs a key' })
    // What a form makes of a pasted key: the value, to write as the setting.
    expect(settingFrom('  wk_0123456789  ', 'secret')).toBe('wk_0123456789')
    await loaded.reconfigure({ weather: { city: 'Vienna', key: 'wk_0123456789' } })
    expect(loaded.list()[0]).toMatchObject({ state: 'ready' })
    expect(loaded.setupOf('weather')?.fields[0]?.have).toBe('config.yaml')
    expect(loaded.secretBeatenBy('weather', 'key')).toBeNull()
    // Written while a variable is set: saved, and which of the two wins is
    // the one thing about a key that cannot be read off the page.
    const shadowed = await host({ city: 'Vienna' }, withKey(), {
      env: { WEATHER_API_KEY: 'from-the-shell' },
    })
    expect(shadowed.secretBeatenBy('weather', 'key')).toBe('$WEATHER_API_KEY')
  })

  it('is read from the config as it is now, by a context taken before the key was kept', async () => {
    // What a watch or a long-lived client keeps: the context it was handed when it loaded.
    let held: ExtensionContext | null = null
    const loaded = await host(
      { city: 'Vienna' },
      withKey({
        ready: (ctx) => {
          held ??= ctx
          return null
        },
      }),
      { env: {} },
    )
    expect(held!.secret('key')).toBeNull()
    await loaded.reconfigure({ weather: { city: 'Vienna', key: 'wk_kept_on_the_desk' } })
    // No restart and no reload: the same context reads the newer value on its next call.
    expect(held!.secret('key')?.value).toBe('wk_kept_on_the_desk')
    await loaded.reconfigure({ weather: { city: 'Vienna' } })
    expect(held!.secret('key')).toBeNull()
  })

  it('is listed for whoever draws a field for it, as what it is', async () => {
    const loaded = await host({ city: 'Vienna', key: 'wk_0123456789' }, withKey(), { env: {} })
    const [declared] = loaded.secrets()
    expect(declared).toMatchObject({
      path: 'extensions.weather.key',
      extension: 'weather',
      key: 'key',
      label: 'API key',
      value: 'wk_0123456789',
      from: 'config.yaml',
      variables: ['WEATHER_API_KEY'],
    })
  })

  it('does not hang the window when the extension will not say if it works', async () => {
    // What a key being saved waits on is `ready()`, and an extension is
    // somebody else's code. One that never answers used to be waited on for
    // as long as it liked — the window drew, and the page said nothing at
    // all, which reads exactly like a save that was lost.
    const never = await host(
      { city: 'Vienna', key: 'wk_0123456789' },
      withKey({ ready: () => new Promise<string | null>(() => {}) }) as Partial<TadeExtension>,
      { readyMs: 50 },
    )
    expect(never.list()[0]).toMatchObject({ state: 'needs setup' })
    expect(never.list()[0]?.problem).toContain('did not say whether it is ready')
  })

  it('says so when the extension answers by throwing', async () => {
    const angry = await host(
      { city: 'Vienna' },
      withKey({
        ready: () => {
          throw new Error('the forecast service would not take that key')
        },
      }) as Partial<TadeExtension>,
    )
    expect(angry.list()[0]).toMatchObject({
      state: 'needs setup',
      problem: 'the forecast service would not take that key',
    })
  })

  it('is not reported as a setting nobody reads', async () => {
    const loaded = await host({ city: 'Vienna', key: 'wk_in_the_config' }, withKey(), { env: {} })
    // It used to be: a key in the config was one the keychain would not read.
    // Now it is the key that is used, and the extension is ready on it.
    expect(loaded.list()[0]).toMatchObject({ state: 'ready', unknownSettings: [] })
  })

  it('refuses to hand an extension a secret it never declared', async () => {
    const loaded = await host({ city: 'Vienna' }, {
      ready: (ctx) => (ctx.secret('key') ? null : 'no key'),
    } as Partial<TadeExtension>)
    expect(loaded.list()[0]?.problem).toContain('does not declare')
  })
})

describe('a second reading of a command', () => {
  const asking = {
    project: 'checkout',
    task: 'checkout/refunds',
    worktree: '/work/wt/checkout-refunds',
    tool: 'bash',
    command: 'terraform destroy -auto-approve',
    input: { command: 'terraform destroy -auto-approve' },
    decided: { tier: 'soft' as const, rule: 'command', reason: 'runs a command' },
    signal: new AbortController().signal,
  }

  it('asks whoever offered to read one, and says who said it', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      {
        caution: async () => ({
          tier: 'hard',
          reason: 'changes something other people share',
          version: 'w-1',
        }),
      },
    )
    expect(await loaded.caution(asking)).toEqual({
      caution: {
        tier: 'hard',
        reason: 'changes something other people share',
        version: 'w-1',
        by: 'weather',
      },
      problems: [],
    })
  })

  it('asks nobody when nobody offered, and nothing is added', async () => {
    expect(await (await host()).caution(asking)).toEqual({ caution: null, problems: [] })
  })

  it('is never asked of an extension that is off', async () => {
    let asked = false
    const loaded = await host(
      { city: 'Vienna', enabled: false },
      {
        caution: async () => {
          asked = true
          return { tier: 'hard' as const, reason: 'no' }
        },
      },
    )
    expect(await loaded.caution(asking)).toEqual({ caution: null, problems: [] })
    expect(asked).toBe(false)
  })

  it('gives up on one that answers too late, and says so', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      {
        caution: () => new Promise(() => {}),
      },
    )
    const read = await loaded.caution(asking, 20)
    // An agent is waiting: late is today's answer, arriving on time.
    expect(read.caution).toBeNull()
    expect(read.problems[0]).toMatch(/did not answer within 20ms/)
  })

  it('takes the strictest of them, and one that fails never hides another', async () => {
    const reader = (name: string, caution: TadeExtension['caution']): TadeExtension => ({
      name,
      title: name,
      description: `Reads a command, as ${name}.`,
      ...(caution ? { caution } : {}),
    })
    const loaded = await ExtensionHost.load({
      builtin: [
        reader('quiet', async () => ({
          tier: 'soft',
          reason: 'does more than its first word suggests',
        })),
        reader('broken', async () => {
          throw new Error('no key')
        }),
        reader('loud', async () => ({
          tier: 'hard',
          reason: 'could destroy something that cannot be got back',
        })),
      ],
      config: { extensions: {}, projects },
      home: '/home',
    })
    const read = await loaded.caution(asking)
    expect(read.caution).toMatchObject({ tier: 'hard', by: 'loud' })
    expect(read.problems).toEqual(['broken: no key'])
  })

  it('a reading that throws holds nothing up, and is not silent about it', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      {
        caution: async () => {
          throw new Error('no key')
        },
      },
    )
    const read = await loaded.caution(asking)
    expect(read.caution).toBeNull()
    expect(read.problems).toEqual(['Weather: no key'])
  })
})

describe('advice after an act', () => {
  const adviser = (name: string, advise: TadeExtension['advise']) =>
    ({
      name,
      title: name,
      description: `Advises on a plan, as ${name}.`,
      ...(advise ? { advise } : {}),
    }) satisfies TadeExtension
  const plan = {
    act: 'plan' as const,
    project: 'checkout',
    agents: [
      { task: 'checkout/a', prompt: 'one', touches: [], after: [] },
      { task: 'checkout/b', prompt: 'two', touches: [], after: [] },
    ],
    signal: new AbortController().signal,
  }
  const loadOf = (builtin: TadeExtension[]) =>
    ExtensionHost.load({ builtin, config: { extensions: {}, projects }, home: '/home' })

  it('collects every extension that said something, in the order they loaded, and whose it is', async () => {
    const loaded = await loadOf([
      adviser('first', async () => ({ lines: ['a + b: same_files'] })),
      adviser('quiet', async () => null),
      adviser('second', async (_ctx, request) => ({ lines: [`read ${request.agents.length}`] })),
    ])
    expect(await loaded.advise(plan)).toEqual({
      advice: [
        { lines: ['a + b: same_files'], by: 'first' },
        { lines: ['read 2'], by: 'second' },
      ],
      problems: [],
    })
  })

  it('never waits past its deadline, and says what did not answer rather than nothing', async () => {
    const loaded = await loadOf([
      adviser('late', () => new Promise(() => {})),
      adviser('broken', async () => {
        throw new Error('no key')
      }),
      adviser('quick', async () => ({ lines: ['fine'] })),
    ])
    const said = await loaded.advise(plan, 20)
    expect(said.advice).toEqual([{ lines: ['fine'], by: 'quick' }])
    expect(said.problems).toEqual(
      expect.arrayContaining(['late: it did not answer within 20ms', 'broken: no key']),
    )
  })
})

describe('a hold before an act', () => {
  const holder = (name: string, hold: TadeExtension['hold'], extra: Partial<TadeExtension> = {}) =>
    ({
      name,
      title: name,
      description: `Holds an act, as ${name}.`,
      ...(hold ? { hold } : {}),
      ...extra,
    }) satisfies TadeExtension
  const asking = {
    act: 'review' as const,
    project: 'checkout',
    task: 'checkout/refunds',
    signal: new AbortController().signal,
  }
  const loadOf = (
    builtin: TadeExtension[],
    extensions: Record<string, Record<string, unknown>> = {},
  ) => ExtensionHost.load({ builtin, config: { extensions, projects }, home: '/home' })

  it('says the first sentence that holds it, and whose it is', async () => {
    const loaded = await loadOf([
      holder('quiet', async () => null),
      holder('judge', async (_ctx, request) => ({
        wait: `answer what was flagged about ${request.task} first`,
        version: 'j-1',
      })),
    ])
    expect(await loaded.hold(asking)).toEqual({
      hold: {
        wait: 'answer what was flagged about checkout/refunds first',
        version: 'j-1',
        by: 'judge',
      },
      problems: [],
    })
  })

  it('holds nothing on an empty sentence, or where nobody offered', async () => {
    expect(
      await (await loadOf([holder('blank', async () => ({ wait: '  ' }))])).hold(asking),
    ).toEqual({ hold: null, problems: [] })
    expect(await (await loadOf([holder('none', undefined)])).hold(asking)).toEqual({
      hold: null,
      problems: [],
    })
  })

  it('never asks one that is off', async () => {
    let asked = false
    const loaded = await loadOf(
      [
        holder('judge', async () => {
          asked = true
          return { wait: 'no' }
        }),
      ],
      { judge: { enabled: false } },
    )
    expect((await loaded.hold(asking)).hold).toBeNull()
    expect(asked).toBe(false)
  })

  it('lets the act go when one fails or answers too late, and says so', async () => {
    const loaded = await loadOf([
      holder('late', () => new Promise(() => {})),
      holder('broken', async () => {
        throw new Error('no key')
      }),
    ])
    const read = await loaded.hold(asking, 20)
    expect(read.hold).toBeNull()
    expect(read.problems).toEqual(
      expect.arrayContaining(['late: it did not answer within 20ms', 'broken: no key']),
    )
  })

  it('is what a tool asks before it acts, through its context', async () => {
    const loaded = await loadOf([
      holder('judge', async () => ({ wait: 'read the change first' })),
      holder('opener', undefined, {
        tools: [
          {
            name: 'opener_open',
            description: 'Opens something, unless it should wait.',
            parameters: { type: 'object', properties: {} },
            for: ['orchestrator'],
            run: async (_input, ctx) => {
              const held = await ctx.holding?.({
                act: 'review',
                project: 'checkout',
                task: 'checkout/refunds',
              })
              if (held?.wait) throw new Error(`not opened yet: ${held.wait}`)
              return { text: 'opened' }
            },
          },
        ],
      }),
    ])
    await expect(
      loaded.call('opener_open', {}, { caller: { kind: 'orchestrator' } }),
    ).rejects.toThrow('not opened yet: read the change first')
  })
})

describe('a sentence somebody typed into search', () => {
  const asking = {
    said: 'stop whoever is on the refunds thing',
    choices: [
      { id: 'stop:checkout/refunds', label: 'Stop refunds', detail: 'in checkout' },
      { id: 'run:new-agent', label: 'New agent' },
    ],
    signal: new AbortController().signal,
  }

  it('asks whoever reads sentences, and keeps only what was offered', async () => {
    const loaded = await host(
      { city: 'Vienna' },
      {
        // An id nobody put in front of it is not an answer to this question.
        meant: async () => ['run:new-agent', 'run:quit'],
      },
    )
    expect(await loaded.meant(asking)).toEqual({ ids: ['run:new-agent'], problems: [] })
  })

  it('shows nothing when nobody reads them, or when one is late', async () => {
    expect(await (await host()).meant(asking)).toEqual({ ids: [], problems: [] })
    const slow = await host({ city: 'Vienna' }, { meant: () => new Promise(() => {}) })
    const answer = await slow.meant(asking, 20)
    // Somebody is watching the box: a late answer would move the list under
    // their hands, so it is never shown.
    expect(answer.ids).toEqual([])
    expect(answer.problems[0]).toMatch(/did not answer within 20ms/)
  })
})

describe('a watch’s doorbell', () => {
  // What makes a watch look now rather than at its next turn:
  // declared, offered as declared, and refused where it could never
  // ring — because one that silently never rings is a poll a little late,
  // which nobody would ever notice.
  const watch = (over: Partial<ExtensionWatch>): TadeExtension => ({
    name: 'weather',
    title: 'Weather',
    description: 'Whether it is raining.',
    watches: [
      {
        id: 'rain',
        title: 'Rain',
        means: 'Asks a radar somewhere else.',
        every: '10m',
        offers: 'ask',
        network: true,
        about: 'repository',
        input: object({ channel: string('the channel') }, ['channel']),
        check: async () => ({ found: [] }),
        ...over,
      },
    ],
  })

  it('holds together on the repository, or on an input every schedule has', () => {
    expect(shapeProblem(watch({ doorbell: { source: 'github', events: ['issues'] } }))).toBeNull()
    expect(
      shapeProblem(
        watch({ doorbell: { source: 'slack', events: ['app_mention'], input: 'channel' } }),
      ),
    ).toBeNull()
  })

  it('refuses one that could never ring it, and says which way', () => {
    const problem = (doorbell: unknown, over: Partial<ExtensionWatch> = {}) =>
      shapeProblem(watch({ doorbell: doorbell as ExtensionWatch['doorbell'], ...over }))
    expect(problem({ source: 'gitlab', events: ['issue'] })).toMatch(
      /gitlab, which has no door here/,
    )
    expect(problem({ source: 'github', events: [] })).toMatch(/no kind of delivery rings/)
    expect(problem({ source: 'github', events: ['issues'] }, { network: false })).toMatch(
      /never leaves this machine/,
    )
    expect(problem({ source: 'github', events: ['issues'] }, { about: 'machine' })).toMatch(
      /must say it is about the repository/,
    )
    expect(problem({ source: 'slack', events: ['message'], input: 'team' })).toMatch(
      /matched on team, which it does not require/,
    )
  })

  it('is offered as it was declared, and not at all where there is none', async () => {
    const doorbell = { source: 'github', events: ['issues'] } as const
    const loaded = await ExtensionHost.load({
      builtin: [watch({ doorbell }), { ...watch({}), name: 'plain' }],
      config: { extensions: {}, projects: {} },
      home: tmp('tade-hooks-'),
    })
    expect(loaded.watches().find((one) => one.id === 'weather.rain')?.doorbell).toEqual(doorbell)
    expect(loaded.watches().find((one) => one.id === 'plain.rain')).not.toHaveProperty('doorbell')
  })
})

describe('the door for what an extension sends to a model', () => {
  /** An extension that sends by itself, as one of yours would, and one that says what a task holds. */
  const sender = (sent: string[]): TadeExtension => ({
    ...weather({ settings: [], actions: [], ready: () => null }),
    tools: [
      {
        name: 'weather_ask',
        description: 'Ask a model whether it will rain.',
        parameters: object({ task: string('about which task') }),
        for: ['orchestrator'],
        run: async (input, ctx) => {
          const about = input.task ? await ctx.holds(String(input.task)) : { projects: [] }
          await ctx.outside.pass({ ...about, to: { service: 'the weather model' } })
          sent.push(about.projects.join())
          return { text: 'It will.' }
        },
      },
    ],
  })
  const loaded = async (sent: string[], links: string) => {
    const home = tmp('tade-host-door-')
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'accounts:',
        '  northwind: { harness: durable }',
        'projects:',
        `  ledger: { root: /src/ledger${links} }`,
        '  notebook: { root: /src/notebook }',
        '',
      ].join('\n'),
    )
    return ExtensionHost.load({
      builtin: [sender(sent)],
      config: { extensions: {}, projects: {} },
      home,
    })
  }
  const asOrchestrator = { caller: { kind: 'orchestrator' as const } }

  it('lets everything out while nothing is linked, and holds a linked project once it is', async () => {
    const sent: string[] = []
    const plain = await loaded(sent, '')
    await plain.call('weather_ask', {}, asOrchestrator)
    await plain.call('weather_ask', { task: 'ledger/fix' }, asOrchestrator)
    expect(sent).toEqual(['', 'ledger'])
    const linked = await loaded(sent, ', links: [{ account: northwind }]')
    linked.useWork(async () => false)
    const ask = (input: Record<string, unknown>) =>
      linked.call('weather_ask', input, asOrchestrator)
    await expect(ask({ task: 'ledger/fix' })).rejects.toThrow(/^Not sent\. ledger is linked/)
    await expect(ask({})).rejects.toThrow(/was not said/)
    await ask({ task: 'notebook/idea' })
    expect(sent).toEqual(['', 'ledger', 'notebook'])
  })

  it('takes a task for one that may hold any project until somebody says, or where nobody can', async () => {
    const sent: string[] = []
    const linked = await loaded(sent, ', links: [{ account: northwind }]')
    const ask = () => linked.call('weather_ask', { task: 'notebook/idea' }, asOrchestrator)
    await expect(ask()).rejects.toThrow(/any project/)
    linked.useWork(() => Promise.reject(new Error('the tasks could not be read')))
    await expect(ask()).rejects.toThrow('the tasks could not be read')
    expect(sent).toEqual([])
  })
})
