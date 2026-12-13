import type { Note } from '@tade/core/memory'
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml'
import type { Database } from './db.ts'
import type { Edge } from './graph.ts'

// Pages (design §5.2): generated Markdown per repository, per module and per
// integration between two repositories, each with front matter that names
// **where every claim was read** — `repo@sha:path#lines`, `notion:page@edited`.
// Derived, a cache with citations: delete them and they are written again.
//
// **A person's correction is never an edit to a page.** It is a note, and the
// writer is handed the notes, so it survives regeneration; a page's own text
// is never what a person is told to have said. Notes in a page sit under
// their own heading, verbatim, apart from what was derived.

export type PageKind = 'repository' | 'module' | 'integration'

/** A citation: a line of code at a commit, or a document at the time it was last edited. */
export type Source =
  | { type: 'git'; repo: string; sha: string; path: string; from?: number; to?: number }
  | { type: 'doc'; system: string; id: string; edited: string }

const GIT_SOURCE =
  /^([A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*)@([0-9a-f]{7,64}):([^#]+)(?:#(\d+)(?:-(\d+))?)?$/
const DOC_SOURCE = /^([a-z][a-z0-9-]*):(.+)@([^@]+)$/

/** `repo@sha:path#10-20` or `notion:<page>@<edited>`; null for anything else. */
export function parseSource(text: string): Source | null {
  const git = GIT_SOURCE.exec(text)
  if (git) {
    const [, repo, sha, path, from, to] = git
    return {
      type: 'git',
      repo: repo as string,
      sha: sha as string,
      path: path as string,
      ...(from ? { from: Number(from) } : {}),
      ...(to ? { to: Number(to) } : {}),
    }
  }
  const doc = DOC_SOURCE.exec(text)
  if (doc)
    return { type: 'doc', system: doc[1] as string, id: doc[2] as string, edited: doc[3] as string }
  return null
}

export function formatSource(source: Source): string {
  if (source.type === 'doc') return `${source.system}:${source.id}@${source.edited}`
  const lines = source.from ? `#${source.from}${source.to ? `-${source.to}` : ''}` : ''
  return `${source.repo}@${source.sha}:${source.path}${lines}`
}

export interface Page {
  title: string
  kind: PageKind
  repos: string[]
  sources: Source[]
  /** When it was written, ISO. */
  generated: string
  body: string
}

/** Page → Markdown with its front matter. */
export function renderPage(page: Page): string {
  const front = stringifyYaml({
    title: page.title,
    kind: page.kind,
    repos: page.repos,
    sources: page.sources.map(formatSource),
    generated: page.generated,
    by: 'knowledge',
  }).trimEnd()
  return `---\n${front}\n---\n\n${page.body.trim()}\n`
}

export type PageRead = { ok: true; page: Page } | { ok: false; why: string }

/** Markdown → page. A page whose front matter will not read is *named* broken, never read with a field missing. */
export function parsePage(text: string): PageRead {
  const found = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(text.trimStart())
  if (!found) return { ok: false, why: 'no front matter at the top' }
  let block: unknown
  try {
    block = parseYaml(found[1] ?? '')
  } catch (err) {
    return {
      ok: false,
      why: `its front matter is not readable: ${(err as Error).message.split('\n')[0]}`,
    }
  }
  if (!block || typeof block !== 'object') return { ok: false, why: 'its front matter is empty' }
  const fields = block as Record<string, unknown>
  const { title, kind, repos, sources, generated } = fields
  if (typeof title !== 'string' || title === '') return { ok: false, why: 'it has no title' }
  if (kind !== 'repository' && kind !== 'module' && kind !== 'integration') {
    return { ok: false, why: `"${String(kind)}" is not a kind of page` }
  }
  if (!Array.isArray(repos) || !repos.every((r) => typeof r === 'string')) {
    return { ok: false, why: 'its repos are not a list of names' }
  }
  if (!Array.isArray(sources)) return { ok: false, why: 'its sources are not a list' }
  const parsed: Source[] = []
  for (const one of sources) {
    const source = typeof one === 'string' ? parseSource(one) : null
    if (!source) return { ok: false, why: `"${String(one)}" is not a citation` }
    parsed.push(source)
  }
  return {
    ok: true,
    page: {
      title,
      kind,
      repos: repos as string[],
      sources: parsed,
      generated: typeof generated === 'string' ? generated : '',
      body: (found[2] ?? '').trim(),
    },
  }
}

/** The path of a page inside `knowledge.git`: `knowledge/<project>/<name>.md`. */
export function pagePath(project: string, kind: PageKind, subject: string): string {
  const slug = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'page'
  const folder = slug(project)
  if (kind === 'repository') return `knowledge/${folder}/${slug(subject)}.md`
  return `knowledge/${folder}/${kind}-${slug(subject)}.md`
}

// ---- staleness -------------------------------------------------------------

/**
 * The sources of a page whose file changed since the page was written: the
 * page is out of date when any of them is. `changed(repo, from, to)` answers
 * which paths differ between two commits (the mirror's `diff`), or null where
 * it cannot say, and **null counts as stale** — a page that could not be
 * checked is not a page that was checked.
 */
export async function staleSources(
  page: Page,
  heads: ReadonlyMap<string, string>,
  changed: (repo: string, from: string, to: string) => Promise<ReadonlySet<string> | null>,
): Promise<Source[]> {
  const stale: Source[] = []
  const asked = new Map<string, ReadonlySet<string> | null>()
  for (const source of page.sources) {
    if (source.type !== 'git') continue
    const head = heads.get(source.repo)
    if (head === undefined || head === source.sha) continue
    const id = `${source.repo}\0${source.sha}\0${head}`
    if (!asked.has(id)) asked.set(id, await changed(source.repo, source.sha, head))
    const paths = asked.get(id)
    if (paths === null || paths === undefined || paths.has(source.path)) stale.push(source)
  }
  return stale
}

// ---- writing ---------------------------------------------------------------

/** One thing the page may say, with where it was read. Nothing is said without one. */
export interface Fact {
  text: string
  source: Source
}

/** What a writer is handed: the facts, and what people told Tade about the same thing, verbatim. */
export interface Brief {
  kind: PageKind
  title: string
  repos: string[]
  facts: Fact[]
  told: Note[]
}

/**
 * The writer of a page's body: the cheap `knowledge` route (a model) in the
 * server, and `plainWriter` where there is none and in every test. It is
 * handed facts and notes and answers Markdown; **a page cites the facts it
 * was handed, whatever the writer says** (`buildPage`), so a writer cannot
 * make a claim the page appears to have a source for.
 */
export type PageWriter = (brief: Brief) => Promise<string>

/** The body, written without a model: facts as a list, notes under their own heading. */
export const plainWriter: PageWriter = async (brief) => {
  const out: string[] = [`# ${brief.title}`, '']
  if (brief.facts.length === 0) out.push('Nothing was read here yet.', '')
  else {
    for (const fact of brief.facts) out.push(`- ${fact.text} (\`${formatSource(fact.source)}\`)`)
    out.push('')
  }
  if (brief.told.length > 0) {
    out.push('## Told', '')
    for (const note of brief.told) out.push(`- ${note.text.replace(/\n/g, '\n  ')}`)
    out.push('')
  }
  return out.join('\n')
}

/** A page from a brief: the writer's body, and the sources the brief's facts carry. */
export async function buildPage(brief: Brief, write: PageWriter, now: number): Promise<Page> {
  const seen = new Set<string>()
  const sources: Source[] = []
  for (const fact of brief.facts) {
    const id = formatSource(fact.source)
    if (!seen.has(id)) {
      seen.add(id)
      sources.push(fact.source)
    }
  }
  return {
    title: brief.title,
    kind: brief.kind,
    repos: brief.repos,
    sources,
    generated: new Date(now).toISOString(),
    body: await write(brief),
  }
}

interface FileRow {
  lang: string | null
  n: number
}

interface SymbolRow {
  path: string
  name: string
  kind: string
  line: number
}

/** The facts about one repository at a commit: its shape, what it exports, and what ties it to others. */
export function repositoryFacts(
  db: Database,
  repo: string,
  sha: string,
  edges: readonly Edge[],
  top = 20,
): Fact[] {
  const facts: Fact[] = []
  const root = (path: string, line?: number): Source => ({
    type: 'git',
    repo,
    sha,
    path,
    ...(line ? { from: line } : {}),
  })
  const langs = db
    .prepare(
      'SELECT lang, COUNT(*) AS n FROM files WHERE repo = ? AND sha = ? AND lang IS NOT NULL GROUP BY lang ORDER BY n DESC',
    )
    .all(repo, sha) as FileRow[]
  if (langs.length > 0) {
    facts.push({
      text: `Files by language: ${langs.map((l) => `${l.lang} ${l.n}`).join(', ')}`,
      source: root('.'),
    })
  }
  const symbols = db
    .prepare(
      "SELECT path, name, kind, line FROM symbols WHERE repo = ? AND sha = ? AND kind IN ('class','interface','struct','trait','function','type','enum') AND path NOT LIKE '%test%' ORDER BY path, line LIMIT ?",
    )
    .all(repo, sha, top) as SymbolRow[]
  for (const s of symbols) {
    facts.push({ text: `${s.kind} \`${s.name}\` in \`${s.path}\``, source: root(s.path, s.line) })
  }
  for (const edge of edges) {
    if (edge.from !== repo && edge.to !== repo) continue
    const mine = edge.from === repo ? edge.fromAt : edge.toAt
    const source = parseSource(mine)
    if (!source) continue
    const other = edge.from === repo ? edge.to : edge.from
    const verb = edge.how === 'shares' ? 'shares' : edge.from === repo ? 'uses, from' : 'is used by'
    facts.push({ text: `${edge.kind} \`${edge.what}\`: ${verb} ${other}`, source })
  }
  return facts
}

/** The facts about the integration between two repositories: every edge between them, each cited on both sides. */
export function integrationFacts(edges: readonly Edge[], a: string, b: string): Fact[] {
  const facts: Fact[] = []
  for (const edge of edges) {
    const between = (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a)
    if (!between) continue
    const verb =
      edge.how === 'shares' ? 'shared by both' : `used by ${edge.from}, provided by ${edge.to}`
    for (const at of [edge.fromAt, edge.toAt]) {
      const source = parseSource(at)
      if (source) facts.push({ text: `${edge.kind} \`${edge.what}\`: ${verb}`, source })
    }
  }
  return facts
}
