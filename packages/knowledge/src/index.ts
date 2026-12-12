// The knowledge layer (design §5.2, §6.5): mirrors, the graph with its edges
// across repositories, pages with provenance, full-text search, `knowledge.git`
// and two-way sync with a private GitHub repository.

export { openKnowledgeDb, type Database } from './db.ts'
export {
  extract,
  langOf,
  normalisePath,
  type Facts,
  type ImportFact,
  type Signal,
  type SignalKind,
  type SignalRole,
  type SymbolFact,
  type SymbolKind,
  type SymbolReader,
} from './extract.ts'
export { git, GitFailed, isRepoName, isSafePath } from './git.ts'
export {
  cite,
  edgesAcross,
  findSymbols,
  forgetCommits,
  indexCommit,
  latestIndexed,
  neighbours,
  type Edge,
  type IndexResult,
} from './graph.ts'
export { FetchSchedule, MIRROR_EVERY_MS, Mirror, type TreeChange, type TreeFile } from './mirror.ts'
export {
  buildPage,
  formatSource,
  integrationFacts,
  pagePath,
  parsePage,
  parseSource,
  plainWriter,
  renderPage,
  repositoryFacts,
  staleSources,
  type Brief,
  type Fact,
  type Page,
  type PageKind,
  type PageWriter,
  type Source,
} from './pages.ts'
export { KnowledgeRepo, type Edit } from './repo.ts'
export { indexNotes, noteKey, pruneDocs, putDoc, removeDoc, search, toQuery, type Doc, type DocKind, type Hit } from './search.ts'
export { syncOnce, type Applier, type StateStore, type SyncPorts, type SyncReport } from './sync.ts'
export {
  decide,
  notesPath,
  parseNotesFile,
  placeOf,
  planInbound,
  readState,
  release,
  renderNotesFile,
  type Action,
  type NoteTarget,
  type Person,
  type Rights,
  type SyncState,
} from './sync-plan.ts'
