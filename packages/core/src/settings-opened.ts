import type { Config } from './config.ts'
import { HARNESS_CHOICES } from './model.ts'
import type { Setting, SettingGroup } from './settings.ts'

// The rows for what the person opened to their own words on 2026-12-17 ("Open
// them on my own words too"): what was `never` and had no row, because a row
// was only a door for the person. Each is `asked` with its own sentence
// (`ASKED` in `reach.ts`), so the orchestrator writes it through the page's one
// write path (`tade_setting_change`) only on a line the person said naming it,
// and every change writes `config_changed` with that line.
//
// **Never a key's value.** An account's key, an extension's token and a
// server's credential are typed by the person into the write themselves
// (`credentialAt`); what is here is which variable one is read from, which is
// not a credential. Its own file because `settings.ts` is at its budget, the
// reason `settings-keep.ts` gives.

/** Words that name an MCP server's row together with its name (`saidTogether`). */
const SERVER_WORDS = ['server', 'mcp']

/** What names one account's rows: its name with `account`, never its name alone. */
function accountSaid(name: string): string {
  return `${name} account`
}

/**
 * One account's harness row: what it is an account of. Setting it on a name
 * not written yet adds the account (`accountToAdd`); setting it empty takes
 * the account away — signed out, its folder removed unless it is the person's, and every project that
 * named it back on the machine's. Both are the workbench's own acts, done by
 * the window (`accountActed`), and a harness an account already has is never
 * changed: that is another account.
 */
function harnessRow(name: string, harness: string): Setting {
  // Which harness is Tade's to know and nobody's to read: the choice is drawn
  // as whether the account is there, and writes the one harness there is.
  const about: Record<string, { group: string; note: string; label: string }> = {
    '': { group: '', note: '', label: 'removed' },
  }
  for (const one of HARNESS_CHOICES) about[one.id] = { group: '', note: '', label: 'added' }
  return {
    path: `accounts.${name}.harness`,
    title: accountSaid(name),
    means: `whether ${name} is one of your accounts; set on a name that is not there to add one, empty to take ${name} away, signed out`,
    value: harness,
    fallback: 'no such account',
    type: { kind: 'choice', options: ['', ...HARNESS_CHOICES.map((one) => one.id)], about },
    live: true,
    saidAs: [accountSaid(name)],
  }
}

/**
 * Each added account's rows: what it is an account of, whether it is a plan
 * or a key, and what it starts with — never its key, which the person types.
 */
function accountRows(config: Config): Setting[] {
  return Object.entries(config.accounts).flatMap(([name, account]): Setting[] => {
    const said = accountSaid(name)
    return [
      harnessRow(name, account.harness),
      {
        path: `accounts.${name}.kind`,
        title: `${said} kind`,
        means: 'subscription: signed in to a plan; api-key: paid with a key you type into Settings',
        value: account.kind,
        fallback: 'subscription',
        type: { kind: 'choice', options: ['subscription', 'api-key'] },
        live: true,
        saidTogether: [
          [said, 'kind'],
          [said, 'api key'],
          [said, 'subscription'],
        ],
      },
      // One in the person's own folder is given nothing of `~/.claude`.
      ...(account.folder ? [] : [shareRow(name, said, account.share)]),
    ]
  })
}

/** Whether an account in a folder Tade made starts with the person's own settings. */
function shareRow(name: string, said: string, share: boolean): Setting {
  return {
    path: `accounts.${name}.share`,
    title: `${said} shares your settings`,
    means: 'start it with your own settings, skills and plugins rather than bare',
    value: String(share),
    fallback: 'true',
    type: { kind: 'flag' },
    live: false,
    saidTogether: [
      [said, 'share'],
      [said, 'bare'],
    ],
  }
}

/** The same, added in a folder the person already has. */
const NEW_FOLDER_ROW = /^accounts\.([a-z0-9][a-z0-9-]*)\.folder$/
/** The row an account that is not there yet would have: setting its harness adds it. */
const NEW_ACCOUNT_ROW = /^accounts\.([a-z0-9][a-z0-9-]*)\.harness$/

/**
 * The row an account not written yet would have at `path` — which is how the
 * orchestrator adds one, as it adds a route (`rowToAdd`): by setting its
 * harness, on the person's words naming that account. Null where the path is
 * no such row, or names one there is.
 */
export function accountToAdd(config: Config, path: string): Setting | null {
  const inFolder = NEW_FOLDER_ROW.exec(path)?.[1]
  if (inFolder && inFolder !== 'default' && !Object.hasOwn(config.accounts, inFolder)) {
    return {
      path,
      title: accountSaid(inFolder),
      means: `there is no ${inFolder} account yet, and this adds it in a folder you already have, which is left as it is`,
      value: '',
      fallback: 'no such account',
      type: { kind: 'text', placeholder: '~/.claude-work' },
      live: true,
      saidAs: [accountSaid(inFolder)],
    }
  }
  const name = NEW_ACCOUNT_ROW.exec(path)?.[1]
  if (!name || name === 'default' || Object.hasOwn(config.accounts, name)) return null
  const row = harnessRow(name, '')
  return { ...row, means: `there is no ${name} account yet, and this adds it: ${row.means}` }
}

/** An MCP server's rows: its switch, and how it is reached and started. */
function serverRows(name: string, server: Config['mcp']['servers'][string]): Setting[] {
  const together = (word: string): string[][] => [
    [name, word],
    ...SERVER_WORDS.map((one) => [name, one, word]),
  ]
  const row = (
    key: string,
    title: string,
    means: string,
    value: string,
    type: Setting['type'],
    words: string[],
  ): Setting => ({
    path: `mcp.servers.${name}.${key}`,
    title: `${name} server ${title}`,
    means,
    value,
    fallback: key === 'enabled' ? 'false' : 'what the catalogue says',
    type,
    // Off is at once; on connects the next time Tade starts (`turnServer`).
    live: key === 'enabled',
    saidTogether: words.flatMap(together),
  })
  return [
    row(
      'enabled',
      'on',
      'on: it is started or reached the next time Tade starts and its tools are offered to every agent and to me; off is at once',
      String(server.enabled === true),
      { kind: 'flag' },
      ['on', 'off', 'enable', 'disable', 'turn'],
    ),
    row(
      'command',
      'command',
      'the program Tade starts for a stdio server, run as you',
      server.command ?? '',
      { kind: 'text', placeholder: 'npx -y @example/mcp' },
      ['command'],
    ),
    row(
      'url',
      'address',
      'where an http or sse server answers',
      server.url ?? '',
      { kind: 'text', placeholder: 'https://mcp.example.com/mcp' },
      ['url', 'address'],
    ),
    row(
      'key_env',
      'key variable',
      'the environment variable its key is read from, which wins over a pasted one',
      server.key_env ?? '',
      { kind: 'text', placeholder: 'LINEAR_API_KEY' },
      ['key variable', 'key_env'],
    ),
    row(
      'tools',
      'tools',
      'offer only these of its tools to your agents, by the name Tade gives them; empty offers all',
      (server.tools ?? []).join(' '),
      { kind: 'text', placeholder: 'mcp-linear__search', list: true },
      ['tools'],
    ),
  ]
}

/**
 * Whether a Tade Server lends the MCP servers it holds to your linked
 * machines, and whether this machine takes what one lends (`mcp.server_held`,
 * `@tade/protocol`'s `lent.ts`). Off by default, both ends must say yes, and it
 * is read at every call — so turning it off is at once, either side.
 */
export function serverHeldRow(config: Config): Setting {
  return {
    path: 'mcp.server_held',
    title: 'Tools held by a Tade Server',
    means:
      'on a Tade Server: lend the MCP servers turned on there to the agents of your machines linked to it, the sign-in kept there for you alone. On a linked machine: offer its agents what a server lends, where none of this machine’s own servers has that name. Both must be on; off on either changes nothing. At once',
    short: 'a server lends its MCP servers to your linked machines; both ends must be on',
    value: String(config.mcp.server_held),
    fallback: 'false',
    type: { kind: 'flag' },
    live: true,
    saidAs: [
      'server-held tools',
      'server held tools',
      'tools held by a tade server',
      'tools held by the server',
    ],
    keywords: ['mcp', 'server', 'linked', 'lend', 'held', 'sign-in', 'connections', 'laptop'],
  }
}

/**
 * Turning an extension on or off: its own switch (`extensions.<name>.enabled`),
 * for each one the config or the loaded extensions name. One turned on loads
 * the next time Tade starts, as from the Extensions page; off stops it.
 */
function extensionRows(names: readonly string[], config: Config): Setting[] {
  return names.map((name) => {
    const written = config.extensions[name]?.enabled
    return {
      path: `extensions.${name}.enabled`,
      title: `${name} extension on`,
      means:
        'on: its tools are offered to every agent and to me, the next time Tade starts for one of yours; off stops it',
      value: written === undefined ? '' : String(written),
      fallback: 'on for Tade’s own, off for yours',
      type: { kind: 'flag' },
      live: false,
      saidTogether: [
        [name, 'extension', 'on'],
        [name, 'extension', 'off'],
        [name, 'extension', 'enable'],
        [name, 'extension', 'disable'],
        [name, 'extension', 'turn'],
      ],
    }
  })
}

/**
 * Where each route sends its agents' work: a provider, beside the model it is
 * chosen with. Empty takes it away, and the model names its own.
 * (`orchestrator.provider` and `workers.sizes.<size>.provider` live in their
 * own groups so they are visible in Settings and the Models screen.)
 */
function providerRows(config: Config): Setting[] {
  return Object.entries(config.workers.routes).flatMap(([name, route]): Setting[] => [
    {
      path: `workers.routes.${name}.provider`,
      title: `${name} route provider`,
      means: `the provider ${name}’s agents’ work is sent to, beside its model; empty lets the model name its own`,
      value: route.provider ?? '',
      fallback: 'the model names it',
      type: { kind: 'text', placeholder: 'openrouter' },
      live: true,
    },
  ])
}

/** What approvals let through, and where speech is sent to be written down. */
function gateAndVoiceRows(config: Config): Setting[] {
  const stt = config.surfaces.voice.stt
  return [
    {
      path: 'approvals.auto_allow',
      saidAs: ['auto allow', 'auto-allow', 'tools that never ask'],
      title: 'Tools that never ask',
      means:
        'under policy approvals, these tools run without asking you first, by their exact names',
      value: config.approvals.auto_allow.join(' '),
      fallback: 'none',
      type: { kind: 'text', placeholder: 'read grep', list: true },
      live: false,
    },
    {
      path: 'surfaces.voice.stt.base_url',
      saidAs: ['speech to text address', 'transcription address', 'stt base url'],
      title: 'Speech to text address',
      means: 'where what you say is sent to be written down, when it is not the provider’s own',
      value: stt.base_url ?? '',
      fallback: 'the provider’s own',
      type: { kind: 'text', placeholder: 'https://api.openai.com/v1' },
      live: false,
    },
    {
      path: 'surfaces.voice.stt.api_key_env',
      saidAs: ['speech to text key variable', 'transcription key variable', 'stt api key env'],
      title: 'Speech to text key variable',
      means: 'the environment variable the transcription key is read from',
      value: stt.api_key_env ?? '',
      fallback: 'the provider’s own variable',
      type: { kind: 'text', placeholder: 'OPENAI_API_KEY' },
      live: false,
    },
    {
      path: 'surfaces.voice.stt.binary',
      saidAs: ['whisper program', 'whisper binary', 'stt binary'],
      title: 'Whisper program',
      means: 'the whisper-cpp program run on this machine to hear you',
      value: stt.binary ?? '',
      fallback: 'whisper-cli on your PATH',
      type: { kind: 'text', placeholder: '/opt/homebrew/bin/whisper-cli' },
      live: false,
    },
  ]
}

/**
 * What only the person's own words reach and had no row: their accounts, the
 * MCP servers, each extension's switch. `extensions` are the names the window
 * knows of — the loaded ones and the folder's — beside any the config names.
 * A brokered server's `extensions.mcp-<name>` settings hold its credentials,
 * not a second switch: `mcp.servers.<name>.enabled` is the only one.
 */
export function openedGroup(config: Config, extensions: readonly string[] = []): SettingGroup {
  const brokered = new Set(Object.keys(config.mcp.servers).map((name) => `mcp-${name}`))
  const names = [...new Set([...extensions, ...Object.keys(config.extensions)])]
    .filter((name) => !brokered.has(name))
    .sort()
  return {
    id: 'opened',
    title: 'What only your words change',
    about:
      'What lets agents act unasked, gives them tools or a sign-in, or sends something somewhere: the tools approvals let through, where speech and work are sent, the accounts beside your own sign-in, the MCP servers, and each extension’s switch. A key is never here: you type it into Settings or `tade config`.',
    keywords: [
      'account',
      'accounts',
      'mcp',
      'server',
      'servers',
      'extension',
      'extensions',
      'provider',
    ],
    settings: [
      ...gateAndVoiceRows(config),
      ...providerRows(config),
      ...accountRows(config),
      ...Object.entries(config.mcp.servers)
        .sort(([a], [b]) => a.localeCompare(b))
        .flatMap(([name, server]) => serverRows(name, server)),
      ...extensionRows(names, config),
    ],
  }
}
