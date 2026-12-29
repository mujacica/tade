import { randomUUID } from 'node:crypto'
import { DEFAULT_PLACE, sectionOf, threadAgentOf } from '@tade/core'
import { stopThreadAgent, threadAgentIn, threadAgentsKnown } from '@tade/workbench'
import type { Frame } from '../frame.ts'
import { DEFAULT_BINDINGS } from '../keys.ts'
import { ORCHESTRATOR_TAB, showThreadTab, THREAD_TAB } from '../model.ts'
import {
  AS_CHANNEL,
  bottomNewItems,
  threadModelItems,
  threadTabMenuItems,
} from '../panels/menu/state.ts'
import { splitThread, terminalSplitShown } from '../split.ts'
import {
  THREAD_TAB_ACTIONS,
  type ThreadAgentShown,
  unreadThreadStep,
} from '../view/thread-below.ts'
import { DRAFT_MODEL, placeLabel, THREADS_ACTIONS } from '../view/threads.ts'
import {
  type Actions,
  flash,
  type Menus,
  notify,
  type Subject,
  tilde,
  type Wiring,
  why,
} from './context.ts'
import { oldChatOfThread, type Threads } from './threads.ts'

// The lower pane's Threads tab (THREADS-FLOW.md §6, row A.6): one tab, a view
// of the thread opened last, in place of a tab per chat — and the `+` that
// opens one, a thread with an agent in it being what a chat was.
//
// **A topic's own agent is the workbench's** (`here/<topic>`, `threadAgentIn`,
// `stopThreadAgent`): started, brought back on its conversation and stopped by
// the topic's key, the doors the orchestrator's `tade_thread agent` and `stop`
// go through. How it stands is read off the journal and the lanes
// (`threadAgentsKnown`) once a `LOOK_MS` at most and only while the tab shows a
// topic, never in the frame, and again at once after the tab started or
// stopped it.

/** How long one look at a topic's agent stands before the next is asked for. */
export const LOOK_MS = 2_000

/** What a new thread is called until its first line names it (`thread-talk.ts`). */
export const NEW_THREAD = 'New thread'

export interface ThreadTabDeps {
  /** The Threads place: its told lines are written through it, and its threads read. */
  threads: Threads
  /** Run another subject's action by name, as a press does (`Router.run`). */
  run(action: string): Promise<void> | void
  /**
   * Bring a chat from before threads back in its thread and say so there
   * (`ThreadTalk.bringBackChat`): null where it was running already.
   */
  bringBackChat?(thread: string): Promise<{ said: string; resumed: boolean } | null>
  /**
   * What a thread's model chip offers and does (`thread-more.ts`): the sizes and
   * routes, and a choice told for a thread — applied between its agent's turns.
   * Absent, the chip says it cannot change.
   */
  models?: {
    choices(): { models: readonly { value: string; label: string }[] }
    change(thread: string, model: string): Promise<string>
  }
}

export class ThreadTab implements Subject {
  private readonly wire: Wiring
  private readonly deps: ThreadTabDeps
  /** The last look at a topic's agent: which topic, what it found, and when. */
  private looked: { thread: string; agent: ThreadAgentShown; at: number } | null = null
  private looking: string | null = null

  constructor(wire: Wiring, deps: ThreadTabDeps) {
    this.wire = wire
    this.deps = deps
  }

  facts(): Partial<Frame> {
    const key = this.wire.state.bottomThread
    // A chat from before threads: running or stopped, read off its lane, which
    // is the registry's and in memory — never the journal in a frame.
    const chat = oldChatOfThread(key)
    if (key !== null && chat !== null) {
      const lane = this.wire.opts.client.lane(`${chat}/agent` as never)
      const agent: ThreadAgentShown = lane?.alive
        ? { agent: chat, state: 'running', since: lane.startedAt, cwd: tilde(lane.spec.cwd) }
        : { agent: chat, state: 'stopped' }
      return { threadTab: { thread: key, agent } }
    }
    if (key === null || threadAgentOf(key) === null) return {}
    const looked = this.looked?.thread === key ? this.looked : null
    if (looked === null || this.wire.now() - looked.at >= LOOK_MS) this.look(key)
    return { threadTab: { thread: key, agent: looked?.agent ?? null } }
  }

  /** How a topic's agent stands, asked of the journal and the lanes: one look in flight at a time. */
  private look(thread: string): void {
    if (this.looking !== null) return
    const agent = threadAgentOf(thread)
    if (agent === null) return
    this.looking = thread
    void threadAgentsKnown(this.wire.opts.client)
      .then((known) => {
        const one = known.get(thread as `topic:${string}`)
        const lane = one?.running ? this.wire.opts.client.lane(`${agent}/agent` as never) : null
        const shown: ThreadAgentShown = one
          ? {
              agent,
              state: one.running ? 'running' : 'stopped',
              ...(lane ? { since: lane.startedAt } : {}),
              cwd: tilde(one.cwd),
            }
          : { agent, state: 'none' }
        const was = this.looked?.agent
        this.looked = { thread, agent: shown, at: this.wire.now() }
        if (was?.state !== shown.state || was?.since !== shown.since) this.wire.draw()
      })
      .catch((err: unknown) => {
        this.looked = { thread, agent: { agent, state: 'none' }, at: this.wire.now() }
        this.wire.note(err)
      })
      .finally(() => {
        this.looking = null
      })
  }

  /** Look again at once: the tab just started or stopped the agent. */
  private again(): void {
    this.looked = null
    this.wire.draw()
  }

  actions(): Actions {
    const act = (doing: () => Promise<void>) => () => this.saying(doing)
    return {
      'new-thread': act(() => this.newThread(false)),
      'new-thread-agent': act(() => this.newThread(true)),
      'threads-tab': () => this.front(),
      'previous-unread': () => this.unread(-1),
      'next-unread': () => this.unread(1),
      [THREAD_TAB_ACTIONS.open]: () => this.openInPlace(),
      [THREAD_TAB_ACTIONS.stop]: act(() => this.stop()),
      [THREAD_TAB_ACTIONS.start]: act(() => this.start()),
      [THREAD_TAB_ACTIONS.move]: () => this.deps.run(`${THREADS_ACTIONS.move}${this.key() ?? ''}`),
    }
  }

  menus(): Menus {
    const keys = { ...DEFAULT_BINDINGS, ...this.wire.opts.config.surfaces.window.keys }
    return {
      // The model chip (design §5.3): as its channel, a size, a route; a draft's goes with its first send.
      'thread-model': {
        title: () => 'Model for this thread',
        items: (subject) => {
          const shown = this.deps.threads.shown()
          const told =
            subject.thread === DRAFT_MODEL
              ? (this.wire.state.threads.draft?.model ?? '')
              : (this.deps.threads.placesTold()?.threads.get(subject.thread)?.model?.model ?? '')
          const home =
            subject.thread === DRAFT_MODEL
              ? (this.wire.state.threads.draft?.place ?? '')
              : (shown?.fold.byKey.get(subject.thread)?.home ?? '')
          const channel = shown ? placeLabel(home, shown.area) : 'its channel'
          return threadModelItems(this.deps.models?.choices().models ?? [], told, channel)
        },
        choose: async (subject, item) => {
          const model = item === AS_CHANNEL ? '' : item
          if (subject.thread === DRAFT_MODEL) {
            this.deps.threads.draftModel(model)
            return
          }
          if (this.deps.models === undefined)
            throw new Error('This window cannot change a thread’s model.')
          flash(this.wire, await this.deps.models.change(subject.thread, model))
          this.wire.draw()
        },
      },
      'bottom-new': {
        title: () => 'Open below',
        items: () => bottomNewItems({ thread: keys.new_thread, terminal: keys.new_terminal }),
        choose: async (_subject, item) => {
          if (item === 'thread') await this.deps.run('new-thread')
          else if (item === 'thread-agent') await this.deps.run('new-thread-agent')
          else if (item === 'terminal') await this.deps.run('new-terminal')
        },
      },
      'thread-tab': {
        title: (subject) => {
          const facts = this.deps.threads.shown()
          return facts?.fold.byKey.get(subject.thread)?.title ?? subject.thread
        },
        items: (subject) => {
          const thread = this.deps.threads.shown()?.fold.byKey.get(subject.thread)
          const looked = this.looked?.thread === subject.thread ? this.looked.agent.state : 'none'
          const agent = threadAgentOf(subject.thread) === null ? null : looked
          const split = terminalSplitShown(this.wire.state) !== null
          return threadTabMenuItems(agent, thread?.pinned === true, thread?.muted === true, split)
        },
        choose: async (subject, item) => {
          const key = subject.thread
          if (item === 'open') this.openInPlace()
          else if (item === 'pin') await this.deps.run(`${THREADS_ACTIONS.pin}${key}`)
          else if (item === 'mute') await this.deps.run(`${THREADS_ACTIONS.mute}${key}`)
          else if (item === 'move') await this.deps.run(`${THREADS_ACTIONS.move}${key}`)
          else if (item === 'stop-agent') await this.saying(() => this.stop())
          else if (item === 'start-agent') await this.saying(() => this.start())
          else if (item === 'split-beside') await this.splitBeside()
          else if (item === 'unsplit') {
            this.wire.put({ ...this.wire.state, terminalSplit: null, splitFocus: false })
            this.wire.draw()
          } else if (item === 'archive') {
            await this.deps.run(`${THREADS_ACTIONS.archive}${key}`)
            // An archived thread is not one the tab goes on showing.
            if (this.wire.state.bottomThread === key) {
              const state = this.wire.state
              this.wire.put({
                ...state,
                bottomThread: null,
                ...(state.bottom === THREAD_TAB ? { bottom: ORCHESTRATOR_TAB } : {}),
              })
              this.wire.draw()
            }
          }
        },
      },
    }
  }

  /** Do it, and say in words what went wrong rather than throw it at a press. */
  private saying(doing: () => Promise<void>): Promise<void> {
    return doing().catch((err: unknown) => {
      notify(this.wire, why(err))
      this.wire.draw()
    })
  }

  /** The thread the tab shows. */
  private key(): string | null {
    return this.wire.state.bottomThread
  }

  /**
   * A new topic in the lower pane, with the line open to type in it. Its home
   * is `#general` — channels only — with the project in front kept as its
   * filter, and none for one with an agent, which is nobody's project. Without
   * an agent it is a draft: nothing is written until the first send. One with
   * an agent is called `New thread` until its first line names it; its agent is
   * started now, so the first line steers it.
   */
  private async newThread(agent: boolean): Promise<void> {
    const project = this.wire.state.project
    // An older reader takes `project:` for its project; this one reads it as #general (`channelOf`).
    const home = agent || project === null ? DEFAULT_PLACE : sectionOf(project)
    if (!agent) {
      this.deps.threads.newDraft(home, true)
      return
    }
    const thread = `topic:${randomUUID().slice(0, 8)}`
    await this.deps.threads.told(
      'thread_started',
      { thread, home, title: NEW_THREAD, said: '' },
      'you',
    )
    this.wire.put(showThreadTab(this.wire.state, thread))
    this.wire.draw()
    await this.start()
  }

  /** The Threads tab in front, on the thread opened last; said where there is none yet. */
  private front(): void {
    const next = showThreadTab(this.wire.state)
    if (next === this.wire.state) {
      notify(this.wire, 'No thread opened yet: ctrl+shift+t starts one, or open one in Threads.')
      this.wire.draw()
      return
    }
    this.wire.put(next)
    this.wire.draw()
  }

  /**
   * A new terminal beside the thread, in the project in front. Opening it puts
   * it in front (`new-terminal`); the thread comes back in front with it
   * beside, and `splitThread` is what refuses where nothing new opened.
   */
  private async splitBeside(): Promise<void> {
    const before = new Set(this.wire.state.terminals.map((one) => one.id))
    await this.deps.run('new-terminal')
    const made = this.wire.state.bottom
    if (before.has(made)) return
    this.wire.put(splitThread(this.wire.state, made))
    this.wire.draw()
  }

  /** The thread before or after this one with something unread, in the Threads tab; said where there is none. */
  private unread(by: -1 | 1): void {
    const key = this.key()
    const threads = this.deps.threads.shown()?.fold.threads ?? []
    const next = key === null ? null : unreadThreadStep(threads, key, by)
    if (next === null) {
      notify(this.wire, `No thread ${by === 1 ? 'below' : 'above'} this one has anything unread.`)
      this.wire.draw()
      return
    }
    this.wire.put(showThreadTab(this.wire.state, next))
    this.wire.draw()
  }

  /** The thread in the Threads place: the list, where it is one among the rest. */
  private openInPlace(): void {
    const key = this.key()
    if (key === null) return
    const home = this.deps.threads.shown()?.fold.byKey.get(key)?.home ?? null
    this.wire.put({ ...this.wire.state, threads: { place: home, thread: key } })
    void this.deps.run(`${THREADS_ACTIONS.thread}${key}`)
  }

  /** Start the topic's agent, or bring it back on its conversation where it ran before. */
  private async start(): Promise<void> {
    const key = this.key()
    const chat = oldChatOfThread(key)
    if (key !== null && chat !== null) {
      // Under its old id, bound to its own thread; what that was is said there.
      if (!this.deps.bringBackChat) throw new Error(`${chat} cannot be brought back from here`)
      const back = await this.deps.bringBackChat(key)
      if (back === null) throw new Error(`${chat} is running already`)
      await this.wire.live?.refresh()
      flash(
        this.wire,
        back.resumed
          ? `${chat} is back on its conversation`
          : `${chat} is back as a new conversation`,
      )
      this.again()
      return
    }
    if (key === null || threadAgentOf(key) === null)
      throw new Error('Only a topic has an agent of its own: a task’s agent is its task’s.')
    const { agent, said, back } = await threadAgentIn(this.wire.opts.client, key)
    await this.wire.live?.refresh()
    flash(
      this.wire,
      back
        ? `${agent.task} is back on its conversation`
        : `${agent.task} is in this thread, in ${tilde(agent.cwd)}`,
    )
    if (said) notify(this.wire, `${agent.task}: ${said}`)
    this.again()
  }

  /** Stop the topic's agent: the thread stays, and so does its conversation. */
  private async stop(): Promise<void> {
    const key = this.key()
    if (key === null) return
    const chat = oldChatOfThread(key)
    // A chat from before threads is stopped by its own id, as a task's agent is.
    if (chat !== null) await this.wire.opts.client.stopAgent(chat)
    else await stopThreadAgent(this.wire.opts.client, key)
    await this.wire.live?.refresh()
    flash(this.wire, 'stopped its agent: the thread and its conversation stay')
    this.again()
  }
}
