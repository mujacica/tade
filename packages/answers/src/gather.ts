import {
  type Database,
  type Edge,
  edgesAcross,
  findSymbols,
  type Hit,
  latestIndexed,
  search,
} from '@tade/knowledge'

// Gather (design §5.4 step 2): everything the knowledge layer holds about a
// question, with **no model** — the graph's edges between the repositories in
// scope at their current commits, the symbols the question names, and the
// full-text hits among pages, documents and notes — bounded to about 30k
// tokens, numbered so a draft can cite them.
//
// **Told before derived.** Notes go first, because a note beats a page (§5.3):
// whatever else is cut to fit, what a person said is not. Then the edges,
// which are the cross-repository facts nothing else has; then pages, symbols
// and documents.
//
// Every excerpt carries where it was read — `owner/repo@sha:path#line` for
// code, a page's or a document's own source, `note:<at>` for a note — and that
// is the only thing an answer may cite.

/** What an excerpt is, which decides its place and how it is drawn. */
export type ExcerptKind = 'note' | 'edge' | 'page' | 'symbol' | 'document'

export interface Excerpt {
  /** Its number, from 1: what a draft cites it as, `[n]`. */
  n: number
  kind: ExcerptKind
  /** Where it was read, each in the citation form; an edge has both its sides. */
  cites: string[]
  title: string
  text: string
}

export interface Gathered {
  question: string
  excerpts: Excerpt[]
  /** The commit each repository in scope was read at; absent for one never indexed. */
  heads: Record<string, string>
  /** Repositories in scope the graph has never indexed: named, never passed over. */
  unindexed: string[]
  /** Two repositories in scope: a question about how they integrate. */
  integration: boolean
  /** Edges between the repositories in scope (all of them, before any were cut to fit). */
  edges: number
  /** How many excerpts did not fit the bound, by kind: said, never silently dropped. */
  cut: Partial<Record<ExcerptKind, number>>
  /**
   * How many repositories in scope, and excerpts, were left out because the
   * asker may not read them (`GatherOptions.readable`): counted, never named,
   * since a name is itself what they may not see.
   */
  withheld: number
}

/**
 * What the asker may read (design §13.1: in a team, an answer cites only what
 * its asker may see). Absent, everything in the index is theirs to read, as on
 * a personal server.
 */
export interface Readable {
  /** A repository (`owner/name`). */
  repo(repo: string): boolean
  /** A project, for the notes scoped to it or to one of its tasks. */
  project(project: string): boolean
  /** A document's source system (`notion`); true unless said. */
  documents?(system: string): boolean
  /** The notes about everything; true unless said. */
  everything?: boolean
  /** What a page says, which may be about more repositories than its own; true unless said. */
  page?(text: string): boolean
}

export interface GatherOptions {
  question: string
  /** Repositories it is about (`owner/name`); empty is the whole index's text. */
  scope?: readonly string[]
  /** Who asks: their personal notes are found, nobody else's. */
  as?: string
  /** The bound, in characters: about four to a token, so 120k is the design's ~30k tokens. */
  chars?: number
  /** The commits to read at, by repository; each one's latest indexed unless said. */
  heads?: ReadonlyMap<string, string>
  /** What the asker may read; everything where unsaid. */
  readable?: Readable
}

/** The repository a citation is of (`owner/name@sha:path`), or null for a citation of no repository. */
export function repoOfCite(cite: string): string | null {
  const at = cite.indexOf('@')
  if (at <= 0) return null
  const repo = cite.slice(0, at)
  return /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/.test(repo) ? repo : null
}

/** Whether the asker may read a hit: its repository, its project, or its source. */
function mayReadHit(hit: Hit, readable: Readable): boolean {
  if (hit.kind === 'note') {
    // `note:<shared|u:id>:<scope>:…`: a note scoped to a project or one of its tasks needs that project.
    const scope = hit.key.split(':')[2] ?? '*'
    if (scope === '*') return readable.everything ?? true
    return readable.project(scope.split('/')[0] ?? scope)
  }
  if (hit.kind === 'document') {
    // A repository's own doc (`owner/repo@sha:path`) is the repository's to read, not everybody's.
    const repo = repoOfCite(hit.source)
    if (repo !== null) return readable.repo(repo)
    const system = hit.source.slice(0, Math.max(0, hit.source.indexOf(':')))
    return readable.documents?.(system) ?? true
  }
  const repo = repoOfCite(hit.source)
  return repo === null || readable.repo(repo)
}

/** About 30k tokens (design §5.4), at four characters to a token. */
export const GATHER_CHARS = 120_000

/** How much of one page or document goes in, so one long page cannot crowd out the rest. */
const ONE_TEXT = 12_000

const STOP = new Set(
  (
    'a an and any are as at be by can do does for from has have how i in into is it its me my of on or ' +
    'our so tell that the their them then there these they this to us was we what when where which who ' +
    'why will with work works you your between about each other repo repository repositories integrate ' +
    'integrates integration talk talks use uses used'
  ).split(' '),
)

/**
 * The words worth looking for: not the question's grammar. The repositories'
 * own names stay — a page or a note about the two is found by them.
 */
export function termsOf(question: string): string[] {
  const words = question.match(/[\p{L}\p{N}_]+/gu) ?? []
  const out: string[] = []
  for (const word of words) {
    const low = word.toLowerCase()
    if (low.length < 3 || STOP.has(low) || out.includes(word)) continue
    out.push(word)
  }
  return out
}

/** Words that read as an identifier — `RefundWebhook`, `ledger_client` — which the symbol table may know. */
export function identifiersOf(question: string): string[] {
  const words = question.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []
  return [
    ...new Set(words.filter((w) => w.length >= 3 && /[a-z][A-Z]|_|^[A-Z][a-z]+[A-Z]/.test(w))),
  ]
}

/** An edge, said the way a page says it. */
export function edgeText(edge: Edge): string {
  const verb =
    edge.how === 'shares'
      ? `is shared by ${edge.from} and ${edge.to}`
      : `${edge.from} uses it, from ${edge.to}`
  return `${edge.kind} \`${edge.what}\`: ${verb}`
}

/** A hit's whole text where it is a page (its body, up to a bound), its passage otherwise. */
function bodyOf(db: Database, hit: Hit): string {
  if (hit.kind === 'document') return hit.snippet
  const row = db.prepare('SELECT body FROM docs_fts WHERE key = ?').get(hit.key) as
    | { body: string }
    | undefined
  const body = row?.body ?? hit.snippet
  return body.length > ONE_TEXT ? `${body.slice(0, ONE_TEXT)}…` : body
}

/**
 * The full-text hits for a question. FTS5 under `search` wants every word, and
 * a question in a sentence rarely has all of them in one place: so all of the
 * terms first, then each on its own, the best rank kept.
 */
function hitsFor(db: Database, terms: readonly string[], as: string | undefined): Hit[] {
  if (terms.length === 0) return []
  const best = new Map<string, Hit>()
  const keep = (hits: readonly Hit[]) => {
    for (const hit of hits) {
      const had = best.get(hit.key)
      if (!had || hit.rank < had.rank) best.set(hit.key, hit)
    }
  }
  const opts = { limit: 20, ...(as ? { as } : {}) }
  keep(search(db, terms.join(' '), opts))
  if (best.size < 8) for (const term of terms) keep(search(db, term, { ...opts, limit: 8 }))
  return [...best.values()].sort((a, b) => a.rank - b.rank).slice(0, 30)
}

/** Everything the knowledge layer holds about a question, numbered, bounded, told first. */
export function gather(db: Database, opts: GatherOptions): Gathered {
  const readable = opts.readable
  const asked = [...new Set(opts.scope ?? [])]
  const scope = readable ? asked.filter((repo) => readable.repo(repo)) : asked
  let withheld = asked.length - scope.length
  const heads = new Map<string, string>()
  const unindexed: string[] = []
  for (const repo of scope) {
    const sha = opts.heads?.get(repo) ?? latestIndexed(db, repo)
    if (sha) heads.set(repo, sha)
    else unindexed.push(repo)
  }
  const inScope = (edge: Edge) =>
    scope.length < 2 || (scope.includes(edge.from) && scope.includes(edge.to))
  const edges =
    heads.size > 0
      ? edgesAcross(db, heads)
          .filter(inScope)
          .filter((edge) => !readable || (readable.repo(edge.from) && readable.repo(edge.to)))
      : []

  type Candidate = Omit<Excerpt, 'n'>
  const candidates: Candidate[] = []
  const found = hitsFor(db, termsOf(opts.question), opts.as)
  const hits = readable ? found.filter((hit) => mayReadHit(hit, readable)) : found
  withheld += found.length - hits.length
  for (const hit of hits.filter((h) => h.kind === 'note')) {
    candidates.push({ kind: 'note', cites: [hit.source], title: hit.title, text: bodyOf(db, hit) })
  }
  for (const edge of edges) {
    candidates.push({
      kind: 'edge',
      cites: [edge.fromAt, edge.toAt],
      title: `${edge.from} ↔ ${edge.to}`,
      text: edgeText(edge),
    })
  }
  for (const hit of hits.filter((h) => h.kind === 'page')) {
    const text = bodyOf(db, hit)
    if (readable?.page?.(`${hit.title}\n${text}`) === false) {
      withheld++
      continue
    }
    candidates.push({ kind: 'page', cites: [hit.source], title: hit.title, text })
  }
  if (heads.size > 0) {
    for (const name of identifiersOf(opts.question)) {
      for (const s of findSymbols(db, heads, name, 10)) {
        candidates.push({
          kind: 'symbol',
          cites: [`${s.repo}@${s.sha}:${s.path}#${s.line}`],
          title: s.name,
          text: `${s.kind} \`${s.name}\` in \`${s.path}\` (${s.repo})`,
        })
      }
    }
  }
  for (const hit of hits.filter((h) => h.kind === 'document')) {
    candidates.push({
      kind: 'document',
      cites: [hit.source],
      title: hit.title,
      text: bodyOf(db, hit),
    })
  }

  const bound = opts.chars ?? GATHER_CHARS
  const excerpts: Excerpt[] = []
  const cut: Partial<Record<ExcerptKind, number>> = {}
  let used = 0
  for (const one of candidates) {
    const size = one.text.length + one.title.length + one.cites.join(' ').length + 16
    // A note is never what is cut: what a person said beats what was derived.
    if (one.kind !== 'note' && used + size > bound) {
      cut[one.kind] = (cut[one.kind] ?? 0) + 1
      continue
    }
    used += size
    excerpts.push({ n: excerpts.length + 1, ...one })
  }
  return {
    question: opts.question,
    excerpts,
    heads: Object.fromEntries(heads),
    unindexed,
    integration: scope.length === 2,
    edges: edges.length,
    cut,
    withheld,
  }
}

/** The excerpts as a draft is handed them: each numbered, with where it was read. */
export function excerptsText(excerpts: readonly Excerpt[]): string {
  return excerpts
    .map(
      (e) =>
        `[${e.n}] (${e.kind}${e.kind === 'note' ? ', told by a person' : ''}) ${e.title} — ${e.cites.join(' ; ')}\n${e.text}`,
    )
    .join('\n\n')
}
