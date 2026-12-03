import { existsSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from '@typescript/typescript6'
import { ALL, type Graph } from './related-graph.ts'

// What a test reads as text, worked out from the test itself.
//
// A test that holds a rule over source — no `said` in a reader, no temp folder
// with a name the guard does not know — imports none of the files it is about,
// so the import graph (`related-graph.ts`) never reached one. Broken code was
// committed several times in a night behind a green related run.
//
// Nobody keeps a list. A test finds this repository's files from where it is
// itself (`import.meta`), so every path it builds from there can be worked out:
// through `new URL`, `join`, a template, a constant (an imported one too), a
// loop over a list, a function of its own. A part that cannot be worked out
// leaves the folder before it, so not knowing only ever reads as more. What a
// test asks git to list or search is read the same way, by what it names. A
// path from `process.cwd()`, or written from nowhere, says none of that, and
// `test/related.test.ts` refuses one.

/** Where a part could not be worked out: what stands before it is all that is known. */
const UNKNOWN = '\0'

/** Values one expression may have: a path, a `file:` URL or any other string. */
type Values = ReadonlySet<string>

const NOTHING: Values = new Set()
const ANYTHING: Values = new Set([UNKNOWN])

/** The most values one expression is followed through: past it, it is not known. */
const MOST = 400

/** Functions of a path that only make words of it: handed one, they read nothing. */
const WORDS = new Set([
  'relative',
  'startsWith',
  'endsWith',
  'replace',
  'replaceAll',
  'includes',
  'split',
  'slice',
  'indexOf',
  'toBe',
  'toEqual',
  'toContain',
])

/** What git is asked that names this repository's files. */
const LISTS = new Set(['ls-files', 'grep'])

/** What git takes as more than a path: a glob, or `:(…)`. */
const PATTERN = /^:|[*?[]/

interface Source {
  path: string
  file: ts.SourceFile
  /** Everything a name is declared as in it, whatever the scope: more than one is each of them. */
  named: Map<string, ts.Node[]>
  /** Where each name is called, for what its parameters are handed. */
  calls: Map<string, ts.CallExpression[]>
}

export class Reads {
  readonly #graph: Graph
  readonly #says = new Map<string, boolean>()
  readonly #declarers = new Map<string, string | undefined>()
  readonly #sources = new Map<string, Source | null>()
  readonly #known = new Map<ts.Node, Values>()
  /** Worked out while something was being asked of itself, so maybe only in part: kept for that one question. */
  readonly #partly = new Map<ts.Node, Values>()
  readonly #asking = new Set<ts.Node>()
  #circles = 0

  constructor(graph: Graph) {
    this.#graph = graph
  }

  /**
   * What a test reads of this repository: a file, a folder (ending in `/`, and
   * `''` the whole of it) or a pattern as git takes one (`*.ts`).
   */
  of(test: string): string[] {
    const source = this.#knowsWhere(test) ? this.#source(test) : null
    if (!source) return []
    const out = new Set<string>()
    const listed = this.#listed(source)
    for (const one of listed ?? []) out.add(one)
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return
      if (ts.isExpression(node) && this.#read(source, node, listed !== null, out)) return
      ts.forEachChild(node, visit)
    }
    visit(source.file)
    return [...out].sort()
  }

  /**
   * Whether a test can name a place here at all: it, or what declares a name it
   * imports, says where it is. Most cannot, and are not worked through.
   */
  #knowsWhere(test: string): boolean {
    const says = (path: string) => {
      if (!this.#says.has(path))
        this.#says.set(path, this.#graph.read(path)?.includes('import.meta') ?? false)
      return this.#says.get(path) === true
    }
    const imported = (path: string) =>
      (this.#graph.module(path)?.uses ?? []).flatMap(({ from, names }) =>
        names === ALL ? [] : [...names].flatMap((name) => this.#declarer(path, from, name) ?? []),
      )
    if (says(test)) return true
    // And the names those are made of: `DIR = join(ROOT, 'assets')`.
    return imported(test).some((path) => says(path) || imported(path).some(says))
  }

  /** The file an imported name is declared in, through whatever re-exports it. */
  #declarer(importer: string, from: string, name: string): string | undefined {
    const key = `${importer}\0${from}\0${name}`
    if (!this.#declarers.has(key))
      this.#declarers.set(key, this.#declarerOf(importer, from, name, new Set()))
    return this.#declarers.get(key)
  }

  #declarerOf(importer: string, from: string, name: string, seen: Set<string>): string | undefined {
    const path = this.#graph.resolve(importer, from)
    if (path === undefined || seen.has(path)) return undefined
    seen.add(path)
    const mod = this.#graph.module(path)
    if (!mod || mod.own.has(name)) return mod ? path : undefined
    const again = mod.reexports.get(name)
    if (again) return this.#declarerOf(path, again.from, again.name, seen)
    for (const star of mod.stars) {
      const found = this.#declarerOf(path, star, name, seen)
      if (found !== undefined) return found
    }
    return undefined
  }

  /** Put what an expression names in `out`. Says whether it is a whole path, with no more inside it to look at. */
  #read(source: Source, node: ts.Expression, listed: boolean, out: Set<string>): boolean {
    const values = [...this.#values(source, node)]
    // A whole path, here or elsewhere: what it is made of is not read as well.
    if (!values.some((one) => one.startsWith('/') || one.startsWith('file:'))) return false
    if (namesOnly(node)) return true
    for (const value of values) {
      const place = this.#within(value)
      if (place === null) continue
      // What a listing answers with is joined to the root, and the listing says which.
      if (place === '' && listed && value.includes(UNKNOWN)) continue
      out.add(place)
    }
    return true
  }

  /** A value as a place in this repository that is this repository's own, or null. */
  #within(value: string): string | null {
    const place = this.#under(value)
    return place === null || /(^|\/)(node_modules|\.git)(\/|$)/.test(place) ? null : place
  }

  /** A value as a place under the root, or null for what is not one. */
  #under(value: string): string | null {
    const cut = value.indexOf(UNKNOWN)
    let text = cut < 0 ? value : value.slice(0, cut)
    if (text.startsWith('file://')) {
      try {
        text = fileURLToPath(text)
      } catch {
        return null
      }
    }
    if (!text.startsWith('/')) return null
    const root = `${this.#graph.ws.root.replace(/\/$/, '')}/`
    // Not known past here: the folder it is in, and `/repo/a` + something is a name in `/repo`.
    if (cut >= 0) text = text.slice(0, text.lastIndexOf('/') + 1)
    const full = text.endsWith('/') ? `${resolve(text)}/` : resolve(text)
    if (full === root.slice(0, -1) || full === root) return ''
    if (!full.startsWith(root)) return null
    const place = full.slice(root.length).split(sep).join('/')
    if (place.endsWith('/')) return place
    const at = join(root, place)
    return existsSync(at) && statSync(at).isDirectory() ? `${place}/` : place
  }

  /** What the test asks git to list or search of this repository; null where it asks for neither. */
  #listed(source: Source): string[] | null {
    const out: string[] = []
    let asked = false
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        for (const list of [
          node.arguments,
          ...node.arguments.filter(ts.isArrayLiteralExpression),
        ]) {
          const words: readonly ts.Expression[] = 'elements' in list ? list.elements : list
          const at = words.findIndex((one) => ts.isStringLiteralLike(one) && LISTS.has(one.text))
          if (at < 0 || !this.#inThisRepository(source, node)) continue
          asked = true
          out.push(...this.#specs(source, words.slice(at)))
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source.file)
    return asked ? out : null
  }

  /** Whether a call runs where this repository is: it says so, or a function of the test's own it calls does. */
  #inThisRepository(source: Source, call: ts.CallExpression): boolean {
    const here = (node: ts.Expression) =>
      [...this.#values(source, node)].some((one) => this.#within(one) !== null)
    if (call.arguments.some((one) => !ts.isArrayLiteralExpression(one) && here(one))) return true
    const saysWhere = (node: ts.Node): boolean =>
      (ts.isPropertyAssignment(node) && node.name.getText(source.file) === 'cwd'
        ? here(node.initializer)
        : false) ||
      (ts.forEachChild(node, (child) => saysWhere(child) || undefined) ?? false)
    if (call.arguments.some(saysWhere)) return true
    if (!ts.isIdentifier(call.expression)) return false
    return (source.named.get(call.expression.text) ?? []).some(
      (one) => functionOf(one) !== null && saysWhere(one),
    )
  }

  /** The files a listing names; the whole repository where that cannot be said. */
  #specs(source: Source, words: readonly ts.Expression[]): string[] {
    const ends = words.findIndex((one) => ts.isStringLiteralLike(one) && one.text === '--')
    const grep = ts.isStringLiteralLike(words[0] as ts.Expression)
      ? (words[0] as ts.StringLiteral).text === 'grep'
      : false
    if (grep && ends < 0) return ['']
    const after = words.slice(ends < 0 ? 1 : ends + 1)
    const out: string[] = []
    for (const word of after) {
      const values = ts.isSpreadElement(word)
        ? this.#elements(source, word.expression)
        : this.#values(source, word)
      if (values.size === 0) return ['']
      for (const value of values) {
        if (value.includes(UNKNOWN)) return ['']
        if (ends < 0 && value.startsWith('-')) continue
        out.push(this.#spec(value))
      }
    }
    return out.length === 0 ? [''] : out
  }

  #spec(value: string): string {
    if (PATTERN.test(value)) return value
    const at = join(this.#graph.ws.root, value)
    if (!existsSync(at) || !statSync(at).isDirectory()) return value
    return value === '.' ? '' : `${value.replace(/\/$/, '')}/`
  }

  #source(path: string): Source | null {
    if (!this.#sources.has(path)) {
      const text = /\.[cm]?[jt]s$/.test(path) ? this.#graph.read(path) : undefined
      this.#sources.set(path, text === undefined ? null : sourceOf(path, text))
    }
    return this.#sources.get(path) ?? null
  }

  #values(source: Source, node: ts.Node): Values {
    const known = this.#known.get(node) ?? this.#partly.get(node)
    if (known) return known
    // Asked of itself: a walk that hands its own path on says nothing new.
    if (this.#asking.has(node)) {
      this.#circles++
      return NOTHING
    }
    const before = this.#circles
    this.#asking.add(node)
    const found = this.#worked(source, node)
    this.#asking.delete(node)
    const values = found.size > MOST ? ANYTHING : found
    const whole = this.#circles === before || this.#asking.size === 0
    ;(whole ? this.#known : this.#partly).set(node, values)
    if (this.#asking.size === 0) this.#partly.clear()
    return values
  }

  #worked(source: Source, node: ts.Node): Values {
    if (ts.isStringLiteralLike(node)) return new Set([node.text])
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAwaitExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      return this.#values(source, node.expression)
    if (ts.isTemplateExpression(node)) {
      let all: Values = new Set([node.head.text])
      for (const span of node.templateSpans) {
        const tail = span.literal.text
        all = both(all, orAnything(this.#values(source, span.expression)), (a, b) => a + b + tail)
      }
      return all
    }
    if (ts.isConditionalExpression(node))
      return union([this.#values(source, node.whenTrue), this.#values(source, node.whenFalse)])
    if (ts.isBinaryExpression(node)) {
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = this.#values(source, node.left)
        if (left.size === 0) return NOTHING
        return both(left, orAnything(this.#values(source, node.right)), (a, b) => a + b)
      }
      if (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
        return union([this.#values(source, node.left), this.#values(source, node.right)])
      return NOTHING
    }
    if (ts.isPropertyAccessExpression(node)) return this.#property(source, node)
    if (ts.isNewExpression(node)) return this.#url(source, node)
    if (ts.isCallExpression(node)) return this.#call(source, node)
    if (ts.isIdentifier(node)) return this.#name(source, node.text)
    return NOTHING
  }

  #property(source: Source, node: ts.PropertyAccessExpression): Values {
    const here = join(this.#graph.ws.root, source.path)
    if (ts.isMetaProperty(node.expression)) {
      if (node.name.text === 'url') return new Set([pathToFileURL(here).href])
      if (node.name.text === 'filename') return new Set([here])
      return node.name.text === 'dirname' ? new Set([dirname(here)]) : NOTHING
    }
    if (node.name.text === 'href') return this.#values(source, node.expression)
    return node.name.text === 'pathname'
      ? each(this.#values(source, node.expression), asPath)
      : NOTHING
  }

  #url(source: Source, node: ts.NewExpression): Values {
    const [to, from] = node.arguments ?? []
    if (!ts.isIdentifier(node.expression) || node.expression.text !== 'URL' || !to) return NOTHING
    const given = orAnything(this.#values(source, to))
    if (!from) return given
    return both(given, this.#values(source, from), (a, b) => {
      const cut = a.indexOf(UNKNOWN)
      if (!b.startsWith('file:')) return UNKNOWN
      const base = b.includes(UNKNOWN) ? b.slice(0, b.indexOf(UNKNOWN)) : b
      const known = cut < 0 ? a : a.slice(0, cut)
      const url = known.startsWith('/') ? pathToFileURL(known) : new URL(known, base)
      // `new URL('./', …)` of a part not known is the folder, and so is what is known of one.
      return cut < 0 && base === b ? url.href : url.href + UNKNOWN
    })
  }

  #call(source: Source, node: ts.CallExpression): Values {
    const called = ts.isIdentifier(node.expression)
      ? node.expression.text
      : ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : ''
    const [first] = node.arguments
    switch (called) {
      case 'fileURLToPath':
        return first ? each(this.#values(source, first), asPath) : NOTHING
      case 'pathToFileURL':
        return first ? each(this.#values(source, first), asUrl) : NOTHING
      case 'String':
      case 'realpath':
      case 'realpathSync':
      case 'normalize':
        return first ? this.#values(source, first) : NOTHING
      case 'toString':
        return ts.isPropertyAccessExpression(node.expression)
          ? this.#values(source, node.expression.expression)
          : NOTHING
      case 'dirname':
        return first
          ? each(this.#values(source, first), (one) =>
              one.includes(UNKNOWN)
                ? `${dirname(one.slice(0, one.indexOf(UNKNOWN)))}/${UNKNOWN}`
                : dirname(one),
            )
          : NOTHING
      case 'join':
      case 'resolve':
        return this.#joined(source, node.arguments)
    }
    if (!ts.isIdentifier(node.expression)) return NOTHING
    // A function of the test's own, or one it imports: what it answers with.
    return union(
      this.#declared(source, node.expression.text).flatMap(([where, one]) => {
        const made = functionOf(one)
        return made ? answers(made).map((answer) => this.#values(where, answer)) : []
      }),
    )
  }

  #joined(source: Source, parts: readonly ts.Expression[]): Values {
    let all: Values | null = null
    for (const part of parts) {
      const values = ts.isSpreadElement(part) ? ANYTHING : this.#values(source, part)
      if (all === null) {
        if (values.size === 0) return NOTHING
        all = values
      } else {
        all = both(all, orAnything(values), (a, b) => {
          if (a.includes(UNKNOWN)) return a
          const cut = b.indexOf(UNKNOWN)
          return cut < 0
            ? join(a, b)
            : `${join(a, b.slice(0, cut))}${cut === 0 ? '/' : ''}${UNKNOWN}`
        })
      }
    }
    return all ?? NOTHING
  }

  /** Every declaration of a name: in this file, or in the one it is imported from. */
  #declared(source: Source, name: string): [Source, ts.Node][] {
    return (source.named.get(name) ?? []).flatMap((one): [Source, ts.Node][] => {
      if (!ts.isImportSpecifier(one)) return [[source, one]]
      const from = one.parent.parent.parent.moduleSpecifier
      const called = (one.propertyName ?? one.name).text
      const path = ts.isStringLiteral(from)
        ? this.#declarer(source.path, from.text, called)
        : undefined
      const there = path === undefined || path === source.path ? null : this.#source(path)
      return there ? this.#declared(there, called) : []
    })
  }

  #name(source: Source, name: string): Values {
    return union(
      this.#declared(source, name).map(([where, one]) => {
        if (ts.isVariableDeclaration(one)) {
          const list = one.parent.parent
          if (ts.isForOfStatement(list)) return this.#elements(where, list.expression)
          return one.initializer ? this.#values(where, one.initializer) : NOTHING
        }
        return ts.isParameter(one) ? this.#handed(where, one) : NOTHING
      }),
    )
  }

  /** What a parameter is handed: by every call of its function, or by the list it is called over. */
  #handed(source: Source, parameter: ts.ParameterDeclaration): Values {
    const made = parameter.parent
    const at = made.parameters.indexOf(parameter)
    const initial = parameter.initializer ? this.#values(source, parameter.initializer) : NOTHING
    if (ts.isCallExpression(made.parent)) {
      const over = made.parent.expression
      if (at !== 0) return NOTHING
      if (ts.isPropertyAccessExpression(over)) return this.#elements(source, over.expression)
      // `it.each(LIST)('…', (one) => …)`.
      const each = ts.isCallExpression(over) ? over.arguments[0] : undefined
      return each ? this.#elements(source, each) : NOTHING
    }
    const name = ts.isFunctionDeclaration(made)
      ? made.name?.text
      : ts.isVariableDeclaration(made.parent) && ts.isIdentifier(made.parent.name)
        ? made.parent.name.text
        : undefined
    if (name === undefined) return initial
    return union([
      initial,
      ...(source.calls.get(name) ?? []).map((call) => {
        const given = call.arguments[at]
        return given ? this.#values(source, given) : NOTHING
      }),
    ])
  }

  /** What is in a list: each of what it says is in it, or nothing known. */
  #elements(source: Source, node: ts.Expression): Values {
    if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node))
      return this.#elements(source, node.expression)
    if (ts.isArrayLiteralExpression(node))
      return union(
        node.elements.map((one) =>
          ts.isSpreadElement(one)
            ? this.#elements(source, one.expression)
            : this.#values(source, one),
        ),
      )
    if (ts.isIdentifier(node))
      return union(
        this.#declared(source, node.text).map(([where, one]) =>
          ts.isVariableDeclaration(one) && one.initializer
            ? this.#elements(where, one.initializer)
            : ANYTHING,
        ),
      )
    return ANYTHING
  }
}

function sourceOf(path: string, text: string): Source {
  const kind = /\.[cm]?js$/.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)
  const named = new Map<string, ts.Node[]>()
  const calls = new Map<string, ts.CallExpression[]>()
  const visit = (node: ts.Node): void => {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isImportSpecifier(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      named.set(node.name.text, [...(named.get(node.name.text) ?? []), node])
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text
      calls.set(name, [...(calls.get(name) ?? []), node])
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { path, file, named, calls }
}

type Made = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression

function functionOf(node: ts.Node): Made | null {
  if (ts.isFunctionDeclaration(node)) return node
  if (!ts.isVariableDeclaration(node) || !node.initializer) return null
  const made = node.initializer
  return ts.isArrowFunction(made) || ts.isFunctionExpression(made) ? made : null
}

/** What a function answers with, as it says it. */
function answers(made: Made): ts.Expression[] {
  if (!made.body) return []
  if (!ts.isBlock(made.body)) return [made.body]
  const out: ts.Expression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return
    if (ts.isReturnStatement(node) && node.expression) out.push(node.expression)
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(made.body, visit)
  return out
}

/** A path that is only being named, or made words of: nothing is read here. */
function namesOnly(node: ts.Expression): boolean {
  let at: ts.Node = node
  while (ts.isAsExpression(at.parent) || ts.isParenthesizedExpression(at.parent)) at = at.parent
  const { parent } = at
  // Where it is used is where it is read.
  if (ts.isVariableDeclaration(parent)) return true
  if (ts.isPropertyAssignment(parent))
    return ts.isIdentifier(parent.name) && parent.name.text === 'cwd'
  if (ts.isPropertyAccessExpression(parent)) return true
  if (!ts.isCallExpression(parent) || parent.expression === at) return false
  const called = ts.isPropertyAccessExpression(parent.expression)
    ? parent.expression.name.text
    : parent.expression.getText()
  return WORDS.has(called)
}

const asPath = (value: string): string => {
  if (!value.startsWith('file:')) return value
  const cut = value.indexOf(UNKNOWN)
  return cut < 0 ? fileURLToPath(value) : fileURLToPath(value.slice(0, cut)) + UNKNOWN
}

const asUrl = (value: string): string => {
  const cut = value.indexOf(UNKNOWN)
  if (!value.startsWith('/')) return value
  return cut < 0 ? pathToFileURL(value).href : pathToFileURL(value.slice(0, cut)).href + UNKNOWN
}

const orAnything = (values: Values): Values => (values.size === 0 ? ANYTHING : values)

const union = (all: readonly Values[]): Values => new Set(all.flatMap((one) => [...one]))

const each = (values: Values, of: (value: string) => string): Values => new Set([...values].map(of))

function both(a: Values, b: Values, of: (a: string, b: string) => string): Values {
  if (a.size * b.size > MOST) return each(a, (one) => of(one, UNKNOWN))
  return new Set([...a].flatMap((one) => [...b].map((two) => of(one, two))))
}

/** Whether a place a test reads (`Reads.of`) holds a path. */
export function holds(place: string, path: string): boolean {
  if (place === '' || place === path) return true
  if (place.endsWith('/')) return path.startsWith(place)
  if (!PATTERN.test(place)) return false
  // Git's own pattern: `*` is anything at all, folders among it. One with more to it is taken to hold.
  if (/^:|\[/.test(place)) return true
  const source = place
    .replace(/[.+^${}()|\]\\]/g, '\\$&')
    .replace(/\*+/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${source}$`).test(path)
}

/** The tests among `tests` that read any of `changed` as text. */
export function testsReading(
  graph: Graph,
  tests: readonly string[],
  changed: readonly string[],
): string[] {
  const reads = new Reads(graph)
  return tests.filter((test) =>
    reads.of(test).some((place) => changed.some((path) => holds(place, path))),
  )
}
