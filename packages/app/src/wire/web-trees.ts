import { constants } from 'node:fs'
import { type FileHandle, lstat, open, readdir, realpath } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { logPath, pendingWords, readRuns, runningIn, settled } from '@tade/checks-core'
import {
  type Config,
  expandHome,
  overrideFor,
  readAttribution,
  recordsDir,
  type TadeEvent,
} from '@tade/core'
import { git, gitBytes } from '@tade/status'
import {
  type ChangedFile,
  type ChangesPage,
  type CheckRow,
  type ChecksPage,
  type CommitRow,
  type Cut,
  checksRev,
  cleanPiece,
  cleanText,
  inTime,
  NOTHING,
  noTreePiece,
  type Overruled,
  type Places,
  pieceFrom,
  pieceUpTo,
  SOURCE_MOST,
  type SourcePage,
  type Stretch,
  sourceOf,
  TREE_PAGES,
  type TreeAnswers,
  type TreeHead,
  type TreeKind,
  type TreePiece,
  type TreeWanted,
  type WebTrees,
} from '@tade/web'
import { checksAt, sharesCheckout } from '@tade/workbench/checks'
import { bySaid } from '../away-desk.ts'
import { diffSince, untrackedIn } from '../checkout-look.ts'
import type { Change } from '../frame.ts'
import { commitsFrom, diffFrom, withUntracked } from '../reality.ts'
import type { RunsAsked } from './runs-asked.ts'
import { colouredAnswer } from './web-coloured.ts'
import { findingsAt, type Judged } from './web-findings.ts'

// The window's half of what a page reads of a project's work (`@tade/web`'s
// `trees.ts`): what changed and its diff, its commits, its checks and their
// whole logs, and its files. The reviews are the review extension's to say
// (`web-reviews.ts`).
//
// **The tree is the window's own answer**: a project's checkout is where its
// config says, a task's is where its agent works. In a shared checkout what is
// not committed is nobody's, so a task there has its commits and no changes of
// its own, and the page says so.
//
// **Asked only when somebody reads it.** Nothing here runs on a beat. Each read
// is a git or two and a bounded piece of a file, never waited on past `READ_MS`,
// and never more than `AT_ONCE` of them together.

/** The most one read may take. */
export const READ_MS = 15_000
/** How many are read together before the next is told to wait. */
export const AT_ONCE = 12

/** What of `Live` it needs. */
export interface TreesLive {
  worktreeOf(task: string): string | null
  baseOf(task: string | null): string | null
  overrideLines: readonly TadeEvent[]
}

export interface TreesHeld {
  home: string
  config(): Config
  live(): TreesLive | null
  known(): readonly string[]
  places(task: string): Places
  now(): number
  /** The journal's tool calls of one task, where an override for one push has to know of a push. */
  calls(task: string): Promise<readonly TadeEvent[]>
  /** What the judges here have raised and read; null where nothing here can be asked. */
  judged(): Judged | null
  /** The runs asked for here that have not started, or did not. */
  asked: RunsAsked
  reviews: Pick<Reads, 'reviews' | 'review' | 'patch'>
  trouble(err: Error): void
}

type Reads = { [K in TreeKind]: (wanted: TreeWanted<K>) => Promise<TreeAnswers[K]> }

/** Where one is being read: the folder, and what it is called here. */
export interface Tree {
  root: string
  head: TreeHead
}

/** A project's checkout or a task's own tree, or null where there is none. */
export async function treeAt(
  held: Pick<TreesHeld, 'config' | 'live'>,
  at: { project: string; task: string },
): Promise<Tree | null> {
  const config = held.config()
  const configured = config.projects[at.project]
  if (configured === undefined) return null
  const live = held.live()
  const own = expandHome(configured.root)
  const where = at.task === '' ? own : (live?.worktreeOf(at.task) ?? null)
  if (where === null) return null
  const root = await realpath(where).catch(gone)
  if (root === null) return null
  const shared = at.task !== '' && sharesCheckout(config, at.project, where)
  const [head, branch] = await Promise.all([
    git(root, ['rev-parse', '--verify', '-q', 'HEAD']),
    git(root, ['symbolic-ref', '--short', '-q', 'HEAD']),
  ])
  return {
    root,
    head: {
      project: at.project,
      task: at.task,
      shared,
      branch: branch.stdout.trim(),
      base: at.task === '' || shared ? '' : (live?.baseOf(at.task) ?? ''),
      head: head.ok ? head.stdout.trim() : '',
    },
  }
}

export function treesFor(held: TreesHeld): WebTrees {
  let going = 0
  const reads: Reads = {
    changes: (wanted) => changes(held, wanted),
    commits: (wanted) => commits(held, wanted),
    commit: (wanted) => commit(held, wanted),
    diff: (wanted) => diff(held, wanted),
    checks: (wanted) => checks(held, wanted),
    log: (wanted) => log(held, wanted),
    findings: (wanted) => findingsAt(held, wanted),
    folder: (wanted) => folder(held, wanted),
    file: (wanted) => file(held, wanted),
    source: (wanted) => source(held, wanted),
    ...held.reviews,
  }
  return {
    async read(kind, wanted) {
      const no = NOTHING[kind]
      if (going >= AT_ONCE) return no('busy')
      going += 1
      const reading = reads[kind](wanted)
        .catch((err: unknown) => {
          if (isGone(err)) return no('gone')
          held.trouble(err instanceof Error ? err : new Error(String(err)))
          return no('unread')
        })
        .finally(() => {
          going -= 1
        })
      const answer = await inTime(reading, READ_MS, no('slow'))
      // Code is sent coloured as the TUI colours it, so the page loads no highlighter.
      const path = 'path' in wanted && typeof wanted.path === 'string' ? wanted.path : ''
      return colouredAnswer(kind, path, answer)
    },
  }
}

// --- what changed ---------------------------------------------------------------

const WHAT: Readonly<Record<string, ChangedFile['what']>> = {
  A: 'added',
  D: 'removed',
  M: 'changed',
  R: 'renamed',
  U: 'conflict',
  '?': 'new',
}

/** What each renamed file was called, out of `--name-status -z`. */
export function wasIn(nameStatus: string): Map<string, string> {
  const out = new Map<string, string>()
  const names = nameStatus.split('\0')
  for (let i = 0; i < names.length; i++) {
    const letter = names[i]?.[0]
    if (letter === 'R' || letter === 'C') {
      const [was, to] = [names[i + 1], names[i + 2]]
      if (was && to && letter === 'R') out.set(to, was)
      i += 2
    } else if (letter) i += 1
  }
  return out
}

function fileRow(change: Change, was: ReadonlyMap<string, string>): ChangedFile {
  return {
    path: change.path,
    was: was.get(change.path) ?? '',
    what: WHAT[change.mark] ?? 'changed',
    added: change.added,
    removed: change.removed,
  }
}

/** A page of files, with what all of them come to. */
function filesPage(all: readonly Change[], was: ReadonlyMap<string, string>, from: number) {
  const count = (of: 'added' | 'removed') => all.reduce((sum, one) => sum + (one[of] ?? 0), 0)
  return {
    files: all.slice(from, from + TREE_PAGES.files).map((one) => fileRow(one, was)),
    all: all.length,
    added: count('added'),
    removed: count('removed'),
    from,
    why: null,
  }
}

async function changes(held: TreesHeld, wanted: TreeWanted<'changes'>): Promise<ChangesPage> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return NOTHING.changes('none')
  // Nobody's alone: what is not committed in a shared checkout is the project's to show.
  if (tree.head.shared) return { ...NOTHING.changes(null), tree: tree.head }
  const since = await measuredFrom(tree)
  const [tracked, untracked, names] = await Promise.all([
    diffSince(tree.root, tree.head.base || null),
    untrackedIn(tree.root),
    git(tree.root, ['diff', '--name-status', '-z', since]),
  ])
  if (tracked === null) return { ...NOTHING.changes('unread'), tree: tree.head }
  const all = withUntracked(tracked, untracked)
  return { tree: tree.head, ...filesPage(all, wasIn(names.stdout), wanted.from) }
}

/** The commit a tree's changes are measured from: where it branched, or its last one. */
export async function measuredFrom({ root, head }: Tree): Promise<string> {
  const since = head.base ? await git(root, ['merge-base', 'HEAD', head.base]) : null
  return since?.ok ? since.stdout.trim() : 'HEAD'
}

const FORMAT =
  '--format=%x01%H%x00%ct%x00%s%x00%(trailers:key=Tade-Task,valueonly,separator=%x2C)%x00'

async function commits(
  held: TreesHeld,
  wanted: TreeWanted<'commits'>,
): Promise<TreeAnswers['commits']> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return NOTHING.commits('none')
  if (tree.head.head === '') return { ...NOTHING.commits(null), tree: tree.head }
  const since = tree.head.base ? await measuredFrom(tree) : ''
  const page = TREE_PAGES.commits
  const { commits: recorded } = await readAttribution(held.home)
  const signed = ['--fixed-strings', `--grep=Tade-Task: ${wanted.task}`]
  // Commits nothing in them says are its, which `--grep` cannot find: listed by id instead.
  const kept =
    tree.head.shared && [...recorded.values()].includes(wanted.task)
      ? await ownIn(tree.root, wanted.task, signed, recorded)
      : null
  if (kept !== null && !kept.ok)
    return { ...NOTHING.commits(kept.timedOut ? 'slow' : 'unread'), tree: tree.head }
  const shown = kept?.shas.slice(wanted.from, wanted.from + page + 1)
  if (shown?.length === 0)
    return { tree: tree.head, commits: [], from: wanted.from, next: null, why: null }
  const log = await git(tree.root, [
    'log',
    '--no-color',
    FORMAT,
    '--shortstat',
    ...(shown
      ? ['--no-walk=unsorted', ...shown]
      : [
          '-n',
          String(page + 1),
          `--skip=${wanted.from}`,
          // In a shared checkout a task's commits are the ones that say so.
          ...(tree.head.shared ? signed : []),
          ...(since !== '' && since !== 'HEAD' ? [`${since}..HEAD`] : []),
        ]),
  ])
  if (!log.ok) return { ...NOTHING.commits(log.timedOut ? 'slow' : 'unread'), tree: tree.head }
  const read = commitsFrom(log.stdout, recorded)
  // A subject may quote another's trailer: whose it is, is the trailer itself.
  const mine = read.filter((one) => !tree.head.shared || one.task === wanted.task)
  return {
    tree: tree.head,
    commits: mine.slice(0, page).map((one) => commitRow(held, one)),
    from: wanted.from,
    next: read.length > page ? wanted.from + page : null,
    why: null,
  }
}

/** A task's own commits in a checkout it shares, newest first: those that say so, and those Tade recorded. */
async function ownIn(
  root: string,
  task: string,
  signed: readonly string[],
  recorded: ReadonlyMap<string, string>,
): Promise<{ ok: true; shas: string[] } | { ok: false; timedOut: boolean }> {
  const [said, all] = await Promise.all([
    git(root, ['log', '--format=%H', ...signed]),
    git(root, ['log', '--format=%H']),
  ])
  const failed = [said, all].find((one) => !one.ok)
  if (failed) return { ok: false, timedOut: failed.timedOut === true }
  const names = new Set(said.stdout.split('\n'))
  const shas = all.stdout
    .split('\n')
    .filter((sha) => sha !== '' && (names.has(sha) || recorded.get(sha) === task))
  return { ok: true, shas }
}

function commitRow(held: TreesHeld, one: ReturnType<typeof commitsFrom>[number]): CommitRow {
  return {
    sha: one.sha,
    at: new Date(one.at).toISOString(),
    subject: cleanText(one.subject, held.known()).text,
    task: one.task ?? '',
    files: one.files,
    added: one.added,
    removed: one.removed,
  }
}

async function commit(
  held: TreesHeld,
  wanted: TreeWanted<'commit'>,
): Promise<TreeAnswers['commit']> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return NOTHING.commit('none')
  // Against its first parent: what it brought to the line it is on.
  const shown = (how: string) =>
    git(tree.root, ['show', '--format=', '-m', '--first-parent', '-M', how, '-z', wanted.sha])
  const [log, names, counts] = await Promise.all([
    git(tree.root, ['log', '--no-color', '-n', '1', FORMAT, '--shortstat', wanted.sha]),
    shown('--name-status'),
    shown('--numstat'),
  ])
  const { commits: recorded } = await readAttribution(held.home)
  const one = log.ok ? commitsFrom(log.stdout, recorded)[0] : undefined
  if (one === undefined || !names.ok) return NOTHING.commit('none')
  const all = diffFrom(names.stdout, counts.ok ? counts.stdout : '')
  return { commit: commitRow(held, one), ...filesPage(all, wasIn(names.stdout), wanted.from) }
}

/** What every diff a page is sent is asked for with: git's own, and nothing a checkout names. */
export const PLAIN = ['--no-color', '--no-ext-diff', '--no-textconv', '-U3']

async function diff(held: TreesHeld, wanted: TreeWanted<'diff'>): Promise<TreePiece> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return noTreePiece('none')
  const paths = [wanted.path, ...(wanted.was === '' ? [] : [wanted.was])].map(
    (path) => `:(top,literal)${path}`,
  )
  if (wanted.sha !== '') {
    const args = ['show', '--format=', '-m', '--first-parent', '-M', ...PLAIN, wanted.sha]
    return pieceOfGit(held, tree, [...args, '--', ...paths], wanted, wanted.sha.slice(0, 12))
  }
  if (tree.head.shared) return noTreePiece('none')
  // Which writing of it this is: where it is measured from, and the file as it stands.
  const since = await measuredFrom(tree)
  const real = await within(tree.root, wanted.path)
  const now = real === null ? null : await lstat(real).catch(gone)
  const mark = `${since.slice(0, 12)}.${now === null ? 'gone' : `${now.ino}.${now.size}.${Math.trunc(now.mtimeMs)}`}`
  if (wanted.mark !== '' && wanted.mark !== mark) return noTreePiece('moved')
  const tracked = await git(tree.root, [
    'ls-files',
    '--error-unmatch',
    '--',
    `:(top,literal)${wanted.path}`,
  ])
  if (tracked.ok || now === null) {
    return pieceOfGit(held, tree, ['diff', '-M', ...PLAIN, since, '--', ...paths], wanted, mark)
  }
  // Git never heard of it, so all of it is new: a file of its own, and never what a link leads to.
  if (real === null || !now.isFile()) return noTreePiece('none')
  const args = ['diff', ...PLAIN, '--no-index', '--', '/dev/null', wanted.path]
  return pieceOfGit(held, tree, args, wanted, mark, [0, 1])
}

async function pieceOfGit(
  held: TreesHeld,
  tree: Tree,
  args: readonly string[],
  wanted: { from: number; mark: string },
  mark: string,
  exits: readonly number[] = [0],
): Promise<TreePiece> {
  if (wanted.mark !== '' && wanted.mark !== mark) return noTreePiece('moved')
  const stretch: Stretch = {
    bytes: null,
    async read(from, length) {
      const got = await gitBytes(tree.root, args, { from, length }, { exits })
      if (got.ok) return got.bytes
      throw Object.assign(new Error(`git could not show it: ${got.said}`), { slow: got.why })
    },
  }
  return pieceSaid(held, tree, await pieceFrom(stretch, wanted.from), mark, null)
}

/** A piece as it crosses: keys out, where this machine keeps things shortened, nothing else changed. */
function pieceSaid(
  held: TreesHeld,
  tree: Tree,
  cut: Cut | 'binary' | 'long line',
  mark: string,
  bytes: number | null,
  going = false,
): TreePiece {
  if (typeof cut === 'string') return { ...noTreePiece(cut), bytes, mark }
  const { text } = cleanPiece(
    { before: plain(cut.before), piece: plain(cut.piece), after: plain(cut.after) },
    held.known(),
  )
  return {
    words: placesOnly(text, tree.root, held.places(tree.head.task)),
    from: cut.from,
    next: cut.next,
    before: cut.from > 0 ? cut.from : null,
    bytes,
    mark,
    going,
    why: null,
  }
}

/** Its colours and the rest a terminal reads taken out, before anything looks for a key. */
const plain = (text: string): string => stripVTControlCharacters(text)

/**
 * The places this machine keeps things in, shortened, and every other path left
 * as it is: what is read here is code and its output, where a path is a word.
 */
export function placesOnly(text: string, root: string, places: Places): string {
  const roots: [string, string][] = [
    [root, '.'],
    [places.work ?? '', '.'],
    [places.tade ?? '', '~/.tade'],
    [places.home ?? '', '~'],
  ]
  let out = text
  for (const [at, as] of roots.sort((a, b) => b[0].length - a[0].length)) {
    if (at.startsWith('/') && at.length > 1) out = out.split(at).join(as)
  }
  return out
}

// --- the checks -----------------------------------------------------------------

async function checks(held: TreesHeld, wanted: TreeWanted<'checks'>): Promise<ChecksPage> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return NOTHING.checks('none')
  return (await checksOf(held, tree)).page
}

/** How a tree's checks stand, as the page and an act on them both read it. */
export async function checksOf(
  held: Pick<TreesHeld, 'config' | 'home' | 'known' | 'live' | 'calls' | 'now' | 'asked'>,
  tree: Tree,
): Promise<{ page: ChecksPage; records: string }> {
  const { project, task, head, shared } = tree.head
  const own = task !== '' && !shared ? task : null
  const records = recordsDir(held.home, project, own)
  const stood = await checksAt({
    config: held.config(),
    project,
    worktree: tree.root,
    tadeHome: held.home,
    task: own,
    commit: head === '' ? null : head,
  })
  const clean = (text: string): string =>
    placesOnly(cleanText(plain(text), held.known()).text, tree.root, NO_PLACES)
  const going = stood.running
  const related = stood.read.checks.filter((check) => check.related)
  const rows = [...stood.plan, ...related].map((check): CheckRow => {
    const run = stood.at.find((one) => one.check === check.id)
    const flight = going?.checks.find((one) => one.check === check.id)
    const live = flight && !settled(flight.state) ? flight : null
    const kept = run ? stood.runs.find((one) => one.id === run.id) : undefined
    const took =
      run?.startedAt && run.finishedAt
        ? (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000
        : null
    return {
      id: check.id,
      title: clean(check.title),
      run: clean(check.run),
      state: live ? live.state : (run?.state ?? 'not run'),
      required: check.required,
      skip: clean(check.skip ?? ''),
      summary: live
        ? ''
        : clean([run?.summary, run?.logTrouble, run?.recordTrouble].filter(Boolean).join(' · ')),
      seconds: live ? null : took,
      since: live?.startedAt ?? '',
      at: live ? '' : (run?.finishedAt ?? ''),
      commit: run?.commit ?? '',
      carried: run ? stood.carried.has(run.id) : false,
      by: bySaid(live ? (going?.by ?? '') : (run?.by ?? '')),
      log: (live ? flight?.log : run?.log) ?? '',
      tail: !live && (kept?.tail ?? '') !== '',
      failing: (live ? [] : [...(run?.failing?.files ?? [])]).map(clean),
      more: live ? 0 : (run?.failing?.more ?? 0),
    }
  })
  const newest = Math.max(0, ...stood.at.map((run) => Date.parse(run.finishedAt ?? '') || 0))
  const asked = held.asked.at(records)
  const page: ChecksPage = {
    tree: tree.head,
    checks: rows,
    state: stood.rollup.state,
    pending: pendingWords(stood.rollup.state, stood.related, stood) ?? '',
    unread: stood.read.problems.map(clean),
    source: clean(stood.read.from ?? (stood.plan.length > 0 ? stood.read.source : '')),
    running: going
      ? {
          since: going.at,
          by: bySaid(going.by),
          done: going.checks.filter((one) => settled(one.state)).length,
          total: going.checks.length,
        }
      : null,
    waiting: going ? '' : clean(asked.waiting),
    trouble: clean(asked.trouble),
    overruled: await overruledAt(held, tree.head, clean),
    rev: checksRev({ head, state: stood.rollup.state, running: going !== null, newest }),
    why: null,
  }
  return { page, records }
}

/** Not a place of the machine's own: what a check says is cleaned by its root alone. */
const NO_PLACES: Places = { work: null, tade: '', home: '' }

/** The override that stands here now, if one does. */
async function overruledAt(
  held: Pick<TreesHeld, 'live' | 'calls' | 'now'>,
  at: TreeHead,
  clean: (text: string) => string,
): Promise<Overruled | null> {
  const where = { task: at.task === '' ? null : at.task, project: at.project, now: held.now() }
  let lines: readonly TadeEvent[] = held.live()?.overrideLines ?? []
  let one = overrideFor(lines, where)
  if (one?.scope === 'next push' && at.task !== '') {
    // Spent by the first push after it, which only the journal's own calls say.
    lines = [...lines, ...(await held.calls(at.task))]
    one = overrideFor(lines, where)
  }
  if (one === null) return null
  return {
    by: bySaid(one.by),
    reason: clean(one.reason),
    at: new Date(one.at).toISOString(),
    scope: one.scope,
    until: one.until === null ? '' : new Date(one.until).toISOString(),
  }
}

async function log(held: TreesHeld, wanted: TreeWanted<'log'>): Promise<TreePiece> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return noTreePiece('none')
  const { project, task, shared } = tree.head
  const records = recordsDir(held.home, project, task !== '' && !shared ? task : null)
  const runs = (await readRuns(records)).filter((run) => run.check === wanted.check)
  const run = runs.findLast((one) => (one.log ?? '') === wanted.log)
  const flight = (await runningIn(records))?.checks.find(
    (one) => one.check === wanted.check && one.log === wanted.log && wanted.log !== '',
  )
  // Only a log a run names, or the one being written: a name is never a path.
  if (run === undefined && flight === undefined) return noTreePiece('none')
  const going = run === undefined
  const path = wanted.log === '' ? null : logPath(records, wanted.log)
  const handle = path === null ? null : await opened(path).catch(gone)
  if (handle === null) {
    if (going) return { ...noTreePiece(null), going }
    const tail = run.tail
    const why = tail === '' ? 'nothing' : 'not kept'
    const said = pieceSaid(held, tree, whole(tail), 'tail', Buffer.byteLength(tail))
    return { ...said, why }
  }
  try {
    const { size, ino } = await handle.stat()
    const mark = `${ino}`
    if (wanted.mark !== '' && wanted.mark !== mark) return noTreePiece('moved')
    const stretch = {
      bytes: size,
      read: (from: number, most: number) => readAt(handle, from, most),
    }
    const cut =
      wanted.end === null
        ? await pieceFrom(stretch, wanted.from)
        : await pieceUpTo(stretch, wanted.end === 0 ? size : wanted.end)
    return pieceSaid(held, tree, cut, mark, size, going)
  } finally {
    await handle.close()
  }
}

const whole = (piece: string): Cut => ({ before: '', piece, after: '', from: 0, next: null })

// --- the files ------------------------------------------------------------------

async function folder(
  held: TreesHeld,
  wanted: TreeWanted<'folder'>,
): Promise<TreeAnswers['folder']> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return NOTHING.folder('none')
  const real = wanted.path === '' ? tree.root : await within(tree.root, wanted.path)
  if (real === null) return NOTHING.folder('none')
  const found = (await readdir(real, { withFileTypes: true }))
    .filter((one) => one.name !== '.git' && one.name !== '.DS_Store')
    .map((one) => ({
      name: one.name,
      what: one.isDirectory()
        ? ('folder' as const)
        : one.isFile()
          ? ('file' as const)
          : one.isSymbolicLink()
            ? ('link' as const)
            : ('other' as const),
    }))
    .sort(
      (a, b) =>
        Number(b.what === 'folder') - Number(a.what === 'folder') || a.name.localeCompare(b.name),
    )
  const page = found.slice(wanted.from, wanted.from + TREE_PAGES.folder)
  const entries = await Promise.all(
    page.map(async (one) => {
      const at = one.what === 'file' ? await lstat(join(real, one.name)).catch(gone) : null
      return { ...one, size: at?.size ?? null }
    }),
  )
  return { path: wanted.path, entries, all: found.length, from: wanted.from, why: null }
}

async function file(held: TreesHeld, wanted: TreeWanted<'file'>): Promise<TreePiece> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return noTreePiece('none')
  const real = await within(tree.root, wanted.path)
  if (real === null) return noTreePiece('none')
  const handle = await openedIn(real)
  try {
    const { size, mtimeMs, ino } = await handle.stat()
    const mark = `${ino}.${size}.${Math.trunc(mtimeMs)}`
    if (wanted.mark !== '' && wanted.mark !== mark) return noTreePiece('moved')
    const stretch = {
      bytes: size,
      read: (from: number, most: number) => readAt(handle, from, most),
    }
    return pieceSaid(held, tree, await pieceFrom(stretch, wanted.from), mark, size)
  } finally {
    await handle.close()
  }
}

/** All of a file, to be edited, or why it is not to be (`sourceOf`). */
async function source(held: TreesHeld, wanted: TreeWanted<'source'>): Promise<SourcePage> {
  const tree = await treeAt(held, wanted)
  if (tree === null) return NOTHING.source('none')
  const real = await within(tree.root, wanted.path)
  if (real === null) return NOTHING.source('none')
  const bytes = await wholeOf(real)
  const places = held.places(tree.head.task)
  // Kept here where a piece of it would have crossed with something taken out
  // or a place of this machine's shortened: then all of it never crosses.
  const kept = (text: string): boolean =>
    cleanPiece({ before: '', piece: text, after: '' }, held.known()).taken === 0 &&
    placesOnly(text, tree.root, places) === text
  return sourceOf(wanted.path, bytes, kept)
}

/**
 * All of a file, never what a link leads to, read to its end or one byte past
 * `SOURCE_MOST`, whichever comes first: a longer one is too big, never cut.
 */
export async function wholeOf(real: string): Promise<Buffer> {
  const handle = await openedIn(real)
  try {
    return Buffer.from(await readAt(handle, 0, SOURCE_MOST + 1))
  } finally {
    await handle.close()
  }
}

/**
 * Where a path in a tree really is, every link in its way followed, or null
 * where that is not in the tree — or is git's own folder in it.
 */
export async function within(root: string, path: string): Promise<string | null> {
  const real = await realpath(join(root, path)).catch(gone)
  if (real === null || !real.startsWith(join(root, sep))) return null
  const inside = real.slice(join(root, sep).length)
  return /^\.git(?:\/|$)/i.test(inside) ? null : real
}

/** A file in a tree, its folder asked again for a link made since `within` looked. */
export async function openedIn(real: string): Promise<FileHandle> {
  if ((await realpath(dirname(real))) !== dirname(real)) {
    throw Object.assign(new Error('it moved'), { code: 'ENOENT' })
  }
  return opened(real)
}

/** A file, and never what a link put in its place leads to. Never waited on, as a pipe is. */
async function opened(path: string): Promise<FileHandle> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  if ((await handle.stat()).isFile()) return handle
  await handle.close()
  throw Object.assign(new Error('it is not a file'), { code: 'EISDIR' })
}

async function readAt(handle: FileHandle, from: number, most: number): Promise<Uint8Array> {
  const buffer = Buffer.alloc(most)
  const { bytesRead } = await handle.read(buffer, 0, most, from)
  return buffer.subarray(0, bytesRead)
}

const isGone = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR' || code === 'ELOOP'
}

/** Not there is an answer; anything else that went wrong is not. */
export function gone(err: unknown): null {
  if (isGone(err)) return null
  throw err
}
