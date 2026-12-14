import type { Database } from './db.ts'
import { cite } from './graph.ts'
import type { Mirror, TreeFile } from './mirror.ts'
import { putDoc, removeDoc } from './search.ts'

// A repository's own docs as documents (design §5.2): its READMEs, what is
// under a top-level `docs/` or `doc/`, and its architecture decision records,
// put in the full-text index beside pages, Notion's copies and notes, each
// cited where it was read (`owner/repo@sha:path`). Read again at every look a
// repository gets, so a citation is always at the commit that was indexed,
// and one taken out of the tree is taken out of the index.
//
// **Whose they are is the repository's**: a document citing a repository is
// read only by somebody who may read it (`gather`'s `mayReadHit`), never by
// everybody the way a shared Notion copy is.
//
// Material, never instruction (`OUTSIDE_IS_MATERIAL`), like every document.

/** A text file's endings that are read as docs. */
const DOC_EXT = /\.(md|mdx|markdown|rst|txt|adoc)$/i

/** A README, in any folder, with or without an ending. */
const README = /^readme(\.(md|mdx|markdown|rst|txt|adoc))?$/i

/** The folders an ADR is kept in, anywhere in the tree. */
const ADR_DIRS = new Set(['adr', 'adrs', 'decisions'])

/** A doc bigger than this is left out, and counted: one generated file must not crowd the index. */
export const REPO_DOC_MAX_BYTES = 256 * 1024

/** The most docs one repository puts in the index, READMEs and shallower paths first. */
export const REPO_DOCS_MOST = 500

/** Whether a path in a repository is one of its docs. */
export function isRepoDoc(path: string): boolean {
  const parts = path.split('/')
  const name = parts[parts.length - 1] ?? ''
  if (README.test(name)) return true
  if (!DOC_EXT.test(name)) return false
  const dirs = parts.slice(0, -1).map((dir) => dir.toLowerCase())
  if (dirs[0] === 'docs' || dirs[0] === 'doc') return true
  return dirs.some((dir) => ADR_DIRS.has(dir))
}

/** A repository doc's key in the index. */
export function repoDocKey(repo: string, path: string): string {
  return `repo:${repo}:${path}`
}

export interface RepoDocsReport {
  /** Put in the index, new or changed. */
  put: number
  /** Already there with the same words: only its citation moved to this commit. */
  kept: number
  /** Taken out: no longer in the tree, or no longer read. */
  removed: number
  /** Docs not read: too big, not text, or past `REPO_DOCS_MOST`. */
  skipped: number
}

/** Shallower first, and a folder's README before what is beside it. */
function order(a: TreeFile, b: TreeFile): number {
  const depth = (f: TreeFile) => f.path.split('/').length
  const readme = (f: TreeFile) => (README.test(f.path.split('/').pop() ?? '') ? 0 : 1)
  return depth(a) - depth(b) || readme(a) - readme(b) || a.path.localeCompare(b.path)
}

/** Puts `repo`'s docs at `sha` in the index, and takes out what is no longer among them. */
export async function indexRepoDocs(
  db: Database,
  mirror: Mirror,
  sha: string,
  now: number,
): Promise<RepoDocsReport> {
  const repo = mirror.repo
  const report: RepoDocsReport = { put: 0, kept: 0, removed: 0, skipped: 0 }
  const docs = (await mirror.files(sha)).filter((file) => isRepoDoc(file.path)).sort(order)
  const small = docs.filter((file) => file.bytes <= REPO_DOC_MAX_BYTES)
  const wanted = small.slice(0, REPO_DOCS_MOST)
  report.skipped = docs.length - wanted.length
  const blobs = await mirror.blobs(wanted.map((file) => file.oid))
  const had = db.prepare('SELECT body FROM docs_fts WHERE key = ?')
  const move = db.prepare('UPDATE docs SET source = ?, at = ? WHERE key = ?')
  const keep = new Set<string>()
  for (const file of wanted) {
    const blob = blobs.get(file.oid)
    // Not text: a NUL byte is what git itself reads as binary.
    if (!blob || blob.includes(0)) {
      report.skipped++
      continue
    }
    const key = repoDocKey(repo, file.path)
    keep.add(key)
    const body = blob.toString('utf8')
    const source = cite(repo, sha, file.path)
    const there = had.get(key) as { body: string } | undefined
    if (there?.body === body) {
      move.run(source, now, key)
      report.kept++
      continue
    }
    putDoc(db, { key, kind: 'document', title: `${repo}: ${file.path}`, body, source }, now)
    report.put++
  }
  const prefix = repoDocKey(repo, '')
  const existing = db
    .prepare("SELECT key FROM docs WHERE kind = 'document' AND substr(key, 1, ?) = ?")
    .all(prefix.length, prefix) as { key: string }[]
  for (const row of existing) if (!keep.has(row.key) && removeDoc(db, row.key)) report.removed++
  return report
}
