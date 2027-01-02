import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Config, ConfigSchema } from '@tade/core'
import { sentryExtension } from '@tade/extension-sentry'
import { ExtensionHost } from '@tade/extensions-core'
import { CATALOGUE } from '@tade/mcp-core'
import type { Workbench } from '@tade/workbench'
import { recordConfigChanges } from '@tade/workbench/config-changes'
import { describe, expect, it } from 'vitest'
import { parse, stringify } from 'yaml'
import type { AppState } from '../../src/model.ts'
import type { McpServerShown } from '../../src/panels/extensions/state.ts'
import { type FakeTerminal, type Repo, screenOf, until, windowUnderTest } from './harness.ts'

// The page an extension says what it is for on, running one, turning one off,
// setting one up, and what it keeps in the bar along the bottom.

/**
 * The catalogue's Sentry server, as the window is handed one.
 *
 * Read off the shipped catalogue rather than written out here, because the
 * overlap these tests are about is the catalogue's own: `sentry` is the name of
 * Tade's Sentry extension and of this server both, and a copy of that claim
 * would go stale without anything failing. What differs by machine — whether
 * anybody decided about it, and whether it is on — is what the config says.
 */
function sentryServer(config: Config): McpServerShown {
  const entry = CATALOGUE.find((one) => one.name === 'sentry')
  if (!entry) throw new Error('the catalogue has no Sentry server in it')
  const written = config.mcp.servers[entry.name]
  const overridden =
    written !== undefined &&
    Object.entries(written).some(([key, value]) => key !== 'enabled' && value !== undefined)
  return {
    name: entry.name,
    title: entry.title,
    description: entry.description,
    workflow: entry.workflow,
    on: written?.enabled === true,
    from: overridden ? 'both' : 'catalogue',
    decided: written !== undefined,
    problem: null,
    how: entry.url ?? '',
    install: null,
    note: entry.note ?? null,
    asked: null,
    tools: [],
    dropped: [],
    fetches: false,
    auth: entry.auth ?? 'none',
    signedIn: false,
  }
}

/** What the config says now, which is the only place a switch is written down. */
function written(home: string): {
  extensions?: Record<string, { enabled?: boolean; key?: string; oauth?: unknown }>
  mcp?: { servers?: Record<string, { enabled?: boolean }> }
} {
  return parse(readFileSync(join(home, 'config.yaml'), 'utf8'))
}

/**
 * The `config_changed` lines the window has written, once there are `count`:
 * a switch is written down like a change from Settings — what it was, what it
 * is and who asked — and the line follows the write rather than holding it up.
 */
async function changes(client: Workbench, count: number): Promise<Record<string, unknown>[]> {
  const read = async () =>
    (await client.events({ types: ['config_changed'] })).map(
      // Without the stamp the journal puts on every setting's line (`setting-stamps.ts`).
      ({ detail: { hlc: _hlc, over: _over, ...said } }) => said,
    )
  await until(`${count} config_changed lines`, async () => (await read()).length >= count)
  return read()
}

describe('the window, and its extensions', () => {
  let terminal: FakeTerminal
  let client: Workbench
  let repo: Repo
  let home: string
  const { start, click, find } = windowUnderTest((wired) => {
    terminal = wired.terminal
    client = wired.client
    repo = wired.repo
    home = wired.home
  })

  it('lists a tool Tade wrote for itself, off, and turning it on is written down for next start', async () => {
    terminal.columns = 120
    terminal.rows = 50
    const root = join(home, 'extensions')
    mkdirSync(root, { recursive: true })
    writeFileSync(
      join(root, 'standup.ts'),
      '// Reads out what each agent did yesterday.\nexport default function () {}\n',
    )
    await start({
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        orchestrator: { extensions: root },
      }),
      written: () => [
        {
          name: 'standup',
          why: 'Reads out what each agent did yesterday.',
          path: join(root, 'standup.ts'),
        },
      ],
    })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('what Tade wrote, off', () =>
      screenOf(terminal.written).some((row) => row.includes('standup') && row.includes('off')),
    )
    // Nothing was run to show it: what it is for is read out of the file.
    expect(
      screenOf(terminal.written).some((row) =>
        row.includes('Reads out what each agent did yesterday.'),
      ),
    ).toBe(true)
    const on = find('Turn on ]')
    click(on.col + 2, on.row)
    await until('it says when it will run', () =>
      screenOf(terminal.written).some((row) =>
        row.includes('standup is on — it loads the next time Tade starts'),
      ),
    )
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain('enabled: true')
    expect(await changes(client, 1)).toEqual([
      { path: 'extensions.standup.enabled', was: '', now: 'true', by: 'window' },
    ])
  })

  // Tade's Sentry extension and the catalogue's Sentry server are both called
  // `sentry`, and they are not the same thing: the extension reads your errors
  // through the Sentry API, the server is somebody else's program with tools of
  // its own. Which switch a button is, is the row's own to say — asking by name
  // turned the server on from the extension's page and left the extension off,
  // where no further press could reach it.
  it('turns the Sentry extension on, and not the Sentry server of the same name', async () => {
    terminal.columns = 120
    terminal.rows = 50
    const settings = {
      projects: { app: { root: repo.root } },
      extensions: { sentry: { enabled: false } },
      mcp: { servers: { sentry: { enabled: false } } },
    }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const extensions = await ExtensionHost.load({
      builtin: [sentryExtension],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      // Never the machine's own: whoever runs the suite may have a Sentry token
      // in their shell, and what the extension needs is not what is being asked.
      env: {},
    })
    await start({ config, extensions, mcpServers: (now) => [sentryServer(now)] })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    // The off server is inside MCP servers, not a second row beside the
    // extension. One name is a prefix of the other, so the extension's row is
    // found by its own mark rather than by a name alone.
    await until('the extension row', () =>
      screenOf(terminal.written).some((row) => row.includes('○ Sentry') && !row.includes('(MCP)')),
    )
    expect(screenOf(terminal.written).some((row) => row.includes('○ Sentry (MCP)'))).toBe(false)
    const rows = screenOf(terminal.written)
    const at = rows.findIndex((row) => row.includes('○ Sentry') && !row.includes('(MCP)'))
    click((rows[at]?.indexOf('○ Sentry') ?? 0) + 2, at)
    await until('the extension, in full', () =>
      screenOf(terminal.written).some((row) => row.includes('Sentry  built-in')),
    )
    // The extension's own switch, which is the first button on its page: what
    // it offers to watch has a Turn on of its own further down, and `find`
    // takes the lowest line a label is on.
    const page = screenOf(terminal.written)
    const switched = page.findIndex((row) => row.includes('Turn on ]'))
    click((page[switched]?.indexOf('Turn on ]') ?? 0) + 2, switched)
    await until('the extension on', () =>
      screenOf(terminal.written).some((row) => row.includes('Sentry is on')),
    )
    const after = written(home)
    expect(after.extensions?.sentry?.enabled).toBe(true)
    // And the server it shares a name with was left exactly as it was.
    expect(after.mcp?.servers?.sentry?.enabled).toBe(false)
    expect(await changes(client, 1)).toEqual([
      { path: 'extensions.sentry.enabled', was: 'false', now: 'true', by: 'window' },
    ])
  })

  it('turns an off server on from the MCP servers group, which is the server’s own switch', async () => {
    terminal.columns = 120
    terminal.rows = 50
    const settings = {
      projects: { app: { root: repo.root } },
      mcp: { servers: { sentry: { enabled: false } } },
    }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const extensions = await ExtensionHost.load({
      builtin: [],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      env: {},
    })
    await start({ config, extensions, mcpServers: (now) => [sentryServer(now)] })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('the extensions page', () =>
      screenOf(terminal.written).some((row) => row.includes('MCP servers')),
    )
    const group = find('MCP servers')
    click(group.col + 1, group.row)
    await until('the off server inside its group', () =>
      screenOf(terminal.written).some((row) => row.includes('○ Sentry (MCP)')),
    )
    // A catalogue server with only an off decision has no custom entry to
    // remove, so its row offers Turn on and not Remove.
    expect(screenOf(terminal.written).some((row) => row.includes('Remove ]'))).toBe(false)
    const on = find('Turn on ]')
    click(on.col + 2, on.row)
    await until('it connects next start', () =>
      screenOf(terminal.written).some((row) => row.includes('sentry is on — it connects')),
    )
    const after = written(home)
    expect(after.mcp?.servers?.sentry?.enabled).toBe(true)
    // One switch, and it is the server's: `extensions.mcp-sentry` is not a
    // second question, so nothing was written under it.
    expect(after.extensions?.['mcp-sentry']).toBeUndefined()
    expect(await changes(client, 1)).toEqual([
      { path: 'mcp.servers.sentry.enabled', was: 'false', now: 'true', by: 'window' },
    ])
  })

  it('removes a custom server only after its whole deletion is read, with sessions closed first', async () => {
    terminal.columns = 120
    terminal.rows = 50
    const configPath = join(home, 'config.yaml')
    const settings = {
      projects: { app: { root: repo.root } },
      extensions: { 'mcp-unsampled': { key: 'pasted-secret' } },
      mcp: {
        servers: {
          unsampled: {
            url: 'https://mcp.invalid/mcp',
            key_env: 'UNSAMPLED_TOKEN',
            enabled: false,
          },
        },
      },
    }
    writeFileSync(configPath, stringify(settings))
    const before = readFileSync(configPath, 'utf8')
    const config = ConfigSchema.parse(settings)
    const extensions = await ExtensionHost.load({
      builtin: [],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      env: {},
    })
    const shown = (now: Config, on: boolean): McpServerShown => ({
      name: 'unsampled',
      title: 'Unsampled',
      description: 'A server somebody added.',
      workflow: [],
      on,
      from: 'yours',
      decided: true,
      problem: null,
      how: now.mcp.servers.unsampled?.url ?? '',
      install: null,
      note: null,
      asked: null,
      tools: [],
      dropped: [],
      fetches: false,
      auth: 'env',
      signedIn: false,
    })
    const ended: string[] = []
    process.env.UNSAMPLED_TOKEN = 'from-the-environment'
    try {
      await start({
        config,
        extensions,
        mcpServers: (now) =>
          now.mcp.servers.unsampled ? [shown(now, now.mcp.servers.unsampled.enabled === true)] : [],
        endServers: async () => {
          // This is the awaited shutdown in removal's first phase. The entry
          // is gone, but neither kind of credential may be gone yet.
          const at = written(home)
          ended.push(
            `${at.mcp?.servers?.unsampled ? 'entry kept' : 'entry gone'}: ${at.extensions?.['mcp-unsampled']?.key ? 'key kept' : 'key gone'}`,
          )
        },
      })
      await until('the rail’s foot', () =>
        screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
      )
      const button = find('[ ▦ ]')
      click(button.col + 1, button.row)
      await until('the extensions page', () =>
        screenOf(terminal.written).some((row) => row.includes('MCP servers')),
      )
      const group = find('MCP servers')
      click(group.col + 1, group.row)
      await until('the custom server in its group', () =>
        screenOf(terminal.written).some((row) => row.includes('○ Unsampled')),
      )
      ended.length = 0
      let remove = find('Remove ]')
      click(remove.col + 2, remove.row)
      await until('the exact deletion', () =>
        screenOf(terminal.written).some((row) => row.includes('Remove Unsampled?')),
      )
      const rows = screenOf(terminal.written)
      // Its own columns alone, its lines joined: where they wrap follows how long the home's path
      // is, which is another length on every machine.
      const top = rows.findIndex((row) => row.includes('Remove Unsampled?'))
      const from = (rows[top] ?? '').lastIndexOf(
        '╭',
        (rows[top] ?? '').indexOf('Remove Unsampled?'),
      )
      const to = (rows[top] ?? '').indexOf('╮', from)
      const explanation = rows
        .slice(top + 1)
        .map((row) => row.slice(from + 1, to).trim())
        .join(' ')
      expect(explanation).toContain(`the whole mcp.servers.unsampled entry in ${configPath}`)
      expect(explanation).toContain('the pasted key at extensions.mcp-unsampled.key')
      expect(explanation).toContain('no environment variable, which is never deleted')
      expect(explanation).not.toContain('pasted-secret')

      // Keep is a real press, not a different route around the confirmation.
      const keep = find('Keep it ]')
      click(keep.col + 2, keep.row)
      await until('the panel kept closed', () =>
        screenOf(terminal.written).every((row) => !row.includes('Remove Unsampled?')),
      )
      expect(readFileSync(configPath, 'utf8')).toBe(before)
      expect(ended).toEqual([])

      // A screen whose revision moved cannot delete on its old confirmation.
      remove = find('Remove ]')
      click(remove.col + 2, remove.row)
      await until('the first question again', () =>
        screenOf(terminal.written).some((row) => row.includes('Remove Unsampled?')),
      )
      const moved = parse(before) as {
        projects: typeof settings.projects
        extensions: Record<string, { enabled?: boolean; key?: string }>
        mcp: typeof settings.mcp
      }
      moved.extensions.other = { enabled: true }
      writeFileSync(configPath, stringify(moved))
      terminal.press('\t')
      terminal.press('\r')
      await until('the moved revision refused', () =>
        screenOf(terminal.written).some((row) =>
          row.includes('changed since your screen showed it'),
        ),
      )
      expect(written(home).mcp?.servers?.unsampled).toBeDefined()
      expect(written(home).extensions?.['mcp-unsampled']?.key).toBe('pasted-secret')
      const keepMoved = find('Keep it ]')
      click(keepMoved.col + 2, keepMoved.row)
      await until('the moved question closed', () =>
        screenOf(terminal.written).every((row) => !row.includes('Remove Unsampled?')),
      )

      // Reopen on the new revision, then use only the keyboard: Tab chooses
      // Remove, Enter submits. Ordinary reloads from the external write are
      // not the awaited shutdown this removal is about.
      remove = find('Remove ]')
      click(remove.col + 2, remove.row)
      await until('the fresh question', () =>
        screenOf(terminal.written).some((row) => row.includes('Remove Unsampled?')),
      )
      ended.length = 0
      terminal.press('\t')
      terminal.press('\r')
      await until('the custom entry and its key gone', () => {
        const after = written(home)
        return (
          after.mcp?.servers?.unsampled === undefined &&
          after.extensions?.['mcp-unsampled']?.key === undefined &&
          after.extensions?.['mcp-unsampled']?.oauth === undefined
        )
      })
      expect(process.env.UNSAMPLED_TOKEN).toBe('from-the-environment')
      expect(ended).toEqual(['entry gone: key kept'])
      await until('the row reread out of the page', () =>
        screenOf(terminal.written).every((row) => !row.includes('○ Unsampled')),
      )
      expect(await changes(client, 2)).toEqual([
        { path: 'mcp.servers.unsampled', was: 'set', now: '', by: 'window' },
        {
          path: 'extensions.mcp-unsampled.key',
          was: 'set',
          now: 'not set',
          by: 'window',
        },
      ])
    } finally {
      delete process.env.UNSAMPLED_TOKEN
    }
  })

  /**
   * A hosted server whose only sign-in is a browser flow, on and with none
   * kept: the row the Connect press is drawn on.
   */
  const hostedServer = (): McpServerShown => ({
    name: 'hosted',
    title: 'Hosted',
    description: 'A hosted server.',
    workflow: [],
    on: true,
    from: 'yours',
    decided: true,
    problem: 'hosted needs you to sign in first',
    how: 'https://mcp.invalid/mcp',
    install: null,
    note: null,
    asked: null,
    tools: [],
    dropped: [],
    fetches: false,
    auth: 'oauth',
    signedIn: false,
  })

  it('signs a browser server in from its Connect press, and says what came of it', async () => {
    terminal.columns = 120
    terminal.rows = 50
    const settings = {
      projects: { app: { root: repo.root } },
      mcp: { servers: { hosted: { enabled: true } } },
    }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const extensions = await ExtensionHost.load({
      builtin: [],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      env: {},
    })
    const connected: string[] = []
    await start({
      config,
      extensions,
      mcpServers: () => [hostedServer()],
      connectServer: async (name) => {
        connected.push(name)
      },
    })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('the server, as a row of its own', () =>
      screenOf(terminal.written).some((row) => row.includes('Hosted')),
    )
    const connect = find('Connect ]')
    click(connect.col + 2, connect.row)
    await until('it says the sign-in is kept', () =>
      screenOf(terminal.written).some((row) => row.includes('hosted is connected')),
    )
    expect(connected).toEqual(['hosted'])
  })

  it('says a browser server has no door where the window has none', async () => {
    terminal.columns = 120
    terminal.rows = 50
    const settings = {
      projects: { app: { root: repo.root } },
      mcp: { servers: { hosted: { enabled: true } } },
    }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const extensions = await ExtensionHost.load({
      builtin: [],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      env: {},
    })
    await start({ config, extensions, mcpServers: () => [hostedServer()] })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('the server, as a row of its own', () =>
      screenOf(terminal.written).some((row) => row.includes('Hosted')),
    )
    const connect = find('Connect ]')
    click(connect.col + 2, connect.row)
    await until('it says there is no door', () =>
      screenOf(terminal.written).some((row) => row.includes('this window has no door for it')),
    )
  })

  /**
   * A window opened with the catalogue's Sentry server on, brokered as it
   * opened with one tool, and what it was asked to end — the sessions the
   * broker holds, which is `endServers`'s to reach.
   */
  const sentryRunning = async () => {
    terminal.columns = 120
    terminal.rows = 50
    const settings = {
      projects: { app: { root: repo.root } },
      mcp: { servers: { sentry: { enabled: true } } },
    }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const search = {
      name: 'mcp_sentry_search_issues',
      description: 'Search issues.',
      parameters: { type: 'object' as const, properties: {} },
      for: ['agent' as const, 'orchestrator' as const],
      run: async () => ({ text: 'two issues' }),
    }
    const extensions = await ExtensionHost.load({
      brokered: [
        { name: 'mcp-sentry', title: 'Sentry (MCP)', description: 'Sentry.', tools: [search] },
      ],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      env: {},
    })
    const ended: (boolean | undefined)[] = []
    await start({
      config,
      extensions,
      mcpServers: (now) => [sentryServer(now)],
      endServers: async (servers) => void ended.push(servers.sentry?.enabled),
    })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const refused = () =>
      expect(
        extensions.call(search.name, {}, { caller: { kind: 'orchestrator' } }),
      ).rejects.toThrow('Sentry (MCP) is off: turned off')
    return { settings, extensions, ended, refused }
  }

  // The page says its tools stop being offered, and an agent launched while it
  // was on still has the name: the window has to refuse it, not a restart.
  it('turns a running server off from its page, and its tools stop at once', async () => {
    const { extensions, ended, refused } = await sentryRunning()
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('the server, running', () =>
      screenOf(terminal.written).some((row) => row.includes('Sentry (MCP)  mcp')),
    )
    const off = find('Turn off ]')
    click(off.col + 2, off.row)
    await until('it says its tools stop', () =>
      screenOf(terminal.written).some((row) => row.includes('sentry is off — its session ends')),
    )
    expect(written(home).mcp?.servers?.sentry?.enabled).toBe(false)
    expect(extensions.specs('agent')).toEqual([])
    await refused()
    // And its session is ended with it, rather than when Tade quits.
    expect(ended).toContain(false)
    // What the page says of it now is what is true: it was connected.
    await until('it says it is disconnected', () =>
      screenOf(terminal.written).some((row) =>
        row.includes('off — turned off since Tade started, and disconnected'),
      ),
    )
  })

  // `tade mcp disable` while this window holds the journal: its line waits in
  // the spool for the window's beat, which writes it down and takes the server
  // off the way the page's own switch does — then and there, not at a restart.
  it('turns a server off that a terminal turned off, on its next beat', async () => {
    const { settings, extensions, ended, refused } = await sentryRunning()
    expect(extensions.specs('agent')).toHaveLength(1)
    const path = join(home, 'config.yaml')
    writeFileSync(
      path,
      stringify({ ...settings, mcp: { servers: { sentry: { enabled: false } } } }),
    )
    const change = { path: 'mcp.servers.sentry.enabled', was: 'true', now: 'false', by: 'cli' }
    expect(await recordConfigChanges(home, [change])).toBe('spool')
    await until('the server off', () => extensions.specs('agent').length === 0)
    await refused()
    expect(ended).toContain(false)
    expect((await changes(client, 1))[0]).toMatchObject(change)
  })

  // `tade extensions disable` while this window holds the journal: taken on
  // the beat as the page's own switch takes it — off at once, its tools no
  // longer offered, and the orchestrator started again on what is left.
  it('turns an extension off that a terminal turned off, on its next beat', async () => {
    const path = join(home, 'config.yaml')
    const settings = { projects: { app: { root: repo.root } } }
    writeFileSync(path, stringify(settings))
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'clock',
          title: 'Clock',
          description: 'The time.',
          tools: [
            {
              name: 'clock_now',
              description: 'The time.',
              parameters: { type: 'object', properties: {} },
              for: ['orchestrator'],
              run: async () => ({ text: 'noon' }),
            },
          ],
        },
      ],
      config: { extensions: {}, projects: settings.projects },
      home,
    })
    let restarted = 0
    await start({
      extensions,
      restartThinker: async () => {
        restarted++
      },
    })
    expect(extensions.specs('orchestrator')).toHaveLength(1)
    writeFileSync(path, stringify({ ...settings, extensions: { clock: { enabled: false } } }))
    const change = { path: 'extensions.clock.enabled', was: '', now: 'false', by: 'cli' }
    expect(await recordConfigChanges(home, [change])).toBe('spool')
    await until('the extension off', () => extensions.specs('orchestrator').length === 0)
    await until('the orchestrator started again on what is left', () => restarted === 1)
    expect((await changes(client, 1))[0]).toMatchObject(change)
  })

  it('runs an extension from its panel, and shows it working and what it said', async () => {
    terminal.columns = 120
    terminal.rows = 40
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining where a project lives.',
          tools: [
            {
              name: 'weather_now',
              description: 'Is it raining.',
              parameters: { type: 'object', properties: { project: { type: 'string' } } },
              for: ['orchestrator'],
              run: async (input, ctx) => {
                ctx.progress('looking outside')
                return { text: `Dry over **${String(input.project)}** today.` }
              },
            },
          ],
          actions: [{ id: 'now', title: 'Is it raining?', tool: 'weather_now', project: true }],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    await start({ extensions })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('the panel, on the one extension there is', () =>
      screenOf(terminal.written).some((row) => row.includes('Weather  built-in')),
    )
    // Tab moves into what it offers, which starts on what it can do rather
    // than on turning it off; enter runs it for the project you are in.
    terminal.press('\t')
    terminal.press('\r')
    await until('its answer in the conversation', () =>
      screenOf(terminal.written).some((row) => row.includes('Dry over app today.')),
    )
    expect(screenOf(terminal.written).some((row) => row.includes('✓ weather now · app'))).toBe(true)
  })

  it('installs what an extension is missing in a terminal in front of you, then says it is ready', async () => {
    terminal.columns = 120
    terminal.rows = 40
    // What it is missing is a file a real shell makes: the install command is
    // typed and run, and `ready()` reads the file it wrote.
    const marker = join(home, 'forecast-installed')
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining where a project lives.',
          ready: () => (existsSync(marker) ? null : 'the forecast program is not installed'),
          install: () =>
            existsSync(marker) ? null : { title: 'Install forecast', command: `touch '${marker}'` },
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('the install button', () => terminal.written.includes('Install forecast'))
    const install = find('Install forecast')
    click(install.col + 1, install.row)
    // Ready, asked again once the command said it ended — nothing restarted.
    await until('ready, asked again', () => extensions.list()[0]?.state === 'ready')
    expect(existsSync(marker)).toBe(true)
    expect(extensions.list()[0]).toMatchObject({ install: null })
    // Said in the conversation, under the terminal it ran in, which stays in front.
    const said = () =>
      JSON.stringify(
        (window as unknown as { wire: { state: AppState } }).wire.state.transcript.entries,
      )
    await until('what came of it, in the conversation', () =>
      said().includes('Install forecast finished. Weather is ready.'),
    )
  })

  it('turns an extension off, and sets one up from the guide it gives', async () => {
    terminal.columns = 120
    terminal.rows = 50
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          settings: [{ key: 'city', kind: 'string', means: 'where' }],
          ready: (ctx) => (ctx.settings.city ? null : 'which city?'),
          setup: () => ({
            guide: ['Say which **city** to look at.'],
            fields: [
              { key: 'city', label: 'City', kind: 'text', choices: async () => ['Vienna', 'Graz'] },
            ],
          }),
        },
        {
          name: 'clock',
          title: 'Clock',
          description: 'The time.',
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    await start({ extensions })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('the panel, with both of them listed', () =>
      screenOf(terminal.written).some((row) => row.includes('◐ Weather')),
    )

    // The clock is on; clicking its name shows it, and turning it off writes
    // that down. Only the one you are looking at has buttons, so there is one
    // "Turn off" on the screen and it is the clock's.
    const clock = find('● Clock')
    click(clock.col + 2, clock.row)
    await until('the clock, in full', () =>
      screenOf(terminal.written).some((row) => row.includes('Clock  built-in')),
    )
    const turnOff = find('Turn off ]')
    click(turnOff.col + 2, turnOff.row)
    await until('the clock off', () =>
      screenOf(terminal.written).some((row) => row.includes('○ Clock')),
    )
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain('enabled: false')

    // Weather needs setting up: its guide, what it offers, and saving checks it.
    const weather = find('◐ Weather')
    click(weather.col + 2, weather.row)
    await until('what it needs', () =>
      screenOf(terminal.written).some((row) => row.includes('which city?')),
    )
    const setup = find('Set up… ]')
    click(setup.col + 2, setup.row)
    await until('the guide and its choices', () =>
      screenOf(terminal.written).some((row) => row.includes('Graz ]')),
    )
    const graz = find('Graz ]')
    click(graz.col + 1, graz.row)
    const save = find('Save and check ]')
    click(save.col + 2, save.row)
    await until('ready', () =>
      screenOf(terminal.written).some((row) => row.includes('Saved. Weather is ready.')),
    )
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain('city: Graz')
  })

  // Amir typed his Sentry projects into one line, pressed save, and the config
  // still said `projects: {}`: a part with no `=` was dropped without a word, so
  // `vrolta-web, vrolta-platform` was written as nothing and said Saved. A map
  // is a row per project now, the open ones offered, and a row that cannot be
  // read refuses the save with the reason on the page.
  it('fills in which Sentry projects a project reports to, a row each, and refuses a half-filled one', async () => {
    terminal.columns = 120
    terminal.rows = 50
    const settings = {
      projects: { 'vrolta-platform': { root: repo.root } },
      extensions: { sentry: { enabled: true, token: 'sntryu_x', org: 'acme', projects: {} } },
    }
    writeFileSync(join(home, 'config.yaml'), stringify(settings))
    const config = ConfigSchema.parse(settings)
    const extensions = await ExtensionHost.load({
      builtin: [sentryExtension],
      config: { extensions: config.extensions, projects: config.projects },
      home,
      env: {},
    })
    await start({ config, extensions })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('Sentry, in full', () =>
      screenOf(terminal.written).some((row) => row.includes('Sentry  built-in')),
    )
    const open = find('Settings… ]')
    click(open.col + 2, open.row)
    // The open project is offered as a row to add, and nothing is filled in.
    await until('the project offered', () =>
      screenOf(terminal.written).some((row) => row.includes('+ vrolta-platform ]')),
    )
    const add = find('+ vrolta-platform ]')
    click(add.col + 2, add.row)
    // The keyboard is on what goes beside it, so typing fills that in.
    for (const char of 'vrolta-platform vrolta-staff') terminal.press(char)
    await until('the row filled in', () =>
      screenOf(terminal.written).some((row) => row.includes('vrolta-platform vrolta-staff')),
    )
    let save = find('Save and check ]')
    click(save.col + 2, save.row)
    await until('saved', () => screenOf(terminal.written).some((row) => row.includes('Saved.')))
    expect(written(home).extensions?.sentry).toMatchObject({
      projects: { 'vrolta-platform': ['vrolta-platform', 'vrolta-staff'] },
    })
    expect(await changes(client, 1)).toEqual([
      expect.objectContaining({ path: 'extensions.sentry.projects', by: 'window' }),
    ])

    // A row with a name and nothing beside it is refused, saying which, and
    // nothing is written: not the row, and not what was there before it.
    const another = find('+ Another ]')
    click(another.col + 2, another.row)
    for (const char of 'staff') terminal.press(char)
    save = find('Save and check ]')
    click(save.col + 2, save.row)
    await until('the reason', () =>
      screenOf(terminal.written).some((row) =>
        row.includes('Projects: staff has nothing beside it'),
      ),
    )
    expect(written(home).extensions?.sentry).toMatchObject({
      projects: { 'vrolta-platform': ['vrolta-platform', 'vrolta-staff'] },
    })
  })

  it('takes a pasted key into the config, in plain sight, and works on it', async () => {
    terminal.columns = 120
    terminal.rows = 50
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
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
          setup: () => ({
            guide: ['Paste the key from the console.'],
            fields: [{ key: 'key', label: 'API key', kind: 'secret' }],
          }),
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
      env: {},
    })
    await start({ extensions })
    await until('the rail’s foot', () =>
      screenOf(terminal.written).some((row) => row.includes('[ ▦ ]')),
    )
    const button = find('[ ▦ ]')
    click(button.col + 1, button.row)
    await until('the panel, on the one that wants setting up', () =>
      screenOf(terminal.written).some((row) => row.includes('Weather  built-in')),
    )
    const setup = find('Set up… ]')
    click(setup.col + 2, setup.row)
    await until('the field', () =>
      screenOf(terminal.written).some((row) => row.includes('API key')),
    )
    for (const char of 'wk_0123456789') terminal.press(char)
    // Drawn as it is typed: a key you cannot read is a key you cannot check
    // against the console that issued it.
    await until('the key as it is typed', () =>
      screenOf(terminal.written).some((row) => row.includes('wk_0123456789')),
    )
    const save = find('Save and check ]')
    click(save.col + 2, save.row)
    await until('ready', () =>
      screenOf(terminal.written).some((row) => row.includes('Weather is ready')),
    )
    // Written into the config, under the setting it is.
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain('wk_0123456789')
    // And written down as a change like any other — that a key was set, and by
    // whom, and never the key: the journal this window has been keeping all
    // along holds none of it.
    expect(await changes(client, 1)).toEqual([
      { path: 'extensions.weather.key', was: 'not set', now: 'set', by: 'window' },
    ])
    expect(readFileSync(join(home, 'events.jsonl'), 'utf8')).not.toContain('wk_0123456789')
  })

  it('draws a row an extension keeps as two rows, and clicks it open', async () => {
    terminal.columns = 140
    terminal.rows = 40
    let asked = 0
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'forge',
          title: 'Reviews',
          description: 'What is out for review.',
          lists: [
            {
              id: 'open',
              title: 'REVIEWS',
              every: '60s',
              rows: async () => [
                {
                  id: 'acme/api#412',
                  label: '#412',
                  title: 'retry refunds once',
                  marks: [{ text: 'open' }],
                  figures: [{ text: '✗ checks', tone: 'bad' as const }],
                  // Three hours before the window's own clock, so the row says
                  // an elapsed figure it worked out as it drew.
                  age: { since: Date.now() - 3 * 3_600_000, says: 'open' },
                  links: [{ title: 'PR #412', url: 'https://example.com/412' }],
                },
              ],
              summary: async () => {
                asked += 1
                return {
                  title: 'PR #412 — retry refunds once',
                  marks: [{ text: 'open' }],
                  groups: [
                    {
                      label: 'CHECKS',
                      note: '1 passed · 1 failed · 2 ran',
                      marks: [
                        { text: '✓ format', tone: 'good' as const },
                        { text: '✗ tests', tone: 'bad' as const },
                      ],
                    },
                  ],
                  facts: [{ label: 'Branch', value: 'refunds-retry → main' }],
                  links: [{ title: 'PR #412', url: 'https://example.com/412' }],
                }
              },
            },
          ],
        },
      ],
      config: { extensions: {}, projects: {} },
      home,
    })
    await start({
      extensions,
      extensionWorkbench: {
        pid: process.pid,
        lanes: () => [],
        agents: () => [],
        startAgent: async () => ({ task: '', worktree: '' }),
      },
    })
    // Two rows: the number and the title, and under them what its checks came
    // to with how long it has been open — worked out as it is drawn, not at the
    // poll, which is why the row can say `3h 0m open` at all.
    await until('the first row', () =>
      screenOf(terminal.written).some((row) => row.includes('#412') && row.includes('retry')),
    )
    await until('the second row', () =>
      screenOf(terminal.written).some(
        (row) => row.includes('✗ checks') && row.includes('3h 0m open'),
      ),
    )
    const row = find('retry')
    click(row.col + 1, row.row)
    // Clicked, it is in front of you rather than a page of markdown in the
    // conversation — and the extension was asked once, on the click.
    await until('the window it opens', () =>
      screenOf(terminal.written).some((row) => row.includes('1 passed · 1 failed · 2 ran')),
    )
    expect(screenOf(terminal.written).some((row) => row.includes('refunds-retry → main'))).toBe(
      true,
    )
    expect(asked).toBe(1)
  })

  it('keeps what an extension watches in the status bar, and opens its view from there', async () => {
    terminal.columns = 140
    terminal.rows = 40
    let asked = 0
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'meter',
          title: 'Meter',
          description: 'A number that goes up.',
          status: async () => ({ text: `meter ${++asked}` }),
          view: async () =>
            [
              '**Everything the meter knows.**',
              ...Array.from({ length: 80 }, (_, i) => `- reading ${i}`),
            ].join('\n'),
        },
      ],
      config: { extensions: {}, projects: {} },
      home,
    })
    await start({
      extensions,
      extensionWorkbench: {
        pid: process.pid,
        lanes: () => [],
        agents: () => [],
        startAgent: async () => ({ task: '', worktree: '' }),
      },
    })
    await until('the status', () =>
      screenOf(terminal.written).some((row) => row.includes('meter 1')),
    )
    const status = find('meter 1')
    click(status.col + 1, status.row)
    await until('the view', () =>
      screenOf(terminal.written).some((row) => row.includes('Everything the meter knows.')),
    )
    terminal.press('\x1b[6~')
    await until('it to scroll', () =>
      screenOf(terminal.written).some((row) => row.includes('↑↓ scrolls · 11–')),
    )
  })
})
