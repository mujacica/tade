import type { Asker, Config } from '@tade/core'
import { git } from '@tade/status'
import {
  type BranchCall,
  byOf,
  cleanAway,
  type From,
  Moved,
  NotThere,
  type Outcome,
  type RetellCall,
  type TimerCall,
} from '@tade/web'
import type { Workbench } from '@tade/workbench'
import { branchesIn } from '../checkout-look.ts'
import { pullIn, renameIn, switchIn, type Wrote } from '../checkout-write.ts'
import type { ScheduleView } from '../model.ts'
import { why } from './context.ts'
import { setScheduleSize } from './schedule-size.ts'
import { type AgentBranchDoors, renameAgentBranch } from './web-agent-branch.ts'
import {
  type BranchesShown,
  branchRev,
  type Found,
  linesSaying,
  type QueuedShown,
  queuedRev,
  SEARCH_BYTES,
  SEARCH_FILES,
  timerRev,
  waitsTyped,
} from './web-plain-work.ts'
import { gone, openedIn, treeAt, within } from './web-trees.ts'

// What the queued work, schedules, branches and search screens read past what
// the window holds, and what they press. Each press goes through the door the
// window's own menu goes through, once the thing is still as the screen had it.

export interface WorkDoors extends Omit<AgentBranchDoors, 'client'> {
  config(): Config
  queued(): readonly QueuedShown[]
  schedules(): readonly ScheduleView[]
  /** How many agents work in a project's own folder. */
  agentsIn(project: string): number
  client: AgentBranchDoors['client'] &
    Pick<Workbench, 'schedules' | 'setSchedule'> & {
      changeQueued(req: {
        task: string
        change: 'after' | 'retell'
        after?: { task: string; why: string }[]
        replace?: boolean
        prompt?: string
        by: Asker
      }): Promise<unknown>
      changeSchedule(req: {
        id: string
        change: 'rename' | 'remove'
        by: string
        name?: string
      }): Promise<unknown>
    }
  runNow(id: string): Promise<string>
  /** A branch moved: the window looks again. */
  moved(): void
}

type Said = (words: string) => string

export async function timer(
  doors: WorkDoors,
  call: TimerCall,
  from: From,
  said: Said,
): Promise<Outcome> {
  const find = () => doors.schedules().find((one) => one.id === call.clock)
  const one = find()
  if (one === undefined || one.project !== call.project) {
    throw new NotThere(`${call.project} has no schedule called ${call.clock}`)
  }
  const now = timerRev(one)
  if (now !== call.was) throw new Moved(`${one.name} has changed since that screen was drawn`, now)
  try {
    if (call.change === 'run') {
      return { did: true, rev: now, said: said(await doors.runNow(one.id)) }
    }
    if (call.change === 'size') {
      if (!call.size || one.size === undefined)
        throw new NotThere(`${one.name} does not make agents`)
      if (one.size === call.size)
        return { did: false, rev: now, said: `It already makes ${call.size} tasks.` }
      await setScheduleSize(doors.client, one.id, call.size, byOf(from))
      const kept = find()
      return {
        did: true,
        rev: kept ? timerRev(kept) : now,
        said: `${one.name} will make ${call.size} tasks.`,
      }
    }
    if (call.change === 'rename' && one.name === call.name.trim()) {
      return { did: false, rev: now, said: 'It is called that already.' }
    }
    await doors.client.changeSchedule({
      id: one.id,
      change: call.change,
      by: byOf(from),
      ...(call.change === 'rename' ? { name: call.name.trim() } : {}),
    })
  } catch (err) {
    return { did: false, rev: now, said: said(why(err)) }
  }
  const after = find()
  return {
    did: true,
    rev: after === undefined ? 'gone' : timerRev(after),
    said: call.change === 'remove' ? 'It is removed.' : 'It is renamed.',
  }
}

export async function retell(
  doors: WorkDoors,
  call: RetellCall,
  from: From,
  said: Said,
): Promise<Outcome> {
  const one = doors.queued().find((each) => each.task === call.task)
  if (one === undefined) throw new NotThere(`${call.task} is not queued any more`)
  const now = queuedRev(one.start)
  if (now !== call.was) throw new Moved(`${call.task} has changed since that screen was drawn`, now)
  const by = byOf(from) as Asker
  const waits = waitsTyped(call.words, one.start.after, call.project)
  const same =
    call.change === 'told'
      ? call.words === one.start.prompt
      : waits.length === one.start.after.length &&
        waits.every((wait, n) => wait.task === one.start.after[n]?.task)
  if (same) return { did: false, rev: now, said: 'It says that already.' }
  try {
    const start = await doors.client.changeQueued(
      call.change === 'told'
        ? { task: call.task, change: 'retell', prompt: call.words, by }
        : { task: call.task, change: 'after', after: waits, replace: true, by },
    )
    return {
      did: true,
      rev: queuedRev({ ...one.start, ...(start as QueuedShown['start'] | null) }),
      said: 'It is changed.',
    }
  } catch (err) {
    return { did: false, rev: now, said: said(why(err)) }
  }
}

/** What a project's own folder is on, or null where it could not be read. */
export async function branchesOf(
  doors: Pick<WorkDoors, 'config' | 'agentsIn'>,
  project: string,
): Promise<(BranchesShown & { root: string }) | null> {
  const tree = await treeAt({ config: doors.config, live: () => null }, { project, task: '' })
  if (tree === null) return null
  return {
    project,
    root: tree.root,
    branch: tree.head.branch,
    head: tree.head.head,
    agents: doors.agentsIn(project),
    branches: await branchesIn(tree.root),
  }
}

export async function branch(
  doors: WorkDoors,
  call: BranchCall,
  from: From,
  said: Said,
): Promise<Outcome> {
  if (call.task !== '') return renameAgentBranch(doors, call, from, said)
  const now = await branchesOf(doors, call.project)
  if (now === null) throw new NotThere(`${call.project} has no folder here that can be read`)
  const rev = branchRev(now)
  if (rev !== call.was) throw new Moved(`${call.project} is on another branch or commit now`, rev)
  const there = now.branches.some((one) => one.name === call.branch)
  if (call.change === 'switch' && !there) {
    throw new NotThere(`there is no branch called ${call.branch}`)
  }
  if ((call.change === 'new' || call.change === 'rename') && there) {
    return { did: false, rev, said: 'There is a branch called that already.' }
  }
  if ((call.change === 'rename' || call.change === 'pull') && now.branch === '') {
    return { did: false, rev, said: 'It is on no branch.' }
  }
  const out = await pressed(now, call)
  const after = await branchesOf(doors, call.project)
  doors.moved()
  return {
    did: out.ok,
    rev: after === null ? rev : branchRev(after),
    said: out.ok
      ? call.change === 'pull'
        ? `${now.branch} is up to date.`
        : `It is on ${said(after?.branch ?? call.branch)}.`
      : said(out.said),
  }
}

function pressed(now: BranchesShown & { root: string }, call: BranchCall): Promise<Wrote> {
  if (call.change === 'pull') return pullIn(now.root)
  if (call.change === 'rename') return renameIn(now.root, now.branch, call.branch)
  return switchIn(now.root, call.branch, call.change === 'new')
}

/**
 * Words found in a project's files. **What is matched is what is sent**: git
 * says which files to look at, each is read and cleaned whole, and only the
 * cleaned words are looked through, so a search cannot answer whether a key is
 * there.
 */
export async function searched(
  config: () => Config,
  project: string,
  find: string,
  known: readonly string[],
): Promise<{ files: Found[]; more: boolean } | null> {
  const tree = await treeAt({ config, live: () => null }, { project, task: '' })
  if (tree === null) return null
  const out = await git(tree.root, [
    'grep',
    '-l',
    '-z',
    '-I',
    '-i',
    '-F',
    '--no-color',
    '--untracked',
    '-e',
    find,
  ])
  // Exit 1 is nothing found, which is an answer: anything else is not one.
  if (!out.ok && (out.timedOut === true || out.stderr.trim() !== '')) return null
  const files: Found[] = []
  for (const path of out.stdout.split('\0')) {
    if (path === '') continue
    if (files.length === SEARCH_FILES) return { files, more: true }
    const lines = await linesIn(tree.root, path, find, known)
    if (lines.length > 0) files.push({ path, lines })
  }
  return { files, more: false }
}

async function linesIn(root: string, path: string, find: string, known: readonly string[]) {
  const real = await within(root, path)
  if (real === null) return []
  const file = await openedIn(real).catch(gone)
  if (file === null) return []
  let text = ''
  try {
    const is = await file.stat()
    if (!is.isFile() || is.size > SEARCH_BYTES) return []
    text = await file.readFile('utf8')
  } finally {
    await file.close()
  }
  return linesSaying((await cleanAway(text, known)).text, find)
}
