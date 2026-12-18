import { toolCalled } from '@tade/core/pure'
import type { CallKind } from './draw.ts'

// A tool call in words, as Claude Code says its own: what a person reading the lane needs is what
// the call was *for* — `Searched for "harnessError" in dist`, `Running the related checks on
// woken.test.ts` — never the raw shell line cut off at the lane's edge, nor a tool's arguments as
// JSON. The raw command and the whole input are still there, laid out, under ctrl+e (`callLines`).
//
// And which of the agent's words are only chatter: "Let me check X" announces the next call and
// says nothing the call does not, so it is folded in with the calls rather than drawn as an update.
//
// Pure: a tool's name and input in, words out.

export interface Words {
  /** The tool's name as `● Name(arg)` says it. */
  name: string
  /** Its key argument, short. */
  arg: string
  /** While it runs: `Running the related checks on woken.test.ts`. */
  doing: string
  /** Once it ran: `Ran the related checks on woken.test.ts`. */
  did: string
  /** How it counts in a fold, where a command turns out to be a read, a search or a listing. */
  kind?: CallKind
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''

/** Words cut to a few dozen characters, at a word where it can. */
export function short(text: string, most = 48): string {
  const one = text.replace(/\s+/g, ' ').trim()
  if (one.length <= most) return one
  const cut = one.slice(0, most - 1)
  const space = cut.lastIndexOf(' ')
  return `${space > most / 2 ? cut.slice(0, space) : cut}…`
}

/** The last part of a path: `woken.test.ts`, not the folders it sits in. */
export function base(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  if (trimmed === '' || trimmed === '.' || trimmed === '~') return path || '.'
  return trimmed.split('/').at(-1) ?? trimmed
}

/** A list of paths as a short phrase: `a.ts`, `a.ts and b.ts`, `a.ts and 3 more`. */
function paths(list: unknown): string {
  const all = Array.isArray(list)
    ? list.filter((one): one is string => typeof one === 'string').map(base)
    : []
  const first = all[0] ?? ''
  if (all.length <= 2) return all.join(' and ')
  return `${first} and ${all.length - 1} more`
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function words(name: string, arg: string, did: string, doing: string, kind?: CallKind): Words {
  return { name, arg, did, doing, ...(kind ? { kind } : {}) }
}

/** `did` and `doing` from one phrase after a pair of verbs. */
function phrase(verbs: readonly [string, string], rest: string, name: string, arg: string): Words {
  const tail = rest ? ` ${rest}` : ''
  return words(name, arg, `${verbs[0]}${tail}`, `${verbs[1]}${tail}`)
}

// ── Tade's tools, and the extensions' ─────────────────────────────────────────

type Label = (input: Record<string, unknown>) => Words

const TOOLS: Record<string, Label> = {
  tade_ask: (i) => {
    const q = short(str(i.question), 60)
    return words('Ask', q, `Asked: ${q}`, `Asking: ${q}`)
  },
  tade_done: (i) => {
    const s = short(str(i.summary), 60)
    return words('Done', s, `Said it is finished: ${s}`, `Saying it is finished: ${s}`)
  },
  tade_leftovers: (i) => {
    const n = Array.isArray(i.items) ? i.items.length : 0
    const what = count(n, 'thing', 'things')
    return words(
      'Leftovers',
      what,
      `Left ${what} for the orchestrator`,
      `Leaving ${what} for the orchestrator`,
    )
  },
  tade_document_ready: (i) => {
    const a = short(str(i.ask), 60)
    return words('Document', a, `Handed over the document: ${a}`, `Handing over the document: ${a}`)
  },
  checks_run: (i) => {
    const only = Array.isArray(i.only) && i.only.length > 0 ? (i.only as unknown[]).join(', ') : ''
    const which =
      i.related === true ? 'the related checks' : only ? `the ${only} checks` : 'the checks'
    const on = paths(i.paths)
    const rest = `${which}${on ? ` on ${on}` : ''}`
    return words(
      'Checks',
      i.related === true ? `related${on ? ` · ${on}` : ''}` : only || 'all',
      `Ran ${rest}`,
      `Running ${rest}`,
    )
  },
  checks_list: () =>
    words('Checks', 'list', 'Read how the checks stand', 'Reading how the checks stand'),
  checks_log: (i) => {
    const c = str(i.check)
    return words('Check log', c, `Read the ${c} log`, `Reading the ${c} log`)
  },
  checks_override: (i) => {
    const r = short(str(i.reason))
    return words('Override', r, `Overruled the checks: ${r}`, `Overruling the checks: ${r}`)
  },
  jev_review: (i) => {
    const what = str(i.ref) || str(i.task) || 'its change'
    return words(
      'Review',
      what,
      `Read ${what} against the review pack`,
      `Reading ${what} against the review pack`,
    )
  },
  jev_findings: () => words('Findings', '', 'Read what was flagged', 'Reading what was flagged'),
  jev_account: (i) => {
    const f = str(i.finding)
    const did = str(i.did) === 'fixed' ? 'fixed' : 'not real'
    return words('Account', f, `Accounted for ${f}: ${did}`, `Accounting for ${f}`)
  },
  jev_ask: (i) => {
    const n = Array.isArray(i.questions) ? i.questions.length : 0
    const q = count(n, 'question', 'questions')
    return words('Judge', q, `Asked the judge ${q}`, `Asking the judge ${q}`)
  },
  jev_grep: (i) => {
    const q = short(str(i.question))
    return words('Judge', q, `Looked for: ${q}`, `Looking for: ${q}`)
  },
  sentry_issue: (i) => {
    const s = str(i.issue)
    return words('Sentry', s, `Read Sentry issue ${s}`, `Reading Sentry issue ${s}`)
  },
  sentry_issues: (i) => {
    const q = short(str(i.query))
    return words(
      'Sentry',
      q || 'issues',
      `Listed Sentry issues${q ? ` (${q})` : ''}`,
      `Listing Sentry issues${q ? ` (${q})` : ''}`,
    )
  },
  sentry_events: (i) => {
    const d = str(i.dataset) || 'events'
    return words('Sentry', d, `Queried Sentry ${d}`, `Querying Sentry ${d}`)
  },
  sentry_trace: (i) => {
    const t = short(str(i.trace), 12)
    return words('Sentry', t, `Read trace ${t}`, `Reading trace ${t}`)
  },
  sentry_stats: (i) => {
    const y = str(i.y_axis)
    return words('Sentry', y, `Read how ${y} moved`, `Reading how ${y} moved`)
  },
  review_list: () => words('Reviews', '', 'Listed the reviews', 'Listing the reviews'),
  review_show: (i) => review('Read review', 'Reading review', i),
  review_checks: (i) => review('Read what ran on review', 'Reading what ran on review', i),
  review_threads: (i) => review('Read the threads on review', 'Reading the threads on review', i),
  review_patch: (i) => review('Read the patch of review', 'Reading the patch of review', i),
  review_examine: (i) => review('Examined review', 'Examining review', i),
  review_checkout: (i) => review('Checked out review', 'Checking out review', i),
  review_publish: (i) => review('Published a review of', 'Publishing a review of', i),
  review_say: (i) => review('Commented on review', 'Commenting on review', i),
  review_open: (i) => {
    const t = short(str(i.title))
    return words(
      'Review',
      t || 'open',
      `Opened a review${t ? `: ${t}` : ''}`,
      `Opening a review${t ? `: ${t}` : ''}`,
    )
  },
  review_push: () => words('Review', 'push', 'Pushed to its review', 'Pushing to its review'),
  review_findings: () =>
    words('Findings', '', 'Read what the watches found', 'Reading what the watches found'),
  deps_check: () =>
    words('Dependencies', 'check', 'Checked the dependencies', 'Checking the dependencies'),
  deps_update: (i) => {
    const l = str(i.level) || 'minor'
    return words(
      'Dependencies',
      l,
      `Updated the dependencies (${l})`,
      `Updating the dependencies (${l})`,
    )
  },
  steer: (i) => {
    const t = str(i.task) || str(i.run)
    return words('Steer', t, `Steered ${t}`, `Steering ${t}`)
  },
}

function review(did: string, doing: string, i: Record<string, unknown>): Words {
  const r = str(i.review)
  return words('Review', r, `${did} ${r}`.trim(), `${doing} ${r}`.trim())
}

/** The arguments people name a call by, likeliest first. */
const KEYS = [
  'path',
  'file_path',
  'file',
  'query',
  'question',
  'issue',
  'review',
  'task',
  'name',
  'check',
  'ref',
  'url',
  'pattern',
  'title',
  'summary',
  'message',
  'text',
]

/** A call's key argument, as a few words: never its input as JSON. */
function keyArg(input: Record<string, unknown>): string {
  for (const key of KEYS) {
    const value = str(input[key])
    if (value) return short(key.includes('path') || key === 'file' ? base(value) : value)
  }
  for (const value of Object.values(input)) {
    if (typeof value === 'string' && str(value)) return short(str(value))
  }
  return ''
}

/** A tool's own name, without the server prefix an MCP client puts on it. */
export function bareName(tool: string): string {
  return tool.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '')
}

// ── Commands ──────────────────────────────────────────────────────────────────

/** A command line cut into the commands it runs, at `&&`, `||`, `;`, `|` and new lines, quotes kept. */
function segments(command: string): { text: string; piped: boolean }[] {
  const out: { text: string; piped: boolean }[] = []
  let quote: string | null = null
  let current = ''
  let piped = false
  const flush = (next: boolean) => {
    if (current.trim()) out.push({ text: current.trim(), piped })
    current = ''
    piped = next
  }
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string
    if (quote) {
      if (c === '\\' && quote === '"') {
        current += c + (command[i + 1] ?? '')
        i++
        continue
      }
      if (c === quote) quote = null
      current += c
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      current += c
    } else if ((c === '&' || c === '|') && command[i + 1] === c) {
      flush(false)
      i++
    } else if (c === '|') flush(true)
    else if (c === ';' || c === '\n') flush(false)
    else current += c
  }
  flush(false)
  return out
}

/** A command's words, quotes taken off. */
function tokens(segment: string): string[] {
  const out: string[] = []
  for (const m of segment.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) {
    out.push(m[1] ?? m[2] ?? m[3] ?? '')
  }
  return out
}

/** What only sets up for the command that does the work. */
const SETUP = new Set(['cd', 'export', 'set', 'source', '.', 'pushd', 'popd', 'unset', 'true'])
/** What only trims or counts what the command before it printed. */
const TRIM = new Set([
  'head',
  'tail',
  'sort',
  'uniq',
  'wc',
  'cut',
  'tr',
  'less',
  'more',
  'cat',
  'column',
  'xargs',
  'tee',
  'jq',
  'awk',
  'sed',
  'grep',
  'rg',
])
/** Words before the command that are not it. */
const PREFIX = new Set(['sudo', 'time', 'env', 'nice', 'command', 'exec', 'nohup'])

/** Flags of grep and rg that take the next word as their value. */
const SEARCH_VALUE = new Set([
  '-A',
  '-B',
  '-C',
  '-m',
  '-g',
  '-t',
  '-T',
  '--glob',
  '--type',
  '--type-not',
  '-e',
  '-f',
  '--include',
  '--exclude',
  '--max-count',
  '-d',
  '--max-depth',
  '--context',
])

function search(
  args: string[],
  verbs: readonly [string, string] = ['Searched', 'Searching'],
): Words {
  let pattern = ''
  const where: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string
    if (a === '-e' && !pattern) {
      pattern = args[++i] ?? ''
      continue
    }
    if (SEARCH_VALUE.has(a)) {
      i++
      continue
    }
    if (a.startsWith('-')) continue
    if (!pattern) pattern = a
    else where.push(a)
  }
  const said = short(pattern.replace(/\\\|/g, '|').replace(/\\b/g, ''), 40)
  const at =
    where.length > 0
      ? ` in ${base(where[0] as string)}${where.length > 1 ? ` and ${where.length - 1} more` : ''}`
      : ''
  return { ...phrase(verbs, `for "${said}"${at}`, 'Search', said), kind: 'search' }
}

/** The file a reading command reads: its last word that is not a flag. */
function fileOf(args: string[]): string {
  return [...args].reverse().find((a) => !a.startsWith('-') && !/^\d+$/.test(a)) ?? ''
}

const TESTS = /(^|\/)(vitest|jest|mocha|ava|pytest)$|^test(:|$)/

function packaged(tool: string, args: string[]): Words {
  const rest = args.filter((a) => !['exec', 'run', 'dlx', 'x', '--silent', '-s'].includes(a))
  const words1 = rest.filter((a) => !a.startsWith('-'))
  const first = words1[0] ?? ''
  if (TESTS.test(first) || words1.some((a) => a === 'test' || a === 'vitest')) {
    const file = words1.find((a) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(a))
    return phrase(
      ['Ran', 'Running'],
      `the tests${file ? ` in ${base(file)}` : ''}`,
      'Tests',
      file ? base(file) : '',
    )
  }
  if (first === 'tsc') return phrase(['Type-checked', 'Type-checking'], '', 'tsc', '')
  const said = [tool, ...words1.slice(0, 2)].join(' ')
  return phrase(['Ran', 'Running'], said, said, '')
}

/** One command in words. */
function oneCommand(segment: string): Words {
  // Where its output goes: `> file` makes `cat`, `echo` and `printf` a write.
  let into = ''
  const words0: string[] = []
  const raw = tokens(segment)
  for (let i = 0; i < raw.length; i++) {
    const one = raw[i] as string
    const redirect = /^(\d?|&)(>>?|<<?-?|<)(.*)$/.exec(one)
    if (!redirect) {
      words0.push(one)
      continue
    }
    const target = redirect[3] || (raw[++i] ?? '')
    if (redirect[2]?.startsWith('>') && !redirect[1] && target && !target.startsWith('&'))
      into = target
  }
  let all = words0
  if (into && ['cat', 'echo', 'printf', 'tee'].includes(base(all[0] ?? ''))) {
    return { ...phrase(['Wrote', 'Writing'], base(into), 'Write', base(into)), kind: 'write' }
  }
  while (
    all.length > 0 &&
    (PREFIX.has(all[0] as string) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(all[0] as string))
  )
    all = all.slice(1)
  if (all[0] === 'timeout') all = all.slice(2)
  const verb = base(all[0] ?? '')
  const args = all.slice(1)
  switch (verb) {
    case 'grep':
    case 'egrep':
    case 'rg':
    case 'ag':
    case 'ack':
      return search(args)
    case 'find':
    case 'fd': {
      const at = args.find((a) => !a.startsWith('-')) ?? '.'
      const n =
        args.indexOf('-name') >= 0
          ? args[args.indexOf('-name') + 1]
          : args.indexOf('-iname') >= 0
            ? args[args.indexOf('-iname') + 1]
            : ''
      return {
        ...phrase(
          ['Looked', 'Looking'],
          `for ${n ? `"${short(n, 30)}"` : 'files'} in ${base(at)}`,
          'Find',
          base(at),
        ),
        kind: 'search',
      }
    }
    case 'ls':
    case 'tree':
    case 'du': {
      const at = args.find((a) => !a.startsWith('-')) ?? '.'
      return {
        ...phrase(['Listed', 'Listing'], at === '.' ? 'the folder' : base(at), 'List', base(at)),
        kind: 'list',
      }
    }
    case 'cat':
    case 'head':
    case 'tail':
    case 'less':
    case 'bat':
    case 'nl':
    case 'wc': {
      const f = fileOf(args)
      if (!f) return phrase(['Ran', 'Running'], verb, verb, '')
      return { ...phrase(['Read', 'Reading'], base(f), 'Read', base(f)), kind: 'read' }
    }
    case 'sed': {
      if (args.includes('-i') || args.some((a) => a.startsWith('-i'))) {
        const f = fileOf(args)
        return {
          ...phrase(['Edited', 'Editing'], `${base(f)} with sed`, 'Edit', base(f)),
          kind: 'edit',
        }
      }
      const f = fileOf(args)
      const range = args.map((a) => /^(\d+),(\d+)p$/.exec(a)).find(Boolean)
      const lines = range ? ` (lines ${range[1]}–${range[2]})` : ''
      return { ...phrase(['Read', 'Reading'], `${base(f)}${lines}`, 'Read', base(f)), kind: 'read' }
    }
    case 'git': {
      const sub = args.find((a) => !a.startsWith('-')) ?? ''
      const on = args.slice(args.indexOf(sub) + 1).filter((a) => !a.startsWith('-'))
      switch (sub) {
        case 'status':
          return phrase(['Checked', 'Checking'], 'git status', 'git', 'status')
        case 'diff':
          return {
            ...phrase(
              ['Read', 'Reading'],
              `the diff${on[0] ? ` of ${short(on[0], 30)}` : ''}`,
              'git',
              'diff',
            ),
            kind: 'read',
          }
        case 'log':
          return { ...phrase(['Read', 'Reading'], 'the git log', 'git', 'log'), kind: 'read' }
        case 'show':
          return {
            ...phrase(['Read', 'Reading'], `commit ${short(on[0] ?? 'HEAD', 20)}`, 'git', 'show'),
            kind: 'read',
          }
        case 'grep':
          return search(args.slice(args.indexOf(sub) + 1))
        case 'add':
          return phrase(['Staged', 'Staging'], paths(on) || 'changes', 'git', 'add')
        case 'commit':
          return phrase(['Committed', 'Committing'], '', 'git', 'commit')
        case 'push':
          return phrase(['Pushed', 'Pushing'], '', 'git', 'push')
        default:
          return phrase(['Ran', 'Running'], `git ${sub}`.trim(), 'git', sub)
      }
    }
    case 'pnpm':
    case 'npm':
    case 'yarn':
    case 'npx':
    case 'bun':
    case 'bunx':
      return packaged(verb, args)
    case 'vitest':
    case 'jest':
    case 'tsc':
      return packaged('', [verb, ...args])
    case 'node':
    case 'tsx':
    case 'python':
    case 'python3':
    case 'deno': {
      const script = args.find((a) => !a.startsWith('-'))
      if (args.includes('-e') || args.includes('-c') || !script)
        return phrase(['Ran', 'Running'], `a ${verb} snippet`, verb, '')
      return phrase(['Ran', 'Running'], base(script), verb, base(script))
    }
    case 'curl':
    case 'wget': {
      const url = args.find((a) => /^https?:\/\//.test(a)) ?? ''
      const host = url.replace(/^https?:\/\//, '').split('/')[0] ?? ''
      return { ...phrase(['Fetched', 'Fetching'], host || 'a page', 'Fetch', host), kind: 'fetch' }
    }
    case 'mkdir':
      return phrase(
        ['Made', 'Making'],
        `${paths(args.filter((a) => !a.startsWith('-'))) || 'a folder'}`,
        'mkdir',
        '',
      )
    case 'rm':
      return phrase(
        ['Removed', 'Removing'],
        paths(args.filter((a) => !a.startsWith('-'))),
        'rm',
        '',
      )
    case 'mv':
      return phrase(
        ['Moved', 'Moving'],
        paths(args.filter((a) => !a.startsWith('-')).slice(0, 1)),
        'mv',
        '',
      )
    case 'cp':
      return phrase(
        ['Copied', 'Copying'],
        paths(args.filter((a) => !a.startsWith('-')).slice(0, 1)),
        'cp',
        '',
      )
    default: {
      const sub = args[0] && /^[a-z][\w:-]*$/.test(args[0]) ? ` ${args[0]}` : ''
      return phrase(['Ran', 'Running'], `${verb}${sub}`, verb || 'Bash', '')
    }
  }
}

/** A shell command in words: the command that does the work, and how many others ran with it. */
export function commandWords(command: string, description?: string): Words {
  const about = str(description)
  // A here-document's body is what is written, not commands: only the line that starts it is.
  const heredoc = /<<-?\s*['"]?\w+/.test(command)
  const all = segments(heredoc ? (command.split('\n')[0] ?? '') : command)
  const work = all.filter((one) => !SETUP.has(base(tokens(one.text)[0] ?? '')))
  // A pipe's later commands trim what the first printed: they are not commands of their own.
  const main = work.filter(
    (one, i) => !(one.piped && i > 0 && TRIM.has(base(tokens(one.text)[0] ?? ''))),
  )
  const first = main[0] ?? work[0]
  const said = first
    ? oneCommand(first.text)
    : words('Bash', '', 'Ran a command', 'Running a command')
  if (about)
    return {
      ...said,
      name: 'Bash',
      arg: short(about, 60),
      did: short(about, 80),
      doing: short(about, 80),
    }
  const others = main.length - 1
  if (others <= 0) return said
  const more = ` and ${count(others, 'more', 'more')}`
  return { ...said, did: `${said.did}${more}`, doing: `${said.doing}${more}` }
}

// ── Every call ────────────────────────────────────────────────────────────────

/** A call in words, by its tool and what it was asked. */
export function callWords(
  tool: string,
  input: unknown,
  kind: CallKind,
  path: string,
  /** What its lender calls it, where it says (`Screen.named`). */
  named?: string,
): Words {
  const raw = isObject(input) ? input : {}
  const inner = isObject(raw.input) ? raw.input : raw
  const name = bareName(tool)
  const command = str(raw.command) || str(inner.command)
  if (command)
    return commandWords(
      typeof inner.command === 'string' ? inner.command : command,
      str(inner.description) || str(raw.description),
    )
  const label = TOOLS[name]
  if (label) return label(inner)
  const at = path ? path : ''
  switch (kind) {
    case 'read': {
      const offset = typeof inner.offset === 'number' ? inner.offset : null
      const limit = typeof inner.limit === 'number' ? inner.limit : null
      const lines =
        offset !== null && limit !== null ? ` (lines ${offset}–${offset + limit - 1})` : ''
      return phrase(['Read', 'Reading'], `${at}${lines}`, 'Read', at)
    }
    case 'edit':
      return phrase(['Edited', 'Editing'], at, 'Update', at)
    case 'write':
      return phrase(['Wrote', 'Writing'], at, 'Write', at)
    case 'search':
    case 'list': {
      const pattern = str(inner.pattern) || str(inner.query) || str(inner.glob)
      if (pattern) {
        const where = at ? ` in ${base(at)}` : ''
        return phrase(
          ['Searched', 'Searching'],
          `for "${short(pattern, 40)}"${where}`,
          'Search',
          short(pattern, 40),
        )
      }
      return phrase(['Listed', 'Listing'], at ? base(at) : 'the folder', 'List', at)
    }
    case 'fetch': {
      const url = str(inner.url)
      return phrase(['Fetched', 'Fetching'], short(url, 60), 'Fetch', short(url, 60))
    }
    default: {
      const arg = keyArg(inner) || str(raw.title)
      // A server's tool says whose it is: `tracker · search issues`, never `mcp_tracker_search_issues`.
      const called = toolCalled(name)
      const human =
        named ?? (called.server ? `${called.server} · ${called.name}` : name.replace(/_/g, ' '))
      return words(
        named || called.server ? human : name,
        arg,
        `Used ${human}${arg ? ` · ${arg}` : ''}`,
        `Using ${human}${arg ? ` · ${arg}` : ''}`,
      )
    }
  }
}

// ── Chatter ───────────────────────────────────────────────────────────────────

/** A sentence that only says what the agent is about to do. */
const ANNOUNCES =
  /^(?:(?:now|next|first|then|so|and|ok(?:ay)?|alright|right)[,.]?\s+)*(?:let me(?! know)|let's|let us|i'll|i will|i'm going to|i am going to|i need to|i want to|i should|time to|checking|looking|reading|searching|running|opening|verifying|inspecting|examining|grepping|finding|exploring|viewing|pulling up)\b/i
/** A sentence that only acknowledges. */
const ACKNOWLEDGES =
  /^(?:ok(?:ay)?|alright|right|good|great|perfect|got it|understood|sure|done)[.!]?$/i

/** Past this, what the agent said is more than an announcement, whatever it starts with. */
export const CHATTER_MOST = 280

/**
 * Whether what the agent said only announces its next call — "Let me check how X works." — and
 * so is folded with the calls rather than drawn as an update. A finding, a decision, a question
 * or an answer never is: every sentence must announce or acknowledge, and nothing may be a list,
 * a block of code or more than a short paragraph.
 */
export function chatter(text: string): boolean {
  const t = text.trim()
  if (t === '' || t.length > CHATTER_MOST) return false
  if (t.includes('\n\n') || t.includes('```') || /^\s*([-*•]|\d+\.)\s/m.test(t) || t.includes('?'))
    return false
  const sentences = t.split(/(?<=[.!:…])\s+/).filter(Boolean)
  return sentences.every((one) => ANNOUNCES.test(one) || ACKNOWLEDGES.test(one))
}
