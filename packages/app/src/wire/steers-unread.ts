import { steerUnreadSaid } from '@tade/core'
import type { SteerUnread } from '@tade/workbench'

// A plain steer still unread minutes after it was said, told to the orchestrator once (core's
// `steer-waits.ts` has the why). A steer is read at its agent's next step, and a tool call still
// running is none: on 29 December one sat behind a 25-minute `pnpm check` while the orchestrator
// had been answered `ok`. The workbench keeps which steers its agents have not read
// (`steersUnread`), and hands each back once; this tells it after the orchestrator's turn rather
// than as news, since the next thing the person says may be an hour off and the call may end
// first — naming the task, the wait and what runs. It never says it again with `now` itself:
// stopping the call is the sender's choice.

export interface SteersUnreadDeps {
  /** Plain steers unread past `UNREAD_TOLD_MS`, each once (`Workbench.steersUnread`). */
  unread(now: number): readonly SteerUnread[]
  /** Tell the orchestrator a task's words go to, or keep it as news (`tellOrKeep`). */
  tell(task: string, text: string, steer: SteerUnread): void
}

export class SteersUnread {
  private readonly deps: SteersUnreadDeps

  constructor(deps: SteersUnreadDeps) {
    this.deps = deps
  }

  /** Each steer still unread, told once. Cheap: a walk over what the workbench holds in memory. */
  beat(now: number): void {
    for (const one of this.deps.unread(now)) {
      const task = String(one.task ?? one.run)
      this.deps.tell(task, steerUnreadSaid(task, one.at, one.behind, now), one)
    }
  }
}
