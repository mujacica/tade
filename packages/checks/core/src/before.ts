// What CI leaves for a check before it runs, read back the way the runner does.
//
// A step in CI does not run alone: the steps before it in the same job have
// put a toolchain on the path (`$GITHUB_PATH`), set variables for every later
// step (`$GITHUB_ENV`), answered questions later steps ask
// (`$GITHUB_OUTPUT`, `steps.<id>.outputs.<name>`) and restored a folder kept
// between runs (`actions/cache`). A check run here without them fails on
// `blood: command not found` — saying nothing about the code — so a runner that
// can runs them first (`Check.prepare`) and hands their exports on.
//
// This file is the pure half: the expressions those steps are guarded and
// keyed by, and the files they write. Anything an expression asks that is not
// known here — a secret, a matrix row, a context nobody filled — makes the
// whole of it unanswerable (null), and an unanswerable step is not run and is
// said in the check's log. The runner's half is the local runner's
// (`@tade/checks-local`'s `prepare.ts`).

/** What an expression may ask about, as far as it is known here. */
export interface StepContext {
  /** `runner.os`: `Linux`, `macOS` or `Windows`. */
  os: string
  /** `runner.arch`: `X64`, `ARM64`. */
  arch: string
  /** `runner.temp`. */
  temp: string
  /** `github.event_name`, where a run here stands for one. */
  event: string | null
  /** `github.workspace`: the checkout. */
  workspace: string
  /** What earlier steps answered, by their ids. */
  steps: Readonly<Record<string, { outputs: Readonly<Record<string, string>>; outcome: string }>>
  /** `env.<name>`: what the step is handed. */
  env: Readonly<Record<string, string>>
  /** `hashFiles(…)`: a digest of those files, '' where none is there, null where it cannot be told. */
  hashFiles?: (patterns: readonly string[]) => string | null
}

type Value = string | number | boolean | null

class Unanswerable extends Error {}

type Token =
  | { kind: 'op'; text: string }
  | { kind: 'string'; text: string }
  | { kind: 'number'; value: number }
  | { kind: 'name'; text: string }

function tokens(text: string): Token[] {
  const out: Token[] = []
  let at = 0
  while (at < text.length) {
    const rest = text.slice(at)
    const space = /^\s+/.exec(rest)
    if (space) {
      at += space[0].length
      continue
    }
    const op = /^(==|!=|<=|>=|&&|\|\||[()!<>,])/.exec(rest)
    if (op) {
      out.push({ kind: 'op', text: op[0] })
      at += op[0].length
      continue
    }
    const literal = /^'((?:[^']|'')*)'/.exec(rest)
    if (literal) {
      out.push({ kind: 'string', text: (literal[1] ?? '').replaceAll("''", "'") })
      at += literal[0].length
      continue
    }
    const number = /^-?\d+(?:\.\d+)?/.exec(rest)
    if (number) {
      out.push({ kind: 'number', value: Number(number[0]) })
      at += number[0].length
      continue
    }
    // A property path; `[` indexing is outside what is answered here.
    const name = /^[A-Za-z_][\w-]*(?:\.[A-Za-z_*][\w-]*)*/.exec(rest)
    if (name) {
      out.push({ kind: 'name', text: name[0] })
      at += name[0].length
      continue
    }
    throw new Unanswerable(`\`${rest}\``)
  }
  return out
}

function truthy(value: Value): boolean {
  if (value === null || value === false) return false
  if (value === '' || value === 0) return false
  return true
}

function same(a: Value, b: Value): boolean {
  // GitHub compares strings without regard to case, and coerces mixed kinds to numbers.
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase()
  if (typeof a === typeof b) return a === b
  const num = (v: Value): number =>
    v === null ? 0 : typeof v === 'boolean' ? Number(v) : v === '' ? 0 : Number(v)
  return num(a) === num(b)
}

function lookup(path: string, ctx: StepContext): Value {
  const parts = path.split('.')
  const lower = parts.map((part) => part.toLowerCase())
  const [head] = lower
  if (head === 'true') return true
  if (head === 'false') return false
  if (head === 'null') return null
  if (head === 'runner' && parts.length === 2) {
    if (lower[1] === 'os') return ctx.os
    if (lower[1] === 'arch') return ctx.arch
    if (lower[1] === 'temp') return ctx.temp
  }
  if (head === 'github' && parts.length === 2) {
    if (lower[1] === 'event_name' && ctx.event !== null) return ctx.event
    if (lower[1] === 'workspace') return ctx.workspace
  }
  if (head === 'env' && parts.length === 2) return ctx.env[parts[1] ?? ''] ?? ''
  if (head === 'steps' && parts.length >= 3) {
    const step = ctx.steps[parts[1] ?? '']
    // A step that did not run, or is not there, answers nothing: '' as on the runner.
    if (lower[2] === 'outputs' && parts.length === 4) return step?.outputs[parts[3] ?? ''] ?? ''
    if ((lower[2] === 'outcome' || lower[2] === 'conclusion') && parts.length === 3) {
      return step?.outcome ?? ''
    }
  }
  throw new Unanswerable(path)
}

/** An expression's value, or null where it asks something only CI knows. */
export function evaluate(text: string, ctx: StepContext): Value | undefined {
  try {
    const list = tokens(text)
    let at = 0
    const peek = (): Token | undefined => list[at]
    const isOp = (op: string): boolean => {
      const next = peek()
      return next?.kind === 'op' && next.text === op
    }
    const expect = (op: string): void => {
      if (!isOp(op)) throw new Unanswerable(text)
      at++
    }
    const or = (): Value => {
      let value = and()
      while (isOp('||')) {
        at++
        const right = and()
        value = truthy(value) ? value : right
      }
      return value
    }
    const and = (): Value => {
      let value = compare()
      while (isOp('&&')) {
        at++
        const right = compare()
        value = truthy(value) ? right : value
      }
      return value
    }
    const compare = (): Value => {
      const left = unary()
      if (isOp('==') || isOp('!=')) {
        const op = (peek() as { text: string }).text
        at++
        const right = unary()
        return op === '==' ? same(left, right) : !same(left, right)
      }
      return left
    }
    const unary = (): Value => {
      if (isOp('!')) {
        at++
        return !truthy(unary())
      }
      if (isOp('(')) {
        at++
        const value = or()
        expect(')')
        return value
      }
      return primary()
    }
    const primary = (): Value => {
      const token = list[at++]
      if (!token) throw new Unanswerable(text)
      if (token.kind === 'string') return token.text
      if (token.kind === 'number') return token.value
      if (token.kind !== 'name') throw new Unanswerable(text)
      if (!isOp('(')) return lookup(token.text, ctx)
      at++
      const args: Value[] = []
      while (!isOp(')')) {
        args.push(or())
        if (isOp(',')) at++
        else if (!isOp(')')) throw new Unanswerable(text)
      }
      at++
      return call(token.text.toLowerCase(), args, ctx)
    }
    const value = or()
    if (at !== list.length) throw new Unanswerable(text)
    return value
  } catch (err) {
    if (err instanceof Unanswerable) return undefined
    throw err
  }
}

function call(name: string, args: readonly Value[], ctx: StepContext): Value {
  // Every step before this one has passed — a failure stops the preparing —
  // and nothing here is cancelled, so the status functions have answers.
  if (name === 'success' || name === 'always') return true
  if (name === 'failure' || name === 'cancelled') return false
  if (name === 'hashfiles') {
    const patterns = args.map((arg) => String(arg ?? ''))
    const digest = ctx.hashFiles?.(patterns)
    if (digest === null || digest === undefined) throw new Unanswerable(name)
    return digest
  }
  const text = (v: Value | undefined): string => String(v ?? '').toLowerCase()
  if (name === 'contains' && args.length === 2) return text(args[0]).includes(text(args[1]))
  if (name === 'startswith' && args.length === 2) return text(args[0]).startsWith(text(args[1]))
  if (name === 'endswith' && args.length === 2) return text(args[0]).endsWith(text(args[1]))
  throw new Unanswerable(name)
}

/** Whether an `if:` holds, as GitHub reads one: bare or inside `${{ }}`. Null where it cannot be told. */
export function holds(condition: string, ctx: StepContext): boolean | null {
  let text = condition.trim()
  const wrapped = /^\$\{\{([\s\S]*)\}\}$/.exec(text)
  if (wrapped) text = (wrapped[1] ?? '').trim()
  const value = evaluate(text, ctx)
  return value === undefined ? null : truthy(value)
}

/** A text with every `${{ … }}` in it answered, or null where one cannot be. */
export function interpolate(text: string, ctx: StepContext): string | null {
  let failed = false
  const out = text.replace(/\$\{\{([\s\S]*?)\}\}/g, (_whole, inner: string) => {
    const value = evaluate(inner.trim(), ctx)
    if (value === undefined) {
      failed = true
      return ''
    }
    return value === null ? '' : String(value)
  })
  return failed ? null : out
}

/**
 * The variables a step wrote to `$GITHUB_ENV` or `$GITHUB_OUTPUT`: `NAME=value`
 * lines, and `NAME<<DELIMITER` up to a line that is the delimiter. A line that
 * is neither is passed over, as somebody else's bytes are.
 */
export function readEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    // PowerShell's Out-File writes a byte order mark first.
    const line = (lines[i] ?? '').replace(/^\uFEFF/, '')
    const heredoc = /^([^=<\s]+)<<(.+)$/.exec(line)
    if (heredoc) {
      const [, name = '', delimiter = ''] = heredoc
      const body: string[] = []
      for (i++; i < lines.length && lines[i] !== delimiter; i++) body.push(lines[i] ?? '')
      out[name] = body.join('\n')
      continue
    }
    const at = line.indexOf('=')
    if (at > 0) out[line.slice(0, at)] = line.slice(at + 1)
  }
  return out
}

/** The folders a step wrote to `$GITHUB_PATH`, one a line, in the order written. */
export function readPathFile(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\uFEFF/, '').trim())
    .filter((line) => line !== '')
}

/** `runner.os` for this machine's platform. */
export function runnerOs(platform: string): string {
  return platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : 'Linux'
}

/** `runner.arch` for this machine's architecture. */
export function runnerArch(arch: string): string {
  return arch === 'arm64' ? 'ARM64' : arch === 'arm' ? 'ARM' : arch === 'ia32' ? 'X86' : 'X64'
}
