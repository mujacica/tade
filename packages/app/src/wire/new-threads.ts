import { randomUUID } from 'node:crypto'
import { DEFAULT_PLACE, sectionOf } from '@tade/core'
import { threadAgentIn } from '@tade/workbench'
import { AS_CHANNEL, threadModelItems } from '../panels/menu/state.ts'
import { DRAFT_MODEL, placeLabel, THREADS_ACTIONS, threadsStep } from '../view/threads.ts'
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
import type { Threads } from './threads.ts'

// What starts a thread from anywhere in the window — ctrl+shift+t, Search — and
// the keys that go to the threads. **A thread is only ever drawn in the Threads
// place** (the person, 31 Dec: "Threads live in threads"): never in the lower
// pane beside the orchestrator, so every door here leads there.
//
// **A topic's own agent is the workbench's** (`here/<topic>`, `threadAgentIn`),
// started through the door the orchestrator's `tade_thread agent` goes through.
// Once in its thread, `/agent` and `/stop` are what starts and stops it.

/** What a new thread is called until its first line names it (`thread-talk.ts`). */
export const NEW_THREAD = 'New thread'

export interface NewThreadsDeps {
  /** The Threads place: its told lines are written through it, and its threads read. */
  threads: Threads
  /** Run another subject's action by name, as a press does (`Router.run`). */
  run(action: string): Promise<void> | void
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

export class NewThreads implements Subject {
  private readonly wire: Wiring
  private readonly deps: NewThreadsDeps

  constructor(wire: Wiring, deps: NewThreadsDeps) {
    this.wire = wire
    this.deps = deps
  }

  actions(): Actions {
    return {
      'new-thread': () => this.newThread(),
      'new-thread-agent': () =>
        this.withAgent().catch((err: unknown) => {
          notify(this.wire, why(err))
          this.wire.draw()
        }),
      // The Threads place, on the thread it was left on.
      'threads-tab': () => this.deps.run(THREADS_ACTIONS.side),
      'previous-unread': () => this.unread(-1),
      'next-unread': () => this.unread(1),
    }
  }

  menus(): Menus {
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
    }
  }

  /**
   * The line on `#general` in Threads, whose first send begins the thread:
   * channels only, with the project in front kept as its filter. Nothing is
   * written until then.
   */
  private newThread(): void {
    const project = this.wire.state.project
    // An older reader takes `project:` for its project; this one reads it as #general (`channelOf`).
    this.deps.threads.newDraft(project === null ? DEFAULT_PLACE : sectionOf(project))
  }

  /**
   * A thread with an agent in it, which is nobody's project, open in Threads.
   * Called `New thread` until its first line names it; its agent is started
   * now, so the first line steers it.
   */
  private async withAgent(): Promise<void> {
    const thread = `topic:${randomUUID().slice(0, 8)}`
    await this.deps.threads.told(
      'thread_started',
      { thread, home: DEFAULT_PLACE, title: NEW_THREAD, said: '' },
      'you',
    )
    this.deps.threads.begun(DEFAULT_PLACE, thread)
    const { agent, said, back } = await threadAgentIn(this.wire.opts.client, thread)
    await this.wire.live?.refresh()
    flash(
      this.wire,
      back
        ? `${agent.task} is back on its conversation`
        : `${agent.task} is in this thread, in ${tilde(agent.cwd)}`,
    )
    if (said) notify(this.wire, `${agent.task}: ${said}`)
    this.wire.draw()
  }

  /** The thread before or after the open one with something unread, in Threads; said where there is none. */
  private unread(by: -1 | 1): void {
    const next = threadsStep(this.wire.state, this.deps.threads.shown() ?? undefined, by, true)
    if (next !== null) {
      void this.deps.run(next)
      return
    }
    notify(this.wire, `No thread ${by === 1 ? 'below' : 'above'} this one has anything unread.`)
    this.wire.draw()
  }
}
