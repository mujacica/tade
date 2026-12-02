import { homedir } from 'node:os'
import { runningIn, takeRunLock } from '@tade/checks-core'
import {
  BRING_LATEST_MS,
  BRING_QUIET_MS,
  BRING_RETRY_MS,
  type BringTrouble,
  bringToldSays,
  bringTroubleSays,
  type Config,
  FILES_TOLD,
  formerMergeStem,
  joinedNames,
  LINES_LOOKED_BACK,
  MERGE_READS,
  type MergeKnown,
  type MergesOf,
  mergeHad,
  mergeMessage,
  mergeNamed,
  mergeProposal,
  mergeStems,
  mergesKnown,
  mirrorDir,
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
  syncToldSays,
  syncVerdict,
} from '@tade/core'
import {
  git,
  isAncestor,
  lookSync,
  moveSync,
  type SyncLooked,
  type SyncLookOptions,
} from '@tade/status'
import { type Brought, bringTogether, tasksTouching } from '@tade/workbench'
import { withTranscript } from '../model.ts'
import { problem, tadeDid } from '../transcript.ts'
import { saidLately, type Wiring } from './context.ts'
import type { DutyVerdict, FleetDuties } from './duties.ts'
import { type Tellable, tellOrKeep } from './handed.ts'
import { putToOrchestrator } from './proposals.ts'

// Keeping each project's branch in step with origin and the person's other
// machines — core's six rules (`sync.ts`), status's git (`sync.ts` there), and
// here the rest: when to look, the checks lock across a move, the journal, the
// agents told, a parted branch made a proposal, and what is said.
//
// **The heart's, not the face's**, so a `tade serve` VPS keeps its own checkout
// in step from what the Mac pushes into its mirror, with nobody at it.
//
// **When.** Every project is looked at every `SYNC_EVERY_MS`, and at once when
// something says a source moved (`poke`: the mirror fetched a machine's new
// heads). Origin is fetched no oftener than `ORIGIN_EVERY_MS`, because that is
// the network. A wait — somebody mid-commit, a checks run — looks again after
// `SOON_MS`. A look that finds the same commits as the last finds nothing new:
// ancestry is kept by commit pair in status, so a quiet project asks git for
// its heads and no more.
//
// **Said once.** A refusal, a parted branch and a fetch that failed are each
// said in the strip once for as long as they stay the same, and a refusal or a
// parted branch is written once as `project_sync_held`. A parted branch is one
// proposal at a time **on all the person's machines together**: while a merge
// of that branch waits, is parked or is worked on any of them, as this
// machine's journal and the copies of theirs say (core's `merges.ts`), no
// other is made — and whose it is to make one is the hub's word (`duties.ts`),
// which no commit moves. **And one per parting**: one finished, declined or
// taken away is not proposed again for a commit on either side, only once the
// two came together and parted again, or the person asks (`merges.ts` has
// both). **Another machine that cannot be asked now is never a reason to
// propose**: it may have a merge nobody here has heard of.
//
// **Under `merge`, the hub brings two machines together itself** (core's
// `sync.ts` has the rules): once neither side has had a commit for a while, the
// merge is made and checked in a tree of Tade's own (`bringTogether`), off this
// subject's turn, since it takes minutes. What it came to is kept here until
// the next look acts on it: green, the merge is landed by the same move as any
// other, however often a refusal puts that off and without checking it again;
// a conflict or a red check is the one proposal. Kept in memory alone, so a
// Tade that went halfway begins again from the two branches as they are then.
//
// **Looked at again before proposing.** What another machine's branch is, is
// what this home's mirror last fetched (`mirrors.ts`), which a far branch
// that moved since — on, back, or forced — leaves stale. Before a merge is
// proposed, every machine it names is fetched afresh (`lookAgain`) and the
// rules run again on what came: a parting that was only a stale mirror is not
// proposed.
//
// **Two machines parting is a state, not a failure**: said as a notice, once
// when they part, and again only when what is to be done about it changes — a
// new proposal, another machine holding the merge — never because either side
// committed again, which moves the counts and nothing else. Merged, a look
// finds nothing parted and forgets it.
//
// **The merge goes onto the branch, never up for review** (`mergeProposal`):
// one machine merges and pushes, and the other fast-forwards.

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
  tasks: readonly { id: string; dir: string }[]
}

/** What the subject needs of the rest of the window, named so a test can hand it over. */
export interface ProjectSyncDeps {
  home: string
  /** Every project here as status last looked, or null before the first look. */
  projects(): readonly SyncProject[] | null
  /** The project's own answer (`projects.<name>.sync`), read at each look. */
  mode(project: string): SyncMode
  now(): number
  /** One line in the journal. */
  append(line: {
    type: 'project_synced' | 'project_sync_held'
    detail: Record<string, unknown>
  }): Promise<void>
  /** Said to a running agent, into its turn; throws where none is running. */
  steer(task: string, message: string): Promise<void>
  /** Every merge proposed of this branch, here or on another machine, and what became of it (`mergesKnown`). */
  known(of: Omit<MergesOf, 'repository'>): Promise<readonly MergeKnown[]>
  /** What names the project's repository on every machine, where it is known: written down with a proposal. */
  repository?(project: string): string | null
  /** Why another machine cannot be asked now, or null where it can (`FleetDuties.away`). */
  away?(machine: string): string | null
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
  /**
   * Whose proposing the merge of a branch parted from another machine's is,
   * where one repository is a project on several (`duties.ts`): null where
   * nothing is asked, and it is this machine's.
   */
  merge?(project: string, branch: string): DutyVerdict | null
  /** A merge proposed here is open: the duty is held for as long as it is. */
  holding?(duty: string): void
  /** This machine proposes nothing for it now: whose it is, is somebody else's to be given. */
  letGo?(duty: string): void
  /** Where two machines' branches are brought together (`FleetDuties.bringsOn`); absent, nowhere. */
  bringsOn?(): { here: boolean; on: string | null }
  /** The two merged and checked in a tree of Tade's own (`bringTogether`). */
  bring?(req: {
    project: string
    root: string
    head: string
    target: string
    message: string
  }): Promise<Brought>
  /** The agents already told of one merge's files: the journal's `told`, or null for none. */
  toldOf?(merge: string): Promise<readonly string[] | null>
  /** Told the orchestrator with the next thing somebody says. */
  news(text: string): void
  /** Told the orchestrator now, after its turn. */
  tell(text: string): void
  /** Said in the strip as trouble. */
  say(text: string): void
  /** Said in the strip as news, not trouble: a state somebody may want to know about. */
  notice(text: string): void
  /** The person's own lines lately, for the tool's gate: the journal's `said`. */
  saidLately(): Promise<readonly string[]>
  /** The look and the move: status's, or a test's. */
  look?: (opts: SyncLookOptions) => Promise<SyncLooked>
  move?: typeof moveSync
  /**
   * These machines' branches in the project fetched into its mirror now,
   * whatever they last said (`Mirrors.lookAgain`); absent, or before the
   * window links any, nothing is fetched and the mirror is read as it is.
   */
  lookAgain?: (project: string, machines: readonly string[]) => Promise<void>
}

/** How a run looks again before it proposes: origin fetched too where it was not, or not at all. */
type Again = { origin: boolean } | null

/** How the rules are run: what is read, as which mode, and for whom. */
interface RunHow {
  fetchOrigin: boolean
  mode: SyncMode
  /** Somebody asked for it, rather than the beat. */
  asked: boolean
  /** The person named the project: a merge declined before may be proposed again. */
  again?: boolean
  only?: readonly string[]
}

/** Two branches being brought together, or what that came to. */
interface Bringing {
  head: string
  target: string
  from: string
  /** Null while it goes on. */
  came: Brought | null
  at: number
}

/** The part of a run a branch that parted is decided on. */
interface Parting {
  project: SyncProject
  branch: string
  head: string
  target: string
  from: string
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
  /** Two branches being brought together, or brought and not landed, by project. */
  private readonly bringing = new Map<string, Bringing>()
  /** The two heads of a parting as last seen, since when, and since when there has been one. */
  private readonly quiet = new Map<string, { key: string; since: number; first: number }>()
  private lookingAgain: ProjectSyncDeps['lookAgain'] | null

  constructor(deps: ProjectSyncDeps) {
    this.deps = deps
    this.lookingAgain = deps.lookAgain ?? null
  }

  /** How other machines' branches are fetched afresh, once the window holds its links (`app.ts`). */
  withLookAgain(lookAgain: NonNullable<ProjectSyncDeps['lookAgain']>): void {
    this.lookingAgain = lookAgain
  }

  /** A source of one project moved — or of every project, unnamed: looked at on the next beat. */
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
   * person's naming it — the line is the asking. Under `origin`, nothing said
   * moves it only as far as origin's commits, as a look would; a line of
   * theirs naming it moves it to another machine's too.
   */
  async now(req: { project: string; machine?: string; said?: string }): Promise<string> {
    const project = (this.deps.projects() ?? []).find((one) => one.name === req.project)
    if (!project) {
      throw new Error(
        `There is no project called ${req.project || '(none named)'} open here, or Tade has not looked at it yet.`,
      )
    }
    const mode = this.deps.mode(req.project)
    const said = req.said?.trim() ?? ''
    if (mode === 'origin' && said === '') {
      const outcome = await this.run(req.project, {
        fetchOrigin: true,
        mode,
        asked: true,
        ...(req.machine ? { only: [req.machine] } : {}),
      })
      return outcome.said
    }
    // On a line of theirs, a merge declined before is proposed again (`merges.ts`).
    const named =
      said !== '' &&
      namedBy({ path: req.project, title: req.project }, await this.deps.saidLately()) !== null
    if (mode !== 'ff' && mode !== 'merge') {
      if (said === '') {
        throw new Error(
          `projects.${req.project}.sync is ${mode}, so ${req.project} is moved only when somebody asks for it. Pass what they said, word for word.`,
        )
      }
      if (!named) {
        throw new Error(
          `Nothing they have said names ${req.project}, and projects.${req.project}.sync is ${mode}, so I will not move it. Ask them plainly, naming the project.`,
        )
      }
    }
    const outcome = await this.run(req.project, {
      fetchOrigin: true,
      mode: mode === 'merge' ? 'merge' : 'ff',
      asked: true,
      again: named,
      ...(req.machine ? { only: [req.machine] } : {}),
    })
    return outcome.said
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
      let opts: SyncLookOptions = {
        project: name,
        root: project.root,
        mirror: mirrorDir(this.deps.home, name),
        fetchOrigin: how.fetchOrigin,
        tasks: project.tasks,
        ...(how.only ? { only: how.only } : {}),
      }
      const look = this.deps.look ?? lookSync
      // At most twice: the second where a merge was about to be proposed, on
      // the sources fetched afresh (`parted`).
      let fetchOrigin = how.fetchOrigin
      for (let again: Again = { origin: !how.fetchOrigin }; ; again = null) {
        const first = await look({ ...opts, fetchOrigin })
        this.troubles(name, first.troubles.length === 0 ? null : first.troubles.join('; '))
        const verdict = syncVerdict(first.facts, how.mode)
        // Two other machines parted from each other: brought together one at a time.
        const one = verdict.kind === 'apart' ? this.oneOf(first.facts, how, opts) : null
        if (one !== null) {
          opts = { ...opts, only: [one] }
          fetchOrigin = false
          continue
        }
        if (verdict.kind !== 'move') {
          const outcome = await this.decided(project, first.facts, verdict, how, again)
          if (outcome !== null) return outcome
          // Origin fetched too, where the parting names it and this run had not.
          fetchOrigin =
            again?.origin === true && verdict.kind === 'diverged' && verdict.from.includes(ORIGIN)
          if (fetchOrigin) this.fetched.set(name, this.deps.now())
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
    landing: Extract<Brought, { kind: 'merged' }> | null = null,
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
      // A merge is landed on the very branch it was made from, or made again.
      if (landing !== null && (verdict.kind === 'diverged' || verdict.kind === 'still')) {
        this.bringing.delete(project.name)
        return this.waited(
          project.name,
          `${again.facts.branch ?? 'the branch'} moved while the two were brought together, so they are brought together again`,
        )
      }
      if (verdict.kind !== 'move') {
        // Never null with nothing to look again with.
        return (
          (await this.decided(project, again.facts, verdict, how, null)) ?? { verdict, said: '' }
        )
      }
      return await this.moved(project, again.facts, verdict, landing)
    } finally {
      await lock.release()
    }
  }

  /** Rule 6: the move itself, written down, and every agent in the checkout told. */
  private async moved(
    project: SyncProject,
    facts: SyncFacts,
    verdict: Extract<SyncVerdict, { kind: 'move' }>,
    landing: Extract<Brought, { kind: 'merged' }> | null = null,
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
    this.bringing.delete(project.name)
    this.quiet.delete(project.name)
    // Landed, the other sources are looked at again: a third machine's may have parted from it.
    if (landing !== null) this.poke(project.name)
    const files = facts.incoming.map((one) => one.path)
    const told: string[] = []
    // Each one that could not be told, and why: most often no agent is running
    // there, and one that starts later reads the tree as it is then.
    const untold: string[] = []
    if (!verdict.byRef && facts.at.kind === 'checkout') {
      const dir = facts.at.dir
      const message = syncToldSays({
        branch,
        from: verdict.from,
        was,
        now: verdict.target,
        files,
        merged: landing !== null,
      })
      for (const task of project.tasks.filter((one) => one.dir === dir)) {
        await this.deps.steer(task.id, message).then(
          () => told.push(task.id),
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
        from: verdict.from.join(' '),
        was,
        now: verdict.target,
        files: files.slice(0, FILES_TOLD),
        ...(files.length > FILES_TOLD ? { more: files.length - FILES_TOLD } : {}),
        told,
        ...(untold.length > 0 ? { untold } : {}),
        byRef: verdict.byRef,
        ...(landing === null ? {} : { merged: landing.checks }),
      },
    })
    const news = syncedNews({
      project: project.name,
      branch,
      from: verdict.from,
      was,
      now: verdict.target,
      files: files.length,
      told,
      byRef: verdict.byRef,
      ...(landing === null ? {} : { merged: landing.checks }),
    })
    this.deps.news(news)
    return { verdict, said: news }
  }

  /**
   * Every verdict but a move: said, written, proposed or put to the
   * orchestrator, each once — or null, where a merge was about to be proposed
   * and the sources it names are to be looked at again first (`again`).
   */
  private async decided(
    project: SyncProject,
    facts: SyncFacts,
    verdict: SyncVerdict,
    how: RunHow,
    again: Again,
  ): Promise<SyncOutcome | null> {
    const name = project.name
    switch (verdict.kind) {
      case 'still':
        this.held.delete(name)
        this.bringing.delete(name)
        this.quiet.delete(name)
        return { verdict, said: `${name} was not moved: ${verdict.why}.` }
      case 'wait':
        return this.waited(name, verdict.why)
      case 'ask': {
        const said = `${name}: ${verdict.why}. tade_project_sync moves it when the person asks.`
        if (!how.asked && this.asked.get(name) !== verdict.target) {
          this.asked.set(name, verdict.target)
          this.deps.tell(said)
        }
        return { verdict, said }
      }
      case 'refused':
      case 'apart': {
        const said = `${name}'s ${facts.branch ?? 'branch'} was not moved: ${verdict.why}.`
        await this.holdOnce(
          name,
          // Two sources apart is a state, the same while either commits again;
          // a refusal is about these commits and these paths.
          verdict.kind === 'apart'
            ? `apart:${facts.branch ?? ''}:${apartKey(facts)}`
            : `refused:${targetKey(facts)}:${verdict.paths.join('\0')}`,
          said,
          {
            project: name,
            branch: facts.branch ?? '',
            held: verdict.kind,
            why: verdict.why,
            ...(verdict.kind === 'refused' ? { paths: verdict.paths } : {}),
          },
        )
        return { verdict, said }
      }
      case 'diverged':
        return this.parted(project, facts, verdict, how, again)
      case 'move':
        return { verdict, said: '' }
    }
  }

  /**
   * A parted branch: one merge proposed, worked in a worktree of its own, while
   * none is open — and said once, as a notice, for as long as what is to be done
   * about it stays the same.
   */
  private async parted(
    project: SyncProject,
    facts: SyncFacts,
    verdict: Extract<SyncVerdict, { kind: 'diverged' }>,
    how: RunHow,
    again: Again,
  ): Promise<SyncOutcome | null> {
    const name = project.name
    const branch = facts.branch ?? ''
    // A machine's own branch is the one to merge where it and origin agree: it is the newer word.
    const from = verdict.from.find((one) => one !== ORIGIN) ?? verdict.from[0] ?? ORIGIN
    const parted = `${name}'s ${branch} has parted from ${joinedNames(verdict.from)}'s: ${verdict.why}`
    const held = {
      project: name,
      branch,
      held: 'diverged',
      why: verdict.why,
      from: joinedNames(verdict.from),
    }
    const known = await this.deps.known({
      project: name,
      branch,
      stems: mergeStems(branch, formerMergeStem(from, branch)),
    })
    const open = openMerge(known)
    // Whose it is, asked whenever this one could be: both machines see the parting, and one proposes it.
    const asks = from !== ORIGIN && (open === null || open.machine === null)
    const duty = asks ? (this.deps.merge?.(name, branch) ?? null) : null
    if (open !== null) {
      // Held for as long as it is open here, so nobody else is given it.
      if (duty !== null && duty.duty !== '') this.deps.holding?.(duty.duty)
      const said = `${parted}. ${mergeNamed(open)} is already proposed for it.`
      const told = await this.tellInvolved(project, facts, open, from)
      await this.holdOnce(name, `diverged:${branch}:${mergeNamed(open)}`, said, {
        ...held,
        ...told,
        ...(open.machine === null
          ? { proposal: open.task }
          : { elsewhere: open.machine, open: open.task }),
      })
      return { verdict, said }
    }
    let had = mergeHad(known, { fork: verdict.fork, from, target: verdict.target })
    let tried: BringTrouble | null = null
    // Not answered yet is not an answer: asked again soon, and nothing is written down.
    if (duty?.pending && had === null) {
      this.again.set(name, this.deps.now() + SOON_MS)
      return { verdict, said: `${parted}. The merge is not proposed here: ${duty.said}.` }
    }
    const bringsHere = how.mode === 'merge' && this.deps.bringsOn?.().here === true
    if (bringsHere && from !== ORIGIN && this.deps.bring && (duty === null || duty.mine)) {
      const parting: Parting = {
        project,
        branch,
        head: facts.head ?? '',
        target: verdict.target,
        from,
      }
      const came = await this.together(parting, had, how, parted)
      if ('said' in came) return came
      tried = came
      // Finished and still not in both, because main moved under it: what is left is new work.
      if (had?.state === 'finished') had = null
    }
    if (how.again) had = null
    if (had !== null) {
      if (duty !== null && duty.duty !== '') this.deps.letGo?.(duty.duty)
      const became = had.state === 'finished' ? 'is finished, and not in both yet' : 'was declined'
      const said = `${parted}. ${mergeNamed(had)} was proposed for this and ${became}, so no other merge is proposed until they come together and part again, or you ask for one.`
      await this.holdOnce(name, `diverged:${branch}:had:${mergeNamed(had)}`, said, {
        ...held,
        proposed: had.task,
        ...(had.machine === null ? {} : { elsewhere: had.machine }),
      })
      return { verdict, said }
    }
    // Brought together on the hub by itself: what it waits for is no news until it is a proposal.
    if (duty !== null && !duty.mine && how.mode === 'merge' && this.deps.bringsOn?.().on) {
      return { verdict, said: `${parted}. ${duty.said}.` }
    }
    if (duty !== null && !duty.mine) {
      const said = `${parted}. The merge is not proposed here: ${duty.said}.`
      await this.holdOnce(name, `diverged:${branch}:${from}:elsewhere`, said, {
        ...held,
        ...(duty.on ? { elsewhere: duty.on } : {}),
      })
      return { verdict, said }
    }
    const machines = verdict.from.filter((one) => one !== ORIGIN)
    const away = machines.flatMap((one) => this.deps.away?.(one) ?? [])
    if (away.length > 0) {
      const said = `${parted}. The merge is not proposed here: ${away.join(', ')}, and one may be waiting there.`
      await this.holdOnce(name, `diverged:${branch}:${from}:away`, said, {
        ...held,
        elsewhere: machines.join(' '),
      })
      return { verdict, said }
    }
    // What another machine's branch is, is what the mirror last fetched: fetched afresh first.
    const origin = again?.origin === true && verdict.from.includes(ORIGIN)
    if (again !== null && ((machines.length > 0 && this.lookingAgain) || origin)) {
      if (machines.length > 0) await this.lookingAgain?.(name, machines)
      return null
    }
    const made = mergeProposal({
      project: name,
      branch,
      from,
      head: facts.head ?? '',
      target: verdict.target,
      ahead: verdict.ahead,
      behind: verdict.behind,
      pushes: this.deps.pushes(name),
      ...(tried === null ? {} : { tried }),
    })
    const proposal = await this.deps.propose({
      project: name,
      ...made,
      base: branch,
      merges: branch,
    })
    if (duty !== null && duty.duty !== '') this.deps.holding?.(duty.duty)
    const repository = this.deps.repository?.(name) ?? null
    const said = `${parted}.${tried === null ? '' : ` ${bringTroubleSays(tried)}`} Proposed ${proposal} to merge them${tried === null ? ` and push the merge onto ${branch}` : ''}, parked for the orchestrator.`
    const told =
      tried === null
        ? {}
        : await this.tellInvolved(
            project,
            facts,
            { machine: null, task: proposal, tried: tried.kind, files: tried.files },
            from,
          )
    await this.holdOnce(name, `diverged:${branch}:${proposal}`, said, {
      ...held,
      proposal,
      // What a merge was made for, read back on every machine (`mergesKnown`).
      source: from,
      head: facts.head ?? '',
      target: verdict.target,
      ...(verdict.fork ? { fork: verdict.fork } : {}),
      ...(repository ? { repository } : {}),
      ...(tried === null ? {} : { tried: tried.kind, files: tried.files.slice(0, FILES_TOLD) }),
      ...told,
    })
    return { verdict, said }
  }

  /** Of two machines parted from each other, the one brought in first; null where that is not done here. */
  private oneOf(facts: SyncFacts, how: RunHow, opts: SyncLookOptions): string | null {
    if (how.mode !== 'merge' || opts.only !== undefined || !this.deps.bring) return null
    if (this.deps.bringsOn?.().here !== true || facts.target.kind !== 'apart') return null
    const two = [facts.target.a.from, facts.target.b.from].filter((from) => from !== ORIGIN)
    return two.sort()[0] ?? null
  }

  /**
   * Two machines' branches brought together (core's `sync.ts`): what this look
   * came to, or why it is a proposal's instead.
   */
  private async together(
    parting: Parting,
    had: MergeKnown | null,
    how: RunHow,
    parted: string,
  ): Promise<SyncOutcome | BringTrouble> {
    const { project, branch, head, from } = parting
    const name = project.name
    const now = this.deps.now()
    const still = (why: string, soon = SOON_MS): SyncOutcome => {
      this.again.set(name, now + soon)
      return { verdict: { kind: 'wait', why }, said: `${parted}. ${why}.` }
    }
    const going = this.bringing.get(name)
    if (going !== undefined && going.came === null) {
      return still(`The two are being brought together, in a tree of Tade's own`)
    }
    // A merge of the two that somebody finished here is what is brought in: it has what the conflict needed.
    const target = (await this.finished(parting, had)) ?? parting.target
    const came = going?.came ?? null
    if (going && came?.kind === 'merged' && going.head === head) {
      // What the other side had then is still of what it has: one taken back since is not landed.
      if (await isAncestor(project.root, going.target, target)) {
        return await this.underLock(
          project,
          {
            project: name,
            root: project.root,
            mirror: mirrorDir(this.deps.home, name),
            fetchOrigin: false,
            tasks: project.tasks,
            only: [],
            also: [{ from, sha: came.sha }],
          },
          how,
          came,
        )
      }
    }
    const same = going !== undefined && going.head === head && going.target === target
    if (going && same && came !== null) {
      if (came.kind === 'conflict') return { kind: 'conflict', files: came.files, failed: [] }
      if (came.kind === 'red') {
        return {
          kind: 'red',
          files: came.files,
          failed: came.failed.map((run) => ({ check: run.check, tail: run.tail })),
        }
      }
      if (came.kind === 'unchecked') return { kind: 'unchecked', files: [], failed: [] }
      if (came.kind === 'cannot' && now - going.at < (came.busy ? SOON_MS * 3 : BRING_RETRY_MS)) {
        return still(`The two could not be brought together yet: ${came.problem}`, SOON_MS * 3)
      }
    }
    const key = `${head} ${target}`
    const seen = this.quiet.get(name)
    const first = seen?.first ?? now
    const since = seen?.key === key ? seen.since : now
    this.quiet.set(name, { key, since, first })
    if (!how.again && now - since < BRING_QUIET_MS && now - first < BRING_LATEST_MS) {
      return still('They are brought together once neither has had a commit for a while')
    }
    // The next one waits for quiet again, whatever this one comes to.
    this.quiet.set(name, { key, since, first: now })
    const begun: Bringing = { head, target, from, came: null, at: now }
    this.bringing.set(name, begun)
    const ended = (result: Brought): void => {
      // Given up meanwhile — it landed another way, or the project's branch was moved by hand.
      if (this.bringing.get(name) !== begun) return
      begun.came = result
      begun.at = this.deps.now()
      this.troubles(
        name,
        result.kind === 'cannot' && !result.busy
          ? `${name}'s ${branch} and ${from}'s could not be brought together: ${result.problem}`
          : null,
      )
      this.poke(name)
    }
    void this.deps
      .bring?.({
        project: name,
        root: project.root,
        head,
        target,
        message: mergeMessage(from, branch),
      })
      .then(ended, (err: unknown) =>
        ended({
          kind: 'cannot',
          problem: err instanceof Error ? err.message : String(err),
          busy: false,
        }),
      )
    return still(`The two are being brought together, in a tree of Tade's own`)
  }

  /**
   * The branch of a merge of this parting finished here that is not in this
   * branch yet, and has what this parting was about: or null.
   */
  private async finished(parting: Parting, had: MergeKnown | null): Promise<string | null> {
    if (had?.state !== 'finished' || had.machine !== null || had.ref === null) return null
    const { root } = parting.project
    const read = await git(root, [
      'rev-parse',
      '--verify',
      '--quiet',
      `refs/heads/${had.ref}^{commit}`,
    ])
    const sha = read.ok ? read.stdout.trim() : ''
    if (sha === '' || had.target === null) return null
    if (!(await isAncestor(root, had.target, sha))) return null
    return (await isAncestor(root, sha, parting.head)) ? null : sha
  }

  /**
   * Every agent here whose commits touch the files a merge waits for, told
   * once by name of the merge: what the journal line says of it, or nothing.
   */
  private async tellInvolved(
    project: SyncProject,
    facts: SyncFacts,
    merge: Pick<MergeKnown, 'machine' | 'task' | 'tried' | 'files'>,
    from: string,
  ): Promise<Record<string, unknown>> {
    if (merge.tried === null || merge.files.length === 0 || facts.fork === null) return {}
    const about = mergeNamed(merge)
    if (((await this.deps.toldOf?.(about)) ?? null) !== null) return {}
    const whose = await tasksTouching(
      project.root,
      `${facts.fork}..${facts.head ?? 'HEAD'}`,
      merge.files,
    )
    const message = bringToldSays({
      branch: facts.branch ?? '',
      from,
      files: merge.files,
      merge: about,
      kind: merge.tried,
    })
    const told: string[] = []
    const untold: string[] = []
    for (const task of project.tasks.filter((one) => whose.includes(one.id))) {
      await this.deps.steer(task.id, message).then(
        () => told.push(task.id),
        (err: unknown) =>
          untold.push(`${task.id}: ${err instanceof Error ? err.message : String(err)}`),
      )
    }
    return { about, told, ...(untold.length > 0 ? { untold } : {}) }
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
    if (detail.held === 'diverged' || detail.held === 'apart') this.deps.notice(said)
    else this.deps.say(said)
    await this.deps.append({ type: 'project_sync_held', detail })
  }

  /** Said once for as long as it stays the same trouble, and forgotten once it has gone. */
  private troubles(name: string, said: string | null): void {
    if (said === null) this.troubled.delete(name)
    else if (this.troubled.get(name) !== said) {
      this.troubled.set(name, said)
      this.deps.say(printable(said))
    }
  }
}

/** Which two sources are apart, by name: the same two apart again is not news. */
function apartKey(facts: SyncFacts): string {
  return facts.target.kind === 'apart' ? `${facts.target.a.from}|${facts.target.b.from}` : ''
}

/** The commits a reason was about: the same reason about other commits is news again. */
function targetKey(facts: SyncFacts): string {
  const target = facts.target.kind === 'one' ? facts.target.sha : facts.target.kind
  return `${facts.head ?? ''}..${target}`
}

/** The heart's half: the world status last looked at, the journal, the agents and the orchestrator. */
export function projectSyncFor(
  wire: Wiring,
  orchestrator: () => Tellable,
  duties: Pick<
    FleetDuties,
    'merge' | 'began' | 'letGo' | 'away' | 'repositoryNamed' | 'bringsOn'
  > | null = null,
): ProjectSync {
  const client = wire.opts.client
  return new ProjectSync({
    home: wire.opts.home,
    ...(duties && {
      merge: (project, branch) => duties.merge(project, branch),
      holding: (duty) => duties.began(duty),
      letGo: (duty) => duties.letGo(duty),
      away: (machine) => duties.away(machine),
      repository: (project) => duties.repositoryNamed(project),
      bringsOn: () => duties.bringsOn(),
    }),
    projects: () => {
      const world = wire.live?.world
      if (!world) return null
      return world.projects.map((one) => ({
        name: one.name,
        root: one.root,
        tasks: one.tasks.map((task) => ({ id: task.id, dir: task.worktree })),
      }))
    },
    mode: (project) => syncFor(wire.opts.config.projects, project),
    now: () => wire.now(),
    append: async (line) => {
      await client.log.append({ type: line.type, task: null, detail: line.detail })
    },
    steer: (task, message) => client.steerAgent(task, message),
    known: async (of) => {
      const own = await client.log.read({ types: [...MERGE_READS] })
      // Unreadable throws, and nothing is proposed: the run says why.
      const fleet = await wire.live?.readFleet()
      return mergesKnown(ownLines(own), fleet?.machines ?? [], {
        ...of,
        repository: duties?.repositoryNamed(of.project) ?? null,
      })
    },
    bring: (req) =>
      bringTogether({
        ...req,
        config: wire.opts.config,
        home: wire.opts.home,
        userHome: homedir(),
      }),
    toldOf: async (about) => {
      for (const line of await client.log.read({ types: ['project_sync_held'] })) {
        const { about: was, told } = line.detail
        if (was === about && Array.isArray(told)) return told as string[]
      }
      return null
    },
    pushes: (project) => mergePushes(wire.opts.config, project),
    propose: async (req) => {
      const task = await freshName(req.slug, (slug) =>
        client.createTask({
          project: req.project,
          slug,
          intent: req.prompt,
          by: 'orchestrator',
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
        orchestrator(),
        `${req.title}: ${req.prompt}\n\nProposed as ${task.id}, parked: decide it with tade_proposal_decide, with a sentence why — start it, or leave it if the branches are already being brought together. ${mergePushes(wire.opts.config, req.project) ? `Its agent merges and pushes the merge onto ${req.merges}; never` : 'Its agent merges and pushes nothing; never'} open a review or a pull request for it.`,
        [task.id],
      )
      return task.id
    },
    news: (text) => orchestrator().note(text),
    tell: (text) => tellOrKeep(wire, orchestrator(), text, 'that a project could be moved'),
    say: (text) => {
      wire.put(withTranscript(wire.state, problem(wire.state.transcript, text, wire.now())))
      wire.draw()
    },
    notice: (text) => {
      wire.put(withTranscript(wire.state, tadeDid(wire.state.transcript, text, wire.now())))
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
  return (config.projects[project]?.push ?? config.agents.push) !== 'never'
}

/** How many names a merge proposal tries before it says why it could not be made. */
export const MERGE_NAMES_TRIED = 20

/**
 * A merge made under the first name of its slug's that was never used — the
 * slug, then `-2`, `-3`… A task's name is never used twice (`guardName`), and a
 * merge of one branch at one target is proposed again after one before it was
 * finished or put away, here or on another machine of the person's: the name
 * is the rule's, so the rule picks the next. Any other refusal is said as it is.
 */
export async function freshName<T>(slug: string, make: (slug: string) => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await make(n === 1 ? slug : `${slug}-${n}`)
    } catch (err) {
      const used =
        err instanceof Error && (err.name === 'NameUsed' || err.name === 'NameUsedElsewhere')
      if (!used || n >= MERGE_NAMES_TRIED) throw err
    }
  }
}
