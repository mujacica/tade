import { BOT_EMAIL } from './git.ts'
import type { KnowledgeRepo } from './repo.ts'
import {
  type Action,
  decide,
  hashOf,
  type InboundCommit,
  type InboundFile,
  type NoteTarget,
  type Person,
  placeOf,
  planInbound,
  type Rights,
  readState,
  type SyncState,
} from './sync-plan.ts'

// Two-way sync with a private GitHub repository (design §6.5): the part that
// fetches, applies, writes and pushes. The rules are `sync-plan.ts`.
//
// **Never a force.** The server's commits and the remote's are joined by a
// *merge commit* (the design says "rebases its own commits on top"; a rebase
// rewrites commits that may already be pushed and fails on a file both sides
// touched, where the file-level rules here have already decided which side
// wins), and a push the remote refuses is fetched, reconciled and tried again.
//
// **Not a second truth.** The notes, personas and templates on the server stay
// the record; the repository is a way to edit them. Every change an edit
// asks for goes through `Applier`, which is the server's own write path, so
// the rights, the journal line and the retiring-never-deleting of a note are
// the server's and not this file's.

export interface Applier {
  /** Every method is called once per `key`; a key seen before is a no-op, so a crash between applying and saving never doubles anything. A note already told, word for word, in its scope is not told again. */
  addNote(a: {
    key: string
    target: NoteTarget
    text: string
    by: string
    commit: string
  }): Promise<void>
  retireNote(a: {
    key: string
    target: NoteTarget
    text: string
    by: string
    because: string
    commit: string
  }): Promise<void>
  /** A page edited on GitHub: a note on the project, with the commit it came from. */
  pageEdit(a: {
    key: string
    project: string
    path: string
    text: string
    by: string
    commit: string
  }): Promise<void>
  /** A draft version, checked (`checkPlan`, `parsePersona`); its result is posted as the commit's status. */
  draft(a: DraftAsk): Promise<{ ok: boolean; problems: string[] }>
  /** A merge to `main`: a new immutable published version. */
  publish(a: DraftAsk): Promise<{ ok: boolean; problems: string[] }>
  propose(a: {
    key: string
    path: string
    why: string
    by: string | null
    commit: string
  }): Promise<void>
  /** The server's side of a conflict, pushed to `branch`: a pull request is opened for it. */
  openPullRequest(a: {
    branch: string
    title: string
    body: string
    paths: string[]
  }): Promise<void>
  /** The result of a draft's check, on the commit it was read from. */
  postStatus(a: { commit: string; ok: boolean; description: string }): Promise<void>
}

export interface DraftAsk {
  key: string
  kind: 'persona' | 'template'
  name: string
  text: string
  by: string
  commit: string
  branch: string
}

export interface StateStore {
  /** The file's text, or null where there is none. */
  load(): Promise<string | null>
  save(text: string): Promise<void>
}

export interface SyncPorts {
  repo: KnowledgeRepo
  state: StateStore
  /** Whether the remote repository is private, or null where the forge could not say. */
  isPrivate(): Promise<boolean | null>
  /** The user a commit's author is, through their linked GitHub identity. */
  who(author: { email: string; name: string }): Promise<Person | null>
  rights: Rights
  apply: Applier
  /** The files the server would have in the repository, other than its pages: `notes/…`, `personas/…`, `templates/…`, as text. Read after inbound was applied. */
  desired(): Promise<ReadonlyMap<string, string>>
  now(): number
}

export type SyncOutcome =
  | 'synced'
  | 'unchanged'
  /** The repository is public, or was: stopped, and why. */
  | 'stopped'
  /** The forge could not say whether it is private, so nothing was done. */
  | 'waited'
  /** The remote moved four times under it. */
  | 'rejected'

export interface SyncReport {
  outcome: SyncOutcome
  why?: string
  applied: number
  proposals: number
  held: string[]
  pullRequests: string[]
  pushed: string | null
}

const ATTEMPTS = 4

async function loadState(ports: SyncPorts): Promise<SyncState> {
  return readState(await ports.state.load()).state
}

async function save(ports: SyncPorts, state: SyncState): Promise<void> {
  await ports.state.save(`${JSON.stringify(state, null, 2)}\n`)
}

/** One pass: fetch, take in what people changed, write what the server holds, push. */
export async function syncOnce(ports: SyncPorts): Promise<SyncReport> {
  const { repo } = ports
  let state = await loadState(ports)
  const report: SyncReport = {
    outcome: 'unchanged',
    applied: 0,
    proposals: 0,
    held: [],
    pullRequests: [],
    pushed: null,
  }
  if (state.status === 'stopped') {
    return { ...report, outcome: 'stopped', why: state.why ?? 'stopped' }
  }
  const priv = await ports.isPrivate()
  if (priv === null) {
    return {
      ...report,
      outcome: 'waited',
      why: 'the forge could not say whether the repository is private',
    }
  }
  if (priv === false) {
    const why = 'the repository is public, and pages and notes describe your private code'
    state = { ...state, status: 'stopped', why }
    await save(ports, state)
    return { ...report, outcome: 'stopped', why }
  }

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    await repo.fetchRemote()
    const heads = await repo.remoteHeads()
    const theirs = heads.get('main') ?? null

    // 1. What people changed on main.
    const prevBase = state.base
    state = await takeIn(ports, state, theirs, report)
    // 2. Their drafts, on other branches.
    state = await takeInDrafts(ports, state, heads, theirs, report)
    await save(ports, state)

    // 3. What the server holds, written over what is left alone.
    const ourHead = await repo.head()
    const out = await writeOut(ports, state, prevBase, ourHead, theirs, report)
    state = out.state
    if (out.commit === null) {
      await save(ports, state)
      if (report.applied > 0 || prevBase !== theirs) report.outcome = 'synced'
      state = { ...state, base: theirs }
      await save(ports, state)
      return report
    }
    await repo.advance(out.commit, ourHead)
    const pushed = await repo.push(out.commit, 'main')
    if (pushed.ok) {
      state = { ...state, base: out.commit }
      await save(ports, state)
      report.pushed = out.commit
      report.outcome = 'synced'
      return report
    }
    // What was taken in is not taken in again on the next attempt.
    state = { ...state, base: theirs }
    await save(ports, state)
  }
  return {
    ...report,
    outcome: 'rejected',
    why: 'the remote moved under every attempt; the next pass tries again',
  }
}

async function inboundOf(
  repo: KnowledgeRepo,
  sha: string,
  branch: string,
): Promise<InboundCommit | null> {
  const [entry] = (await repo.log(undefined, 1, sha)).slice(0, 1)
  if (!entry) return null
  const files: InboundFile[] = []
  for (const change of await repo.changesOf(sha)) {
    if (placeOf(change.path).folder === 'other') continue
    files.push({
      path: change.path,
      status: change.status,
      before: change.status === 'A' ? null : await repo.read(change.path, `${sha}^`),
      after: change.status === 'D' ? null : await repo.read(change.path, sha),
    })
  }
  return { sha, branch, authorEmail: entry.authorEmail, authorName: entry.authorName, files }
}

async function carryOut(
  ports: SyncPorts,
  actions: readonly Action[],
  report: SyncReport,
  state: SyncState,
  oursOf: (path: string) => Promise<string | null>,
): Promise<SyncState> {
  const { apply } = ports
  let held = state.held
  for (const action of actions) {
    if (action.do === 'ignore') continue
    if (action.do === 'note') await apply.addNote(action)
    else if (action.do === 'retire') await apply.retireNote(action)
    else if (action.do === 'page-edit') {
      await apply.pageEdit(action)
      held = {
        ...held,
        [action.path]: {
          why: `edited on GitHub in ${action.commit.slice(0, 7)}`,
          oursHash: hashOf(await oursOf(action.path)),
        },
      }
    } else if (action.do === 'draft' || action.do === 'publish') {
      const result = await (action.do === 'draft' ? apply.draft(action) : apply.publish(action))
      await apply.postStatus({
        commit: action.commit,
        ok: result.ok,
        description: result.ok
          ? `${action.kind} ${action.name} is fine`
          : result.problems.join('; ').slice(0, 140),
      })
    } else if (action.do === 'propose') {
      await apply.propose(action)
      report.proposals++
      const path = action.path
      held = { ...held, [path]: { why: action.why, oursHash: hashOf(await oursOf(path)) } }
      continue
    }
    report.applied++
  }
  return { ...state, held }
}

async function takeIn(
  ports: SyncPorts,
  state: SyncState,
  theirs: string | null,
  report: SyncReport,
): Promise<SyncState> {
  if (theirs === null) return state
  const { repo } = ports
  const desired = await ports.desired()
  const oursOf = async (path: string) => desired.get(path) ?? (await repo.read(path, 'main'))
  let next = state
  for (const entry of await repo.commitsIn(state.base, theirs)) {
    // The server's own commits are not read back.
    if (entry.authorEmail === BOT_EMAIL || entry.committerEmail === BOT_EMAIL) continue
    const commit = await inboundOf(repo, entry.sha, 'main')
    if (!commit) continue
    const who = await ports.who({ email: entry.authorEmail, name: entry.authorName })
    next = await carryOut(ports, planInbound(commit, who, ports.rights), report, next, oursOf)
  }
  return next
}

async function takeInDrafts(
  ports: SyncPorts,
  state: SyncState,
  heads: ReadonlyMap<string, string>,
  theirs: string | null,
  report: SyncReport,
): Promise<SyncState> {
  const { repo } = ports
  let next = state
  const seen = { ...state.seen }
  for (const [branch, sha] of heads) {
    if (branch === 'main' || seen[branch] === sha || branch.startsWith('tade/')) continue
    const from = theirs === null ? null : await repo.mergeBase(theirs, sha)
    for (const entry of await repo.commitsIn(from, sha)) {
      if (entry.authorEmail === BOT_EMAIL) continue
      const commit = await inboundOf(repo, entry.sha, branch)
      if (!commit) continue
      const who = await ports.who({ email: entry.authorEmail, name: entry.authorName })
      // Only drafts: what is not a persona or a template waits for `main`.
      const actions = planInbound(commit, who, ports.rights).filter(
        (a) => a.do === 'draft' || a.do === 'propose',
      )
      next = await carryOut(ports, actions, report, next, async () => null)
    }
    seen[branch] = sha
  }
  return { ...next, seen }
}

async function writeOut(
  ports: SyncPorts,
  state: SyncState,
  base: string | null,
  ourHead: string | null,
  theirs: string | null,
  report: SyncReport,
): Promise<{ commit: string | null; state: SyncState }> {
  const { repo } = ports
  const desired = new Map(await ports.desired())
  for (const path of (await repo.files('main', 'knowledge')).keys()) {
    if (!desired.has(path)) desired.set(path, (await repo.read(path, 'main')) ?? '')
  }
  const writes: { path: string; content: string }[] = []
  const conflicts: { path: string; content: string }[] = []
  const held = { ...state.held }
  const proposed = { ...state.proposed }
  for (const [path, ours] of desired) {
    const place = placeOf(path)
    if (
      place.folder === 'never' ||
      place.folder === 'later' ||
      place.folder === 'record' ||
      place.folder === 'other'
    )
      continue
    const hold = held[path]
    let isHeld = false
    if (hold) {
      if (hold.oursHash !== hashOf(ours)) delete held[path]
      else {
        isHeld = true
        report.held.push(path)
      }
    }
    const sides = {
      base: base === null ? null : await repo.read(path, base),
      ours,
      theirs: theirs === null ? null : await repo.read(path, theirs),
      held: isHeld,
    }
    const choice = decide(place, sides)
    if (choice === 'write') writes.push({ path, content: ours })
    else if (choice === 'pull-request') {
      if (proposed[path] !== hashOf(ours)) conflicts.push({ path, content: ours })
    } else if (proposed[path] !== undefined && choice === 'same') delete proposed[path]
  }

  if (conflicts.length > 0 && theirs !== null) {
    const branch = `tade/sync-${ports.now()}`
    const tree = await repo.treeWith(
      theirs,
      conflicts.map((c) => ({ path: c.path, content: c.content })),
    )
    const sha = await repo.commitTree(
      tree,
      [theirs],
      `The server's side of ${conflicts.map((c) => c.path).join(', ')}\n\nBoth sides changed it, and the server never overwrites yours.`,
      ports.now(),
    )
    const pushed = await repo.push(sha, branch)
    if (pushed.ok) {
      for (const c of conflicts) proposed[c.path] = hashOf(c.content)
      report.pullRequests.push(branch)
      await ports.apply.openPullRequest({
        branch,
        title: `Tade’s side of ${conflicts.map((c) => c.path).join(', ')}`,
        body: 'Both sides changed these since they last agreed. Merge to take the server’s version; close to keep yours.',
        paths: conflicts.map((c) => c.path),
      })
    }
  }

  const next: SyncState = { ...state, held, proposed }
  if (writes.length === 0) {
    // Nothing to write over their side; still bring `main` up to theirs, or push what is ahead.
    if (theirs === null) return { commit: ourHead, state: next }
    if (ourHead === null || (await repo.isAncestor(ourHead, theirs))) {
      if (ourHead !== theirs) {
        await repo.advance(theirs, ourHead)
      }
      return { commit: null, state: next }
    }
    if (await repo.isAncestor(theirs, ourHead)) return { commit: ourHead, state: next }
  }
  const tree = await repo.treeWith(theirs, writes)
  // Joined, never rebased: whichever side is behind is an ancestor of the other.
  let parents: string[]
  if (ourHead === null) parents = theirs === null ? [] : [theirs]
  else if (theirs === null) parents = [ourHead]
  else if (await repo.isAncestor(ourHead, theirs)) parents = [theirs]
  else if (await repo.isAncestor(theirs, ourHead)) parents = [ourHead]
  else parents = [ourHead, theirs]
  const named = writes
    .map((w) => w.path)
    .join(', ')
    .slice(0, 200)
  const message = writes.length > 0 ? `Sync with GitHub: ${named}` : 'Sync with GitHub'
  const commit = await repo.commitTree(tree, parents, message, ports.now())
  return { commit, state: next }
}
