import {
  AGENT_STARTS,
  type Asker,
  answersFor,
  atOnceIn,
  type Config,
  chatTaskOf,
  closedKept,
  devServerUrl,
  documentSize,
  expandHome,
  type KeptWork,
  keptSaid,
  type PastLimit,
  pastLimitSays,
  TaskSize,
  threadAgentOf,
  WORKTREE_MISSING,
  waitingDocuments,
} from '@tade/core'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import type { SkillSaid } from '@tade/harnesses-core'
import { commitsNamed, type WorktreeLoss, worktreeLoss } from '@tade/status'
import {
  type LaneRecord,
  lostChats,
  reopenChat,
  toldAnything,
  type Workbench,
} from '@tade/workbench'
import { Pool } from '@tade/workbench/pool'
import { setTaskStartSize } from '@tade/workbench/tasks'
import { marksOf } from '../files.ts'
import { acknowledge } from '../flash.ts'
import {
  type AgentPane,
  doneTasks,
  markOf,
  notice,
  openCard,
  shownName,
  threadTypedInto,
  whichProject,
  withTasks,
} from '../model.ts'
import { type AgentOffers, menuItems, previewPortOf, queueMenuItems } from '../panels/menu/state.ts'
import {
  type CloseDonePanel,
  type ConfirmRemovePanel,
  closeDonePanel,
  confirmRemovePanel,
  lacksSaid,
  promptPanel,
  type RemovalWork,
  removeAsks,
} from '../panels/small/state.ts'
import { answering, unanswered } from '../pending.ts'
import { approvalId } from '../reality.ts'
import { slugify } from '../slug.ts'
import { startSizes } from '../start-size-route.ts'
import { isThere, nextWaiting, refOf, there } from '../there.ts'
import { doing } from '../view/rows.ts'
import {
  type Actions,
  flash,
  type Menus,
  notify,
  type Prompts,
  type Subject,
  type Submits,
  type Wiring,
  why,
} from './context.ts'
import { showAgent } from './opening.ts'
import type { ThereDoor } from './server-agent.ts'
import { type Waker, wakerOf } from './sleep.ts'
import { askStartSize, sizeItems, taskStartSizes } from './start-size.ts'
import { wireAbout } from './talk-wire.ts'
import { documentsHeld } from './web-documents.ts'

/**
 * Agents removed at once behind the list. Each is mostly stopping its agent and
 * a few files; git's part is one at a time per repository whatever this says
 * (`takeAway`), and conversations are archived a few at a time after
 * (`settleRunsLater`).
 */
const REMOVING_AT_ONCE = 4

/**
 * Who asked for a removal and through which door, written on its `task_removed`
 * line: on 25 Dec finished tasks went in batches and the journal could not say
 * whether a person, the orchestrator or a device had asked.
 */
export interface Removing {
  by: string
  why: string
  /** Every finished one at once, none asked about by itself. */
  all?: true
  /** Told what was kept of one, where main did not have all of it. */
  kept?: (kept: KeptWork) => void
  /** The screen's revision read again after a pool wait, before anything is stopped or removed. */
  check?: () => void | Promise<void>
}

const REMOVED_HERE: Removing = { by: 'you', why: 'removed in the window' }

// The agents: making one, opening one again, stopping it, answering it, and
// taking it away. What one *runs on* is `wire/routes.ts`, which its own menu
// reaches through three deps — the two are one question only where that menu
// offers both.
//
// A name is never used twice. pi keeps a conversation by the task's name, so
// a new agent given an old one's would carry on its conversation, which is
// why `startTask` walks past every name a `task_created` ever mentioned
// rather than only the ones on screen.
//
// Opening is never starting. `reopenAgent` reattaches to the conversation the
// agent already has and says nothing to it; the opening instruction belongs
// to the launch that created it, and an agent told its first instruction a
// second time does the work twice. The two sets that guard it — what is being
// opened now, and what this window has already reopened by itself — are here
// for that reason, and so is the promise that an agent stopped on purpose is
// never started again behind your back.
//
// **Nothing here starts an agent nobody asked for.** Adding a project used to
// make one so there was somewhere to type; the empty screen (`view/empty.ts`)
// is that somewhere now, and it is the whole of what a project with no agents
// shows. So an agent comes from a task, from `+ New agent`, or from the
// orchestrator — never from a project existing. What that buys is the promise
// the old one had to carve out by hand: a project whose agents you removed
// stays without one, and closing the window and opening it again brings back
// what was *working* (`reopenLost`) and nothing else.

/** What this subject needs from the rest of the window. */
export interface AgentsDeps {
  /** The config was written by somebody else's hand: read it back. */
  useConfig(config: Config): void
  /** Whether this agent is owed closing, finished or idle too long, so is not coming back (`close-when-done.ts`). */
  closesWhenDone(task: string): boolean
  /** Put a half-written command back on the line, ready to be finished. */
  prefill(line: string): void
  /** Where an agent's own menu leads. */
  openChanges(task: string): Promise<boolean>
  openPlace(target: { path: string }): Promise<void>
  /** Queued work is changed through the queue, so what did it and why is written down. */
  changeQueue(task: string, change: string): Promise<void>
  /** Put text on the clipboard: true when it got there. */
  copyToClipboard(text: string): Promise<boolean>
  /** Its address on the clipboard, and said (`wire/links.ts`). */
  copyLink(task: string): Promise<void>
  /** Share its changes: a link made and copied in one press (`Links.share`). Absent, not offered. */
  share?(task: string): Promise<void>
  /** A page opened in this machine's browser: an agent's dev server, from its menu. */
  openLink(url: string): Promise<void>
  /** What an agent runs on is its own subject (`wire/routes.ts`), and its menu offers three of those. */
  routes(): AgentRoutes
  /** Where a row of another machine's goes (`there.ts`); null where the window links nothing. */
  there(): ThereDoor | null
  /** Why closing finished agents keeps this one (`keptFromCleanup`), or null; absent keeps none. */
  keptFromSweep?(task: string): string | null
  /** The shared content check, substituted only by a window rule test with no real worktree. */
  loss?(worktree: string, base: string, branch: string | null): Promise<WorktreeLoss>
  /**
   * Start or bring back a topic's own agent, through `threadAgentIn`, the
   * operation behind `tade_thread agent`. Absent, `/agent` says it cannot.
   */
  startThreadAgent?(
    thread: string,
    req: { prompt: string },
  ): Promise<{
    agent: string
    harness: string
    cwd: string
    back: boolean
    said?: string
  }>
  /** Stop a topic's own agent through `stopThreadAgent`, behind `tade_thread stop`. */
  stopThreadAgent?(thread: string): Promise<void>
}

/** What its harness lets a person ask of an agent, and the two pickers. */
export interface AgentRoutes {
  offersFor(task: string): AgentOffers | null
  openModels(task: string): Promise<void>
  openAccount(task: string): Promise<void>
}

/** An agent opened again past its project's limit, and by how much. */
interface LaneWentPast {
  project: string
  over: PastLimit
}

const projectOf = (task: string): string => task.split('/')[0] ?? ''

/** One line per project for agents that came back past its limit, at the most any of them counted. */
function cameBackPast(pasts: readonly (LaneWentPast | null)[]): string[] {
  const most = new Map<string, PastLimit>()
  for (const past of pasts) {
    if (!past) continue
    const was = most.get(past.project)
    if (!was || past.over.running > was.running) most.set(past.project, past.over)
  }
  return [...most].map(
    ([project, over]) =>
      `the agents at work when Tade closed ${pastLimitSays(project, over, 'came back')}; queued work there waits for room`,
  )
}

export class Agents implements Subject {
  private readonly wire: Wiring
  private readonly deps: AgentsDeps
  /** A new agent is being made. */
  private starting = false
  /** Tasks whose agent is being opened right now. */
  private readonly opening = new Set<string>()
  /** Agents this window has opened again on its own, so it never does it twice. */
  private readonly reopened = new Set<string>()
  /** The agents being removed behind the list (`removeAll`), a few at a time. */
  private readonly removals = new Pool(REMOVING_AT_ONCE)
  /** Content checks before a removal, bounded like the removals they decide. */
  private readonly lossChecks = new Pool(REMOVING_AT_ONCE)
  /** Whether what the last window left working has been sent for: once, on the first look. */
  private lostSentFor = false
  /** Stopped agents in front of you that a full project kept from opening, said once each. */
  private readonly keptShut = new Set<string>()
  /** Agents whose branch is being named, so a slow git is not asked twice. */
  private readonly naming = new Set<string>()
  /**
   * The machine going away under the agents, and who is told to carry on when
   * it comes back (`sleep.ts`). Here because a laptop waking is the third of
   * the same kind of thing this subject already does — `reopenLost` for a
   * window that closed, `reopenStopped` for an agent that stopped — and all
   * three are held to the same rule: once each, never a loop, and never the
   * opening instruction said a second time.
   */
  private readonly waker: Waker

  constructor(wire: Wiring, deps: AgentsDeps) {
    this.wire = wire
    this.deps = deps
    this.waker = wakerOf(wire)
  }

  /**
   * The window's beat, which is how the machine having been away is noticed
   * at all: a beat that arrives an hour after the last one is a laptop that
   * went to sleep, and the agents it cut off mid-turn are told to carry on.
   */
  beats(): void {
    this.waker.beats(this.wire.now())
  }

  actions(): Actions {
    return {
      'new-agent': () => this.newAgent(''),
      'show-agent:': (task) => {
        this.show(task)
        this.wire.draw()
      },
      'open-agent': async () => {
        // Queued work has no agent yet: starting it goes through the queue, so
        // what started it and why is written down.
        const pane = this.wire.state.panes.find((one) => one.task === this.wire.state.focused)
        if (pane?.queued) await this.deps.changeQueue(pane.task, 'start')
        else if (pane) await this.openAgent(pane.task)
      },
      // There, `×` asks first and removes it, as Remove agent does: that machine
      // offers no close that keeps the worktree, so the question says what goes.
      'close-task:': (task) => {
        const door = this.doorFor(task)
        return door ? door.fromTaskMenu(task, 'remove') : this.closeAgent(task)
      },
      'close-done': () => {
        // Nothing finished is nothing to clean up: said, rather than an empty
        // question nobody can answer. One something is still open for — an
        // Inbox item, a judge's finding — stays (`keptFromCleanup`).
        const finished = doneTasks(this.wire.state)
        const done = finished.filter((pane) => this.deps.keptFromSweep?.(pane.task) == null)
        this.wire.put(
          done.length === 0
            ? notice(
                this.wire.state,
                finished.length === 0
                  ? 'no agent here has finished yet'
                  : 'every finished agent here still has something open for it',
                this.wire.now(),
              )
            : {
                ...this.wire.state,
                // The ones carrying a document nobody has read, named before
                // the press: this button is how six analyses went in two
                // seconds, before documents outlived their tasks.
                panel: closeDonePanel(
                  done.map((pane) => pane.task),
                  done.flatMap((pane) => (this.unreadDocument(pane.task) ? [pane.task] : [])),
                ),
              },
        )
        this.wire.draw()
      },
      approve: () => this.decide(true),
      deny: () => this.decide(false),
      'next-waiting': () => {
        // The ones on a linked server too, as `! N waiting` counts them: one
        // there is stood beside and looked at, as pressing its row does.
        const door = this.deps.there()
        const next = nextWaiting(this.wire.state, door?.waiting() ?? [])
        if (typeof next === 'string') this.show(next)
        else if (next !== null) this.show(there(next.machine, next.agent))
        this.wire.draw()
      },
      ...this.toastActions(),
      '/new': (rest) => this.newAgent(rest),
      '/agent': (rest) => this.startThreadAgent(rest),
      '/stop': (rest) => this.stopAgent(rest),
      '/open': (rest) => {
        const task = this.findTask(rest)
        if (!task) {
          notify(this.wire, rest ? `no agent like ${rest}` : 'which agent? /open name')
          this.deps.prefill('/open ')
          return
        }
        this.show(task)
        this.wire.draw()
      },
    }
  }

  /**
   * A toast is answered from the toast: whichever button was pressed, it goes.
   * Show puts the agent's card in front, where all of it can be read, and allow
   * and deny answer it.
   */
  private toastActions(): Actions {
    const dismiss = (task: string) => {
      this.wire.put({
        ...this.wire.state,
        toasts: this.wire.state.toasts.filter((one) => one.task !== task),
      })
    }
    return {
      'toast-close:': (task) => {
        dismiss(task)
        this.wire.draw()
      },
      'toast-show:': (task) => {
        this.show(task)
        this.wire.put(openCard(this.wire.state, task))
        this.wire.draw()
      },
      'toast-allow:': async (task) => {
        dismiss(task)
        await this.decideFor(task, true)
        this.wire.draw()
      },
      'toast-deny:': async (task) => {
        dismiss(task)
        await this.decideFor(task, false)
        this.wire.draw()
      },
    }
  }

  menus(): Menus {
    return {
      'new-agent-size': {
        title: () => 'Start on which size?',
        items: sizeItems,
        choose: ({ project, intent }, item) => this.startNew(project, intent, TaskSize.parse(item)),
      },
      'agent-size': {
        title: () => 'Start on which size?',
        items: sizeItems,
        choose: async ({ task }, item) => {
          const size = TaskSize.parse(item)
          const door = this.doorFor(task)
          if (door) return door.fromTaskMenu(task, 'start', size)
          await this.openAgent(task, true, size)
        },
      },
      task: {
        title: (subject) => {
          const door = this.doorFor(subject.task)
          if (door) return door.title(subject.task)
          const pane = this.wire.state.panes.find((one) => one.task === subject.task)
          return pane ? shownName(pane) : subject.task
        },
        items: (subject) => {
          const door = this.doorFor(subject.task)
          if (door) return door.taskItems(subject.task)
          const pane = this.wire.state.panes.find((one) => one.task === subject.task)
          if (pane?.queued) return queueMenuItems(pane.queued)
          return pane
            ? menuItems(
                { ...pane, capped: this.wire.opts.client.boxes },
                this.wire.live?.changes(subject.task).length ?? 0,
                this.deps.routes().offersFor(subject.task) ?? undefined,
              )
            : []
        },
        choose: (subject, item) => this.fromTaskMenu(subject.task, item),
      },
    }
  }

  submits(): Submits {
    return {
      'confirm-remove': (panel, choice) =>
        choice === 'resume'
          ? this.resumeInstead(panel)
          : choice === 'finish'
            ? this.finishInstead(panel)
            : this.removeTask(panel),
      'close-done': (panel) => this.closeDone(panel),
    }
  }

  prompts(): Prompts {
    return {
      'rename-agent': async (panel, text) => {
        if (!panel.target) return
        const door = this.doorFor(panel.target)
        if (door) {
          const said = await door.rename(panel.target, text)
          this.wire.put(acknowledge({ ...this.wire.state, panel: null }, said, this.wire.now()))
          return
        }
        const worktree = this.wire.live?.worktreeOf(panel.target)
        if (!worktree) throw new Error(`I do not know where ${panel.target} works`)
        const title = await this.wire.opts.client.renameAgent({
          task: panel.target,
          worktree,
          title: text,
        })
        await this.wire.live?.refresh()
        this.wire.put(
          acknowledge(
            { ...this.wire.state, panel: null },
            `${panel.target} is now called ${title}`,
            this.wire.now(),
          ),
        )
      },
    }
  }

  async fromTaskMenu(task: string, item: string): Promise<void> {
    const door = this.doorFor(task)
    if (door) return door.fromTaskMenu(task, item)
    const facts = this.wire.live?.factsOf(task)
    const worktree = this.wire.live?.worktreeOf(task)
    if (item.startsWith('queue-')) {
      await this.deps.changeQueue(task, item.slice('queue-'.length))
      return
    }
    // Its dev server, on this machine where it listens: no proxy between.
    const port = previewPortOf(item)
    if (port !== null) {
      await this.deps.openLink(devServerUrl(port))
      return
    }
    switch (item) {
      case 'open': {
        this.show(task)
        const pane = this.wire.state.panes.find((p) => p.task === task)
        // Queued work opens as what it is: a plan, not an agent. Start now starts it.
        if (pane && !pane.queued && !pane.lane) await this.openAgent()
        break
      }
      case 'start':
        this.show(task)
        await this.openAgent(task)
        break
      case 'stop':
        await this.stopAgent(task)
        break
      case 'fresh':
        // The same call the Away view's `start` with `fresh` makes (`agent-doors.ts`).
        if (!worktree) break
        try {
          await this.wire.opts.client.startFresh({
            task,
            cwd: worktree,
            why: 'a person asked for a fresh start',
            by: 'you',
            pastLimit: true,
          })
          flash(this.wire, `${task} started in a fresh conversation; its old one is kept`)
          this.wire.draw()
          await this.wire.live?.refresh()
        } catch (err) {
          notify(this.wire, why(err))
        }
        break
      case 'calls':
        try {
          const raised = await this.wire.opts.client.raiseCalls(task, 'you')
          flash(
            this.wire,
            `${task} may make ${raised.calls} model calls in all${
              raised.running ? ', its running agent from its next call' : ' from its next start'
            }`,
          )
        } catch (err) {
          notify(this.wire, why(err))
        }
        break
      case 'changes':
        await this.deps.openChanges(task)
        return
      case 'editor':
        if (worktree) await this.deps.openPlace({ path: worktree })
        return
      case 'rename': {
        const pane = this.wire.state.panes.find((p) => p.task === task)
        this.wire.put({
          ...this.wire.state,
          panel: {
            ...promptPanel('rename-agent', 'Rename agent', 'NAME', pane ? shownName(pane) : ''),
            target: task,
          },
        })
        break
      }
      case 'model':
        await this.deps.routes().openModels(task)
        return
      case 'account':
        await this.deps.routes().openAccount(task)
        return
      case 'copy-link':
        await this.deps.copyLink(task)
        break
      case 'share':
        await this.deps.share?.(task)
        break
      case 'copy-branch':
        if (facts) {
          const copied = await this.deps.copyToClipboard(facts.branch)
          if (copied) flash(this.wire, `copied ${facts.branch}`)
          else notify(this.wire, facts.branch)
        }
        break
      case 'mark-done':
        try {
          await this.wire.opts.client.markDone(task, { by: 'you' })
          // Said when it is so, not a look later.
          flash(this.wire, `${task} is finished`)
          this.wire.draw()
          await this.wire.live?.refresh()
        } catch (err) {
          notify(this.wire, why(err))
        }
        break
      case 'park': {
        if (!worktree) break
        const pane = this.wire.state.panes.find((p) => p.task === task)
        const parked = pane?.state !== 'parked'
        try {
          await this.wire.opts.client.parkTask(task, parked)
          flash(this.wire, parked ? `parked ${task}` : `picked ${task} up again`)
          this.wire.draw()
          await this.wire.live?.refresh()
        } catch (err) {
          notify(this.wire, why(err))
        }
        break
      }
      case 'remove':
        this.wire.put({ ...this.wire.state, panel: await this.removePanel(task) })
        break
      default:
        break
    }
    this.wire.draw()
  }
  /**
   * Close an agent: stop it and take it off the list. Asked first only when
   * that would lose something — work in a worktree of its own that is not
   * merged, or an agent nothing has said is finished (`task_done`): one that
   * stopped before it was done drew the done mark once, and a press of `×`
   * removed it as if it were. Only a finished one goes in one press.
   *
   * A document nobody has read used to be the other reason: it lived only in
   * the task's folder, so closing the agent destroyed it, and twelve of
   * thirteen on one machine went that way. It is kept in the project's
   * documents folder now (`producesPath`), so it is said in the question
   * where there is one and never the reason to ask it.
   */
  async closeAgent(task: string): Promise<void> {
    const panel = await this.removePanel(task)
    if (removeAsks(panel)) {
      this.wire.put({ ...this.wire.state, panel })
      this.wire.draw()
      return
    }
    // Nothing to ask about, so nothing to leave open: a failure is said where you look.
    await this.removeTask(panel)
    if (this.wire.state.panel?.kind === 'confirm-remove' && this.wire.state.panel.error) {
      const error = this.wire.state.panel.error
      this.wire.put(notice({ ...this.wire.state, panel: null }, error, this.wire.now()))
    }
    this.wire.draw()
  }

  /** What removing this task's own worktree would lose, judged by content, or null for a shared checkout. */
  async lossAt(task: string): Promise<RemovalWork | null> {
    if (isThere(task)) return null
    const facts = this.wire.live?.factsOf(task)
    if (facts?.workspace === 'checkout') return null
    const worktree = this.wire.live?.worktreeOf(task)
    const base = this.wire.live?.baseOf?.(task)
    if (facts?.workspace !== 'worktree' || !worktree || !base) {
      return {
        changes: null,
        unique: null,
        branch: facts?.branch ?? null,
        base: base ?? null,
        problem: 'Tade cannot find its worktree and base branch to check.',
      }
    }
    return this.lossChecks.run(async () => {
      // Away's whole menu has six seconds. A slow look answers unknown and asks,
      // rather than holding the menu or calling work it could not read clean.
      const looked = this.deps.loss
        ? await this.deps.loss(worktree, base, facts.branch)
        : await worktreeLoss(worktree, base, 1_000, 3_000, facts.branch)
      const marks = marksOf(looked.xy)
      return {
        changes:
          looked.dirty === null
            ? null
            : looked.dirty.map((path) => ({
                path,
                mark: marks[path] === 'U' ? '?' : (marks[path] ?? 'M'),
              })),
        unique: looked.unique,
        missing: looked.commits.length > 0 ? commitsNamed(looked.commits) : null,
        branch: looked.branch ?? facts.branch,
        base: looked.base,
        problem: looked.problem,
      }
    })
  }

  /** The commits of a shared checkout's agent here that local main lacks, in a sentence, or null. */
  private async offMainAt(task: string): Promise<string | null> {
    if (isThere(task) || this.wire.live?.factsOf(task)?.workspace !== 'checkout') return null
    return this.lossChecks.run(() => this.wire.opts.client.offMainSaid(task))
  }

  /**
   * The question removing an agent asks: what the shared content check found,
   * whether anything said it is finished, and whether its work is shared.
   */
  async removePanel(task: string): Promise<ConfirmRemovePanel> {
    const pane = this.wire.state.panes.find((one) => one.task === task)
    const shared = this.wire.live?.factsOf(task)?.workspace === 'checkout'
    const work = await this.lossAt(task)
    const offMain = await this.offMainAt(task)
    return confirmRemovePanel(task, this.unreadDocument(task), {
      unfinished: pane ? unfinishedOf(pane) : null,
      shared,
      offMain,
      ...(work ? { work } : {}),
    })
  }

  /**
   * Why a removal nobody confirms task by task keeps this one: work in its worktree that would be
   * lost, or commits local main lacks. Null where there is neither.
   */
  async keptFromLoss(task: string): Promise<string | null> {
    const off = await this.offMainAt(task)
    if (off) return off
    const work = await this.lossAt(task)
    if (!work) return null
    const changes = work.changes?.length ?? 0
    if (changes > 0) return `it has ${changes} uncommitted change${changes === 1 ? '' : 's'}`
    if (work.problem || work.changes === null || work.unique === null) {
      return `git could not check its work against ${work.base ?? 'its base'}${work.problem ? `: ${work.problem}` : ''}`
    }
    if (work.unique) {
      return lacksSaid(work).replace(/\.$/, '')
    }
    return null
  }

  /** Asked to remove it, and picked it back up instead: Start agent, which carries on its conversation. */
  private async resumeInstead(panel: ConfirmRemovePanel): Promise<void> {
    this.wire.put({ ...this.wire.state, panel: null })
    this.show(panel.task)
    await this.openAgent()
    this.wire.draw()
  }

  /** Asked to remove it, and said it is finished instead: Mark finished, which keeps it. */
  private async finishInstead(panel: ConfirmRemovePanel): Promise<void> {
    try {
      await this.wire.opts.client.markDone(panel.task, { by: 'you' })
    } catch (err) {
      this.wire.put({
        ...this.wire.state,
        panel: { ...panel, busy: false, error: why(err) },
      })
      return
    }
    this.wire.put(
      acknowledge(
        { ...this.wire.state, panel: null },
        `${panel.task} is finished`,
        this.wire.now(),
      ),
    )
    await this.wire.live?.refresh()
  }

  async removeTask(panel: ConfirmRemovePanel): Promise<void> {
    // Another machine's agent is that machine's to remove, and its question
    // stays open while it is checked there.
    if (isThere(panel.task)) return this.removeThere(panel)
    // Here, it goes from the list at once and the question with it; what came
    // of it is said in the strip, and one that could not go comes back.
    if (
      this.wire.state.panel?.kind === 'confirm-remove' &&
      this.wire.state.panel.task === panel.task
    )
      this.wire.put({ ...this.wire.state, panel: null })
    let kept = ''
    const [error] = await this.removeAll([panel.task], {
      ...REMOVED_HERE,
      kept: (work) => {
        kept = ` — ${keptSaid(work)}`
      },
    })
    if (error) {
      notify(this.wire, error)
      this.wire.draw()
      return
    }
    // What was kept is to be read and acted on, so it stays where a flash goes.
    if (kept) notify(this.wire, `removed ${panel.task}${kept}`)
    else this.wire.put(acknowledge(this.wire.state, `removed ${panel.task}`, this.wire.now()))
    this.wire.draw()
  }

  /** Removing another machine's agent, its question open while that machine answers. */
  private async removeThere(panel: ConfirmRemovePanel): Promise<void> {
    // The question this is the answer to, while it is still the one open: put
    // away with escape, what came of it is said in the strip instead.
    const asked = () => {
      const open = this.wire.state.panel
      return open?.kind === 'confirm-remove' && open.task === panel.task
    }
    const opened = asked()
    const error = await this.removeOne(panel.task, REMOVED_HERE, (checking) => {
      if (asked()) this.wire.put({ ...this.wire.state, panel: { ...panel, busy: true, checking } })
      else notify(this.wire, checking)
      this.wire.draw()
    })
    const gone = opened && !asked()
    if (error) {
      if (gone) notify(this.wire, error)
      else {
        this.wire.put({
          ...this.wire.state,
          panel: { ...panel, busy: false, checking: null, error },
        })
      }
      return
    }
    await this.wire.live?.refresh()
    this.wire.put(
      acknowledge(
        gone ? this.wire.state : { ...this.wire.state, panel: null },
        `removed ${panel.task}`,
        this.wire.now(),
      ),
    )
  }

  /**
   * Remove one agent for a request from away: the menu's Remove agent, said
   * where you look with who asked, and throwing rather than putting a failure
   * on the notice line nobody away can read. Off the list at once, here and
   * on every device, as a press here is. Answers with what was kept of it.
   */
  async removeExactly(
    task: string,
    by: string,
    check?: () => void | Promise<void>,
  ): Promise<KeptWork | null> {
    const kept: KeptWork[] = []
    const [error] = await this.removeAll([task], {
      by,
      why: 'removed from a device',
      kept: (work) => kept.push(work),
      ...(check === undefined ? {} : { check }),
    })
    if (error) throw new Error(error)
    const [work] = kept
    notify(
      wireAbout(this.wire, task),
      `${by} removed ${task} — its worktree and branch with it${work ? `; ${keptSaid(work)}` : ''}`,
    )
    this.wire.draw()
    return work ?? null
  }

  /**
   * Take agents here off the list at once, and remove them behind it, several
   * at a time (`REMOVING_AT_ONCE`): `removing N…` stands beside AGENTS until
   * the last has gone. One that could not go comes back, with why — the
   * answer, in the order asked, is each one's reason or null.
   *
   * Removing 22 agents one after another, as this used to, took 75 s on 22
   * Dec: each waited for the one before to archive its conversation and for a
   * whole look at status. What must still be one at a time is the workbench's
   * to say — git's removals in one repository (`takeAway`).
   */
  removeAll(tasks: readonly string[], how: Removing): Promise<(string | null)[]> {
    const live = this.wire.live
    live?.hide(tasks)
    this.hidden(tasks.length)
    const one = async (task: string): Promise<string | null> => {
      const error = await this.removals
        .run(async () => {
          // A request can wait here while three earlier removals finish. The
          // row it named must still be the row the device chose then, not now.
          await how.check?.()
          return this.removeOne(task, how)
        })
        .catch(why)
      if (error) live?.unhide([task])
      else live?.removed([task])
      this.hidden(-1)
      return error
    }
    return Promise.all(tasks.map(one)).finally(() => {
      // Whatever the beat has not caught up with yet, asked for now and never waited on.
      if (this.wire.state.removing === 0) void live?.refresh().catch((err) => this.wire.note(err))
    })
  }

  /** The list again, as `Live` now shows it, and how many are still being removed behind it. */
  private hidden(more: number): void {
    const live = this.wire.live
    const state = live ? withTasks(this.wire.state, live.tasks) : this.wire.state
    this.wire.put({ ...state, removing: Math.max(0, this.wire.state.removing + more) })
    this.wire.draw()
  }

  /**
   * The door a row of another machine's goes through, for an id that is one
   * (`refOf`), or null for a row here. One that names a machine this window
   * cannot reach still goes nowhere silently: it says so.
   */
  private doorFor(task: string): ThereDoor | null {
    if (!isThere(task)) return null
    const door = this.deps.there()
    if (door) return door
    throw new Error(`this window does not link to ${refOf(task).machine}`)
  }

  /**
   * Stop one agent and take its task off the list, its worktree and branch
   * with it. Says what stopped it from happening, or nothing when it did.
   */
  private async removeOne(
    task: string,
    how: Removing,
    checking?: (said: string) => void,
  ): Promise<string | null> {
    const door = this.doorFor(task)
    if (door) return door.remove(task, checking)
    const facts = this.wire.live?.factsOf(task)
    const worktree = this.wire.live?.worktreeOf(task)
    const root = facts ? this.wire.opts.config.projects[facts.project]?.root : undefined
    if (!facts || !worktree || !root) return 'I cannot find where this agent works.'
    try {
      // Stopped on purpose, as `stopAgent` says. A look taken while git takes
      // the worktree away lists the task once more — failed, "worktree
      // missing", with no lane — which is what `reopenStopped` reopens, and
      // it did: in a folder that was gone (TADE-2).
      this.reopened.add(task)
      // Its agent first: a worktree cannot go out from under a process using it.
      await this.wire.opts.client.stopAgent(task).catch(() => {})
      // Cleanup is the removal nobody confirms task by task. Once the agent is
      // stopped, check the content at the act and keep real work with its reason.
      if (how.why === 'tade_run_cleanup') {
        const kept = await this.keptFromLoss(task)
        if (kept) return `kept: ${kept}`
      }
      // Closing the finished ones asks about none by itself, so one local main lacks work of stays.
      if (how.all) {
        const off = await this.offMainAt(task)
        if (off) return `kept: ${off}`
      }
      const result = await this.wire.opts.client.removeTask({
        root: expandHome(root),
        worktree,
        branch: facts.branch,
        task,
        force: true,
        by: how.by,
        why: how.why,
      })
      if (!result.removed) return result.reason
      if (result.kept) how.kept?.(result.kept)
      return null
    } catch (err) {
      return why(err)
    }
  }

  /**
   * The document this task produced that nobody has decided about, as a clause
   * to put in front of somebody closing its agent — or null where there is
   * none.
   *
   * Out of the list the Inbox is folded from, so it costs no look at the disk
   * and says the same: the window's newest lines alone may hold a removal
   * and not the decision before it.
   */
  private unreadDocument(task: string): string | null {
    const events = this.wire.live?.queueFacts().events
    if (!events) return null
    const waiting = waitingDocuments(documentsHeld(events), Date.now()).filter(
      (one) => one.task === task && one.state === 'written',
    )
    if (waiting.length === 0) return null
    const names = waiting.map(
      (one) => `${one.path.split('/').at(-1) ?? one.path}${documentSize(one.bytes)}`,
    )
    return `${names.join(', ')} — nobody has read ${waiting.length === 1 ? 'it' : 'them'} yet`
  }

  /**
   * Close every agent that has finished: off the list at once, and removed
   * behind it several at a time (`removeAll`) — another machine's through its
   * door, one after another. What could not be closed comes back and is said;
   * the rest still went.
   */
  async closeDone(panel: CloseDonePanel): Promise<void> {
    this.wire.put({ ...this.wire.state, panel: null })
    const here = panel.tasks.filter((task) => !isThere(task))
    const errors = new Map<string, string | null>()
    let kept = 0
    const how: Removing = {
      by: 'you',
      why: 'closed the finished agents in the window',
      all: true,
      kept: () => {
        kept++
      },
    }
    const went = this.removeAll(here, how).then((answers) => {
      for (const [i, task] of here.entries()) errors.set(task, answers[i] ?? null)
    })
    for (const task of panel.tasks.filter(isThere))
      errors.set(task, await this.removeOne(task, how))
    await went
    const failed: string[] = []
    for (const task of panel.tasks) {
      const error = errors.get(task)
      if (error) failed.push(`${task.split('/').at(-1) ?? task}: ${error}`)
    }
    if (panel.tasks.some(isThere)) await this.wire.live?.refresh()
    const closed = panel.tasks.length - failed.length
    const said =
      failed.length === 0
        ? `closed ${closed} finished agent${closed === 1 ? '' : 's'}`
        : `closed ${closed} of ${panel.tasks.length} — ${failed.join('; ')}`
    this.wire.put(
      notice({ ...this.wire.state, panel: null }, `${said}${closedKept(kept)}`, this.wire.now()),
    )
  }
  /**
   * A new agent in the project you are in: its own branch and worktree, pi in
   * it, and your eyes on it. Nothing is asked first. It is named for what you
   * said, or `agent-2` when you said nothing, and what you said — if anything —
   * is the first thing it hears. Name another project first to start one there.
   */
  async newAgent(said: string): Promise<void> {
    const projects = Object.keys(this.wire.opts.config.projects)
    if (projects.length === 0) {
      notify(this.wire, 'no projects yet — Open project adds one')
      this.wire.draw()
      return
    }
    const { project, intent } = whichProject(said, projects, this.wire.state.project)
    if (!project) {
      notify(this.wire, `which project? /new ${projects.join(' · ')}`)
      this.deps.prefill('/new ')
      return
    }
    askStartSize(
      this.wire,
      { for: 'new', project, intent },
      startSizes(this.wire.opts.config, { project, role: 'act' }),
    )
  }

  private async startNew(project: string, intent: string, size: TaskSize): Promise<void> {
    // A second click before the first agent exists must not make a second one.
    if (this.starting) return
    this.starting = true
    flash(this.wire, `starting a new agent in ${project}…`)
    this.wire.draw()
    try {
      const { id, past } = await this.startTask(project, intent, size)
      // Yours, so past the project's max_parallel, and said when it went past.
      const ready = past ? `${id} is ready, ${past}` : `${id} is ready`
      this.wire.put(acknowledge(this.wire.state, ready, this.wire.now()))
      this.show(id)
    } catch (err) {
      notify(this.wire, why(err))
    } finally {
      this.starting = false
    }
    this.wire.draw()
  }

  /**
   * A branch, a worktree and an agent in it. The name is the first free one:
   * a branch left behind by an agent you removed still holds its name. The pane
   * is refreshed before anything tries to focus it, because a pane you cannot
   * see yet cannot take focus.
   */
  private async startTask(
    project: string,
    intent: string,
    size?: TaskSize,
    by = 'you',
    asked?: string,
  ): Promise<{ id: string; past: string | null }> {
    // Asked before anything is made: with no link to run it, nothing is.
    await this.wire.opts.client.linkReady(project, size)
    // A name is never used twice: pi keeps a conversation by the task's name,
    // so a new agent given an old one's would carry on its conversation.
    const before = await this.wire.opts.client.events({ types: ['task_created'] }).catch(() => [])
    const taken = new Set([
      ...this.wire.state.panes.filter((pane) => pane.project === project).map((pane) => pane.name),
      ...before
        .map((event) => event.task ?? '')
        .filter((task) => task.startsWith(`${project}/`))
        .map((task) => task.slice(project.length + 1)),
    ])
    // Said without words, it is an agent to look around with: no branch until
    // it changes something, and then one named for what it did.
    const detached = intent === ''
    const stem = (intent ? slugify(intent) : '') || 'agent'
    for (let n = 1; n <= 100; n++) {
      const slug = intent && n === 1 ? stem : `${stem}-${n}`
      if (taken.has(slug)) continue
      let task: Awaited<ReturnType<Workbench['createTask']>>
      try {
        task = await this.wire.opts.client.createTask({
          project,
          slug,
          intent,
          detached,
          by,
          ...(size ? { size } : {}),
          ...(asked === undefined ? {} : { asked }),
        })
      } catch (err) {
        if (/already exists|used before/.test(why(err))) continue
        throw err
      }
      const lane = await this.wire.opts.client.startAgent({
        task: task.id,
        cwd: task.worktree,
        prompt: intent,
        pastLimit: true,
      })
      await this.wire.live?.refresh()
      const past = [lane.over ? pastLimitSays(project, lane.over) : null, lane.passed ?? null]
      return { id: task.id, past: past.filter(Boolean).join(', ') || null }
    }
    throw new Error(`every name like ${stem} is taken in ${project}`)
  }

  /**
   * `+ New agent` pressed on a page: the same start, by that device. The journal
   * is what makes it once — the same press arriving again finds the work it made.
   */
  async startAsked(req: {
    project: string
    words: string
    by: string
    asked: string
    size?: TaskSize
  }): Promise<{ id: string; past: string | null; again: boolean }> {
    const made = await this.wire.opts.client.events({ types: ['task_created'] })
    const before = made.find(
      (line) => line.detail.asked === req.asked && line.detail.by === req.by,
    )?.task
    if (before) return { id: before, past: null, again: true }
    const done = await this.startTask(req.project, req.words.trim(), req.size, req.by, req.asked)
    return { ...done, again: false }
  }

  /**
   * An agent that started without a branch has changed something: give it one,
   * named for its work. Once — a failure is said, not retried every two seconds.
   */
  async nameAgent(task: {
    id: string
    project: string
    worktree: string
    title: string
  }): Promise<void> {
    const root = this.wire.opts.config.projects[task.project]?.root
    if (!root || this.naming.has(task.id)) return
    this.naming.add(task.id)
    try {
      const branch = await this.wire.opts.client.nameTask({
        task: task.id,
        root: expandHome(root),
        worktree: task.worktree,
        title: task.title,
      })
      await this.wire.live?.refresh()
      notify(wireAbout(this.wire, task.id), `${task.title} is working on ${branch}`)
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  /** Open the agent in front of you: the conversation picks up where it stopped. */
  /**
   * Agents that were working when Tade last closed — not stopped, not
   * removed, and not ended on their own — opened again where they left off, as
   * though the window had never gone. Once each per window, and without taking
   * you away from where you are.
   *
   * Coming back is not a new start, so `max_parallel` does not refuse it: the
   * limit is what new work waits under, and these were at work before anybody
   * closed anything. Where that puts a project past it, one line says so per
   * project, and the queue starts nothing there until there is room.
   */
  reopenLost(): void {
    const lanes = this.wire.opts.client.lanes()
    // A chat was working too, and comes back for the same reason — but it has
    // no task file, no pane and no worktree, so the walk below steps straight
    // over it. Where it stood is on its own stored lane spec and nowhere else,
    // which is what `reopenChat` reads it off.
    for (const lane of lostChats(lanes)) {
      const task = chatTaskOf(lane.id)
      if (this.reopened.has(task) || this.opening.has(task)) continue
      this.reopened.add(task)
      void reopenChat(this.wire.opts.client, lane)
        .then(() => this.wire.live?.refresh())
        .then(() => this.wire.draw())
        .catch((err: unknown) => this.wire.note(err))
    }
    this.lostSentFor = true
    const opened = this.lostToOpen(lanes).map((task) => {
      this.reopened.add(task)
      return this.openAgent(task, false, undefined, true)
    })
    void Promise.all(opened)
      .then((pasts) => {
        for (const line of cameBackPast(pasts)) notify(this.wire, line)
        this.wire.draw()
      })
      .catch((err: unknown) => this.wire.note(err))
  }

  /** The agents `reopenLost` opens, as the lanes say now. */
  private lostToOpen(lanes: readonly LaneRecord[]): string[] {
    return lanes
      .filter((lane) => lane.kind === 'agent' && !lane.alive && lane.lost === true)
      .map((lane) => lane.task as string)
      .filter((task) => {
        const pane = this.wire.state.panes.find((one) => one.task === task)
        if (!pane || pane.lane || this.reopened.has(task) || this.opening.has(task)) return false
        if (this.deps.closesWhenDone(task)) return false
        return Boolean(this.wire.live?.worktreeOf(task))
      })
  }

  /**
   * The agents about to take a slot that no run lists yet, which the queue
   * counts in its room: those being opened now, and on a window's first look,
   * before `reopenLost` has run, those it is about to open. That look is the
   * one that also runs the queue, so without them the queue would see an empty
   * project and fill it with the agents that were working still on their way
   * back. A reopen that fails gives its slot back, since it is no longer here.
   */
  comingBack(): string[] {
    const opening = [...this.opening, ...this.boxesToOpen()]
    if (this.lostSentFor) return opening
    return [...opening, ...this.lostToOpen(this.wire.opts.client.lanes())]
  }

  /**
   * What extensions see of this window, with `lost` left only on the agents it
   * is about to open again (`comingBack`). A lane keeps its mark until it is
   * opened, closed or relaunched, so one this window will not open — its task
   * file or worktree gone, owed a close, a reopen that failed — read as coming
   * back for as long as the registry kept it, and jev's verdicts sweep waited
   * on `task_done` for a finding about it instead of telling its agent gone.
   */
  forExtensions(window: ExtensionWorkbench): ExtensionWorkbench {
    return {
      ...window,
      lanes: () => {
        const lanes = window.lanes()
        if (!lanes.some((lane) => lane.lost)) return lanes
        const back = new Set(this.comingBack())
        return lanes.map((lane) => {
          if (!lane.lost || back.has(lane.task)) return lane
          const { lost: _notComing, ...rest } = lane
          return rest
        })
      },
    }
  }

  /**
   * A server's boxed agents that were working when its Tade last closed, taken
   * up again where they are: its box outlives it on its node, but which of its
   * tasks a Tade holds in boxes — what `runs()` counts, what hears its agent
   * end — is that Tade's own and starts empty. Nothing else takes one up: the
   * queue starts only what never started (`Live.queued`), and until 13 Dec it
   * was the queue doing this by mistake, "starting" every running box again
   * on every restart. Once each, said as coming back (`openAgent`) rather than
   * a start, and only once a node is linked to ask: until then each keeps its
   * slot (`comingBack`), since it is working all the same. Asked on every
   * look, so a node that links late is not missed.
   */
  reopenBoxes(): void {
    const client = this.wire.opts.client
    if (!client.boxes || client.agentsNowhere()) return
    const opened = this.boxesToOpen().map((task) => {
      this.reopened.add(task)
      return this.openAgent(task, false)
    })
    if (opened.length === 0) return
    void Promise.all(opened)
      .then((pasts) => {
        for (const line of cameBackPast(pasts)) notify(this.wire, line)
        this.wire.draw()
      })
      .catch((err: unknown) => this.wire.note(err))
  }

  /**
   * The boxed agents `reopenBoxes` takes up, as the journal says now: up in
   * their box, held by no run here, unfinished, and not already come back to.
   */
  private boxesToOpen(): string[] {
    const client = this.wire.opts.client
    const live = this.wire.live
    if (!client.boxes || !live) return []
    const running = new Set(client.runs().map((run) => run.task as string))
    const { finished } = live.queueFacts()
    return [...live.boxesUp].filter(
      (task) =>
        !running.has(task) &&
        !finished.has(task) &&
        !this.reopened.has(task) &&
        !this.opening.has(task) &&
        !this.deps.closesWhenDone(task) &&
        Boolean(live.worktreeOf(task)),
    )
  }

  /** Put an agent in front, moving its machine, project and agent together. */
  show(task: string): void {
    showAgent(this.wire, task, this.deps.there())
  }

  /**
   * Open an agent again, past the limit where that is what it takes: a press is
   * a person asking, and `reopenLost` is an agent coming back. Whatever opens one
   * without either goes through `reopenStopped`, which asks first. What it went
   * past comes back for `reopenLost` to say once per project, and is in the line
   * you see either way.
   */
  async openAgent(
    task: string | null = this.wire.state.focused,
    focus = true,
    size?: TaskSize,
    /** Tade bringing back what was working, which nobody asked for (`run_started`'s `back`). */
    back = false,
  ): Promise<LaneWentPast | null> {
    if (!task) return null
    const worktree = this.wire.live?.worktreeOf(task)
    if (!worktree) {
      notify(this.wire, `I do not know where ${task} works`)
      this.wire.draw()
      return null
    }
    // Two clicks before the first agent has registered must not start two.
    if (this.opening.has(task)) return null
    this.opening.add(task)
    let wentPast: LaneWentPast | null = null
    try {
      if (size) await this.saveStartSize(task, size)
      else if (focus && !(await this.started(task))) {
        const { current, choices } = await taskStartSizes(this.wire, task)
        askStartSize(this.wire, { for: 'agent', id: task }, choices, current)
        return null
      }
      // Opening an existing conversation does not change its size or model.
      flash(this.wire, size ? `starting ${task}…` : `opening ${task} where it left off…`)
      this.wire.draw()
      // Reattached, never restarted: its lane and its conversation come back
      // exactly where they were, and nothing is said to it. An agent told its
      // first instruction a second time would do the work again.
      const lane = await this.wire.opts.client.reopenAgent({
        task: task as never,
        cwd: worktree,
        pastLimit: true,
        ...(back ? { back: true } : {}),
      })
      const project = projectOf(task)
      if (lane.over) wentPast = { project, over: lane.over }
      const past = lane.over ? `, ${pastLimitSays(project, lane.over, 'opened')}` : ''
      const said = `${this.cameBack(task)}${past}`
      const told = acknowledge(this.wire.state, said, this.wire.now())
      this.wire.put(told)
      if (focus) this.show(task)
      this.wire.draw()
      await this.wire.live?.refresh()
    } catch (err) {
      // Not opening after all, and not left saying it is.
      this.wire.put({ ...this.wire.state, flash: null })
      notify(this.wire, why(err))
    } finally {
      this.opening.delete(task)
    }
    this.wire.draw()
    return wentPast
  }

  /**
   * What bringing a task's agent back did, in words that are true of its
   * harness: where it left off, or — for a harness that cannot say it comes
   * back to a conversation — started again, in that harness's own words.
   */
  private cameBack(task: string): string {
    const client = this.wire.opts.client
    const harness = client.lane(`${task}/agent` as never)?.harness ?? 'durable'
    let offered: ReturnType<Workbench['resumeOf']>
    try {
      offered = client.resumeOf(harness)
    } catch (err) {
      return `opened ${task} again; whether it came back to its conversation it cannot say: ${why(err)}`
    }
    return offered.shown
      ? `opened ${task} where it left off`
      : `opened ${task} again — its agent ${offered.note}`
  }

  /**
   * The agent in front of you is not running — the window it ran in closed, or
   * it stopped — so open it again, where it left off, without being asked.
   * Once per agent per window: one that stops again straight away is left for
   * you to look at, with its button, rather than started in a loop.
   *
   * Looking at an agent is not asking for it to start, so in a project at its
   * limit one that stopped stays stopped, its button there to go past it, and
   * opens by itself if room comes while you are still looking at it. One the
   * closure stopped is `reopenLost`'s, for which the limit is no reason.
   */
  reopenStopped(): void {
    const pane = this.wire.state.panes.find((one) => one.task === this.wire.state.focused)
    // Only an agent whose run stopped: one never started waits to be asked,
    // and one that finished is waiting for review, not for another run.
    // A task that finished with nothing committed reads `failed` once its lane
    // has gone, so `finished` is what says it is the second of those.
    if (!pane || pane.lane || pane.state !== 'failed' || pane.finished) return
    // A look taken while git was removing it — by the orchestrator, the CLI,
    // anything but this window's own close — reads `failed` too, and the task
    // is gone a moment later: there is no folder left to open it in.
    if (pane.reason === WORKTREE_MISSING) return
    if (this.reopened.has(pane.task) || this.opening.has(pane.task)) return
    if (!this.wire.live?.worktreeOf(pane.task)) return
    if (this.projectFullFor(pane.task)) {
      if (!this.keptShut.has(pane.task)) {
        this.keptShut.add(pane.task)
        notify(
          this.wire,
          `${pane.task} stopped, and ${projectOf(pane.task)} is at its limit: opening it goes past that`,
        )
        this.wire.draw()
      }
      return
    }
    this.reopened.add(pane.task)
    void this.openAgent(pane.task)
  }

  /** Whether opening this stopped agent, unasked, would go past its project's limit. */
  private projectFullFor(task: string): boolean {
    const project = projectOf(task)
    const limit = answersFor(this.wire.opts.config, project).max_parallel
    if (!limit) return false
    const finished = this.wire.live?.queueFacts().finished
    const client = this.wire.opts.client
    if (!finished || finished.has(task) || client.lane(`${task}/agent` as never)?.lost) return false
    const running = client.runs().map((run) => run.task as string)
    return atOnceIn(project, [...running, ...this.comingBack()], finished) >= limit
  }

  /**
   * Stop one agent by its exact task, for a request from away: the same stop as
   * `/stop`, marked stopped on purpose so nothing opens it again behind anyone's
   * back, and said where you look so it never happens silently. Throws.
   */
  async stopExactly(task: string, by: string): Promise<void> {
    this.reopened.add(task)
    await this.wire.opts.client.stopAgent(task)
    await this.wire.live?.refresh()
    notify(wireAbout(this.wire, task), `${task} stopped by ${by} — its branch and worktree stay`)
    this.wire.draw()
  }

  /**
   * Close a finished agent's lane, marked stopped on purpose so nothing opens it
   * again behind anyone's back: the same stop as `/stop`. Throws; the rule and
   * what is said about it are `close-when-done.ts`'s.
   */
  async closeFinished(task: string): Promise<void> {
    this.reopened.add(task)
    await this.wire.opts.client.stopAgent(task)
  }

  /**
   * Open one stopped agent again where it left off, for a request from away:
   * `openAgent`'s reattach, saying nothing to it, and throwing rather than
   * putting a failure on the notice line nobody away can read.
   */
  async reopenExactly(
    task: string,
    by: string,
    size?: TaskSize,
  ): Promise<'opened' | 'busy' | 'nowhere'> {
    const worktree = this.wire.live?.worktreeOf(task)
    if (!worktree) return 'nowhere'
    if (this.opening.has(task)) return 'busy'
    this.opening.add(task)
    try {
      if (size) await this.saveStartSize(task, size)
      // A person asked, from wherever they are, so the limit does not refuse it.
      const lane = await this.wire.opts.client.reopenAgent({
        task: task as never,
        cwd: worktree,
        pastLimit: true,
      })
      await this.wire.live?.refresh()
      const past = lane.over ? `, ${pastLimitSays(projectOf(task), lane.over, 'opened')}` : ''
      notify(wireAbout(this.wire, task), `${by} opened ${task} where it left off${past}`)
    } finally {
      this.opening.delete(task)
    }
    this.wire.draw()
    return 'opened'
  }

  /**
   * Tell a task's agent what a person sent it — their comments on its change or
   * on its document — and where it has stopped, finished work included, open it
   * again where it left off and tell it then: the conversation is the work so
   * far, so it is `reopenAgent` and then the words, as a wake (`waits.ts`) or a
   * watch's finding (`proposals.ts`) opens one, never a start carrying them as
   * its first instruction.
   *
   * **Only an agent that was told something before** (`toldAnything`, read off
   * the journal at the act): one never told anything would take the comments
   * for what to do and start the work, which is a start's to do — that is
   * `untold`, and nothing is opened. `nowhere` where the window does not know
   * where it works, `busy` where it is being opened already. A person sent
   * them, from wherever they are, so the limit does not refuse it; `by` is the
   * device, or null for this window's own keyboard. Throws what the doors throw.
   */
  async tellReopening(
    task: string,
    message: string,
    by: string | null,
    /** The skill the words call (`slash-skills.ts`), which goes with them (`steerAgent`). */
    skill?: SkillSaid,
    /** Whose own words they are, where they are (`steerAgent`'s `by`): never a guest's comments. */
    own?: Asker,
  ): Promise<'told' | 'reopened' | 'untold' | 'nowhere' | 'busy'> {
    const client = this.wire.opts.client
    const opts = {
      ...(skill === undefined ? {} : { skill }),
      ...(own === undefined ? {} : { by: own }),
    }
    if (client.runs().some((run) => run.task === task)) {
      await client.steerAgent(task, message, opts)
      return 'told'
    }
    const heard = await client.events({ types: ['run_started', 'turn_started'], task })
    if (!toldAnything(heard)) return 'untold'
    const worktree = this.wire.live?.worktreeOf(task)
    if (!worktree) return 'nowhere'
    if (this.opening.has(task)) return 'busy'
    this.opening.add(task)
    try {
      const lane = await client.reopenAgent({ task: task as never, cwd: worktree, pastLimit: true })
      await client.steerAgent(task, message, opts)
      await this.wire.live?.refresh()
      const past = lane.over ? `, ${pastLimitSays(projectOf(task), lane.over, 'opened')}` : ''
      // Said where you look, so it never happens silently: from away, by whom.
      const who = by === null ? 'opened' : `${by} opened`
      notify(
        wireAbout(this.wire, task),
        `${who} ${task} where it left off, to tell it what was sent${past}`,
      )
    } finally {
      this.opening.delete(task)
    }
    this.wire.draw()
    return 'reopened'
  }

  private async started(task: string): Promise<boolean> {
    return (
      this.wire.opts.client.lane(`${task}/agent` as never)?.alive === true ||
      (await this.wire.opts.client.events({ types: [...AGENT_STARTS], task })).length > 0
    )
  }

  private async saveStartSize(task: string, size: TaskSize): Promise<void> {
    if (await this.started(task)) {
      throw new Error(
        `${task} has already started; open it again to keep its conversation and model`,
      )
    }
    await setTaskStartSize(this.wire.opts.home, task, size)
  }

  /** Start the open topic's agent, told the words after `/agent` first. */
  private async startThreadAgent(said: string): Promise<void> {
    const thread = threadTypedInto(this.wire.state)
    if (thread === null || threadAgentOf(thread) === null) {
      notify(this.wire, 'Open a topic in Threads first: /agent works in a topic.')
      this.wire.draw()
      return
    }
    const prompt = said.trim()
    if (prompt === '') {
      notify(this.wire, 'Say what it should do: /agent what it should do')
      this.wire.draw()
      return
    }
    if (this.deps.startThreadAgent === undefined) {
      notify(this.wire, 'This window starts no thread agents.')
      this.wire.draw()
      return
    }
    try {
      const started = await this.deps.startThreadAgent(thread, { prompt })
      await this.wire.live?.refresh()
      flash(
        this.wire,
        started.back
          ? `${started.agent} is back on its conversation`
          : `${started.agent} is in this thread, in ${started.cwd} with ${started.harness}`,
      )
      if (started.said) notify(this.wire, `${started.agent}: ${started.said}`)
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  /** Stop the agent you are watching, or the one you name. Its work stays. */
  async stopAgent(said: string): Promise<void> {
    const open = threadTypedInto(this.wire.state)
    const topic = open !== null && threadAgentOf(open) !== null ? open : null
    if (topic !== null && said.trim() === '') {
      if (this.deps.stopThreadAgent === undefined) {
        notify(this.wire, 'This window stops no thread agents.')
        this.wire.draw()
        return
      }
      try {
        await this.deps.stopThreadAgent(topic)
        await this.wire.live?.refresh()
        flash(this.wire, `${threadAgentOf(topic)} stopped — the thread and its conversation stay`)
      } catch (err) {
        notify(this.wire, why(err))
      }
      this.wire.draw()
      return
    }
    const task = this.findTask(said) ?? this.wire.state.focused
    if (!task) {
      notify(this.wire, 'which agent? /stop name')
      this.deps.prefill('/stop ')
      return
    }
    try {
      // Stopped on purpose: not something to start again behind your back.
      this.reopened.add(task)
      await this.wire.opts.client.stopAgent(task)
      await this.wire.live?.refresh()
      flash(this.wire, `${task} stopped — its branch and worktree stay`)
    } catch (err) {
      notify(this.wire, why(err))
    }
    this.wire.draw()
  }

  /** The task somebody meant by a word or two of its name. */
  findTask(said: string): string | null {
    const want = said.trim().toLowerCase()
    if (want === '') return null
    const tasks = this.wire.state.panes.map((pane) => pane.task)
    return (
      tasks.find((task) => task.toLowerCase() === want) ??
      tasks.find((task) => task.toLowerCase().includes(want)) ??
      null
    )
  }
  /** Answer what the focused agent is waiting on. */
  async decide(allow: boolean): Promise<void> {
    const task = this.wire.state.focused
    if (!task) return
    await this.decideFor(task, allow)
  }

  /**
   * Answer what one agent is waiting on, wherever you are looking.
   *
   * The card goes the moment it is pressed (`answering`) and the workbench
   * hears after: a card that sat there for the round trip read as a press that
   * missed. Answered is the request on the card, never whichever is oldest by
   * then; and a second press — the card it hit already gone — says so.
   */
  async decideFor(task: string, allow: boolean): Promise<void> {
    const shown = this.wire.state.panes.find((one) => one.task === task)?.approval ?? null
    if (!shown && task in this.wire.state.answered) {
      flash(this.wire, `already answered — ${task} goes on`)
      this.wire.draw()
      return
    }
    this.wire.put(answering(this.wire.state, task))
    this.wire.draw()
    try {
      const waiting = await this.wire.opts.client.pendingApprovals(task)
      const pending = waiting.find((one) => !shown?.id || approvalId(one) === shown.id)
      if (!pending) {
        notify(
          this.wire,
          shown ? `${task}'s ${shown.tool} was already answered` : `${task} is not waiting on you`,
        )
      } else {
        await this.wire.opts.client.decideApproval(pending.run, pending.requestId, {
          allow,
          ...(allow ? {} : { reason: 'denied from the window' }),
        })
        flash(this.wire, `${allow ? 'approved' : 'denied'}: ${pending.summary}`)
      }
    } catch (err) {
      // Not answered after all: the card is the next look's to draw again.
      this.wire.put(unanswered(this.wire.state, task))
      notify(this.wire, err instanceof Error ? err.message : String(err))
      void this.wire.live?.refresh()
    }
    this.wire.draw()
  }
}

/**
 * Where an agent is that nothing has said is finished, for the question
 * removing it asks — or null for one that is: finished (`task_done`), merged,
 * or queued work, which is not an agent and is removed through the queue's
 * own question.
 */
export function unfinishedOf(pane: AgentPane): { said: string; running: boolean } | null {
  if (pane.queued || markOf(pane) === 'done') return null
  return { said: doing(pane), running: pane.lane !== null }
}
