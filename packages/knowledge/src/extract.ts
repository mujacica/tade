// What a file says about the code around it: its symbols, what it imports,
// and the **signals** that tie a repository to another — the package it
// publishes or depends on, a route it serves or calls, a service, a queue
// topic, an environment variable, a table, a container image (design §5.2).
//
// Pure: text in, facts out, no filesystem and no clock. Readers are
// line-based and deliberately plain — the design names tree-sitter for
// symbols, and `SymbolReader` is the seam where one goes; until then a reader
// that is sometimes wrong in a way a person can see (every fact carries its
// line) is better than a grammar whose absence stops the graph. **A reader
// that cannot place something says nothing of it**, never a guess: the graph
// is derived and rebuildable, and an edge that is not there is a question,
// where an edge that is wrong is an answer.

export type SymbolKind =
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'struct'
  | 'trait'
  | 'module'
  | 'const'

export interface SymbolFact {
  name: string
  kind: SymbolKind
  line: number
}

export interface ImportFact {
  spec: string
  line: number
}

export type SignalKind = 'package' | 'route' | 'grpc' | 'topic' | 'env' | 'table' | 'image'

/** `provides` and `uses` make an edge from the user to the provider; `shares` joins every repository that has it. */
export type SignalRole = 'provides' | 'uses' | 'shares'

export interface Signal {
  kind: SignalKind
  key: string
  role: SignalRole
  line: number
}

export interface Facts {
  symbols: SymbolFact[]
  imports: ImportFact[]
  signals: Signal[]
}

/** The port a better reader (tree-sitter) fills: symbols and imports of one file. */
export interface SymbolReader {
  read(path: string, text: string, lang: string): { symbols: SymbolFact[]; imports: ImportFact[] }
}

const EXTENSIONS: Record<string, string> = {
  ts: 'ts',
  tsx: 'ts',
  mts: 'ts',
  cts: 'ts',
  js: 'js',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  py: 'py',
  go: 'go',
  rs: 'rs',
  java: 'java',
  kt: 'java',
  cs: 'java',
  rb: 'rb',
  proto: 'proto',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  json: 'json',
  toml: 'toml',
  md: 'md',
  mdx: 'md',
  sh: 'sh',
}

/** A file's language by its name, or null where it is not one this reads. */
export function langOf(path: string): string | null {
  const base = path.slice(path.lastIndexOf('/') + 1)
  if (base === 'Dockerfile' || base.startsWith('Dockerfile.') || base.endsWith('.Dockerfile')) {
    return 'docker'
  }
  if (base === 'Makefile') return 'sh'
  const dot = base.lastIndexOf('.')
  if (dot < 0) return null
  return EXTENSIONS[base.slice(dot + 1).toLowerCase()] ?? null
}

/** Files past this are read as nothing: a generated bundle says nothing a person wrote. */
export const MAX_READ_BYTES = 512 * 1024

const CODE = new Set(['ts', 'js', 'py', 'go', 'rs', 'java', 'rb'])

function lines(text: string): string[] {
  return text.split(/\r?\n/)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    // A manifest that is not JSON says nothing; any other failure is not ours to hide.
    if (err instanceof SyntaxError) return null
    throw err
  }
}

function symbolsOf(path: string, text: string, lang: string): SymbolFact[] {
  const out: SymbolFact[] = []
  const add = (name: string | undefined, kind: SymbolKind, line: number) => {
    if (name) out.push({ name, kind, line })
  }
  for (const [i, raw] of lines(text).entries()) {
    const line = i + 1
    if (lang === 'ts' || lang === 'js') {
      const fn =
        /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/.exec(raw)
      if (fn) {
        add(fn[1], 'function', line)
        continue
      }
      const cls =
        /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(raw)
      if (cls) {
        add(cls[1], 'class', line)
        continue
      }
      const iface = /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/.exec(raw)
      if (iface) {
        add(iface[1], 'interface', line)
        continue
      }
      const alias = /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/.exec(raw)
      if (alias) {
        add(alias[1], 'type', line)
        continue
      }
      const en = /^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/.exec(raw)
      if (en) {
        add(en[1], 'enum', line)
        continue
      }
      const value = /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*[:=]/.exec(raw)
      if (value) {
        add(value[1], 'const', line)
      }
    } else if (lang === 'py') {
      const fn = /^(\s*)(?:async\s+)?def\s+(\w+)/.exec(raw)
      if (fn) {
        add(fn[2], fn[1] ? 'method' : 'function', line)
        continue
      }
      const cls = /^class\s+(\w+)/.exec(raw)
      if (cls) {
        add(cls[1], 'class', line)
      }
    } else if (lang === 'go') {
      const fn = /^func\s+(?:\([^)]*\)\s*)?(\w+)/.exec(raw)
      if (fn) {
        add(fn[1], raw.startsWith('func (') ? 'method' : 'function', line)
        continue
      }
      const ty = /^type\s+(\w+)\s+(struct|interface)/.exec(raw)
      if (ty) {
        add(ty[1], ty[2] === 'struct' ? 'struct' : 'interface', line)
      }
    } else if (lang === 'rs') {
      const fn = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/.exec(raw)
      if (fn) {
        add(fn[1], 'function', line)
        continue
      }
      const ty = /^\s*(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait)\s+(\w+)/.exec(raw)
      if (ty) {
        add(ty[2], ty[1] as SymbolKind, line)
      }
    } else if (lang === 'java') {
      const ty = /\b(class|interface|enum|record)\s+([A-Z]\w*)/.exec(raw)
      if (ty) {
        add(ty[2], ty[1] === 'record' ? 'class' : (ty[1] as SymbolKind), line)
      }
    } else if (lang === 'rb') {
      const def = /^\s*def\s+(?:self\.)?(\w+[?!]?)/.exec(raw)
      if (def) {
        add(def[1], 'method', line)
        continue
      }
      const cls = /^\s*(class|module)\s+([A-Z][\w:]*)/.exec(raw)
      if (cls) {
        add(cls[2], cls[1] === 'class' ? 'class' : 'module', line)
      }
    }
  }
  void path
  return out
}

function importsOf(text: string, lang: string): ImportFact[] {
  const out: ImportFact[] = []
  let inGoBlock = false
  lines(text).forEach((raw, i) => {
    const line = i + 1
    const add = (spec: string | undefined) => {
      if (spec) out.push({ spec, line })
    }
    if (lang === 'ts' || lang === 'js') {
      add(/^\s*(?:import|export)\b[^'"]*?\bfrom\s+['"]([^'"]+)['"]/.exec(raw)?.[1])
      add(/^\s*import\s+['"]([^'"]+)['"]/.exec(raw)?.[1])
      for (const m of raw.matchAll(/\b(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1])
    } else if (lang === 'py') {
      add(/^\s*import\s+([\w.]+)/.exec(raw)?.[1])
      add(/^\s*from\s+([\w.]+)\s+import\b/.exec(raw)?.[1])
    } else if (lang === 'go') {
      if (/^\s*import\s*\(/.test(raw)) inGoBlock = true
      else if (inGoBlock && /^\s*\)/.test(raw)) inGoBlock = false
      else if (inGoBlock) add(/^\s*(?:[\w.]+\s+)?"([^"]+)"/.exec(raw)?.[1])
      else add(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/.exec(raw)?.[1])
    } else if (lang === 'rs') {
      add(/^\s*(?:pub\s+)?use\s+([\w:]+)/.exec(raw)?.[1])
    } else if (lang === 'java') {
      add(/^\s*import\s+(?:static\s+)?([\w.]+)/.exec(raw)?.[1])
    } else if (lang === 'rb') {
      add(/^\s*require(?:_relative)?\s+['"]([^'"]+)['"]/.exec(raw)?.[1])
    }
  })
  return out
}

// ---- signals ---------------------------------------------------------------

/** Environment variables every program reads: sharing one says nothing. */
const COMMON_ENV =
  /^(?:NODE_|NPM_|npm_|CI_|GITHUB_|AWS_|PATH|HOME|USER|PORT|HOST|DEBUG|TZ|LANG|PWD|SHELL|TERM|TMPDIR|LOG_LEVEL|CI$|PYTHON|VIRTUAL_ENV|XDG_|EDITOR|DISPLAY)/

/** Paths every service has: serving `/health` and calling `/health` are not one integration. */
const COMMON_PATHS = new Set([
  'health',
  'healthz',
  'metrics',
  'ready',
  'readyz',
  'live',
  'livez',
  'status',
  'ping',
  'version',
  'favicon.ico',
  'robots.txt',
])

const SQL_WORDS = new Set([
  'select',
  'set',
  'values',
  'where',
  'table',
  'the',
  'this',
  'that',
  'with',
  'only',
  'lateral',
  'unnest',
  'dual',
  'json',
  'generate_series',
  'each',
  'update',
  'delete',
  'insert',
  'returning',
  'excluded',
  'public',
])

/** A path the way two repositories can agree on it: no host, no query, a parameter is `*`. Null where too general to mean anything. */
export function normalisePath(raw: string): string | null {
  let path = raw.trim()
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i.exec(path)
  if (scheme) path = path.slice(scheme[0].length)
  else if (path.startsWith('${')) {
    const close = path.indexOf('}')
    path = close < 0 ? path : path.slice(close + 1)
  }
  path = path.replace(/[?#].*$/, '')
  if (!path.startsWith('/')) return null
  const parts = path
    .split('/')
    .filter((part) => part !== '')
    .map((part) =>
      /^(?::\w+|\{[^}]*\}|<[^>]*>|\$\{[^}]*\}|\[[^\]]*\]|\*+)$/.test(part) || part.includes('${')
        ? '*'
        : part.toLowerCase(),
    )
  const literal = parts.filter((part) => part !== '*')
  if (literal.length === 0) return null
  if (parts.length === 1 && (literal[0] as string).length < 4) return null
  if (parts.every((part) => COMMON_PATHS.has(part) || part === '*')) return null
  return `/${parts.join('/')}`
}

function manifestSignals(path: string, text: string): Signal[] {
  const out: Signal[] = []
  const base = path.slice(path.lastIndexOf('/') + 1)
  if (base === 'package.json') {
    const json = parseJson(text)
    if (json && typeof json === 'object') {
      const pkg = json as Record<string, unknown>
      const at = (needle: string) => {
        const found = lines(text).findIndex((l) => l.includes(`"${needle}"`))
        return found < 0 ? 1 : found + 1
      }
      if (typeof pkg.name === 'string' && pkg.private !== true) {
        out.push({ kind: 'package', key: `npm:${pkg.name}`, role: 'provides', line: at('name') })
      }
      for (const field of [
        'dependencies',
        'devDependencies',
        'peerDependencies',
        'optionalDependencies',
      ]) {
        const deps = pkg[field]
        if (deps && typeof deps === 'object') {
          for (const name of Object.keys(deps)) {
            out.push({ kind: 'package', key: `npm:${name}`, role: 'uses', line: at(name) })
          }
        }
      }
    }
  } else if (base === 'go.mod') {
    let inBlock = false
    lines(text).forEach((raw, i) => {
      const mod = /^module\s+(\S+)/.exec(raw)
      if (mod?.[1])
        out.push({ kind: 'package', key: `go:${mod[1]}`, role: 'provides', line: i + 1 })
      if (/^require\s*\(/.test(raw)) inBlock = true
      else if (inBlock && /^\)/.test(raw)) inBlock = false
      else {
        const dep = inBlock ? /^\s*(\S+)\s+v\S+/.exec(raw) : /^require\s+(\S+)\s+v\S+/.exec(raw)
        if (dep?.[1]) out.push({ kind: 'package', key: `go:${dep[1]}`, role: 'uses', line: i + 1 })
      }
    })
  } else if (base === 'pyproject.toml') {
    let section = ''
    lines(text).forEach((raw, i) => {
      const head = /^\[([^\]]+)\]/.exec(raw)
      if (head?.[1]) section = head[1]
      const name = section === 'project' ? /^name\s*=\s*["']([^"']+)["']/.exec(raw) : null
      if (name?.[1]) {
        out.push({ kind: 'package', key: `py:${pyName(name[1])}`, role: 'provides', line: i + 1 })
      }
      if (section === 'project' && /^dependencies\s*=/.test(raw)) {
        for (const m of raw.matchAll(/["']([A-Za-z0-9][\w.-]*)/g)) {
          if (m[1])
            out.push({ kind: 'package', key: `py:${pyName(m[1])}`, role: 'uses', line: i + 1 })
        }
      }
    })
  } else if (/^requirements.*\.txt$/.test(base)) {
    lines(text).forEach((raw, i) => {
      const dep = /^([A-Za-z0-9][\w.-]*)\s*(?:[=<>~!;[]|$)/.exec(raw.trim())
      if (dep?.[1])
        out.push({ kind: 'package', key: `py:${pyName(dep[1])}`, role: 'uses', line: i + 1 })
    })
  }
  return out
}

function pyName(name: string): string {
  return name.toLowerCase().replace(/[_.]+/g, '-')
}

const SERVES =
  /(?:\b(?:app|router|server|fastify|api|route|routes|r|v\d+)\.(?:get|post|put|patch|delete)|@(?:Get|Post|Put|Patch|Delete)|@\w+\.(?:get|post|put|patch|delete|route)|\b(?:HandleFunc|Handle|GET|POST|PUT|PATCH|DELETE))\(\s*[`'"](\/[^`'"]*)[`'"]/
const CALLS =
  /\b(?:fetch|axios(?:\.\w+)?|got(?:\.\w+)?|requests\.\w+|httpx\.\w+|http\.(?:get|post|put|delete|request)|\$http\.\w+|ky(?:\.\w+)?|superagent\.\w+)\(\s*[`'"]([^`'"]+)[`'"]/

function routeSignals(text: string): Signal[] {
  const out: Signal[] = []
  lines(text).forEach((raw, i) => {
    const serves = SERVES.exec(raw)
    const served = serves?.[1] ? normalisePath(serves[1]) : null
    if (served) out.push({ kind: 'route', key: served, role: 'provides', line: i + 1 })
    const calls = CALLS.exec(raw)
    const url = calls?.[1]
    if (url && (/^https?:\/\//.test(url) || url.startsWith('/') || url.startsWith('${'))) {
      const called = normalisePath(url)
      if (called) out.push({ kind: 'route', key: called, role: 'uses', line: i + 1 })
    }
  })
  return out
}

function grpcSignals(lang: string, text: string): Signal[] {
  const out: Signal[] = []
  lines(text).forEach((raw, i) => {
    const line = i + 1
    if (lang === 'proto') {
      const service = /^\s*service\s+(\w+)\s*\{?/.exec(raw)
      if (service?.[1]) out.push({ kind: 'grpc', key: service[1], role: 'shares', line })
      return
    }
    for (const m of raw.matchAll(
      /\b(\w+?)ImplBase\b|\bRegister(\w+)Server\b|\badd_(\w+?)Servicer_to_server\b/g,
    )) {
      const name = m[1] ?? m[2] ?? m[3]
      if (name) out.push({ kind: 'grpc', key: name, role: 'provides', line })
    }
    for (const m of raw.matchAll(/\bNew(\w+)Client\(|\b(\w+?)Grpc\.new\w*Stub\b|\b(\w+?)Stub\(/g)) {
      const name = m[1] ?? m[2] ?? m[3]
      if (name && name !== 'Http' && name !== 'Rest')
        out.push({ kind: 'grpc', key: name, role: 'uses', line })
    }
  })
  return out
}

function topicSignals(text: string): Signal[] {
  const out: Signal[] = []
  const quoted = `\\(\\s*[\`'"]([\\w.:/-]+)[\`'"]`
  const makes = new RegExp(`\\.(?:publish|produce|sendToQueue|xadd)\\w*${quoted}`)
  const takes = new RegExp(`\\.(?:subscribe|consume|assertQueue|psubscribe)\\w*${quoted}`)
  lines(text).forEach((raw, i) => {
    const made = makes.exec(raw)?.[1]
    if (made) out.push({ kind: 'topic', key: made, role: 'provides', line: i + 1 })
    const taken =
      takes.exec(raw)?.[1] ??
      /@(?:KafkaListener|EventPattern|MessagePattern)\([^)]*?["']([\w.:/-]+)["']/.exec(raw)?.[1]
    if (taken) out.push({ kind: 'topic', key: taken, role: 'uses', line: i + 1 })
  })
  return out
}

function envSignals(text: string): Signal[] {
  const out: Signal[] = []
  const reads = [
    /\bprocess\.env\.([A-Z][A-Z0-9_]+)/g,
    /\bprocess\.env\[\s*['"]([A-Z][A-Z0-9_]+)['"]/g,
    /\bos\.environ(?:\.get)?\s*[([]\s*['"]([A-Z][A-Z0-9_]+)['"]/g,
    /\b(?:os\.Getenv|getenv|System\.getenv|ENV\.fetch|ENV)\s*[([]\s*['"]([A-Z][A-Z0-9_]+)['"]/g,
  ]
  lines(text).forEach((raw, i) => {
    for (const re of reads) {
      for (const m of raw.matchAll(re)) {
        const name = m[1]
        if (name?.includes('_') && !COMMON_ENV.test(name)) {
          out.push({ kind: 'env', key: name, role: 'shares', line: i + 1 })
        }
      }
    }
  })
  return out
}

function tableSignals(text: string): Signal[] {
  const out: Signal[] = []
  lines(text).forEach((raw, i) => {
    const line = i + 1
    const made =
      /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?["`]?(?:\w+\.)?([a-z_][a-z0-9_]*)/i.exec(raw)
    if (made?.[1]) out.push({ kind: 'table', key: made[1].toLowerCase(), role: 'provides', line })
    if (/\b(?:select|insert|update|delete)\b/i.test(raw)) {
      for (const m of raw.matchAll(
        /\b(?:from|join|into|update)\s+["`]?(?:\w+\.)?([a-z_][a-z0-9_]{2,})/gi,
      )) {
        const name = m[1]?.toLowerCase()
        if (name && !SQL_WORDS.has(name)) out.push({ kind: 'table', key: name, role: 'uses', line })
      }
    }
  })
  return out
}

function imageSignals(path: string, lang: string, text: string): Signal[] {
  const out: Signal[] = []
  const bare = (ref: string) => ref.replace(/@sha256:.*$/, '').replace(/:[\w.-]+$/, '')
  const stages = new Set<string>()
  lines(text).forEach((raw, i) => {
    const line = i + 1
    if (lang === 'docker') {
      const from = /^\s*FROM\s+(?:--\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(raw)
      if (from?.[1]) {
        if (from[1] !== 'scratch' && !stages.has(from[1]) && !from[1].includes('$')) {
          out.push({ kind: 'image', key: bare(from[1]), role: 'uses', line })
        }
        if (from[2]) stages.add(from[2])
      }
    }
    if (lang === 'yaml') {
      const use = /^\s*-?\s*image:\s*['"]?([\w./-]+(?::[\w.-]+)?)['"]?\s*$/.exec(raw)
      if (use?.[1]) out.push({ kind: 'image', key: bare(use[1]), role: 'uses', line })
      const tag = /^\s*(?:-\s*)?tags?:\s*['"]?([\w./-]+(?::[\w.-]+)?)['"]?\s*$/.exec(raw)
      if (tag?.[1]?.includes('/'))
        out.push({ kind: 'image', key: bare(tag[1]), role: 'provides', line })
      const listed = /^\s*-\s*['"]?([\w.-]+\/[\w./-]+(?::[\w.-]+)?)['"]?\s*$/.exec(raw)
      if (listed?.[1] && /tags?:/.test(text) && /build-push|docker\/build/.test(text)) {
        out.push({ kind: 'image', key: bare(listed[1]), role: 'provides', line })
      }
    }
    if (lang === 'sh' || lang === 'yaml') {
      const built = /\bdocker\s+(?:buildx\s+)?build\b.*?\s-t\s+([\w./-]+(?::[\w.-]+)?)/.exec(raw)
      if (built?.[1]) out.push({ kind: 'image', key: bare(built[1]), role: 'provides', line })
    }
  })
  void path
  return out
}

/** The facts in one file; nothing for a file this does not read. */
export function extract(path: string, text: string, reader?: SymbolReader): Facts {
  const lang = langOf(path)
  const none: Facts = { symbols: [], imports: [], signals: [] }
  if (text.length > MAX_READ_BYTES || text.includes('\0')) return none
  // A manifest is read whatever its extension says (`go.mod`, `requirements.txt`).
  if (lang === null) return { ...none, signals: manifestSignals(path, text) }
  const signals: Signal[] = [...manifestSignals(path, text)]
  let symbols: SymbolFact[] = []
  let imports: ImportFact[] = []
  if (CODE.has(lang)) {
    if (reader) ({ symbols, imports } = reader.read(path, text, lang))
    else {
      symbols = symbolsOf(path, text, lang)
      imports = importsOf(text, lang)
    }
    signals.push(
      ...routeSignals(text),
      ...grpcSignals(lang, text),
      ...topicSignals(text),
      ...envSignals(text),
    )
    signals.push(...tableSignals(text))
  } else if (lang === 'proto') {
    signals.push(...grpcSignals(lang, text))
  } else if (lang === 'sql') {
    signals.push(...tableSignals(text))
  } else if (lang === 'docker' || lang === 'yaml' || lang === 'sh') {
    signals.push(...imageSignals(path, lang, text))
  }
  return { symbols, imports, signals }
}
