import type { TadeEvent } from '@tade/core'

// A thread's model told from a device or the window (`thread_model`, design
// §5.1): **what its agent runs on from its next turn**. Told, it is the fold's
// at once — every surface draws the new chip — and a running agent is started
// again on it **between turns**: stopped and brought back on its conversation
// (`bringBackThreadAgent`, which starts it on a model told for the thread),
// as `tade_agent_model` starts a task's agent again on a harness that changes
// models by restarting (`restartAgent`). An agent in the middle of a turn is
// never cut off: the change waits for that turn's `turn_done` and is said
// `pending` until then; a second change while it waits is the one applied.
//
// What could not be done is said in the thread's words as a warning, never
// silence; a stopped agent needs nothing — it starts on the new model when it
// is next told something.

export interface ThreadModelChangeDeps {
  /** Write the told line, as `by` (`Threads.told`). */
  tell(detail: Record<string, unknown>, by: string): Promise<unknown>
  /** Whether the thread's agent is running, and in the middle of a turn. */
  standing(thread: string): Promise<'running' | 'idle' | 'stopped' | 'none'>
  /** Stop its agent and bring it back on its conversation, on what its thread now says. */
  restart(thread: string): Promise<void>
  /** A line of the journal as it is appended: what a waiting change listens for. */
  subscribe(fn: (event: TadeEvent) => void): () => void
  /** The agent a topic's own is (`here/<id>`). */
  agentOf(thread: string): string | null
  warn(message: string): void
}

export class ThreadModelChange {
  private readonly deps: ThreadModelChangeDeps
  /** Changes waiting for their agent's turn to end, by the agent's task. */
  private readonly waiting = new Map<string, string>()
  private stop: (() => void) | null = null

  constructor(deps: ThreadModelChangeDeps) {
    this.deps = deps
  }

  /** Whether a change to this thread waits for its agent's turn to end: drawn `pending`. */
  pending(thread: string): boolean {
    const agent = this.deps.agentOf(thread)
    return agent !== null && this.waiting.has(agent)
  }

  /**
   * Tell what a thread's agent runs on ('' as its channel) and apply it: at
   * once where its agent is idle, after its turn where it is in one. Answers
   * what was done, in words a press is told.
   */
  async change(
    thread: string,
    told: { model: string; account: string; thinking: string },
    by: string,
  ): Promise<{ said: string; pending: boolean }> {
    await this.deps.tell({ thread, ...told }, by)
    const standing = await this.deps.standing(thread)
    const agent = this.deps.agentOf(thread)
    if (standing === 'idle') {
      await this.deps.restart(thread)
      return { said: 'its agent runs on it from its next turn', pending: false }
    }
    if (standing === 'running' && agent !== null) {
      this.waiting.set(agent, thread)
      this.listen()
      return { said: 'switches after this turn', pending: true }
    }
    return { said: 'its agent starts on it when it is next told something', pending: false }
  }

  private listen(): void {
    this.stop ??= this.deps.subscribe((event) => {
      if (event.type !== 'turn_done' || event.task === null) return
      const thread = this.waiting.get(event.task)
      if (thread === undefined) return
      this.waiting.delete(event.task)
      if (this.waiting.size === 0) {
        this.stop?.()
        this.stop = null
      }
      void this.deps
        .restart(thread)
        .catch((err: unknown) =>
          this.deps.warn(
            `${thread}'s agent was not started again on its new model after its turn: ${err instanceof Error ? err.message : String(err)}`,
          ),
        )
    })
  }

  /** Stop listening, as the window closes: a change still waiting applies when the agent next starts. */
  close(): void {
    this.stop?.()
    this.stop = null
    this.waiting.clear()
  }
}
