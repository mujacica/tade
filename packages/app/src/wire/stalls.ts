import {
  answersFor,
  type Config,
  type DoneRule,
  type EventInput,
  type PushMode,
  pushFor,
  type StallFacts,
  type Stalls as StallsFound,
  stallLine,
  stallsOf,
  stallsToTell,
  UNPUSHED_MS,
  type UnpushedBranch,
  workspaceFor,
} from '@tade/core'
import { git } from '@tade/status'
import type { Live } from '../live.ts'
import { withTranscript } from '../model.ts'
import { tadeDid } from '../transcript.ts'
import type { Wiring } from './context.ts'
import { wireAbout } from './talk-wire.ts'

// Work that stopped moving, said (core's `stalls.ts`): on the heart's beat, so
// a Tade Server's held Tade — which nobody sits at — looks as a window does,
// and a plain local Tade looks the same way.
//
// **Cheap, and rarely.** The four questions are a fold over what the queue
// already holds, asked at most once a minute (`STALLS_EVERY_MS`), and the one
// that needs git — finished work on no remote — asks it at most once an hour
// (`UNPUSHED_EVERY_MS`), one program at a time, each with git's own deadline,
// at most `MOST_BRANCHES` branches a look, and only for work finished long
// enough ago to be said at all. The beat never waits on any of it.
//
// **Said once per occurrence, and the journal says which.** Each finding is a
// `stall_found` line the first time it is found and a `gone` one when it
// stops; what is new is read out of those lines (`stallsToTell`), so a window
// opened again does not say again what it said before it closed. The line is
// what tells the orchestrator (`eventNews`, as the heart hears it), so one
// line is one note — and a server's line travels on its `tasks` stream to the
// person's own machine, where it is told to their orchestrator too
// (`wire/servers.ts`).

/** How often the stalls are looked for: a minute, against thresholds of hours. */
export const STALLS_EVERY_MS = 60_000

/** How often finished work is asked of git for commits no remote has. */
export const UNPUSHED_EVERY_MS = 60 * 60_000

/** The most branches one look asks git about: the most recently finished first. */
export const MOST_BRANCHES = 20

/** What looking needs of the rest of the window. */
export interface StallsDeps {
  /** Agents about to take a slot that no run lists yet (`Agents.comingBack`), as the queue counts them. */
  comingBack(): readonly string[]
}

export class Stalls {
  private readonly wire: Wiring
  private readonly deps: StallsDeps
  private lookedAt = Number.NEGATIVE_INFINITY
  private unpushedAt = Number.NEGATIVE_INFINITY
  /** What git last said of finished work's branches; absent before it has been asked. */
  private unpushed: UnpushedBranch[] | undefined
  private looking: Promise<void> | null = null
  /**
   * What this window has written, by key: said or gone. The journal says the
   * same once the line comes back to it, and this stops a look in between
   * writing it twice.
   */
  private readonly written = new Map<string, 'said' | 'gone'>()
  /** Why the last look could not be made or written down, once said; null while it can. */
  private trouble: string | null = null

  constructor(wire: Wiring, deps: StallsDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** The beat: a look, where one is due and none is under way. Returns at once. */
  beat(now: number): void {
    const live = this.wire.live
    // Before the first look has landed, the whole-history lists may not be
    // read: every finding would be new, and some of them wrong.
    if (!live?.hasLooked || this.looking || now - this.lookedAt < STALLS_EVERY_MS) return
    this.lookedAt = now
    this.looking = this.look(live, now)
      .then(() => {
        this.trouble = null
      })
      .catch((err: unknown) => this.troubled(err))
      .finally(() => {
        this.looking = null
      })
  }

  /** The look under way, if any, finished. */
  async settled(): Promise<void> {
    await this.looking
  }

  private async look(live: Live, now: number): Promise<void> {
    if (now - this.unpushedAt >= UNPUSHED_EVERY_MS) {
      this.unpushedAt = now
      this.unpushed = await unpushedOf(live, this.wire.opts.config, now)
    }
    const found = stallsOf(this.factsOf(live), now)
    await this.tell(found, live)
  }

  /** Everything the questions read, out of what the queue already holds. */
  private factsOf(live: Live): StallFacts {
    const config = this.wire.opts.config
    const queue = live.queueFacts()
    const limits = new Map<string, number>()
    for (const project of Object.keys(config.projects)) {
      const most = answersFor(config, project).max_parallel
      if (most) limits.set(project, most)
    }
    const rules = new Map<string, { done: DoneRule; push: PushMode }>()
    for (const [task, up] of live.upstream) {
      rules.set(task, { done: up.done, push: pushFor(config, projectOf(task), up.workspace).mode })
    }
    const created = new Map<string, number>()
    for (const project of live.world?.projects ?? []) {
      for (const task of project.tasks) {
        const at = Date.parse(task.created)
        if (Number.isFinite(at)) created.set(task.id, at)
      }
    }
    return {
      queued: live.queued,
      queue,
      limits,
      // Who holds a slot, as the queue counts it (`wire/queue.ts`).
      running: [
        ...this.wire.opts.client.runs().map((run) => run.task as string),
        ...this.deps.comingBack(),
      ],
      turns: live.closesOwed,
      rules,
      created,
      ...(this.unpushed ? { unpushed: this.unpushed } : {}),
    }
  }

  /** Write down what is new and what has gone; say what is new in the conversation. */
  private async tell(look: StallsFound, live: Live): Promise<void> {
    const { tell, gone } = stallsToTell(look, live.queueFacts().events)
    for (const stall of gone) {
      if (this.written.get(stall.key) === 'gone') continue
      await this.write(stallLine(stall, true))
      this.written.set(stall.key, 'gone')
    }
    let said = false
    for (const stall of tell) {
      if (this.written.get(stall.key) === 'said') continue
      await this.write(stallLine(stall))
      this.written.set(stall.key, 'said')
      const on = wireAbout(this.wire, stall.project)
      on.put(withTranscript(on.state, tadeDid(on.state.transcript, stall.says, on.now())))
      said = true
    }
    if (said) this.wire.draw()
  }

  private async write(line: EventInput): Promise<void> {
    await this.wire.opts.client.log.append(line)
  }

  /** Say what went wrong, once for as long as it keeps going wrong the same way. */
  private troubled(err: unknown): void {
    const why = err instanceof Error ? err.message : String(err)
    if (why === this.trouble) return
    this.trouble = why
    this.wire.put(
      withTranscript(
        this.wire.state,
        tadeDid(
          this.wire.state.transcript,
          `could not look for work that has stopped moving: ${why}`,
          this.wire.now(),
        ),
      ),
    )
    this.wire.draw()
  }
}

const projectOf = (task: string): string => task.slice(0, Math.max(0, task.indexOf('/')))

/**
 * Finished work's branches, and how many commits on each no remote has.
 *
 * Only work finished at least `UNPUSHED_MS` ago is asked about, since nothing
 * sooner could be said. Per project, one `for-each-ref` says which branches
 * are still there and whether it has any remote at all — a repository with
 * none has nowhere to push, which is somebody's choice, and is not asked — and
 * then one `rev-list --count` per branch. A branch git could not answer for is
 * `null`, which is not none.
 */
async function unpushedOf(live: Live, config: Config, now: number): Promise<UnpushedBranch[]> {
  const byBranch = new Map<
    string,
    { project: string; branch: string; tasks: string[]; at: number }
  >()
  for (const [task, done] of live.queueFacts().finished) {
    const at = Date.parse(done.at)
    if (!Number.isFinite(at) || now - at <= UNPUSHED_MS) continue
    const branch = live.upstream.get(task)?.branch
    const project = projectOf(task)
    if (!branch || !config.projects[project]?.root) continue
    const key = `${project}\0${branch}`
    const one = byBranch.get(key) ?? { project, branch, tasks: [], at }
    one.tasks.push(task)
    one.at = Math.max(one.at, at)
    byBranch.set(key, one)
  }
  const wanted = [...byBranch.values()].sort((a, b) => b.at - a.at).slice(0, MOST_BRANCHES)
  const refs = new Map<string, { heads: Set<string>; remotes: boolean } | null>()
  const out: UnpushedBranch[] = []
  for (const one of wanted) {
    const root = config.projects[one.project]?.root ?? ''
    if (!refs.has(root)) refs.set(root, await refsOf(root))
    const known = refs.get(root)
    const push = pushFor(config, one.project, workspaceFor(config, one.project)).mode
    const base = { project: one.project, branch: one.branch, tasks: one.tasks, push }
    if (known === null || known === undefined) {
      out.push({ ...base, commits: null })
      continue
    }
    // Nowhere to push, or the branch is gone — merged and deleted, most often.
    if (!known.remotes || !known.heads.has(one.branch)) continue
    const counted = await git(root, [
      'rev-list',
      '--count',
      `refs/heads/${one.branch}`,
      '--not',
      '--remotes',
    ])
    const commits = Number.parseInt(counted.stdout.trim(), 10)
    out.push({ ...base, commits: counted.ok && Number.isFinite(commits) ? commits : null })
  }
  return out
}

/** A repository's branches, and whether it has any remote-tracking refs; null where git could not say. */
async function refsOf(root: string): Promise<{ heads: Set<string>; remotes: boolean } | null> {
  const listed = await git(root, [
    'for-each-ref',
    '--format=%(refname)',
    'refs/heads',
    'refs/remotes',
  ])
  if (!listed.ok) return null
  const heads = new Set<string>()
  let remotes = false
  for (const ref of listed.stdout.split('\n')) {
    if (ref.startsWith('refs/heads/')) heads.add(ref.slice('refs/heads/'.length))
    else if (ref.startsWith('refs/remotes/')) remotes = true
  }
  return { heads, remotes }
}
