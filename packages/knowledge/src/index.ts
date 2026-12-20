// The knowledge layer (design §5.2, §6.5): mirrors, the graph with its edges
// across repositories, pages with provenance, full-text search, `knowledge.git`
// and two-way sync with a private GitHub repository; documents copied from
// elsewhere (Notion, §5.5), each with when it was fetched, and each
// repository's own docs.

export { type Database, knowledgeDbPath, openKnowledgeDb } from './db.ts'
export {
  copiesOf,
  copyOf,
  copySaid,
  type DocCopy,
  type DocsReport,
  docKey,
  docSource,
  fetchedSaid,
  markChanged,
  marked,
  oneLookAtATime,
  RECONCILE_EVERY_MS,
  reconcileDue,
  reconciledAt,
  SETTLE_MS,
  type SyncOptions,
  staleDocSources,
  syncDocuments,
  withKnowledgeDb,
} from './documents.ts'
export {
  extract,
  type Facts,
  type ImportFact,
  langOf,
  normalisePath,
  type Signal,
  type SignalKind,
  type SignalRole,
  type SymbolFact,
  type SymbolKind,
  type SymbolReader,
} from './extract.ts'
export { credentialEnv, type GitCredential, GitFailed, git, isRepoName, isSafePath } from './git.ts'
export {
  cite,
  type Edge,
  edgesAcross,
  findSymbols,
  forgetCommits,
  type IndexResult,
  indexCommit,
  latestIndexed,
  neighbours,
} from './graph.ts'
export { FetchSchedule, MIRROR_EVERY_MS, Mirror, type TreeChange, type TreeFile } from './mirror.ts'
export {
  type Brief,
  buildPage,
  type Fact,
  formatSource,
  integrationFacts,
  type Page,
  type PageKind,
  type PageWriter,
  pagePath,
  parsePage,
  parseSource,
  plainWriter,
  renderPage,
  repositoryFacts,
  type Source,
  staleSources,
} from './pages.ts'
export { type Edit, KnowledgeRepo, type RemoteCredentials } from './repo.ts'
export {
  indexRepoDocs,
  isRepoDoc,
  REPO_DOC_MAX_BYTES,
  REPO_DOCS_MOST,
  type RepoDocsReport,
  repoDocKey,
} from './repo-docs.ts'
export {
  type Doc,
  type DocKind,
  type Hit,
  indexNotes,
  noteKey,
  pruneDocs,
  putDoc,
  removeDoc,
  search,
  toQuery,
} from './search.ts'
export { type Applier, type StateStore, type SyncPorts, type SyncReport, syncOnce } from './sync.ts'
export {
  type Action,
  decide,
  type NoteTarget,
  notesPath,
  type Person,
  parseNotesFile,
  placeOf,
  planInbound,
  type Rights,
  readState,
  release,
  renderNotesFile,
  type SyncState,
} from './sync-plan.ts'
