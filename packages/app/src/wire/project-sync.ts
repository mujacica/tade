import { runningIn, takeRunLock } from '@tade/checks-core'
import {
  afterGates,
  answeredAt,
  answersFor,
  type Config,
  FILES_TOLD,
  formerMergeStem,
  GATE_READS,
  type HeadMove,
  LINES_LOOKED_BACK,
  MERGE_READS,
  type MergeKnown,
  type MergesOf,
  mergeHad,
  mergeProposal,
  mergeStems,
  mergesKnown,
  namedBy,
  ORIGIN,
  openMerge,
  ownLines,
  printable,
  recordsDir,
  type SyncFacts,
  type ProjectSync as SyncMode,
  type SyncVerdict,
  shortSha,
  syncedNews,
  syncFor,
  syncVerdict,
  type Workspace,
} from '@tade/core'
import { lookSync, moveSync, type SyncLooked, type SyncLookOptions } from '@tade/status'
import { withTranscript } from '../model.ts'
import { problem, tadeDid } from '../transcript.ts'
import { saidLately, type Wiring } from './context.ts'
import { type Tellable, tellOrKeep } from './handed.ts'
import { putToOrchestrator } from './proposals.ts'
import { wireAbout } from './talk-wire.ts'

// Keeping each project's checkout in step with origin — core's six rules
// (`sync.ts`), status's git (`sync.ts` there), and here the rest: when to look,
// the checks lock across a move, the journal, the agents told, a parted branch
// made a proposal, and what is said.
//
// **The heart's, not the face's**, so a `tade serve` machine keeps its own
// checkout in step with nobody at it.
//
// **When.** Every project is looked at every `SYNC_EVERY_MS`, and at once when
// somebody asks (`poke`). Origin is fetched no oftener than `ORIGIN_EVERY_MS`,
// because that is the network. A wait — somebody mid-commit, a checks run —
// looks again after `SOON_MS`. A look that finds the same commits as the last
// finds nothing new: ancestry is kept by commit pair in status, so a quiet
// project asks git for its heads and no more.
//
// **Said once.** A refusal, a parted branch and a fetch that failed are each
// said in the strip once for as long as they stay the same, and a refusal or a
// parted branch is written once as `project_sync_held`. A parted branch is one
// proposal at a time: while a merge of that branch waits, is parked or is
// worked, as the journal says (core's `merges.ts`), no other is made. **And
// one per parting**: one finished, declined or taken away is not proposed
// again for a commit on either side, only once the two came together and
// parted again, or the person asks (`merges.ts` has both).
//
// **A branch parting from origin's is a state, not a failure**: said as a
// notice, once when it parts, and again only when what is to be done about it
// changes — a new proposal — never because either side committed again, which
// moves the counts and nothing else. Merged, a look finds nothing parted and
// forgets it.
//
// **The merge goes onto the branch, never up for review** (`mergeProposal`):
// it is merged in a worktree, this checkout's branch is fast-forwarded to it,
// and that branch is pushed.

/** How often a project is looked at, whatever else happens. */
export const SYNC_EVERY_MS = 60_000

/** The least time between two fetches from origin for one project. */
export const ORIGIN_EVERY_MS = 5 * 60_000

/** How soon a look that had to wait looks again. */
export const SOON_MS = 10_000

/** One project as a look needs it: its checkout, and who works where in it. */
export interface SyncProject {
  name: string
  root: string
  /**
   * Each task and its folder here. `boxed` where its agent works in a box on
   * a server's node, on a branch of its own cut from the checkout: the
   * checkout moving changes nothing under it, so it is never told.
   */
  tasks: readonly { id: string; dir: string; boxed?: boolean }[]
}

/** What the subject needs of the rest of the window, named so a test can hand it over. */
export interface ProjectSyncDeps {
  home: string
  /** Every project here as status last looked, or null before the first look. */
  projects(): readonly SyncProject[] | null
  /** The project's answer (`syncFor`), read at each look. */
  mode(project: string): SyncMode
  /** Where that answer is written, the project's or its group's; the project's where nobody says. */
  modeAt?(project: string): string
  now(): number
  /** One line in the journal. */
  append(line: {
    type: 'project_synced' | 'project_sync_held'
    detail: Record<string, unknown>
  }): Promise<void>
  /**
   * An agent's checkout moved: said now where it is in a turn, or held until it is next told
   * something, so a push wakes nobody. Throws where no agent ever worked there.
   */
  moved(task: string, move: HeadMove): Promise<'told' | 'later'>
  /** Every merge proposed of this branch here, and what became of it (`mergesKnown`). */
  known(of: MergesOf): Promise<readonly MergeKnown[]>
  /** Whether agents in the project may push at all: its `push`, or `agents.push`, is not `never`. */
  pushes(project: string): boolean
  /** The merge a parted branch needs, made parked and put to the orchestrator: the task's id. */
  propose(req: {
    project: string
    slug: string
    title: string
    prompt: string
    context: string
    base: string
    /** The branch the merge is pushed onto, never put up for review. */
    merges: string
  }): Promise<string>
  /** Told the orchestrator with the next thing somebody says. */
  news(text: string, project: string): void
  /** Told the orchestrator now, after its turn. */
  tell(text: string, project: string): void
  /** Said in the strip as trouble. */
  say(text: string, project: string): void
  /** Said in the strip as news, not trouble: a state somebody may want to know about. */
  notice(text: string, project: string): void
  /** The person's own lines lately, for the tool's gate: the journal's `said`. */
  saidLately(): Promise<readonly string[]>
  /** The look and the move: status's, or a test's. */
  look?: (opts: SyncLookOptions) => Promise<SyncLooked>
  move?: typeof moveSync
}

/** How the rules are run: what is read, as which mode, and for whom. */
interface RunHow {
  fetchOrigin: boolean
  mode: SyncMode
  /** Somebody asked for it, rather than the beat. */
  asked: boolean
  /** The person named the project: a merge declined before may be proposed again. */
  again?: boolean
}

/** What one run of the rules came to, in a sentence somebody can act on. */
export interface SyncOutcome {
  verdict: SyncVerdict | null
  said: string
}

export class ProjectSync {
  private readonly deps: ProjectSyncDeps
  /** When each project was last looked at. */
  private readonly looked = new Map<string, number>()
  /** When origin was last fetched for each project. */
  private readonly fetched = new Map<string, number>()
  /** Projects owed a look on the next beat. */
  private readonly owed = new Set<string>()
  /** When a project that had to wait is looked at again. */
  private readonly again = new Map<string, number>()
  /** One run at a time per project, the tool's after the beat's. */
  private readonly turns = new Map<string, Promise<unknown>>()
  /** What each project was last held for, so it is written and said once. */
  private readonly held = new Map<string, string>()
  /** The commit each project was last said to be able to move to, under `ask`. */
  private readonly asked = new Map<string, string>()
  /** What each project's look could not do, said once. */
  private readonly troubled = new Map<string, string>()
  private readonly busy = new Set<string>()

  constructor(deps: ProjectSyncDeps) {
    this.deps = deps
  }

  /** One project — or every project, unnamed — looked at on the next beat. */
  poke(project?: string): void {
    for (const one of project === undefined ? (this.deps.projects() ?? []) : [{ name: project }]) {
      this.owed.add(one.name)
    }
  }

  /** The beat: every project that is due, looked at. The promise is what it started, which nothing that draws waits on. */
  beat(): Promise<void> {
    const now = this.deps.now()
    const started: Promise<unknown>[] = []
    for (const project of this.deps.projects() ?? []) {
      if (this.busy.has(project.name)) continue
      const last = this.looked.get(project.name)
      const again = this.again.get(project.name)
      const due =
        last === undefined ||
        now - last >= SYNC_EVERY_MS ||
        this.owed.has(project.name) ||
        (again !== undefined && now >= again)
      if (!due) continue
      this.owed.delete(project.name)
      this.again.delete(project.name)
      const origin = now - (this.fetched.get(project.name) ?? Number.NEGATIVE_INFINITY)
      // What it came to is said by the run itself; the beat waits only for it to end.
      void this.run(project.name, {
        fetchOrigin: origin >= ORIGIN_EVERY_MS,
        mode: this.deps.mode(project.name),
        asked: false,
      })
      started.push(this.turns.get(project.name) ?? Promise.resolve())
    }
    return Promise.all(started).then(() => {})
  }

  /**
   * The orchestrator's `tade_project_sync`: the rules now, origin fetched
   * first. Where the project says `ask` or `off`, only on a line of the
   * person's naming it — the line is the asking. Under `origin`, nothing need
   * be said; a line of theirs naming it proposes a declined merge again.
   */
  async now(req: { project: string; said?: string }): Promise<string> {
    const project = (this.deps.projects() ?? []).find((one) => one.name === req.project)
    if (!project) {
      throw new Error(
        `There is no project called ${req.project || '(none named)'} open here, or Tade has not looked at it yet.`,
      )
    }
    const mode = this.deps.mode(req.project)
    const at = this.modeAt(req.project)
    const said = req.said?.trim() ?? ''
    // On a line of theirs, a merge declined before is proposed again (`merges.ts`).
    const named =
      said !== '' &&
      namedBy({ path: req.project, title: req.project }, await this.deps.saidLately()) !== null
    if (mode !== 'origin') {
      if (said === '') {
        throw new Error(
          `${at} is ${mode}, so ${req.project} is moved only when somebody asks for it. Pass what they said, word for word.`,
        )
      }
      if (!named) {
        throw new Error(
          `Nothing they have said names ${req.project}, and ${at} is ${mode}, so I will not move it. Ask them plainly, naming the project.`,
        )
      }
    }
    const outcome = await this.run(req.project, {
      fetchOrigin: true,
      mode: 'origin',
      asked: true,
      again: named,
    })
    return outcome.said
  }

  private modeAt(project: string): string {
    return this.deps.modeAt?.(project) ?? `projects.${project}.sync`
  }

  /** The rules over one project, after any run already going on it. */
  run(name: string, how: RunHow): Promise<SyncOutcome> {
    const next = (this.turns.get(name) ?? Promise.resolve()).then(() => this.once(name, how))
    // The next run goes after this one however it ended; a failure is told to
    // whoever asked for this one, and said in the strip whoever that was.
    this.turns.set(
      name,
      next.then(
        () => {},
        (err: unknown) =>
          this.troubles(
            name,
            `keeping ${name} in step: ${err instanceof Error ? err.message : String(err)}`,
          ),
      ),
    )
    return next
  }

  private async once(name: string, how: RunHow): Promise<SyncOutcome> {
    const project = (this.deps.projects() ?? []).find((one) => one.name === name)
    if (!project) return { verdict: null, said: `${name} is not open here.` }
    this.busy.add(name)
    try {
      if (how.fetchOrigin) this.fetched.set(name, this.deps.now())
      const opts: SyncLookOptions = {
        project: name,
        root: project.root,
        fetchOrigin: how.fetchOrigin,
        tasks: project.tasks,
      }
      const look = this.deps.look ?? lookSync
      // At most twice: the second where a merge was about to be proposed on
      // what origin said a while ago, with origin fetched afresh — a parting
      // that was only a stale origin is not proposed.
      for (let fresh = how.fetchOrigin; ; fresh = true) {
        const first = await look({ ...opts, fetchOrigin: fresh })
        this.troubles(name, first.troubles.length === 0 ? null : first.troubles.join('; '))
        const verdict = syncVerdict(first.facts, how.mode, this.modeAt(name))
        if (verdict.kind !== 'move') {
          const outcome = await this.decided(project, first.facts, verdict, how, fresh)
          if (outcome !== null) return outcome
          this.fetched.set(name, this.deps.now())
          continue
        }
        if (verdict.byRef) return await this.moved(project, first.facts, verdict)
        return await this.underLock(project, { ...opts, fetchOrigin: false }, how)
      }
    } finally {
      this.looked.set(name, this.deps.now())
      this.busy.delete(name)
    }
  }

  /**
   * Rule 5: the move under the project's checks lock, so no suite sees half
   * of it — and the look taken again under it, because the tree may have
   * changed while it was asked for.
   */
  private async underLock(
    project: SyncProject,
    opts: SyncLookOptions,
    how: RunHow,
  ): Promise<SyncOutcome> {
    const records = recordsDir(this.deps.home, project.name)
    const lock = await takeRunLock(records, `keeping ${project.name}'s branch in step`)
    if ('held' in lock) {
      const since = lock.held.at ? ` since ${lock.held.at}` : ''
      return this.waited(
        project.name,
        `checks are running in ${project.root} (${lock.held.what || 'a run'}${since}), and no suite may see half a move`,
      )
    }
    try {
      const running = await runningIn(records)
      if (running !== null) {
        return this.waited(
          project.name,
          `checks are running in ${project.root} for ${shortSha(running.commit)}, and no suite may see half a move`,
        )
      }
      const again = await (this.deps.look ?? lookSync)(opts)
      const verdict = syncVerdict(again.facts, how.mode)
      if (verdict.kind !== 'move') {
        // Never null with nothing to look again with.
        return (
          (await this.decided(project, again.facts, verdict, how, true)) ?? { verdict, said: '' }
        )
      }
      return await this.moved(project, again.facts, verdict)
    } finally {
      await lock.release()
    }
  }

  /** Rule 6: the move itself, written down, and every agent in the checkout told. */
  private async moved(
    project: SyncProject,
    facts: SyncFacts,
    verdict: Extract<SyncVerdict, { kind: 'move' }>,
  ): Promise<SyncOutcome> {
    const branch = facts.branch ?? ''
    const was = facts.head ?? ''
    const failed = await (this.deps.move ?? moveSync)(project.root, facts, verdict.target)
    if (failed !== null) {
      const said = `${project.name}'s ${branch} could not be fast-forwarded to ${shortSha(verdict.target)}: ${printable(failed)}`
      this.troubles(project.name, said)
      return { verdict, said: `${said}.` }
    }
    this.held.delete(project.name)
    this.asked.delete(project.name)
    const files = facts.incoming.map((one) => one.path)
    const told: string[] = []
    // Not at work, so not woken: each hears with the next thing it is told.
    const later: string[] = []
    // Each one that could not be told, and why: most often no agent ever worked
    // there, and one that starts later reads the tree as it is then.
    const untold: string[] = []
    if (!verdict.byRef && facts.at.kind === 'checkout') {
      const dir = facts.at.dir
      const move = { branch, was, now: verdict.target, files }
      // Only an agent that works in this checkout: one in a box was woken
      // after every fast-forward of a server's checkout, and spent a turn each
      // time saying nothing had changed for it — because nothing had.
      for (const task of project.tasks.filter((one) => one.dir === dir && !one.boxed)) {
        await this.deps.moved(task.id, move).then(
          (when) => (when === 'told' ? told : later).push(task.id),
          (err: unknown) =>
            untold.push(`${task.id}: ${err instanceof Error ? err.message : String(err)}`),
        )
      }
    }
    await this.deps.append({
      type: 'project_synced',
      detail: {
        project: project.name,
        branch,
        from: ORIGIN,
        was,
        now: verdict.target,
        files: files.slice(0, FILES_TOLD),
        ...(files.length > FILES_TOLD ? { more: files.length - FILES_TOLD } : {}),
        told,
        ...(later.length > 0 ? { later } : {}),
        ...(untold.length > 0 ? { untold } : {}),
        byRef: verdict.byRef,
      },
    })
    const news = syncedNews({
      project: project.name,
      branch,
      was,
      now: verdict.target,
      files: files.length,
      told,
      later,
      byRef: verdict.byRef,
    })
    this.deps.news(news, project.name)
    return { verdict, said: news }
  }

  /**
   * Every verdict but a move: said, written, proposed or put to the
   * orchestrator, each once — or null, where a merge was about to be proposed
   * on an origin not `fresh`ly fetched, which is to be fetched first.
   */
  private async decided(
    project: SyncProject,
    facts: SyncFacts,
    verdict: SyncVerdict,
    how: RunHow,
    fresh: boolean,
  ): Promise<SyncOutcome | null> {
    const name = project.name
    switch (verdict.kind) {
      case 'still':
        this.held.delete(name)
        return { verdict, said: `${name} was not moved: ${verdict.why}.` }
      case 'wait':
        return this.waited(name, verdict.why)
      case 'ask': {
        const said = `${name}: ${verdict.why}. tade_project_sync moves it when the person asks.`
        if (!how.asked && this.asked.get(name) !== verdict.target) {
          this.asked.set(name, verdict.target)
          this.deps.tell(said, name)
        }
        return { verdict, said }
      }
      case 'refused': {
        const said = `${name}'s ${facts.branch ?? 'branch'} was not moved: ${verdict.why}.`
        // A refusal is about these commits and these paths.
        await this.holdOnce(name, `refused:${targetKey(facts)}:${verdict.paths.join('\0')}`, said, {
          project: name,
          branch: facts.branch ?? '',
          held: verdict.kind,
          why: verdict.why,
          paths: verdict.paths,
        })
        return { verdict, said }
      }
      case 'diverged':
        return this.parted(project, facts, verdict, how, fresh)
      case 'move':
        return { verdict, said: '' }
    }
  }

  /**
   * A branch parted from origin's: one merge proposed, worked in a worktree of
   * its own, while none is open — and said once, as a notice, for as long as
   * what is to be done about it stays the same.
   */
  private async parted(
    project: SyncProject,
    facts: SyncFacts,
    verdict: Extract<SyncVerdict, { kind: 'diverged' }>,
    how: RunHow,
    fresh: boolean,
  ): Promise<SyncOutcome | null> {
    const name = project.name
    const branch = facts.branch ?? ''
    const parted = `${name}'s ${branch} has parted from ${ORIGIN}'s: ${verdict.why}`
    const held = { project: name, branch, held: 'diverged', why: verdict.why, from: ORIGIN }
    const known = await this.deps.known({
      project: name,
      branch,
      stems: mergeStems(branch, formerMergeStem(branch)),
    })
    const open = openMerge(known)
    if (open !== null) {
      const said = `${parted}. ${open.task} is already proposed for it.`
      await this.holdOnce(name, `diverged:${branch}:${open.task}`, said, {
        ...held,
        proposal: open.task,
      })
      return { verdict, said }
    }
    const had = how.again ? null : mergeHad(known, { fork: verdict.fork, target: verdict.target })
    if (had !== null) {
      const became = had.state === 'finished' ? 'is finished, and not in both yet' : 'was declined'
      const said = `${parted}. ${had.task} was proposed for this and ${became}, so no other merge is proposed until they come together and part again, or you ask for one.`
      await this.holdOnce(name, `diverged:${branch}:had:${had.task}`, said, {
        ...held,
        proposed: had.task,
      })
      return { verdict, said }
    }
    // What origin's branch is, is what was fetched last: fetched afresh first.
    if (!fresh) return null
    const made = mergeProposal({
      project: name,
      branch,
      head: facts.head ?? '',
      target: verdict.target,
      ahead: verdict.ahead,
      behind: verdict.behind,
      pushes: this.deps.pushes(name),
    })
    const proposal = await this.deps.propose({
      project: name,
      ...made,
      base: branch,
      merges: branch,
    })
    const said = `${parted}. Proposed ${proposal} to merge them and push the merge onto ${branch}, parked for the orchestrator.`
    await this.holdOnce(name, `diverged:${branch}:${proposal}`, said, {
      ...held,
      proposal,
      // What a merge was made for, read back by `mergesKnown`.
      source: ORIGIN,
      head: facts.head ?? '',
      target: verdict.target,
      ...(verdict.fork ? { fork: verdict.fork } : {}),
    })
    return { verdict, said }
  }

  /** A wait: nothing written, looked at again soon. */
  private waited(name: string, why: string): SyncOutcome {
    this.again.set(name, this.deps.now() + SOON_MS)
    return {
      verdict: { kind: 'wait', why },
      said: `${name} was not moved yet: ${why}. Tade looks again in ${SOON_MS / 1000} seconds.`,
    }
  }

  /**
   * Written down and said in the strip once for as long as it stays the same
   * reason: a refusal as trouble, a parting as news.
   */
  private async holdOnce(
    name: string,
    key: string,
    said: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    if (this.held.get(name) === key) return
    this.held.set(name, key)
    if (detail.held === 'diverged') this.deps.notice(said, name)
    else this.deps.say(said, name)
    await this.deps.append({ type: 'project_sync_held', detail })
  }

  /** Said once for as long as it stays the same trouble, and forgotten once it has gone. */
  private troubles(name: string, said: string | null): void {
    if (said === null) this.troubled.delete(name)
    else if (this.troubled.get(name) !== said) {
      this.troubled.set(name, said)
      this.deps.say(printable(said), name)
    }
  }
}

/** The commits a reason was about: the same reason about other commits is news again. */
function targetKey(facts: SyncFacts): string {
  const target = facts.target.kind === 'one' ? facts.target.sha : facts.target.kind
  return `${facts.head ?? ''}..${target}`
}

/**
 * Every project as status last looked, as a look needs it. Where the workbench
 * says its agents run in boxes (`Workbench.boxes`), every one does — a task's
 * `checkout` is only where its branch was cut from — so none is told the
 * checkout moved.
 */
export function syncProjectsOf(world: Workspace, boxes: boolean): SyncProject[] {
  return world.projects.map((one) => ({
    name: one.name,
    root: one.root,
    tasks: one.tasks.map((task) => ({
      id: task.id,
      dir: task.worktree,
      ...(boxes ? { boxed: true } : {}),
    })),
  }))
}

/** The heart's half: the world status last looked at, the journal, the agents and the orchestrator. */
export function projectSyncFor(
  wire: Wiring,
  orchestrator: (about: string) => Tellable,
): ProjectSync {
  const client = wire.opts.client
  return new ProjectSync({
    home: wire.opts.home,
    projects: () => {
      const world = wire.live?.world
      return world ? syncProjectsOf(world, client.boxes) : null
    },
    mode: (project) => syncFor(wire.opts.config, project),
    modeAt: (project) =>
      answeredAt(wire.opts.config, project, 'sync') ?? `projects.${project}.sync`,
    now: () => wire.now(),
    append: async (line) => {
      await client.log.append({ type: line.type, task: null, detail: line.detail })
    },
    moved: (task, move) => client.checkoutMoved(task, move),
    known: async (of) => {
      const own = await client.log.read({ types: [...MERGE_READS, ...GATE_READS] })
      // One a gate holds is still going on.
      return mergesKnown(afterGates(ownLines(own), wire.now()).events, of)
    },
    pushes: (project) => mergePushes(wire.opts.config, project),
    propose: async (req) => {
      const task = await freshName(req.slug, (slug) =>
        client.createTask({
          project: req.project,
          slug,
          intent: req.prompt,
          by: 'orchestrator',
          // A watch's, whatever the orchestrator is answering meanwhile: no thread asked for it.
          inThread: true,
          workspace: 'worktree',
          base: req.base,
          context: req.context,
          start: { after: [], prompt: req.prompt, touches: [] },
          proposed: { title: req.title },
          merges: req.merges,
        }),
      )
      // Through the one door that writes a park, straight after it is made, as a proposed check is.
      await client.parkTask(task.id, true, { by: 'orchestrator' })
      putToOrchestrator(
        wire,
        orchestrator(req.project),
        `${req.title}: ${req.prompt}\n\nProposed as ${task.id}, parked: decide it with tade_proposal_decide, with a sentence why — start it, or leave it if somebody is already merging the two. ${mergePushes(wire.opts.config, req.project) ? `Its agent merges and pushes the merge onto ${req.merges}; never` : 'Its agent merges and pushes nothing; never'} open a review or a pull request for it.`,
        [task.id],
      )
      return task.id
    },
    news: (text, project) => orchestrator(project).note(text),
    tell: (text, project) =>
      tellOrKeep(wire, orchestrator(project), text, 'that a project could be moved'),
    say: (text, project) => {
      const on = wireAbout(wire, project)
      on.put(withTranscript(on.state, problem(on.state.transcript, text, on.now())))
      wire.draw()
    },
    notice: (text, project) => {
      const on = wireAbout(wire, project)
      on.put(withTranscript(on.state, tadeDid(on.state.transcript, text, on.now())))
      wire.draw()
    },
    saidLately: () => saidLately(wire, LINES_LOOKED_BACK),
  })
}

/**
 * Whether a merge of a parted branch may push it: anything but a person's
 * `never`, for the project or for every agent. Not `pushFor`, whose answer for
 * a worktree is a review — which a merge of one branch is never put up for.
 */
export function mergePushes(config: Config, project: string): boolean {
  return (answersFor(config, project).push ?? config.agents.push) !== 'never'
}

/** How many names a merge proposal tries before it says why it could not be made. */
export const MERGE_NAMES_TRIED = 20

/**
 * A merge made under the first name of its slug's that was never used — the
 * slug, then `-2`, `-3`… A task's name is never used twice (`guardName`), and a
 * merge of one branch at one target is proposed again after one before it was
 * finished or put away: the name is the rule's, so the rule picks the next.
 * Any other refusal is said as it is.
 */
export async function freshName<T>(slug: string, make: (slug: string) => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await make(n === 1 ? slug : `${slug}-${n}`)
    } catch (err) {
      const used = err instanceof Error && err.name === 'NameUsed'
      if (!used || n >= MERGE_NAMES_TRIED) throw err
    }
  }
}
