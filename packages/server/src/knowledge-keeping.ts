import { join } from 'node:path'
import { scopesOf } from '@tade/core/memory'
import {
  type Brief,
  buildPage,
  type Database,
  type Edge,
  edgesAcross,
  FetchSchedule,
  forgetCommits,
  type GitCredential,
  GitFailed,
  type IndexResult,
  indexCommit,
  indexRepoDocs,
  integrationFacts,
  KnowledgeRepo,
  latestIndexed,
  Mirror,
  type Page,
  type PageWriter,
  pagePath,
  parsePage,
  plainWriter,
  putDoc,
  type RepoDocsReport,
  renderPage,
  repositoryFacts,
  type Source,
  staleSources,
} from '@tade/knowledge'
import type { ServerNotes } from './notes.ts'

// Filling `knowledge.db` (design §5.2, §8.3): a bare mirror of every
// repository a project is checked out from, fetched on a push to it and every
// ten minutes otherwise (`FetchSchedule`); the graph indexed at its new head
// (`indexCommit`, incremental from the commit before); and its pages — the
// repository's, and one for each repository it has edges with — written again
// where what they cite changed, one commit in `knowledge.git` per
// regeneration, and put in the full-text index the answers read — beside the
// repository's own docs (READMEs, `docs/`, ADRs), read again at its head.
//
// **Derived, all of it**: delete `knowledge.db`, the mirrors or
// `knowledge.git` and the next look builds them again. A page is never a
// person's correction: what a person said about a project is a note, and the
// page is handed its project's notes, verbatim, every time it is written.
//
// **A mirror that could not be fetched is not one with nothing new**: the
// look throws, in git's words, and what was indexed last is still what is
// read. One look at a time, so two pushes never write `knowledge.git` at once.

/** A repository a project is checked out from, and where it is fetched from. */
export interface KeepSource {
  project: string
  /** `owner/name`. */
  repo: string
  /** A url git can fetch, or a path on this machine. */
  url: string
  /**
   * Where the forge hands git a credential for it — its GitHub App's — the
   * https address to fetch from instead and what with; null where it hands
   * none, and `url` is fetched as this machine's git would. Asked only when a
   * fetch is due.
   */
  reach?: () => Promise<{ url: string; credential: GitCredential } | null>
}

export interface KeepReport {
  repo: string
  /** The commit indexed; null for a repository with nothing pushed yet. */
  sha: string | null
  /** Whether the mirror was fetched this time, or was not due. */
  fetched: boolean
  index: IndexResult | null
  /** Its own docs put in the index at `sha`; null where nothing was indexed. */
  documents: RepoDocsReport | null
  /** The pages written again this time, by path in `knowledge.git`. */
  written: string[]
  /** The commit in `knowledge.git` they went in; null where none was written. */
  commit: string | null
}

/** Where the mirrors are, under the server's home. */
export const mirrorsRoot = (home: string): string => join(home, 'mirrors')

/** Where `knowledge.git` is, under the server's home. */
export const knowledgeGitPath = (home: string): string => join(home, 'knowledge.git')

/** The key a page is found by in the full-text index. */
export const pageKey = (path: string): string => `page:${path}`

export class KnowledgeKeeping {
  private readonly home: string
  private readonly db: () => Database
  private readonly notes: ServerNotes
  private readonly writer: PageWriter
  readonly schedule: FetchSchedule
  private queue: Promise<unknown> = Promise.resolve()
  private repo: KnowledgeRepo | null = null

  constructor(opts: {
    home: string
    db: () => Database
    notes: ServerNotes
    writer?: PageWriter
    schedule?: FetchSchedule
  }) {
    this.home = opts.home
    this.db = opts.db
    this.notes = opts.notes
    this.writer = opts.writer ?? plainWriter
    this.schedule = opts.schedule ?? new FetchSchedule()
  }

  /** A push to `repo` arrived: its next look fetches whatever the clock says. */
  pushed(repo: string): void {
    this.schedule.push(repo)
  }

  /** `knowledge.git`, made where it is not there yet. */
  async pages(): Promise<KnowledgeRepo> {
    this.repo ??= await KnowledgeRepo.open(knowledgeGitPath(this.home))
    return this.repo
  }

  /** Mirror, index and page one repository, where it is due. One at a time. */
  keep(source: KeepSource, now: number): Promise<KeepReport> {
    const run = this.queue.then(() => this.keepNow(source, now))
    // The caller is handed `run`, failure and all; the queue only waits for it
    // to settle, so one failed look never stops the next.
    this.queue = run.then(
      () => null,
      (err: unknown) => err,
    )
    return run
  }

  private async keepNow(source: KeepSource, now: number): Promise<KeepReport> {
    const { repo } = source
    const report: KeepReport = {
      repo,
      sha: null,
      fetched: false,
      index: null,
      documents: null,
      written: [],
      commit: null,
    }
    const db = this.db()
    if (this.schedule.due([repo], now).length === 0) {
      report.sha = latestIndexed(db, repo)
      return report
    }
    const reached = (await source.reach?.()) ?? null
    const mirror = await Mirror.ensure(
      mirrorsRoot(this.home),
      repo,
      reached?.url ?? source.url,
      reached?.credential ?? null,
    )
    const { after } = await mirror.fetch()
    this.schedule.fetched(repo, now)
    report.fetched = true
    if (after === '') return report
    report.sha = after
    report.index = await indexCommit(db, mirror, after, { now })
    // Only the head is read: older commits are forgotten so the file does not grow with every push.
    forgetCommits(db, repo, [after])
    report.documents = await indexRepoDocs(db, mirror, after, now)
    const written = await this.writePages(source, after, now)
    report.written = written.paths
    report.commit = written.commit
    return report
  }

  /** Every indexed repository at its latest commit. */
  private heads(): Map<string, string> {
    const db = this.db()
    const heads = new Map<string, string>()
    const repos = db.prepare('SELECT DISTINCT repo FROM indexed').all() as { repo: string }[]
    for (const { repo } of repos) {
      const sha = latestIndexed(db, repo)
      if (sha) heads.set(repo, sha)
    }
    return heads
  }

  private async writePages(
    source: KeepSource,
    sha: string,
    now: number,
  ): Promise<{ paths: string[]; commit: string | null }> {
    const db = this.db()
    const pages = await this.pages()
    const heads = this.heads()
    const edges = edgesAcross(db, heads)
    const told = this.notes
      .shared()
      .all()
      .filter((one) => scopesOf(one).includes(source.project))
    const briefs: { path: string; brief: Brief; cite: string }[] = [
      {
        path: pagePath(source.project, 'repository', source.repo),
        cite: `${source.repo}@${sha}:.`,
        brief: {
          kind: 'repository',
          title: source.repo,
          repos: [source.repo],
          facts: repositoryFacts(db, source.repo, sha, edges),
          told,
        },
      },
    ]
    for (const other of othersOf(edges, source.repo)) {
      const [a, b] = [source.repo, other].sort() as [string, string]
      briefs.push({
        path: pagePath(source.project, 'integration', `${a}--${b}`),
        cite: `${source.repo}@${sha}:.`,
        brief: {
          kind: 'integration',
          title: `${a} ↔ ${b}`,
          repos: [a, b],
          facts: integrationFacts(edges, a, b),
          told,
        },
      })
    }
    const changed = async (repo: string, from: string, to: string) => {
      try {
        const diff = await Mirror.open(mirrorsRoot(this.home), repo).diff(from, to)
        return new Set([...diff.added, ...diff.modified, ...diff.deleted])
      } catch (err) {
        // Could not be compared (a commit gone from the mirror, git's own
        // refusal): stale, as staleSources reads null. Anything else throws.
        if (err instanceof GitFailed) return null
        throw err
      }
    }
    const edits: { path: string; content: string }[] = []
    const kept: { path: string; page: Page; cite: string }[] = []
    for (const one of briefs) {
      const there = await pages.read(one.path)
      const read = there === null ? null : parsePage(there)
      const fresh =
        read?.ok === true &&
        sameSources(read.page, one.brief) &&
        (await staleSources(read.page, heads, changed)).length === 0
      if (fresh && read?.ok) {
        kept.push({ path: one.path, page: read.page, cite: one.cite })
        continue
      }
      const built = await buildPage(one.brief, this.writer, now)
      // The notes it was handed are among what it was written from, so one told or retired since writes it again.
      const page = { ...built, sources: [...built.sources, ...noteSources(one.brief)] }
      edits.push({ path: one.path, content: renderPage(page) })
      kept.push({ path: one.path, page, cite: one.cite })
    }
    const commit =
      edits.length === 0
        ? null
        : await pages.commit(
            edits,
            `Pages of ${source.repo} at ${sha.slice(0, 7)}: ${edits.map((e) => e.path).join(', ')}`,
            now,
          )
    // Every page of this repository goes in the index, written or kept, so a deleted index fills again.
    for (const one of kept) {
      putDoc(
        db,
        {
          key: pageKey(one.path),
          kind: 'page',
          title: one.page.title,
          body: one.page.body,
          source: one.cite,
        },
        now,
      )
    }
    return { paths: edits.map((e) => e.path), commit }
  }
}

/** The repositories `repo` has an edge with. */
function othersOf(edges: readonly Edge[], repo: string): string[] {
  const out = new Set<string>()
  for (const edge of edges) {
    if (edge.from === repo && edge.to !== repo) out.add(edge.to)
    else if (edge.to === repo && edge.from !== repo) out.add(edge.from)
  }
  return [...out].sort()
}

/** A note a page was handed, as a citation: `note:<when it was said>@<the same>`. */
function noteSources(brief: Brief): Source[] {
  return brief.told.map((note) => ({ type: 'doc', system: 'note', id: note.at, edited: note.at }))
}

/**
 * Whether a page was written from the same files and the same notes: a source
 * added or gone, or a note told or retired since, is a page to write again
 * even where no file it cites changed (which `staleSources` reads).
 */
function sameSources(page: Page, brief: Brief): boolean {
  const ids = (list: readonly Source[]) =>
    [
      ...new Set(
        list.map((s) => (s.type === 'git' ? `${s.repo}:${s.path}` : `${s.system}:${s.id}`)),
      ),
    ]
      .sort()
      .join('\n')
  return ids(page.sources) === ids([...brief.facts.map((f) => f.source), ...noteSources(brief)])
}
