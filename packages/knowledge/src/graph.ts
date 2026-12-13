import type { Database } from './db.ts'
import type { SignalKind } from './extract.ts'
import { extract, langOf, MAX_READ_BYTES, type SymbolReader } from './extract.ts'
import { GitFailed } from './git.ts'
import type { Mirror, TreeChange } from './mirror.ts'

// The graph (design §5.2): per repository at a commit, its files, symbols,
// imports and signals, keyed by `repo@sha`, and the **edges across
// repositories** that the signals make. Derived: delete the file and it is
// built again from the mirrors, and every fact carries the line it was read
// at, so what the graph says can be checked rather than believed.
//
// **Incremental.** A commit is indexed from the last one that was: its rows
// are copied for every path that did not change, and only added and modified
// files are read. A first index reads the whole tree.

export interface IndexResult {
  repo: string
  sha: string
  /** Files read this time. */
  read: number
  /** Files carried over from the commit before. */
  kept: number
  /** Files not read because no reader took them: too big, binary or another language. */
  skipped: number
  from: string | null
}

export interface IndexOptions {
  now: number
  reader?: SymbolReader
  /** Only the commits indexed before this one may be built on; a given parent overrides. */
  parent?: string | null
}

/** Indexes `repo` at `sha` from its mirror. Safe to call twice: the second is a no-op. */
export async function indexCommit(
  db: Database,
  mirror: Mirror,
  sha: string,
  opts: IndexOptions,
): Promise<IndexResult> {
  const repo = mirror.repo
  const done = db.prepare('SELECT 1 FROM indexed WHERE repo = ? AND sha = ?').get(repo, sha)
  const files = await mirror.files(sha)
  const wanted = opts.parent === undefined ? latestIndexed(db, repo) : opts.parent
  if (done) return { repo, sha, read: 0, kept: files.length, skipped: 0, from: wanted }

  let toRead = files
  let kept = 0
  let carry: string[] = []
  let from = wanted
  let change: TreeChange | null = null
  if (from !== null && from !== sha) {
    try {
      change = await mirror.diff(from, sha)
    } catch (err) {
      // The commit built on is gone from the mirror (a force-push, a gc): the
      // whole tree is read again, which is slower and never wrong.
      if (!(err instanceof GitFailed)) throw err
      from = null
    }
  }
  if (change !== null && from !== null) {
    const touched = new Set([...change.added, ...change.modified, ...change.deleted])
    const changed = new Set([...change.added, ...change.modified])
    toRead = files.filter((file) => changed.has(file.path))
    carry = files.filter((file) => !touched.has(file.path)).map((file) => file.path)
    kept = carry.length
  }

  const readable = toRead.filter(
    (file) => langOf(file.path) !== null && file.bytes <= MAX_READ_BYTES,
  )
  const blobs = await mirror.blobs(readable.map((file) => file.oid))

  const insertFile = db.prepare(
    'INSERT INTO files (repo, sha, path, lang, bytes) VALUES (?, ?, ?, ?, ?)',
  )
  const insertSymbol = db.prepare(
    'INSERT INTO symbols (repo, sha, path, name, kind, line) VALUES (?, ?, ?, ?, ?, ?)',
  )
  const insertImport = db.prepare(
    'INSERT INTO imports (repo, sha, path, spec, line) VALUES (?, ?, ?, ?, ?)',
  )
  const insertSignal = db.prepare(
    'INSERT INTO signals (repo, sha, path, kind, key, role, line) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )

  let read = 0
  const write = db.transaction(() => {
    if (from !== null && carry.length > 0) {
      for (const table of ['files', 'symbols', 'imports', 'signals']) {
        const columns =
          table === 'files'
            ? 'path, lang, bytes'
            : table === 'symbols'
              ? 'path, name, kind, line'
              : table === 'imports'
                ? 'path, spec, line'
                : 'path, kind, key, role, line'
        const copy = db.prepare(
          `INSERT INTO ${table} (repo, sha, ${columns}) SELECT repo, ?, ${columns} FROM ${table} WHERE repo = ? AND sha = ? AND path = ?`,
        )
        for (const path of carry) copy.run(sha, repo, from, path)
      }
    }
    for (const file of toRead) {
      insertFile.run(repo, sha, file.path, langOf(file.path), file.bytes)
      const blob = blobs.get(file.oid)
      if (!blob) continue
      read++
      const facts = extract(file.path, blob.toString('utf8'), opts.reader)
      for (const s of facts.symbols) insertSymbol.run(repo, sha, file.path, s.name, s.kind, s.line)
      for (const i of facts.imports) insertImport.run(repo, sha, file.path, i.spec, i.line)
      for (const s of facts.signals)
        insertSignal.run(repo, sha, file.path, s.kind, s.key, s.role, s.line)
    }
    db.prepare(
      'INSERT INTO indexed (repo, sha, parent, at, seq) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM indexed))',
    ).run(repo, sha, from === sha ? null : from, opts.now)
  })
  write()
  return { repo, sha, read, kept, skipped: toRead.length - read, from }
}

/** The commit of `repo` most recently indexed, or null. */
export function latestIndexed(db: Database, repo: string): string | null {
  const row = db
    .prepare('SELECT sha FROM indexed WHERE repo = ? ORDER BY seq DESC LIMIT 1')
    .get(repo) as { sha: string } | undefined
  return row?.sha ?? null
}

/** Forgets every commit of `repo` but those kept, so the file does not grow with every push. */
export function forgetCommits(db: Database, repo: string, keep: readonly string[]): number {
  const marks = keep.map(() => '?').join(', ')
  const clause = keep.length > 0 ? ` AND sha NOT IN (${marks})` : ''
  let removed = 0
  const run = db.transaction(() => {
    for (const table of ['files', 'symbols', 'imports', 'signals', 'indexed']) {
      const result = db.prepare(`DELETE FROM ${table} WHERE repo = ?${clause}`).run(repo, ...keep)
      if (table === 'indexed') removed = result.changes
    }
  })
  run()
  return removed
}

/** Where a fact was read: `repo@sha:path#line`, the form every page cites. */
export function cite(repo: string, sha: string, path: string, line?: number): string {
  return `${repo}@${sha}:${path}${line ? `#${line}` : ''}`
}

export interface Edge {
  kind: SignalKind
  /** The repository that depends on the other. For a shared thing, the first of the two by name. */
  from: string
  to: string
  /** The package, route, service, topic, variable, table or image the two have in common. */
  what: string
  /** Where each side was read, in the citation form. */
  fromAt: string
  toAt: string
  /** `uses` when `from` depends on `to`; `shares` when both only have it. */
  how: 'uses' | 'shares'
}

interface SignalRow {
  repo: string
  sha: string
  path: string
  kind: SignalKind
  key: string
  role: string
  line: number
}

/**
 * The edges between repositories, at the commits given (each repository's
 * latest when none are). **Only across repositories**: a package one
 * repository publishes and itself depends on is not an edge. An edge is made
 * only where one side provides what the other uses, or both hold the same
 * thing that has no side (a variable, a service's `.proto`).
 */
export function edgesAcross(db: Database, heads: ReadonlyMap<string, string>): Edge[] {
  const rows: SignalRow[] = []
  const select = db.prepare(
    'SELECT repo, sha, path, kind, key, role, line FROM signals WHERE repo = ? AND sha = ?',
  )
  for (const [repo, sha] of heads) rows.push(...(select.all(repo, sha) as SignalRow[]))

  const by = new Map<string, SignalRow[]>()
  for (const row of rows) {
    const id = `${row.kind}\0${row.key}`
    by.set(id, [...(by.get(id) ?? []), row])
  }
  const edges = new Map<string, Edge>()
  const add = (edge: Edge) => {
    const id = `${edge.kind}\0${edge.what}\0${edge.from}\0${edge.to}\0${edge.how}`
    if (!edges.has(id)) edges.set(id, edge)
  }
  for (const group of by.values()) {
    const providers = group.filter((r) => r.role === 'provides')
    const users = group.filter((r) => r.role === 'uses')
    const sharers = group.filter((r) => r.role === 'shares')
    for (const user of users) {
      for (const provider of providers) {
        if (user.repo === provider.repo) continue
        add({
          kind: user.kind,
          from: user.repo,
          to: provider.repo,
          what: user.key,
          fromAt: cite(user.repo, user.sha, user.path, user.line),
          toAt: cite(provider.repo, provider.sha, provider.path, provider.line),
          how: 'uses',
        })
      }
    }
    for (const a of sharers) {
      for (const b of sharers) {
        if (a.repo >= b.repo) continue
        add({
          kind: a.kind,
          from: a.repo,
          to: b.repo,
          what: a.key,
          fromAt: cite(a.repo, a.sha, a.path, a.line),
          toAt: cite(b.repo, b.sha, b.path, b.line),
          how: 'shares',
        })
      }
    }
  }
  return [...edges.values()].sort(
    (a, b) =>
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to) ||
      a.kind.localeCompare(b.kind) ||
      a.what.localeCompare(b.what),
  )
}

/** Which repositories a repository is tied to, and by how many things. */
export function neighbours(edges: readonly Edge[], repo: string): Map<string, Edge[]> {
  const out = new Map<string, Edge[]>()
  for (const edge of edges) {
    const other = edge.from === repo ? edge.to : edge.to === repo ? edge.from : null
    if (other !== null) out.set(other, [...(out.get(other) ?? []), edge])
  }
  return out
}

export interface SymbolHit {
  repo: string
  sha: string
  path: string
  name: string
  kind: string
  line: number
}

/** Symbols by name (exact, or a prefix with `*`), at the commits given. */
export function findSymbols(
  db: Database,
  heads: ReadonlyMap<string, string>,
  name: string,
  limit = 50,
): SymbolHit[] {
  const pattern = name.endsWith('*')
    ? `${name.slice(0, -1).replace(/[%_\\]/g, '\\$&')}%`
    : name.replace(/[%_\\]/g, '\\$&')
  const out: SymbolHit[] = []
  const select = db.prepare(
    "SELECT repo, sha, path, name, kind, line FROM symbols WHERE repo = ? AND sha = ? AND name LIKE ? ESCAPE '\\' ORDER BY path, line LIMIT ?",
  )
  for (const [repo, sha] of heads)
    out.push(...(select.all(repo, sha, pattern, limit) as SymbolHit[]))
  return out.slice(0, limit)
}
