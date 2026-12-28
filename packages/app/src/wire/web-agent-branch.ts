import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  branchOfTask,
  noAttributionFor,
  projectDir,
  type Queued,
  TASK_BRANCH_PREFIX,
  taskFolder,
} from '@tade/core'
import { git, resolveBase, taskFolderOf } from '@tade/status'
import { type BranchCall, byOf, type From, Moved, NotThere, type Outcome } from '@tade/web'
import { agentBranch, renameIn } from '../checkout-write.ts'
import { why } from './context.ts'
import { branchRev } from './web-plain-work.ts'
import { gone, treeAt } from './web-trees.ts'

// The branch of one agent that has a folder of its own, renamed from a page.
// Git's own rename, which forces nothing, and nothing is pushed.
//
// **A name somebody else may go by stays**: one that is pushed, has a review, or
// that queued work begins from. And so does one Tade finds the task by: what
// the task would be found as is worked out by the rule that finds it
// (`taskFolderOf`), before anything is renamed. What could not be asked is not
// renamed.

/** An agent with a folder of its own, as the window's last look has it. */
export interface AgentFolder {
  task: string
  title: string
  worktree: string
  /** Whether the last look at its work found a review. */
  review: boolean
}

export interface AgentBranchDoors {
  home: string
  config: Parameters<typeof treeAt>[0]['config']
  folders(project: string): readonly AgentFolder[]
  queued(): readonly { task: string; start: Pick<Queued['start'], 'from'> }[]
  client: {
    /** Written down: what the branch is called is how a restored home finds it. */
    branchRenamed(req: { task: string; branch: string; was: string; by: string }): Promise<void>
  }
  moved(): void
}

export interface AgentBranch {
  task: string
  title: string
  root: string
  branch: string
  head: string
  /** Why it may not be renamed, as a page that was not asked anything can say it. */
  off: string
}

/** The agents of a project that have a folder of their own, with the branch each is on now. */
export async function agentBranches(
  doors: AgentBranchDoors,
  project: string,
): Promise<AgentBranch[]> {
  const all = await Promise.all(doors.folders(project).map((one) => look(doors, project, one)))
  return all.filter((one) => one !== null)
}

async function look(
  doors: AgentBranchDoors,
  project: string,
  one: AgentFolder,
): Promise<AgentBranch | null> {
  const live = { worktreeOf: () => one.worktree, baseOf: () => null }
  const tree = await treeAt(
    { config: doors.config, live: () => live as never },
    { project, task: one.task },
  )
  if (tree === null || tree.head.shared) return null
  const { branch, head } = tree.head
  const off = await offFor(doors, { ...one, root: tree.root, branch })
  return { task: one.task, title: one.title, root: tree.root, branch, head, off }
}

async function offFor(
  doors: AgentBranchDoors,
  one: AgentFolder & { root: string; branch: string },
): Promise<string> {
  if (one.branch === '') return 'It is on no branch.'
  if (
    !one.branch.startsWith(TASK_BRANCH_PREFIX) &&
    one.branch !== (await branchOfTask(doors.home, one.task))
  )
    return 'Tade did not make that branch.'
  if (one.review) return 'It has a review.'
  const waits = doors.queued().find((each) => each.start.from === one.branch)
  if (waits !== undefined) return `${waits.task} is queued to begin from it.`
  const [refs, upstream, base] = await Promise.all([
    git(one.root, ['for-each-ref', '--format=%(refname)', 'refs/remotes/']),
    git(one.root, ['config', '--get', `branch.${one.branch}.merge`]),
    resolveBase(one.root),
  ])
  if (!refs.ok || upstream.timedOut === true) return 'Git could not say whether it is pushed.'
  if (refs.stdout.split('\n').some((ref) => ref.endsWith(`/${one.branch}`))) return 'It is pushed.'
  // A branch made from the base follows the base: that is not it being pushed.
  const follows = upstream.stdout.trim().replace(/^refs\/heads\//, '')
  const isBase = base !== null && (base.ref === follows || base.ref.endsWith(`/${follows}`))
  return follows === '' || isBase ? '' : `It is pushed as ${follows}.`
}

/** How long one remote has to say whether a branch is on it. */
const ASK_MS = 15_000

/** Why a remote keeps it from being renamed, or an empty string: asked of each, at the press. */
async function pushedSaid(root: string, from: string, to: string): Promise<string> {
  const remotes = await git(root, ['remote'])
  if (!remotes.ok) return 'Git could not say whether it is pushed.'
  const names = remotes.stdout.split('\n').filter((name) => name !== '')
  const heads = [from, to].map((name) => `refs/heads/${name}`)
  const said = await Promise.all(
    names.map(async (name) => {
      const out = await git(root, ['ls-remote', '--heads', '--', name, ...heads], ASK_MS)
      if (!out.ok) return `${name} could not be asked whether it is pushed, so it is not renamed.`
      if (out.stdout.includes(`\t${heads[0]}\n`)) return `It is pushed to ${name}.`
      return out.stdout.trim() === '' ? '' : `${name} has a branch called that already.`
    }),
  )
  return said.find((one) => one !== '') ?? ''
}

/** Whether Tade would still find the task, and as itself, with its folder on `branch`. */
async function keeps(
  doors: AgentBranchDoors,
  project: string,
  one: { task: string; worktree: string },
  branch: string,
): Promise<boolean> {
  const folders = new Set(
    (await readdir(join(projectDir(doors.home, project), 'tasks')).catch(gone)) ?? [],
  )
  const found = taskFolderOf(project, branch, one.worktree, (folder) => folders.has(folder))
  return branch.startsWith(TASK_BRANCH_PREFIX) && found?.folder === taskFolder(one.task)
}

export async function renameAgentBranch(
  doors: AgentBranchDoors,
  call: BranchCall,
  from: From,
  said: (words: string) => string,
): Promise<Outcome> {
  const one = doors.folders(call.project).find((each) => each.task === call.task)
  const now = one === undefined ? null : await look(doors, call.project, one)
  if (one === undefined || now === null) {
    throw new NotThere(`${call.task} has no folder of its own here`)
  }
  const rev = branchRev(now)
  if (rev !== call.was) throw new Moved(`${call.task} is on another branch or commit now`, rev)
  const no = (words: string): Outcome => ({ did: false, rev, said: said(words) })
  if (now.off !== '') return no(now.off)
  const plain = noAttributionFor(doors.config(), call.project)
  const to = agentBranch(call.branch, plain)
  if (to === now.branch) return no('It is called that already.')
  const there = await git(now.root, ['show-ref', '--verify', '--quiet', `refs/heads/${to}`])
  if (there.ok) return no('There is a branch called that already.')
  // A plain name is kept in the task's file, which is what finds it (`branchRenamed`).
  if (to.startsWith(TASK_BRANCH_PREFIX) && !(await keeps(doors, call.project, one, to))) {
    return no('Tade would not find its task by that name.')
  }
  const pushed = await pushedSaid(now.root, now.branch, to)
  if (pushed !== '') return no(pushed)
  const out = await renameIn(now.root, now.branch, to)
  if (!out.ok) return no(out.said)
  try {
    const { task } = call
    await doors.client.branchRenamed({ task, branch: to, was: now.branch, by: byOf(from) })
  } catch (err) {
    // Not written down, it is put back as it was.
    const back = await renameIn(now.root, to, now.branch)
    doors.moved()
    return no(
      back.ok
        ? `It is not renamed: ${why(err)}`
        : `It is renamed to ${to}, and that could not be written down: ${why(err)}`,
    )
  }
  doors.moved()
  const after = await look(doors, call.project, one)
  return {
    did: true,
    rev: after === null ? rev : branchRev(after),
    said: said(`Its branch is ${to}.`),
  }
}
