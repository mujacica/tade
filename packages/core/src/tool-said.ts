// A tool call as a person reads it: whose tool it is and what it is called,
// what it answered in a line, a table when that is what it answered, and an
// error as the one sentence in it a person can act on.
//
// Generic on purpose: nothing here knows any server. A brokered tool is named
// `mcp_<server>_<tool>` (`prefixFor`, `@tade/mcp-core`) and a client's own MCP
// tools `mcp__<server>__<tool>`; anything else is a tool of the harness or of
// Tade, said as it is. Every surface that draws a call — the window's
// conversation, an agent's lane — reads it through here, so they say it alike;
// the away view's copy is `toolNamed` and `tableOf` in `@tade/web`'s
// `glyphs.js`, held to the same table by its test.
//
// Pure: text in, text out. No clock, no `node:`.

/** A tool's name taken apart: the server it came from, if any, and its own name in words. */
export interface ToolCalled {
  server: string | null
  name: string
}

/**
 * Whose a tool is and what it is called, in words.
 *
 * `title` is what its server says to call it (MCP's `title`, or its
 * annotations' `title`), preferred where there is one; otherwise the prefix
 * comes off and underscores are spaces. Which part of `mcp_a_b_c` is the
 * server cannot be read off the name — a server's name may hold a dash, which
 * is an underscore in the prefix — so `server` is said where it is known, and
 * otherwise taken to be the first word.
 */
export function toolCalled(
  tool: string,
  known: { server?: string | null; title?: string | null } = {},
): ToolCalled {
  const raw = typeof tool === 'string' ? tool : ''
  const title = typeof known.title === 'string' ? known.title.replace(/\s+/g, ' ').trim() : ''
  const client = /^mcp__([^_].*?)__(.+)$/.exec(raw)
  if (client?.[1] && client[2]) {
    // A brokered tool a client serves on again is still its own server's.
    if (client[2].startsWith('mcp_')) return toolCalled(client[2], known)
    return { server: client[1], name: title || words(client[2]) }
  }
  if (raw.startsWith('mcp_') && raw.length > 4) {
    const rest = raw.slice(4)
    const server = known.server ?? null
    const prefix = server ? `${server.replace(/-/g, '_')}_` : null
    if (prefix && rest.startsWith(prefix) && rest.length > prefix.length) {
      return { server, name: title || words(rest.slice(prefix.length)) }
    }
    const cut = rest.indexOf('_')
    if (cut > 0 && cut < rest.length - 1) {
      return { server: rest.slice(0, cut), name: title || words(rest.slice(cut + 1)) }
    }
  }
  return { server: null, name: title || words(raw.replace(/^tade_/, '')) }
}

/** A tool's name as one phrase: `linear · search issues`, `task create`, `Read`. */
export function toolSaid(
  tool: string,
  known: { server?: string | null; title?: string | null } = {},
): string {
  const called = toolCalled(tool, known)
  return called.server ? `${called.server} · ${called.name}` : called.name
}

/** What a call still being written is about to do, by its tool: plain words, never its arguments. */
const NEXT: readonly (readonly [RegExp, string])[] = [
  [/^(bash|shell|exec|exec_command|run_?command|terminal(_run)?)$/i, 'run a command'],
  [/^(read|view|read_file|open_file)$/i, 'read a file'],
  [/^(write|create_file|write_file)$/i, 'write a file'],
  [/^(edit|multi_?edit|apply_?patch|str_replace\w*|notebook_?edit)$/i, 'edit a file'],
  [/^(grep|glob|find|ls|list_dir|codebase_search|file_search)$/i, 'search the files'],
  [/^web_?search$/i, 'search the web'],
  [/^web_?fetch$/i, 'read a web page'],
  [/^plan$/, 'plan the work'],
  [/^(task_create|run_start)$/, 'start an agent'],
  [/^steer$/, 'tell an agent something'],
  [/^(status|logs|summary|spend|queue)$/, 'look at the work'],
  [/^(note|remember)$/, 'write a note'],
  [/^(ask|ask_?user_?question)$/i, 'ask you something'],
  [/^done$/, 'say it is finished'],
  [/^checks_run$/, 'run the checks'],
  [/^todo(_?write)?$/i, 'update its to-do list'],
]

/**
 * What is said while a model writes a call: `about to run a command`. Its arguments can take a
 * minute to write, and nothing else moves meanwhile. Only the tool is said — `named` where its
 * lender calls it something — since the arguments are half written and may hold half a key.
 */
export function nextCallSaid(tool: string, named?: string): string {
  const own = tool.replace(/^tade_/, '')
  const known = named ? undefined : NEXT.find(([shape]) => shape.test(own))
  return `about to ${known?.[1] ?? `use ${named ?? (toolSaid(tool) || 'a tool')}`}`
}

/** The same at the start of a line: `About to run a command`. */
export function nextCallLine(tool: string): string {
  const said = nextCallSaid(tool)
  return said.charAt(0).toUpperCase() + said.slice(1)
}

function words(name: string): string {
  return name.replace(/_+/g, ' ').trim() || name
}

// ── JSON, even cut short ─────────────────────────────────────────────────────

/** Something read as JSON, and whether it had to be closed off to read: the answer was cut. */
export interface Parsed {
  value: unknown
  cut: boolean
}

/**
 * Text as JSON, or null. An answer cut short — a record keeps the start of a
 * long one — is closed off where it stops: inside a string, the string is
 * ended there; otherwise it is taken back to the last whole item. Either way
 * `cut` says so, so a count read from it is a floor and never the number.
 */
export function parsedJson(text: string): Parsed | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  const whole = tryParse(trimmed)
  if (whole !== undefined) return { value: whole, cut: false }
  const open: string[] = []
  let quoted = false
  let escaped = false
  let lastComma = -1
  let openAtComma: string[] = []
  for (let at = 0; at < trimmed.length; at++) {
    const char = trimmed[at]
    if (quoted) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quoted = false
      continue
    }
    if (char === '"') quoted = true
    else if (char === '{') open.push('}')
    else if (char === '[') open.push(']')
    else if (char === '}' || char === ']') {
      if (open.pop() !== char) return null
      if (open.length === 0 && at < trimmed.length - 1) return null
    } else if (char === ',') {
      lastComma = at
      openAtComma = [...open]
    }
  }
  if (open.length === 0) return null
  const closers = (stack: readonly string[]) => [...stack].reverse().join('')
  // The text up to where it stops, a string ended and everything open closed.
  const body = (quoted ? trimmed.replace(/\\$/, '') : trimmed).replace(/\s+$/, '')
  const here = tryParse(`${body}${quoted ? '"' : ''}${closers(open)}`)
  if (here !== undefined) return { value: here, cut: true }
  if (lastComma < 0) return null
  const back = tryParse(`${trimmed.slice(0, lastComma)}${closers(openAtComma)}`)
  return back === undefined ? null : { value: back, cut: true }
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    return undefined
  }
}

// ── Tables ───────────────────────────────────────────────────────────────────

/** What an answer that is a table holds: its columns, and each row's cells in their order. */
export interface Tabular {
  columns: string[]
  rows: unknown[][]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const flat = (value: unknown) => value === null || typeof value !== 'object'

/**
 * An answer as a table, or null where it is not one: `{columns, rows}` with
 * rows of cells or of records, `{rows: [...]}` of records, or an array of
 * records whose values are all plain. A list of anything else is a list.
 */
export function tabularOf(value: unknown): Tabular | null {
  if (Array.isArray(value)) return recordsTable(value)
  if (!isRecord(value) || !Array.isArray(value.rows)) return null
  const named = Array.isArray(value.columns)
    ? value.columns.map((one) =>
        typeof one === 'string'
          ? one
          : isRecord(one) && typeof one.name === 'string'
            ? one.name
            : null,
      )
    : null
  if (named?.every((one): one is string => one !== null)) {
    const rows = value.rows.map((row) =>
      Array.isArray(row) ? row : isRecord(row) ? named.map((column) => row[column]) : null,
    )
    return rows.every((row): row is unknown[] => row !== null) ? { columns: named, rows } : null
  }
  return recordsTable(value.rows)
}

function recordsTable(list: readonly unknown[]): Tabular | null {
  if (list.length === 0 || !list.every(isRecord)) return null
  const records = list as Record<string, unknown>[]
  if (!records.every((one) => Object.values(one).every(flat))) return null
  const columns: string[] = []
  for (const one of records)
    for (const key of Object.keys(one)) {
      if (!columns.includes(key)) columns.push(key)
    }
  if (columns.length === 0) return null
  return { columns, rows: records.map((one) => columns.map((column) => one[column])) }
}

/** `12 rows · project_id, kind, n`; `≥12 rows` where the answer was cut and there are more. */
export function tableSaid(table: Tabular, cut = false): string {
  const n = table.rows.length
  const count = `${cut ? '≥' : ''}${n} ${n === 1 && !cut ? 'row' : 'rows'}`
  return table.columns.length > 0 ? `${count} · ${table.columns.join(', ')}` : count
}

/** The widest a column is drawn, its cells cut with `…` past it. */
export const CELL_MOST = 24

/** How many rows a table shows before it says how many more there are. */
export const TABLE_ROWS = 8

/** One cell as text: a value as itself, structure as compact JSON, on one line. */
export function cellOf(value: unknown): string {
  const text =
    value === undefined
      ? ''
      : typeof value === 'string'
        ? value
        : (JSON.stringify(value) ?? String(value))
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * A table laid out in columns, a header and the first rows, each column as
 * wide as its widest cell up to `CELL_MOST`; the rest said as a count. Lines
 * are as wide as they come: the surface cuts them to its width.
 */
export function tableLines(table: Tabular, cut = false, most = TABLE_ROWS): string[] {
  const shown = table.rows.slice(0, most)
  const cells = [table.columns, ...shown.map((row) => table.columns.map((_, i) => cellOf(row[i])))]
  const clip = (text: string) =>
    text.length > CELL_MOST ? `${text.slice(0, CELL_MOST - 1)}…` : text
  const clipped = cells.map((row) => row.map(clip))
  const widths = table.columns.map((_, i) =>
    Math.max(...clipped.map((row) => (row[i] ?? '').length)),
  )
  const lines = clipped.map((row) =>
    row
      .map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i] ?? 0)))
      .join('  ')
      .trimEnd(),
  )
  const left = table.rows.length - shown.length
  if (left > 0 || cut) {
    lines.push(
      cut
        ? `… ${left > 0 ? `${left} more rows, and ` : ''}the rest not kept`
        : `… ${left} more rows`,
    )
  }
  return lines
}

/** An answer's text as a table, or null where it is not one. */
export function tableIn(text: string): { table: Tabular; cut: boolean } | null {
  const parsed = parsedJson(text)
  if (!parsed) return null
  const table = tabularOf(parsed.value)
  return table ? { table, cut: parsed.cut } : null
}

// ── Errors ───────────────────────────────────────────────────────────────────

/** The fields an error's own sentence is under, the likeliest first. */
const MESSAGE_KEYS = [
  'message',
  'detail',
  'error_description',
  'description',
  'reason',
  'msg',
  'error',
  'title',
] as const

/**
 * What went wrong, in the one line a person can act on.
 *
 * An error that carries a JSON envelope — whole, or after the words of
 * whatever passed it on (`… answered 400 for the query: {"errors":[…]}`) —
 * says the innermost human message in it: the deepest sentence under a
 * `message`, `detail` or the like. Anything else is its first line that says
 * anything. The whole text stays where it was, for whoever opens it.
 */
export function errorSaid(text: string): string {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  for (let at = trimmed.search(/[[{]/); at >= 0; ) {
    const parsed = parsedJson(trimmed.slice(at))
    const found = parsed ? innermost(parsed.value, 0) : null
    if (found) return found.text.replace(/\s+/g, ' ').trim()
    const next = trimmed.slice(at + 1).search(/[[{]/)
    at = next < 0 ? -1 : at + 1 + next
  }
  return (trimmed.split('\n').find((line) => line.trim() !== '') ?? '').trim()
}

function innermost(value: unknown, depth: number): { text: string; depth: number } | null {
  if (depth > 8) return null
  if (Array.isArray(value)) {
    for (const one of value) {
      const found = innermost(one, depth + 1)
      if (found) return found
    }
    return null
  }
  if (!isRecord(value)) return null
  let best: { text: string; depth: number } | null = null
  for (const key of MESSAGE_KEYS) {
    const said = value[key]
    if (typeof said === 'string' && said.trim() !== '') {
      best = { text: said, depth }
      break
    }
  }
  for (const nested of Object.values(value)) {
    if (typeof nested !== 'object' || nested === null) continue
    const found = innermost(nested, depth + 1)
    if (found && (!best || found.depth > best.depth)) best = found
  }
  // A message that is itself an envelope says what is inside it.
  if (best && /[[{]/.test(best.text)) {
    const inner = errorSaid(best.text)
    if (inner) best = { ...best, text: inner }
  }
  return best
}
