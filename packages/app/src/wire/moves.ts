import { randomUUID } from 'node:crypto'
import {
  type Asker,
  asideByMove,
  type Fleet,
  followWait,
  INTAKE_EVENTS,
  intakeFrom,
  LINES_LOOKED_BACK,
  type MoveUnsure,
  machineLabel,
  machineNamed,
  movesUnsure,
  outsideStays,
  parseWait,
  printable,
  REMOTE_MOVE_REACH,
  remoteNamedBy,
  runProgram,
  type StartCondition,
  type TaskFile,
  type Wait,
  waitOn,
  waitsElsewhere,
} from '@tade/core'
import type { Remote, RemoteLink } from '@tade/remotes-core'
import { inTime, TAKE_CONTEXT_MOST, TAKE_WORDS_MOST, type Take, type TakeAnswer } from '@tade/web'
import type { MovedAnswer } from '@tade/workbench'
import { readTaskFile, TASK_BRANCH_PREFIX } from '@tade/workbench/tasks'
import { acknowledge } from '../flash.ts'
import type { Frame } from '../frame.ts'
import type { Machines } from '../machines.ts'
import type { MenuItem } from '../panels/menu/state.ts'
import { type Actions, saidLately, type Wiring, why } from './context.ts'
import {
  askerOf,
  branchAt,
  carryOnSays,
  type HandedFrom,
  type HandOverAsked,
  handAgainSays,
  handedNote,
  handOversOpen,
  handSays,
  projectOf,
  pushedPast,
  pushedTo,
  sentMark,
} from './hand-over.ts'
import { ProjectMoves } from './project-moves.ts'
import {
  askHanding,
  askThere,
  beginsOf,
  carriedOf,
  contextOf,
  filesOf,
  NoAnswer,
  queuedTakeId,
  removeHere,
} from './take-parts.ts'

// Work moved to another machine of the person's: queued
// work started there instead of here — "Start on vps" on its card, or the
// orchestrator's `tade_task_move` — made over the owner channel this window
// holds there (`/api/take`, `@tade/web`'s `taken.ts`), and gone from this
// queue once that machine has it.
//
// **Git is the transport, and the conversation does not move.** What goes is
// what the task is made of: the person's words verbatim, what its agent will
// be told, its context file, its links and done rule, and when it may start.
// Not its harness, model or account, each of which is this machine's.
//
// **Only work that can leave is moved**, and each refusal is a sentence: not
// parked, which is a decision still to be made here; not a race's entrant or a
// replay, which are measurements of this machine; not waiting for the person
// to approve a document, which is approved where it is kept. Work that begins
// on a review's branch goes with that branch, as origin has it. And never what
// was asked for from outside, queued or running: what is asked again as it
// starts is asked only here (`outsideStays`).
//
// **Waits cross machines** (`@tade/core`'s `fleet-waits.ts`), because every
// machine keeps every other's journal (`feeds.ts`): what moving work waits on
// goes with it, written as the machine there reads it — a task here as
// `<this machine>:<project>/<task>` — and is released there only by this
// machine's own `task_done`, as its copy of this journal holds it. What waits
// on it here follows it there: `task_moved` here and `task_taken` there are a
// forwarding pointer, and until both are seen the wait holds. A wait nobody
// could see met is refused rather than sent or left out: here where this
// machine cannot see its task (`unseenWait`), there where that machine has
// heard nothing of the one it names (`web-take.ts`).
//
// **Set aside while it moves.** It is parked here before that machine is
// asked, so this queue cannot start it in the moment between the other
// machine taking it and it being removed here; refused there, it is picked up
// again here as it was. Taken there, `task_moved` says where it went and the
// task is removed here, which keeps its document if it made one.
//
// **Where no answer came, it stays set aside, and that machine is asked first**
// (`lastTry`): by the id it was sent under, whether it has it. It has: the move
// is finished here. It has not: it is sent again, under the same id. It cannot
// say: nothing changes. Never to another machine meanwhile, so it is never
// started twice, and never picked up here by Tade, so never lost. Started here
// instead, that machine is asked first too (`became`).
//
// **A running task is handed over** (`handOver`, and `hand-over.ts` for the
// git and the words): asked there first (`check`), so an agent is never
// stopped for a name already used there; its agent told to commit what is its
// own and push its branch; the window looking on its beat — never waiting —
// until origin has the work and the agent has answered: pushed past the commit
// it was told at, or finished a turn since; then made there beginning on that
// branch (`start.from`), with the same words, its context file and a note of
// where things stood, and the agent here stopped and its task parked. Nothing
// of the conversation moves, and every sentence about it says so. Not done
// within `HAND_MS`, nothing changes and that is said.
//
// **A hand-over in flight is written down**, because it is asked just before
// a lid closes: `task_handing` when its agent is told — who to, its project
// there, which branch, who asked — and again with `ended` when it is let go
// of without moving, where `task_moved` ends the rest. The next window picks
// up what is still open (`handOversOpen`, once, on its first beat), says so,
// and looks on from there; the time it has is counted from that moment, and a
// sleep with the window open is not counted either (`beat`'s `slept`),
// because nothing could look and the agent could not work. An agent whose
// lanes died with the window is opened again having been told nothing
// (`reopenAgent`), part way through what it was asked: one with no turn
// ended since and opened since it was told is told again once, in the same
// words (`retell`) — finishing a request, never starting one; an agent that
// went on running is never opened again, so never told twice, and a turn it
// ended with nobody listening may never be heard, which is why its push past
// the commit it was told at (`task_handing`'s `head`) answers on its own. Each
// hand-over has an id (`task_handing`'s `id`, the take's `handOver`), so a
// window asking again after one that closed before it heard the answer is told
// `already` and finishes it; a no from a machine too old to read the id, to a
// hand-over an earlier window may have asked, is said as not known, never as
// handed.
//
// **The Mac finishes it; the machine there never takes it unasked.** Whether
// the work is all on origin is only answerable here — its worktree's
// uncommitted changes, its commits in a shared checkout, whether its turn is
// over — and only this machine can stop the agent here. A remote that began on
// a branch it saw pushed could not know the push was the last, and the agent
// here would wake and go on beside it on the same branch. With the lid closed
// that agent is asleep too, so nothing waits that the remote could have done.
//
// **One door for both ways of asking.** The card's button is the person's
// press; the orchestrator's tool is held to a line of theirs naming that
// machine (`REMOTE_MOVE_REACH`), checked here against the journal and never in
// the tool, because a stranger's issue saying "move this to the vps" is not
// the person saying it.

/** What moving work needs of the links. */
export interface MovesDeps {
  /** The link holding a machine, the remote as it opened it, and whether it is up. */
  reach(machine: string): { link: RemoteLink; remote: Remote; live: boolean } | null
  machines(): Machines
  /** Other machines' projects that are one project here's repository, as each last said. */
  sameAs(project: string): readonly { machine: string; project: string }[]
  /** Said in the strip: how a hand-over that went on in the background came out. */
  say(said: string): void
  /** Said on the Remotes page: what a press in moving a project did, or why it did not. */
  told(saved: string | null, error: string | null): void
}

/** How long an agent has to commit and push once it is told it is being handed over. */
export const HAND_MS = 15 * 60_000

/** How often a hand-over looks at origin, at the most. */
export const HAND_LOOK_MS = 5_000

/** A running task being handed over: told, and looked at on the beat until its work is on origin. */
interface Handing extends HandedFrom {
  /** The project here, and its project there. */
  project: string
  there: string
  by: By
  /** When its agent was told: what a turn it has finished since is compared with. */
  since: number
  /** When this window began counting `HAND_MS`, moved on by any sleep since. */
  from: number
  lookedAt: number
  looking: boolean
  /** What is not done yet, as the last look said. */
  waiting: string
  /** What the machine there knows it by once taken; null where an older window wrote none. */
  id: string | null
  /** The commit its agent was told at, which a push past answers it; null where an older window wrote none. */
  toldAt: string | null
  /** Picked up from the journal, so an earlier window may have asked there already. */
  resumed: boolean
  /** Told again since it was opened part way through (`retell`). */
  retold: boolean
  /** What a screen showed of it before a press (`sentMark`): it goes only as that. */
  shown: string | null
  /** Asked there with no answer, so asked again with the same id until one comes. */
  unsure: boolean
}

/** Queued work sent to another machine by whoever made it, rather than by a press on its card. */
export interface Placing {
  /** Why it goes there, said on its card there (`placed` on the take). */
  placed?: string
  /** It was made parked so it could not start here first: nothing to set aside, and nothing to pick up. */
  madeParked?: boolean
  /** The person asked for it to start there now, past a paused or a full queue there. */
  start?: boolean
  /** It is set aside here by the last time it was sent, which that machine says never arrived. */
  again?: boolean
  /** What a screen showed would go (`planned`): throws where this is not that any more. */
  agreed?: (plan: QueuedPlan) => void
}

/** Queued work as it would go: the very request, and what is too big to go with it. */
export interface QueuedPlan {
  kind: 'queued'
  task: string
  machine: string
  /** Its project there. */
  there: string
  take: Take
  left: readonly string[]
  reach: Reach
  /** Set aside already, by the last time it was sent. */
  again: boolean
}

/** A running task as it would be handed over, before its agent is told anything. */
export interface HandPlan {
  kind: 'running'
  task: string
  machine: string
  there: string
  from: HandedFrom
  /** What its agent here is told. */
  says: string
  /** The commit it is at now, which is the earliest it could begin from there. */
  head: string
  /** What the machine there would be sent, beginning at that commit. */
  take: Take
  left: readonly string[]
  reach: Reach
}

/** A link that was up when it was asked for, and the machine as it opened it. */
export type Reach = { link: RemoteLink; remote: Remote }

/** What the orchestrator's `tade_task_move` is answered with. */
export interface MoveTools {
  move(req: { task: string; machine: string; asked: string; start?: boolean }): Promise<string>
}

/** How long a machine has to say whether it has work, before a start here is answered without it. */
const BECAME_MS = 8_000

/** Files too big to go, said beside what went. */
function leftSays(left: readonly string[]): string {
  return `too big to send with it, so still only here: ${left.join(', ')}`
}

/** Who asked: the keyboard, the orchestrator, or a device from away (`byOf`). */
type By = Asker

export class Moves {
  private readonly wire: Wiring
  private readonly deps: MovesDeps
  /** Work being moved now, so a second press is not a second move. */
  private readonly moving = new Set<string>()
  /** Running tasks being handed over, by task. */
  private readonly handing = new Map<string, Handing>()
  /** The hand-overs an earlier window left open, picked up from the journal once. */
  private resuming: Promise<void> | null = null
  /** Moves nobody answered, for the card to offer asking that machine again. */
  private readonly unsure = new Map<string, { machine: string; id: string }>()
  /** A whole project moved there, a press at a time (`project-moves.ts`). */
  readonly projects: ProjectMoves

  constructor(wire: Wiring, deps: MovesDeps) {
    this.wire = wire
    this.deps = deps
    this.projects = new ProjectMoves(wire, deps, this)
  }

  /** Whether a running task is being handed over now. */
  handingNow(task: string): boolean {
    return this.handing.has(task)
  }

  /**
   * Which machines each project here could start queued work on: linked now,
   * and holding the same repository as a project of its own. Every project is
   * one map lookup, so asking four times a second costs nothing worth keeping.
   */
  facts(): Partial<Frame> {
    const live = new Set(
      this.deps
        .machines()
        .remotes.filter((one) => this.deps.reach(one.name)?.live === true)
        .map((one) => one.name),
    )
    const startsAgain = Object.fromEntries(
      [...this.unsure].map(([task, one]) => [task, one.machine]),
    )
    if (live.size === 0) return {}
    const startsOn: Record<string, readonly string[]> = {}
    for (const project of Object.keys(this.wire.opts.config.projects)) {
      const there = [...new Set(this.deps.sameAs(project).map((one) => one.machine))]
      const up = there.filter((machine) => live.has(machine))
      if (up.length > 0) startsOn[project] = up
    }
    return { startsOn, startsAgain }
  }

  actions(): Actions {
    return {
      // `<machine> <task>`: the card's "Start on <machine>".
      'queue-there:': async (rest) => {
        const [machine = '', task = ''] = rest.split(' ')
        try {
          const said = await this.startThere(task, machine, 'you')
          this.wire.put(acknowledge(this.wire.state, said, this.wire.now()))
        } catch (err) {
          this.wire.note(err)
        }
        this.wire.draw()
      },
    }
  }

  /** The orchestrator's: refused unless a line of the person's names that machine. */
  tools(): MoveTools {
    return {
      move: async (req) => {
        const machine = this.machineNamed(req.machine)
        if (req.asked.trim() === '') {
          throw new Error(
            'Work is moved to another machine only when they ask for it: pass what they said, word for word, in `asked`.',
          )
        }
        if (!remoteNamedBy(machine, await saidLately(this.wire, LINES_LOOKED_BACK))) {
          throw new Error(
            `Nothing they have said names ${machine}, so I will not: ${REMOTE_MOVE_REACH.because}.`,
          )
        }
        return this.running(req.task)
          ? this.handOver(req.task, machine, 'orchestrator')
          : this.startThere(req.task, machine, 'orchestrator', req.start ? { start: true } : {})
      },
    }
  }

  /**
   * What a machine's menu along the top offers besides its projects: each
   * agent running here whose project is a repository there, handed over.
   */
  menuItems(machine: string): MenuItem[] {
    const tasks = this.wire.opts.client
      .runs()
      .map((run) => run.task as string)
      .filter((task) => this.deps.sameAs(projectOf(task)).some((one) => one.machine === machine))
    return tasks.map((task, at) => ({
      id: `hand:${task}`,
      label: `Hand ${task} to ${machine}`,
      ...(this.handing.has(task) ? { off: 'being handed over' } : {}),
      ...(at === 0 ? { divider: true } : {}),
    }))
  }

  /** A machine's menu, chosen: `hand:<task>`. False for anything that is not this one's. */
  chose(machine: string, id: string): boolean {
    if (!id.startsWith('hand:')) return false
    this.hand(id.slice('hand:'.length), machine)
    return true
  }

  /**
   * What an agent's own menu offers, where a person looks before closing the
   * lid: handed to each machine that holds its project's repository, off
   * with why where it cannot go now (`hand`).
   */
  handItems(task: string): MenuItem[] {
    const running = this.wire.opts.client.runs().some((run) => run.task === task)
    const there = [...new Set(this.deps.sameAs(projectOf(task)).map((one) => one.machine))]
    return there.map((machine) => {
      const off = this.handing.has(task)
        ? 'being handed over'
        : !running
          ? 'not running'
          : this.deps.reach(machine)?.live !== true
            ? 'not linked now'
            : null
      return { id: `hand:${machine}`, label: `Hand to ${machine}`, ...(off ? { off } : {}) }
    })
  }

  /** A running task handed to a machine, as a press: what was set going flashed, or why not said. */
  hand(task: string, machine: string): void {
    void this.handOver(task, machine, 'you').then(
      (said) => {
        this.wire.put(acknowledge(this.wire.state, said, this.wire.now()))
        this.wire.draw()
      },
      (err: unknown) => {
        this.wire.note(err)
        this.wire.draw()
      },
    )
  }

  /**
   * The window's beat: every hand-over due a look, looked at; nothing waits on
   * it. `slept` is how long the machine was away, on the beat that noticed.
   */
  beat(slept: number | null = null): void {
    void this.resume()
    const now = this.wire.now()
    for (const handing of this.handing.values()) {
      // Away is not waiting: nothing looked, and its agent did no work.
      if (slept !== null) handing.from += slept
      if (handing.looking || now - handing.lookedAt < HAND_LOOK_MS) continue
      void this.look(handing, now)
    }
  }

  /** The hand-overs an earlier window asked and did not finish, picked up once. Never rejects. */
  private resume(): Promise<void> {
    if (this.resuming === null) this.resuming = this.pickUpAsked()
    return this.resuming
  }

  private async pickUpAsked(): Promise<void> {
    let asked: HandOverAsked[]
    try {
      const types = ['task_handing', 'task_moved', 'task_removed'] as const
      const lines = await this.wire.opts.client.log.read({ types })
      for (const [task, one] of movesUnsure(lines)) this.unsure.set(task, one)
      asked = handOversOpen(lines)
    } catch (err) {
      this.deps.say(
        `What was being handed to another machine could not be read from the journal (${why(err)}), so nothing an earlier window began is finished here.`,
      )
      return
    }
    for (const one of asked) {
      const { task, machine } = one
      // Asked again in this window since: that one stands.
      if (this.handing.has(task)) continue
      try {
        this.machineNamed(machine)
        const now = this.wire.now()
        this.handing.set(task, {
          task,
          machine,
          branch: one.branch,
          ...(await this.whereItWorks(task)),
          project: projectOf(task),
          there: one.there,
          by: one.by,
          since: one.at,
          from: now,
          lookedAt: now - HAND_LOOK_MS,
          looking: false,
          waiting: 'it has not pushed yet',
          id: one.id,
          toldAt: one.head,
          resumed: true,
          retold: false,
          shown: one.shown,
          unsure: false,
        })
        this.deps.say(
          `${task} was being handed to ${machine} when Tade last closed, so I am looking again: once its work is on origin, ${machine} begins on it and the agent here stops. If that has not happened within ${HAND_MS / 60_000} minutes, nothing changes and I say so.`,
        )
      } catch (err) {
        await this.letGo(
          task,
          machine,
          `${task} was being handed to ${machine} when Tade last closed, and it cannot go on: ${why(err)} Its agent goes on here.`,
        )
      }
    }
  }

  /** A hand-over let go of without moving: forgotten, written down so no window picks it up, and said. */
  private async letGo(
    task: string,
    machine: string,
    said: string,
    unsure: string | null = null,
  ): Promise<void> {
    this.handing.delete(task)
    let unwritten = ''
    try {
      await this.wire.opts.client.log.append({
        type: 'task_handing',
        task,
        detail: { to: machine, ended: said, ...(unsure === null ? {} : { unsure }) },
      })
    } catch (err) {
      unwritten = ` That could not be written down (${why(err)}), so the next window looks at it again.`
    }
    this.deps.say(`${said}${unwritten}`)
  }

  /** Where a task's agent works, as the journal said when it was made. Throws where it does not say. */
  private async whereItWorks(task: string): Promise<Pick<HandedFrom, 'cwd' | 'workspace'>> {
    const [made] = await this.wire.opts.client.log.read({ task, types: ['task_created'] })
    const cwd = typeof made?.detail.worktree === 'string' ? made.detail.worktree : null
    if (cwd === null) throw new Error(`The journal does not say where ${task} works.`)
    return { cwd, workspace: made?.detail.workspace === 'checkout' ? 'checkout' : 'worktree' }
  }

  /**
   * A running task, handed to that machine: asked there first, its agent told
   * to commit and push, and looked at on the beat until it has (`look`).
   * Answers what was set going; throws why not.
   */
  async handOver(
    task: string,
    machine: string,
    by: By,
    agreed?: (plan: HandPlan) => void,
  ): Promise<string> {
    this.machineNamed(machine)
    // What an earlier window left open first, so one is never asked twice.
    await this.resume()
    if (this.handing.has(task) || this.moving.has(task)) {
      throw new Error(`${task} is already being moved`)
    }
    this.moving.add(task)
    try {
      return await this.tellToPush(task, machine, by, agreed)
    } finally {
      this.moving.delete(task)
    }
  }

  /** A running task as it would be handed over, or why it cannot be. Tells nobody anything. */
  private async planHand(task: string, machine: string): Promise<HandPlan> {
    const client = this.wire.opts.client
    if (!client.runs().some((run) => run.task === task)) {
      throw new Error(
        `${task} has no agent running here to hand over: queued work is started there with Start on ${machine}, and a stopped one is opened again first.`,
      )
    }
    const file = await readTaskFile(this.wire.opts.home, task)
    if (file === null) throw new Error(`There is no task called ${task} here.`)
    await this.notFromOutside(file, task)
    if (file.race || file.replay) {
      throw new Error(
        `${task} is one entrant in a measurement made on this machine, so it stays here.`,
      )
    }
    // What waits on it here follows it there (`followWait`), so nothing is refused for it.
    const there = this.projectThere(projectOf(task), machine)
    const reach = this.deps.reach(machine)
    if (reach === null || !reach.live) {
      throw new Error(`${machine} is not linked now, so nothing was moved.`)
    }
    const { cwd, workspace } = await this.whereItWorks(task)
    const own = `${TASK_BRANCH_PREFIX}${task.slice(task.indexOf('/') + 1)}`
    const branch = workspace === 'worktree' ? ((await branchAt(cwd)) ?? own) : own
    const at = await runProgram('git', ['-C', cwd, 'rev-parse', 'HEAD'], { timeoutMs: 10_000 })
    if (at.code !== 0) throw new Error(`${task}'s work has no commit to begin from.`)
    const head = at.stdout.trim()
    const from: HandedFrom = { task, machine, branch, cwd, workspace }
    const { take, left } = await this.handTake(file, { ...from, there, id: null }, head)
    return {
      kind: 'running',
      task,
      machine,
      there,
      from,
      says: handSays(from),
      head,
      take,
      left,
      reach,
    }
  }

  private async tellToPush(
    task: string,
    machine: string,
    by: By,
    agreed?: (plan: HandPlan) => void,
  ): Promise<string> {
    const client = this.wire.opts.client
    const plan = await this.planHand(task, machine)
    const { from, head, there, take } = plan
    const { branch } = from
    const project = projectOf(task)
    const slug = take.name
    // Asked first, so an agent is never stopped for a name already used there.
    const asked = await askThere(plan.reach, machine, {
      from: take.from,
      was: task,
      project: there,
      name: slug,
      intent: take.intent.slice(0, TAKE_WORDS_MOST),
      prompt: '',
      context: '',
      links: [],
      after: [],
      begins: { branch, head },
      check: true,
    })
    if (!asked.took) throw new Error(`${machine} would not take ${task}: ${printable(asked.said)}`)
    // Nothing is waited for between this and its agent being told.
    agreed?.(plan)
    await client.steerAgent(task, plan.says)
    const now = this.wire.now()
    const id = randomUUID()
    // Written down, so Tade closing before the push lands is not the end of
    // it — and before anything can look, so its end is always written after it.
    let kept =
      ' Closing the lid or Tade before then is fine: it is written down, and finished once Tade is open and awake here again.'
    try {
      await client.log.append({
        type: 'task_handing',
        task,
        detail: {
          to: machine,
          there,
          branch,
          by,
          id,
          head,
          ...(agreed === undefined ? {} : { shown: sentMark(take) }),
        },
      })
    } catch (err) {
      kept = ` It could not be written down (${why(err)}), so if Tade closes before then, nothing finishes it.`
    }
    this.handing.set(task, {
      ...from,
      project,
      there,
      by,
      since: now,
      from: now,
      lookedAt: now,
      looking: false,
      waiting: 'it has not pushed yet',
      id,
      toldAt: head,
      resumed: false,
      retold: false,
      shown: agreed === undefined ? null : sentMark(take),
      unsure: false,
    })
    return `Told ${task} to commit and push to ${branch} for ${machine}. Once its work is on origin and its turn is over, ${machine} begins on it as ${there}/${slug} and the agent here stops — its conversation does not move. If that has not happened within ${HAND_MS / 60_000} minutes, nothing changes and I say so.${kept}`
  }

  /** One look at a hand-over: given up, still waiting, or handed. */
  private async look(handing: Handing, now: number): Promise<void> {
    handing.looking = true
    handing.lookedAt = now
    const { task, machine } = handing
    try {
      if (now - handing.from > HAND_MS) {
        if (handing.unsure) {
          await this.letGo(
            task,
            machine,
            `Whether ${machine} has ${task} is not known: it was asked, and ${handing.waiting}. Look at its queue there. Its agent goes on here.`,
            handing.id ?? '',
          )
          return
        }
        await this.letGo(
          task,
          machine,
          `${task} was told to commit and push for ${machine} ${HAND_MS / 60_000} minutes ago, and ${handing.waiting}: nothing was started on ${machine}, and it goes on here.`,
        )
        return
      }
      const client = this.wire.opts.client
      const run = client.runs().find((one) => one.task === task)
      // Not part way through a turn, which may be part way through the push.
      if (run !== undefined && client.turnOf(run.run) === 'running') {
        handing.waiting = 'it is still in its turn'
        return
      }
      const since =
        run === undefined
          ? []
          : (await client.log.read({ task, types: ['turn_done', 'lane_opened'] })).filter(
              (line) => Date.parse(line.ts) >= handing.since,
            )
      const pushed = await pushedTo(handing)
      // And not before it has answered: a push past the commit it was told at,
      // heard or not — a turn that ended while Tade was closed, under a driver
      // whose agents outlive it, may never be journalled. A turn ended since is
      // the quicker word, and the only one where it had nothing new to push.
      const answered =
        since.some((line) => line.type === 'turn_done') ||
        ('head' in pushed && (await pushedPast(handing.cwd, handing.toldAt, pushed.head)))
      if (run !== undefined && !answered) {
        handing.waiting =
          'not' in pushed
            ? pushed.not
            : 'it has pushed nothing since it was told, and no turn of its has ended since'
        // Opened again since, and idle — said so by pi, so it is up to be told.
        const opened = since.some(
          (line) => line.type === 'lane_opened' && line.lane === `${task}/agent`,
        )
        if (opened && client.turnOf(run.run) === 'idle') await this.retell(handing)
        return
      }
      if ('not' in pushed) {
        handing.waiting = pushed.not
        return
      }
      const reach = this.deps.reach(machine)
      if (reach === null || !reach.live) {
        handing.waiting = `its work is on origin, and ${machine} is not linked now`
        return
      }
      this.handing.delete(task)
      let handed: { went: boolean; said: string; unsure?: boolean }
      try {
        handed = await this.handed(handing, reach, pushed.head)
      } catch (err) {
        if (!(err instanceof NoAnswer) || handing.id === null) throw err
        // Not a no: it may be there. Asked again by the same id, it is told.
        this.handing.set(task, handing)
        if (!handing.unsure) {
          this.deps.say(
            `${machine} was asked to take ${task} and no answer came, so whether it has it is not known. I ask again by the same id, which is never taken twice.`,
          )
        }
        handing.unsure = true
        handing.waiting = 'no answer came'
        return
      }
      if (handed.went) this.deps.say(handed.said)
      else await this.letGo(task, machine, handed.said, handed.unsure ? (handing.id ?? '') : null)
    } catch (err) {
      await this.letGo(
        task,
        machine,
        `${task} was not handed to ${machine}: ${why(err)}. Its agent goes on here.`,
      )
    } finally {
      handing.looking = false
    }
  }

  /**
   * An agent opened again part way through being handed over, told nothing by
   * the opening: told once more what it was asked, in its own lane and here.
   */
  private async retell(handing: Handing): Promise<void> {
    if (handing.retold) return
    // Before it is sent: one that throws is not sent again on the next look.
    handing.retold = true
    const { task, machine } = handing
    try {
      await this.wire.opts.client.steerAgent(task, handAgainSays(handing))
      this.deps.say(
        `${task} was opened again part way through being handed to ${machine}, and had not finished what it was asked, so I told it again to commit and push.`,
      )
    } catch (err) {
      this.deps.say(
        `${task} was opened again part way through being handed to ${machine}, and could not be told again to commit and push (${why(err)}): tell it, or it is let go of when its time is up.`,
      )
    }
  }

  /** What a hand-over sends, beginning there at `head`: read off the task now. */
  private async handTake(
    file: TaskFile,
    of: { task: string; machine: string; branch: string; there: string; id: string | null },
    head: string,
  ): Promise<Pick<HandPlan, 'take' | 'left'>> {
    const { task, branch } = of
    const context = await contextOf(this.wire, task, file)
    const here = machineLabel()
    const { files, left } = await filesOf(this.wire, task)
    const note = handedNote({ machine: here, task, branch, head, told: file.start?.prompt ?? '' })
    const take: Take = {
      from: here,
      was: task,
      project: of.there,
      name: task.slice(task.indexOf('/') + 1),
      intent: file.intent_spoken,
      prompt: carryOnSays({ machine: here, branch }),
      context: [context.context.trim(), note].filter((part) => part !== '').join('\n\n'),
      links: context.links,
      ...carriedOf(file),
      ...(files.length > 0 ? { files } : {}),
      // Under way already: what it waited on has been waited for.
      after: [],
      begins: { branch, head },
      check: false,
      ...(of.id === null ? {} : { handOver: of.id }),
    }
    return { take, left }
  }

  /** Its work is on origin: made there, and the agent here stopped. Whether it went, and what happened in a sentence. */
  private async handed(
    handing: Handing,
    reach: { link: RemoteLink; remote: Remote },
    head: string,
  ): Promise<{ went: boolean; said: string; unsure?: boolean }> {
    const { task, machine, branch } = handing
    const client = this.wire.opts.client
    const file = await readTaskFile(this.wire.opts.home, task)
    if (file === null) throw new Error('its task file is gone')
    const { take, left } = await this.handTake(file, handing, head)
    if (handing.shown !== null && sentMark(take) !== handing.shown) {
      throw new Error(
        'what would go with it is not what was shown when it was asked for: ask again',
      )
    }
    if (take.context.length > TAKE_CONTEXT_MOST || take.intent.length > TAKE_WORDS_MOST) {
      throw new Error(`its context is longer than one request to ${machine} carries`)
    }
    const { answer, readId } = await askHanding(reach, machine, take)
    if (!answer.took) {
      const left = `Its work is on origin at ${branch}, and its agent goes on here.`
      // Asked by an earlier window too, of a machine that could not say which
      // hand-over it was: the name it refuses may be the one it was given then.
      const unsure = (handing.resumed || handing.unsure) && !readId
      return {
        went: false,
        unsure,
        said: unsure
          ? `Whether ${machine} has ${task} cannot be told: it said ${printable(answer.said)}, which may be the name it was given when a window here asked before Tade closed — look at its queue. ${left}`
          : `${machine} did not take ${task}: ${printable(answer.said)}. ${left}`,
      }
    }
    const as = printable(answer.task)
    const after: string[] = left.length > 0 ? [leftSays(left)] : []
    try {
      await client.stopAgent(task)
    } catch (err) {
      after.push(`its agent here could not be stopped (${why(err)}): stop it`)
    }
    try {
      await client.parkTask(task, true, { by: handing.by })
    } catch (err) {
      after.push(`it could not be parked here (${why(err)})`)
    }
    await client.log.append({
      type: 'task_moved',
      task,
      detail: { to: machine, as, how: 'running', branch, head, by: handing.by },
    })
    void this.wire.live?.refresh()
    const pushes =
      answer.pushes === false
        ? ` ${machine} cannot push to ${branch} with its own credentials yet, so its agent's work stays there until it can.`
        : ''
    const gone = answer.already ? `had gone to ${machine} already` : `went to ${machine}`
    const went = `${task} ${gone} as ${as}, on ${branch} at ${head.slice(0, 12)}: its agent here is stopped and parked, and its conversation stays here.`
    return {
      went: true,
      said: `${went}${pushes}${after.length > 0 ? ` But ${after.join(', and ')}.` : ''}`,
    }
  }

  /**
   * Queued work, started on that machine instead of here: asked there, and
   * removed here once it is taken. Answers what happened; throws why not.
   */
  async startThere(task: string, machine: string, by: By, how: Placing = {}): Promise<string> {
    this.machineNamed(machine)
    if (this.moving.has(task)) throw new Error(`${task} is already being moved`)
    this.moving.add(task)
    try {
      return await this.moveQueued(task, machine, by, how)
    } finally {
      this.moving.delete(task)
    }
  }

  /**
   * What queued work waits on, written as `machine` reads it: a task of this
   * machine's as `<this machine's label>:<task>`, one of that machine's bare,
   * and one of a third machine's by the label it calls itself, which is the
   * name every machine's copy of its journal is kept under.
   */
  private async waitsThere(after: readonly Wait[], machine: string): Promise<Take['after']> {
    if (after.length === 0) return []
    const self = machineLabel()
    // Read only where a wait names another machine; one that cannot be read
    // refuses the move with why, rather than send a wait nobody there can follow.
    const fleet = after.some((dep) => waitsElsewhere(dep.task))
      ? await this.wire.live?.readFleet()
      : undefined
    const target = machineNamed(fleet, machine)
    // What went to that machine already, as its own answer called it: a wait on
    // it is a wait on the task there. Written as this machine's, it is met only
    // once this machine's journal has reached that one to follow it by, which
    // is never where this one closes first.
    const gone = new Map<string, string>()
    for (const line of await this.wire.opts.client.log.read({ types: ['task_moved'] })) {
      const { to, as } = line.detail
      if (line.task === null) continue
      if (to === machine && typeof as === 'string') gone.set(line.task, as)
      else gone.delete(line.task)
    }
    for (const dep of after) {
      if (gone.has(dep.task)) continue
      const not = await this.unseenWait(dep.task, fleet)
      if (not === null) continue
      throw new Error(
        `It waits on ${dep.task}, and ${not}, so on ${machine} it could wait for ever: change that wait here first, then move it.`,
      )
    }
    return after.map((dep) => {
      const { machine: on, task } = parseWait(dep.task)
      if (on === null) return { task: gone.get(task) ?? waitOn(self, task), why: dep.why }
      const named = machineNamed(fleet, on)
      if (on === machine || (target !== null && named === target)) return { task, why: dep.why }
      return { task: waitOn(named?.name ?? on, task), why: dep.why }
    })
  }

  /**
   * Why nobody could ever see this wait met, or null where it can be: its task
   * finished, or is still one its own machine has.
   */
  private async unseenWait(id: string, known: Fleet | undefined): Promise<string | null> {
    const log = this.wire.opts.client.log
    const moves = await log.read({ types: ['task_moved', 'task_taken'] })
    const went = moves.some((line) => line.type === 'task_moved' && line.task === id)
    const fleet = known ?? (went ? await this.wire.live?.readFleet() : undefined)
    const followed = followWait(id, fleet, moves)
    if (followed.kind === 'unseen') return followed.why
    if (followed.kind === 'there') {
      if (followed.finished) return null
      if (followed.removed) return `${followed.task} was removed on ${followed.machine.name}`
      return followed.known
        ? null
        : `${followed.machine.name}'s journal here has no task called ${followed.task}`
    }
    const { task } = followed
    const types = ['task_created', 'task_taken', 'task_done', 'task_removed'] as const
    const seen = new Set((await log.read({ task, types })).map((line) => line.type))
    if (seen.has('task_done')) return null
    if (seen.has('task_removed')) return `${task} was removed before it finished`
    if (seen.has('task_created') || seen.has('task_taken')) return null
    // One with a task file and no line of its making can still finish, which is all that is read.
    return (await readTaskFile(this.wire.opts.home, task)) === null
      ? `this machine has no task called ${task}`
      : null
  }

  /** A queued task's own file, where it is queued here and has not started. */
  private async queuedFile(task: string): Promise<TaskFile & { start: StartCondition }> {
    // Asked of the task file and the journal, never of the last look, which
    // may be a moment behind work planned just now.
    const file = await readTaskFile(this.wire.opts.home, task)
    const client = this.wire.opts.client
    const started =
      client.runs().some((run) => run.task === task) ||
      (await client.log.read({ task, types: ['queue_started'] })).length > 0
    if (file === null || !file.start || started) {
      throw new Error(`There is no queued work called ${task} here.`)
    }
    return { ...file, start: file.start }
  }

  /** Queued work as it would go, or why it cannot. Changes nothing. */
  private async planQueued(
    task: string,
    machine: string,
    by: By,
    how: Placing,
  ): Promise<QueuedPlan> {
    const file = await this.queuedFile(task)
    await this.notFromOutside(file, task)
    if (file.parked && !how.madeParked && !how.again) {
      throw new Error(
        `${task} is parked here, which is a decision still to be made on this machine: pick it up, or decide about it, before it goes anywhere.`,
      )
    }
    if (file.race || file.replay) {
      throw new Error(
        `${task} is one entrant in a measurement made on this machine, so it stays here.`,
      )
    }
    if (file.kind === 'operate') {
      throw new Error(
        `${task} is operate work, which Tade does with its own verbs where it was asked and no agent starts for, so there is nothing to send.`,
      )
    }
    // A document is approved on the machine that keeps it, so that wait cannot go.
    const approval = file.start.after.filter((one) => one.approved).map((one) => one.task)
    if (approval.length > 0) {
      throw new Error(
        `${task} waits for you to approve what ${approval.join(', ')} produced, which is approved on the machine that keeps it, so it stays here: approve it first, or change that wait.`,
      )
    }
    // Whatever waits on it here follows it there (`followWait`).
    const project = projectOf(task)
    const there = this.projectThere(project, machine)
    const reach = this.deps.reach(machine)
    if (reach === null || !reach.live)
      throw new Error(`${machine} is not linked now, so nothing was moved.`)
    const { files, left } = await filesOf(this.wire, task)
    const take: Take = {
      from: machineLabel(),
      was: task,
      project: there,
      name: task.slice(task.indexOf('/') + 1),
      intent: file.intent_spoken,
      prompt: file.start.prompt,
      ...(await contextOf(this.wire, task, file)),
      ...carriedOf(file),
      ...(files.length > 0 ? { files } : {}),
      ...(how.start || (by === 'you' && !how.madeParked) ? { start: true as const } : {}),
      ...(file.start.at ? { at: file.start.at } : {}),
      after: await this.waitsThere(file.start.after, machine),
      ...(how.placed ? { placed: how.placed } : {}),
      ...(file.start.from
        ? { begins: await beginsOf(this.wire, task, project, file.start.from) }
        : {}),
      check: false,
      // The same id however often it is sent: taken once there, it is answered `already`.
      handOver: queuedTakeId(this.wire.opts.client.machine.id, task, file.created),
    }
    if (take.intent.length > TAKE_WORDS_MOST || take.prompt.length > TAKE_WORDS_MOST) {
      throw new Error(`${task}'s words are longer than one request to ${machine} carries.`)
    }
    return { kind: 'queued', task, machine, there, take, left, reach, again: how.again === true }
  }

  /**
   * What a move would send and to where, for a screen to show whole before
   * anybody presses — a running task handed over, any other as queued work.
   */
  async planned(
    task: string,
    machine: string,
    by: By,
    how: Pick<Placing, 'again'> = {},
  ): Promise<QueuedPlan | HandPlan> {
    this.machineNamed(machine)
    if (this.moving.has(task) || this.handing.has(task)) {
      throw new Error(`${task} is already being moved`)
    }
    return this.running(task)
      ? this.planHand(task, machine)
      : this.planQueued(task, machine, by, how)
  }

  /** Whether a machine took a task by an id it was sent under; null where it cannot be asked. */
  async asked(task: string, machine: string, id: string): Promise<TakeAnswer | null> {
    this.machineNamed(machine)
    const reach = this.deps.reach(machine)
    if (reach === null || !reach.live) return null
    const there = this.projectThere(projectOf(task), machine)
    return await askThere(reach, machine, {
      from: machineLabel(),
      was: task,
      project: there,
      name: task.slice(task.indexOf('/') + 1),
      intent: '',
      prompt: '',
      context: '',
      links: [],
      after: [],
      check: true,
      handOver: id,
    })
  }

  /** Throws where work came from outside this machine, which no move may take from its check. */
  private async notFromOutside(file: TaskFile, task: string): Promise<void> {
    const items = intakeFrom(await this.wire.opts.client.log.read({ types: INTAKE_EVENTS }))
    const stays = outsideStays(task, file.by, items)
    if (stays !== null) throw new Error(stays)
  }

  /** Whether a task's agent is running here. */
  running(task: string): boolean {
    return this.wire.opts.client.runs().some((run) => run.task === task)
  }

  /** The machines holding a project's repository, and whether each is linked now. */
  thereFor(project: string): { machine: string; live: boolean }[] {
    const names = [...new Set(this.deps.sameAs(project).map((one) => one.machine))]
    const linked = new Set(this.deps.machines().remotes.map((one) => one.name))
    return names
      .filter((machine) => linked.has(machine))
      .map((machine) => ({ machine, live: this.deps.reach(machine)?.live === true }))
  }

  /**
   * What became of the last time queued work was sent, where no answer came:
   * finished here where that machine has it, which is said; else whether it is
   * still set aside by that move and by nobody since. Throws where nobody can
   * say, or where it was sent to another machine.
   */
  private async lastTry(
    task: string,
    machine: string,
    by: By,
  ): Promise<{ said: string } | { again: boolean; asked: boolean }> {
    const client = this.wire.opts.client
    const types = ['task_handing', 'task_moved', 'task_removed', 'state_change'] as const
    const lines = await client.log.read({ task, types })
    const last = movesUnsure(lines.filter((line) => line.type !== 'state_change')).get(task)
    if (last === undefined) return { again: false, asked: false }
    const file = await this.queuedFile(task)
    const stays = file.parked ? ' It stays parked here.' : ''
    const unknown = `${task} was sent to ${last.machine} and no answer came, so whether it is there is not known.`
    if (last.machine !== machine) {
      throw new Error(`${unknown} Start on ${last.machine} again asks it first.${stays}`)
    }
    const answer = last.id === '' ? null : await this.asked(task, machine, last.id)
    if (answer === null) {
      throw new Error(
        `${unknown} ${machine} cannot be asked now: try again once it is linked.${stays}`,
      )
    }
    if (!answer.took) {
      throw new Error(
        `${unknown} Asked again, it said: ${printable(answer.said)}. Look at its queue.${stays}`,
      )
    }
    if (answer.already) return { said: await this.finish(file, task, machine, answer, by) }
    // Parked or picked up by anybody since it was sent is a decision of theirs.
    return { again: file.parked && asideByMove(lines, task, last), asked: true }
  }

  /** Queued work that machine says it has already: the move finished here, and what happened. */
  private async finish(
    file: TaskFile & { start: StartCondition },
    task: string,
    machine: string,
    answer: { task: string },
    by: By,
  ): Promise<string> {
    const as = printable(answer.task)
    if (!file.parked) await this.asideFound(task, machine, as, by)
    const after = (await this.waitsThere(file.start.after, machine)).map((one) => one.task)
    const had = `${task} had gone to ${machine} already, as ${as}.`
    return await this.went({ task, machine, as, by, after }, had)
  }

  /**
   * Whether the machine work was sent to with no answer has it, for whoever
   * would start it here (`startsHere`, `@tade/workbench`'s `moved-away.ts`):
   * finished here where it has, and known not to be there where it never came.
   */
  async became(task: string, last: MoveUnsure, by: string): Promise<MovedAnswer> {
    const { machine, id } = last
    const unknown = (said: string): MovedAnswer => ({ kind: 'unknown', said })
    if (this.moving.has(task)) return unknown('it is being moved now')
    this.moving.add(task)
    try {
      const file = await this.queuedFile(task)
      const asked = id === '' ? null : this.asked(task, machine, id)
      const answer = await inTime(asked ?? Promise.resolve(null), BECAME_MS, null)
      if (answer === null) return unknown(`${machine} cannot be asked now`)
      if (!answer.took) return unknown(`asked again, ${machine} said ${printable(answer.said)}`)
      if (answer.already) {
        const who = askerOf(by) ? by : 'you'
        return { kind: 'there', said: await this.finish(file, task, machine, answer, who) }
      }
      await this.known(task, machine, 'it never came')
      return { kind: 'absent', said: `${machine} does not have ${task}` }
    } catch (err) {
      return unknown(why(err))
    } finally {
      this.moving.delete(task)
    }
  }

  /** Set aside work that was picked up here since and is found there, before it can start here too. */
  private async asideFound(task: string, machine: string, as: string, by: By): Promise<void> {
    await this.wire.opts.client.parkTask(task, true, { by, was: false })
    const lines = await this.wire.opts.client.log.read({ task, types: ['queue_started'] })
    if (lines.length === 0 && !this.running(task)) return
    throw new Error(
      `${machine} has ${task} already, as ${as}, and it has started here since: stop one of them.`,
    )
  }

  private async moveQueued(task: string, machine: string, by: By, asked: Placing): Promise<string> {
    const last = await this.lastTry(task, machine, by)
    if ('said' in last) return last.said
    const how = last.again ? { ...asked, again: true } : asked
    const plan = await this.planQueued(task, machine, by, how)
    const { take, left, reach } = plan
    // Nothing is waited for between this and its being set aside.
    how.agreed?.(plan)
    // Set aside while it moves, so this queue cannot start it meanwhile —
    // against what was read, so a park somebody made since is not undone.
    // Work made to be placed was made parked, and whoever made it decides what
    // becomes of it where it is not taken.
    if (!how.madeParked && !how.again) {
      try {
        await this.wire.opts.client.parkTask(task, true, { by, was: false })
      } catch (err) {
        throw new Error(`${task} could not be set aside to move: ${why(err)}`)
      }
    }
    // Sent once before, it is not picked up: whoever set it aside decides that.
    const back = async () =>
      how.again
        ? '. It is still parked here: pick it up to start it here'
        : how.madeParked
          ? ''
          : await this.pickUp(task, by)
    const answer = await this.askOnceMore(reach, machine, take).catch((err: unknown) => {
      if (err instanceof NoAnswer) return err
      return new Error(why(err))
    })
    // No answer is not a no: it may be queued there, so it stays parked here.
    if (answer instanceof NoAnswer) {
      await this.notKnown(task, machine, take.handOver ?? '')
      throw answer
    }
    if (answer instanceof Error) throw new Error(`${answer.message}${await back()}`)
    if (!answer.took) {
      // Asked by its id and refused, it is not there: nothing is unknown about it now.
      if (last.asked) await this.known(task, machine, printable(answer.said))
      throw new Error(`${machine} did not take ${task}: ${printable(answer.said)}${await back()}`)
    }
    const as = printable(answer.task)
    const behind = left.length > 0 ? ` ${leftSays(left)}.` : ''
    return await this.went(
      {
        task,
        machine,
        as,
        by,
        after: take.after.map((one) => one.task),
        ...(how.placed ? { placed: how.placed } : {}),
      },
      `${task} went to ${machine} as ${as}: ${printable(answer.said)}${behind}`,
    )
  }

  /** Queued work that machine has: written down, and removed here. What happened, in a sentence. */
  private async went(
    of: {
      task: string
      machine: string
      as: string
      by: By
      after: readonly string[]
      placed?: string
    },
    went: string,
  ): Promise<string> {
    const { task, machine, as, by, after, placed } = of
    try {
      await this.wire.opts.client.log.append({
        type: 'task_moved',
        task,
        detail: {
          to: machine,
          as,
          how: 'queued',
          by,
          ...(placed ? { placed } : {}),
          ...(after.length > 0 ? { after } : {}),
        },
      })
    } catch (err) {
      // It is there all the same, so it is never said to have failed.
      return `${task} went to ${machine} as ${as}. That could not be written down here (${why(err)}), so it stays parked here: remove it.`
    }
    this.unsure.delete(task)
    const removed = await removeHere(this.wire, task, projectOf(task))
    void this.wire.live?.refresh()
    return removed === null
      ? `${went} It is no longer queued here.`
      : `${went} It could not be removed here (${removed}), so it stays parked here: remove it.`
  }

  /**
   * The take, asked again once where no answer came back — by its id, so a
   * take that landed the first time is answered `already` — and of a machine
   * too old to read the id, asked without it.
   */
  private async askOnceMore(
    reach: { link: RemoteLink; remote: Remote },
    machine: string,
    take: Take,
  ): Promise<TakeAnswer> {
    try {
      return (await askHanding(reach, machine, take)).answer
    } catch (err) {
      if (!(err instanceof NoAnswer)) throw err
      const again = this.deps.reach(machine)
      if (again === null || !again.live) throw err
      return (await askHanding(again, machine, take)).answer
    }
  }

  /** The project there that is this one's repository: exactly one, or why not. */
  private projectThere(project: string, machine: string): string {
    const there = this.deps.sameAs(project).filter((one) => one.machine === machine)
    if (there.length === 1 && there[0]) return there[0].project
    if (there.length === 0) {
      throw new Error(
        `${machine} has no project that is ${project}'s repository — or has not said yet which of its projects are which: open it there first, or move the whole project.`,
      )
    }
    throw new Error(
      `${machine} has ${there.map((one) => one.project).join(' and ')}, each ${project}'s repository, and which one is not mine to guess: move it there by talking to ${machine}'s orchestrator.`,
    )
  }

  /** Written down that nobody knows whether it is there, for whoever looks next (`movesUnsure`). */
  private async notKnown(task: string, machine: string, id: string): Promise<void> {
    const ended = `${machine} was asked to take it and no answer came, so whether it is there is not known.`
    this.unsure.set(task, { machine, id })
    try {
      await this.wire.opts.client.log.append({
        type: 'task_handing',
        task,
        detail: { to: machine, ended, unsure: id },
      })
    } catch (err) {
      this.deps.say(`${task}: ${ended} That could not be written down (${why(err)}).`)
    }
  }

  /** Written down that it did not go, where that was not known (`notKnown`). */
  private async known(task: string, machine: string, said: string): Promise<void> {
    this.unsure.delete(task)
    const ended = `${machine} did not take it: ${said}`
    try {
      const detail = { to: machine, ended }
      await this.wire.opts.client.log.append({ type: 'task_handing', task, detail })
    } catch (err) {
      this.deps.say(`${task}: ${ended}. That could not be written down (${why(err)}).`)
    }
  }

  /** Picked up again here, as it was before it was set aside to move: what to add where it could not be. */
  private async pickUp(task: string, by: By): Promise<string> {
    try {
      await this.wire.opts.client.parkTask(task, false, { by, was: true })
      return ''
    } catch (err) {
      return `. It is still parked here (${why(err)}): pick it up to start it here`
    }
  }

  /** A machine linked here, by its name, or why that name is not one. */
  private machineNamed(name: string): string {
    const machines = this.deps.machines().remotes
    if (machines.some((one) => one.name === name)) return name
    const names = machines.map((one) => one.name).join(', ')
    throw new Error(
      `No machine here is called ${name}: ${names === '' ? 'none is linked (tade remote add)' : `the ones linked are ${names}`}.`,
    )
  }
}
