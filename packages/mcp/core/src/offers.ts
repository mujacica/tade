import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import type { ServerSettings } from './declare.ts'
import { serverNameProblem, slugOf } from './naming.ts'

// MCP servers another client already has, offered rather than adopted.
//
// Reading these files never turns a server on and never writes their config.
// An offer carries the command or address and the *places* its environment and
// headers live, never their values. Importing writes a declaration with
// `enabled: false`; only `tade mcp enable`, a person's act, turns it on.

export type McpOfferSource = 'claude' | 'codex' | 'mcp-json'

export const MCP_OFFER_SOURCE_LABELS: Readonly<Record<McpOfferSource, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  'mcp-json': '.mcp.json',
}

/** A value left where it was found. `reference` is a variable name, never a key. */
export interface McpOfferCredential {
  /** The environment variable or header name in the other client's config. */
  name: string
  kind: 'env' | 'header'
  /** The file and key this value is at, for the person to read it there. */
  at: string
  /** The environment variable a `${NAME}` reference names, when it has one. */
  reference: string | null
  /** Whether this looks like a credential Tade should ask for, rather than plain configuration. */
  sensitive: boolean
  /** `Bearer` when that is the scheme; never the credential beside it. */
  scheme?: string | undefined
}

/** One server found in another client's config, with a safe declaration to import. */
export interface McpImportOffer {
  /** The name Tade would write it under. */
  name: string
  /** Its name in the other client, before Tade made it usable and unique. */
  foundName: string
  source: McpOfferSource
  /** The file read. */
  path: string
  /** The file and table this server came from. */
  at: string
  /** The exact command, or the address without any userinfo, query or fragment. */
  how: string
  /** What importing would write, always without `enabled` and without credential values. */
  settings: ServerSettings
  /** Environment and header values left in the source file, as places only. */
  credentials: readonly McpOfferCredential[]
  /** Why this offer cannot be imported as it stands. Null when it can. */
  problem: string | null
}

export interface McpOfferLook {
  offers: McpImportOffer[]
  /** Files that could not be read or parsed. Nothing unread is called empty. */
  problems: readonly string[]
}

export interface FindMcpOffersOptions {
  /** The person's home, where `.claude.json` and `.codex/config.toml` live. */
  userHome?: string
  /** Where a project's `.mcp.json` is looked for. */
  cwd?: string
  /** Other project roots to look in, besides `cwd`. */
  projects?: readonly string[]
  /** A reader for tests. Null means the file is not there. */
  read?: (path: string) => string | null
}

/** Read Claude Code's `~/.claude.json`, without adopting anything in it. */
export function parseClaudeOffers(text: string, path: string): McpOfferLook {
  return parseJson(text, path, 'claude')
}

/** Read a project's `.mcp.json`, without adopting anything in it. */
export function parseProjectOffers(text: string, path: string): McpOfferLook {
  return parseJson(text, path, 'mcp-json')
}

/** Read the `[mcp_servers]` tables in Codex's `config.toml`. */
export function parseCodexOffers(text: string, path: string): McpOfferLook {
  try {
    const found = codexServers(text, path)
    return { offers: nameOffers(found), problems: [] }
  } catch (err) {
    return {
      offers: [],
      problems: [`${path}: the Codex config could not be parsed (${errorName(err)})`],
    }
  }
}

/** Find offers in the three known places. Reads files; opens no server and writes nothing. */
export function findMcpOffers(options: FindMcpOffersOptions = {}): McpOfferLook {
  const userHome = options.userHome ?? homedir()
  const cwd = options.cwd ?? process.cwd()
  const read = options.read ?? readSource
  const roots = [...new Set([cwd, ...(options.projects ?? [])])]
  const sources: { path: string; source: McpOfferSource; parse: typeof parseClaudeOffers }[] = [
    { path: join(userHome, '.claude.json'), source: 'claude', parse: parseClaudeOffers },
    {
      path: join(userHome, '.codex', 'config.toml'),
      source: 'codex',
      parse: parseCodexOffers,
    },
    ...roots.map((root) => ({
      path: join(root, '.mcp.json'),
      source: 'mcp-json' as const,
      parse: parseProjectOffers,
    })),
  ]
  const found: McpImportOffer[] = []
  const problems: string[] = []
  for (const one of sources) {
    try {
      const text = read(one.path)
      if (text === null) continue
      const looked = one.parse(text, one.path)
      found.push(...looked.offers)
      problems.push(...looked.problems)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue
      problems.push(
        `${one.path}: ${err instanceof Error ? err.message : 'the file could not be read'}`,
      )
    }
  }
  return { offers: nameOffers(found), problems }
}

/** The declaration an explicit import writes. It is off, whatever the source said. */
export function importedSettings(offer: McpImportOffer): ServerSettings {
  return { ...offer.settings, enabled: false }
}

function readSource(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

function parseJson(text: string, path: string, source: McpOfferSource): McpOfferLook {
  let root: unknown
  try {
    root = JSON.parse(text)
  } catch (err) {
    return { offers: [], problems: [`${path}: the JSON could not be parsed (${errorName(err)})`] }
  }
  if (!isRecord(root)) {
    return { offers: [], problems: [`${path}: the top level is not an object`] }
  }
  const containers: { servers: unknown; at: string }[] = [
    { servers: root.mcpServers, at: 'mcpServers' },
  ]
  if (source === 'claude' && isRecord(root.projects)) {
    for (const [project, value] of Object.entries(root.projects)) {
      if (isRecord(value)) {
        containers.push({ servers: value.mcpServers, at: `projects.${project}.mcpServers` })
      }
    }
  }
  const found: McpImportOffer[] = []
  const problems: string[] = []
  for (const container of containers) {
    if (container.servers === undefined) continue
    if (!isRecord(container.servers)) {
      problems.push(`${path}#${container.at}: mcpServers is not an object`)
      continue
    }
    for (const [foundName, value] of Object.entries(container.servers)) {
      const at = `${path}#${container.at}.${foundName}`
      if (!isRecord(value)) {
        problems.push(`${at}: the server is not an object`)
        continue
      }
      found.push(offerFromRecord(foundName, value, source, path, at))
    }
  }
  return { offers: nameOffers(found), problems }
}

function offerFromRecord(
  foundName: string,
  value: Readonly<Record<string, unknown>>,
  source: McpOfferSource,
  path: string,
  at: string,
): McpImportOffer {
  const credentials = [
    ...recordCredentials(value.env, 'env', `${at}.env`),
    ...recordCredentials(value.headers ?? value.header, 'header', `${at}.headers`),
  ]
  return makeOffer(foundName, value, credentials, source, path, at)
}

function recordCredentials(
  value: unknown,
  kind: 'env' | 'header',
  at: string,
): McpOfferCredential[] {
  if (!isRecord(value)) return []
  return Object.entries(value).map(([name, raw]) => {
    const reference = typeof raw === 'string' ? referenceIn(raw) : null
    const scheme = typeof raw === 'string' ? schemeIn(raw) : null
    return {
      name,
      kind,
      at: `${at}.${name}`,
      reference,
      sensitive: sensitiveName(name),
      ...(scheme ? { scheme } : {}),
    }
  })
}

function makeOffer(
  foundName: string,
  value: Readonly<Record<string, unknown>>,
  credentials: McpOfferCredential[],
  source: McpOfferSource,
  path: string,
  at: string,
): McpImportOffer {
  const type = typeof value.type === 'string' ? value.type.toLowerCase() : ''
  const remote = type === 'http' || type === 'sse' || type === 'streamable-http'
  const command =
    typeof value.command === 'string' && value.command.trim() !== '' ? value.command : null
  const url = typeof value.url === 'string' && value.url.trim() !== '' ? value.url : null
  const useRemote = remote || (command === null && url !== null)
  const settings: ServerSettings = {}
  const problems: string[] = []
  let how = 'no command or address'

  if (useRemote) {
    settings.transport = type === 'sse' ? 'sse' : 'http'
    const safe = safeUrl(url)
    how = safe.how
    if (safe.url !== null) settings.url = safe.url
    if (safe.problem) problems.push(safe.problem)
  } else {
    settings.transport = 'stdio'
    const args = value.args === undefined ? [] : value.args
    if (!Array.isArray(args) || args.some((one) => typeof one !== 'string')) {
      problems.push('its args are not a list of strings')
    }
    const safe = safeCommand(command, Array.isArray(args) ? args : [])
    how = safe.how
    if (command !== null) settings.command = command
    settings.args = safe.args
    if (safe.problem) problems.push(safe.problem)
  }
  if ((useRemote && url === null) || (!useRemote && command === null)) {
    problems.push(useRemote ? 'nothing says its address' : 'nothing says its command')
  }
  Object.assign(settings, authFrom(credentials))
  return {
    name: foundName,
    foundName,
    source,
    path,
    at,
    how,
    settings,
    credentials,
    problem: problems.length === 0 ? null : problems.join('; '),
  }
}

/** Only a reference or a credential's destination crosses into the declaration. */
function authFrom(credentials: readonly McpOfferCredential[]): ServerSettings {
  const chosen = credentials.find((one) => one.sensitive)
  if (!chosen) return {}
  const reference = chosen.reference ? { key_env: chosen.reference } : {}
  if (chosen.kind === 'env') {
    return { auth: 'env', auth_name: chosen.name, ...reference }
  }
  if (chosen.scheme === 'Bearer') {
    return { auth: 'bearer', auth_scheme: 'Bearer', ...reference }
  }
  return { auth: 'header', auth_name: chosen.name, ...reference }
}

const SENSITIVE =
  /(?:^|[-_])(?:api[-_]?key|key|token|secret|password|passwd|authorization|auth|credential)(?:$|[-_])/i
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

function sensitiveName(name: string): boolean {
  return SENSITIVE.test(name)
}

/** Read only a variable name out of a reference; an inline value stays behind. */
function referenceIn(value: string): string | null {
  const bearer = /^Bearer\s+(\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*)$/i.exec(
    value.trim(),
  )
  const found = bearer?.[1] ?? value.trim()
  const match = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$|^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(found)
  return match?.[1] ?? match?.[2] ?? null
}

function schemeIn(value: string): string | null {
  return /^Bearer\s+/i.test(value.trim()) ? 'Bearer' : null
}

/** An address with userinfo, a query or a fragment is shown without them and not imported. */
function safeUrl(raw: string | null): { url: string | null; how: string; problem: string | null } {
  if (raw === null) return { url: null, how: 'no command or address', problem: null }
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { url: null, how: parsed.host, problem: 'its address is not http or https' }
    }
    const hides =
      parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== ''
    parsed.username = ''
    parsed.password = ''
    parsed.search = ''
    parsed.hash = ''
    return {
      url: hides ? null : raw,
      how: parsed.toString(),
      problem: hides
        ? 'its userinfo, query or fragment was left at the source and not copied'
        : null,
    }
  } catch (err) {
    return {
      url: null,
      how: 'address not readable',
      problem: `its address is not a readable URL (${errorName(err)})`,
    }
  }
}

const SENSITIVE_ARG =
  /^--(?:[a-z0-9]+-)*(?:api-?key|key|token|access-?token|secret|password|passwd|authorization|credential)$/i
const SENSITIVE_ASSIGNMENT =
  /^[A-Za-z_][A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|AUTH)[A-Za-z0-9_]*=/

/** Common inline key flags are redacted and refuse import rather than copied into Tade. */
function safeCommand(
  command: string | null,
  args: readonly unknown[],
): { args: string[]; how: string; problem: string | null } {
  const kept: string[] = []
  const shown: string[] = []
  let hid = false
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (typeof arg !== 'string') continue
    const flag = /^([^=]+)=/.exec(arg)?.[1] ?? arg
    if (SENSITIVE_ARG.test(flag) || SENSITIVE_ASSIGNMENT.test(arg)) {
      hid = true
      shown.push(arg.includes('=') ? `${flag}=<not copied>` : arg)
      if (!arg.includes('=') && index + 1 < args.length) {
        index += 1
        shown.push('<not copied>')
      }
      continue
    }
    kept.push(arg)
    shown.push(arg)
  }
  return {
    args: kept,
    how: [command === null ? 'no command' : quoted(command), ...shown.map(quoted)].join(' '),
    problem: hid
      ? 'an inline credential in its command was left at the source and not copied'
      : null,
  }
}

function quoted(value: string): string {
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(value) ? value : JSON.stringify(value)
}

/** Make source names usable and unique, deterministically, without using the current config. */
function nameOffers(offers: readonly McpImportOffer[]): McpImportOffer[] {
  const order: Readonly<Record<McpOfferSource, number>> = { claude: 0, codex: 1, 'mcp-json': 2 }
  const sorted = [...offers].sort(
    (a, b) =>
      order[a.source] - order[b.source] ||
      compare(a.at, b.at) ||
      compare(a.foundName, b.foundName) ||
      compare(a.how, b.how),
  )
  const used = new Set<string>()
  return sorted
    .map((offer) => {
      const base =
        slugOf(offer.foundName)
          .replaceAll('_', '-')
          .replace(/^-+|-+$/g, '') || 'server'
      let name = fittedName(base, offer.at)
      if (used.has(name) || serverNameProblem(name)) {
        name = fittedName(base, offer.at, true)
        let number = 2
        while (used.has(name)) name = fittedName(base, `${offer.at}#${number++}`, true)
      }
      used.add(name)
      return { ...offer, name }
    })
    .sort((a, b) => compare(a.name, b.name) || compare(a.at, b.at))
}

function fittedName(base: string, identity: string, unique = false): string {
  const digest = createHash('sha256').update(identity).digest('hex').slice(0, 4)
  if (!unique && base.length <= 16) return base
  const stem = base.slice(0, 11).replace(/-+$/g, '') || 'server'
  return `${stem}-${digest}`.slice(0, 16)
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// A parser's message can quote the very credential this reader must not copy.
// Its error *name* says what failed without carrying any of the source text.
function errorName(err: unknown): string {
  return err instanceof Error ? err.name : typeof err
}

function codexServers(text: string, path: string): McpImportOffer[] {
  const root: unknown = parseToml(text)
  if (!isRecord(root)) throw new Error('the config is not a table')
  if (root.mcp_servers === undefined) return []
  if (!isRecord(root.mcp_servers)) throw new Error('mcp_servers is not a table')
  const found: McpImportOffer[] = []
  for (const [foundName, raw] of Object.entries(root.mcp_servers)) {
    if (!isRecord(raw)) continue
    const value = raw
    const at = `${path}#mcp_servers.${foundName}`
    const env = isRecord(value.env) ? value.env : {}
    const headers = isRecord(value.http_headers)
      ? value.http_headers
      : isRecord(value.headers)
        ? value.headers
        : {}
    const envHeaders = isRecord(value.env_http_headers) ? value.env_http_headers : {}
    const credentials = [
      ...recordCredentials(env, 'env', `${at}.env`),
      ...recordCredentials(headers, 'header', `${at}.http_headers`),
      ...Object.entries(envHeaders).map(([name, variable]) => ({
        name,
        kind: 'header' as const,
        at: `${at}.env_http_headers.${name}`,
        reference: typeof variable === 'string' && ENV_NAME.test(variable) ? variable : null,
        sensitive: sensitiveName(name),
        ...(name.toLowerCase() === 'authorization' ? { scheme: 'Bearer' } : {}),
      })),
    ]
    if (typeof value.bearer_token_env_var === 'string') {
      // The explicit Codex bearer reference wins over any other environment
      // or header entry: it is the credential this server was configured with.
      credentials.unshift({
        name: 'Authorization',
        kind: 'header',
        at: `${at}.bearer_token_env_var`,
        reference: ENV_NAME.test(value.bearer_token_env_var) ? value.bearer_token_env_var : null,
        sensitive: true,
        scheme: 'Bearer',
      })
    }
    found.push(makeOffer(foundName, value, credentials, 'codex', path, at))
  }
  return found
}
