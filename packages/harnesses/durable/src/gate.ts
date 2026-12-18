import type { Context } from '@earendil-works/chord/context'
import {
  defineExtension,
  defineSignal,
  hook,
  type TaskId,
  ToolTask,
} from '@earendil-works/pi-durable'
import { bool, obj, str } from '@earendil-works/pi-schema'
import { summaryOf } from './signals.ts'

// Approvals, as Pi Durable holds them: a `beforeTool` hook that parks the call on a signal
// until Tade's decision arrives.
//
// Under `policy` every call is put to Tade as a `permission_request`, whose policy — the command
// tiers, `auto_allow`, the person — answers with a `decision`, which the lane delivers with
// `harness.signal()`. The call holds no process meanwhile, and the question is stored: a lane that
// is closed and opened again finds the call still parked, the hook runs again on reopening and
// asks again under the same id, so the window is never left holding a request nothing waits on.
// Under `bypass` nothing is asked: that is the mode's promise. With nobody to ask under `policy`
// the call is refused — a gate that cannot be asked refuses (`TADE_APPROVALS`).

export const Decision = defineSignal({
  name: 'tade.decision',
  version: 1,
  schema: obj({ allow: bool(), reason: str() }),
})

/** A call put to Tade, by the request id it was asked under. */
export interface Asked {
  requestId: string
  /** The tool task parked on it, which the answer is delivered to. */
  taskId: TaskId
  tool: string
  input: unknown
  summary: string
}

export interface GateOptions {
  /** Whether calls are put to Tade at all: `policy`. */
  gated: boolean
  /** Whether Tade is there to ask. */
  reachable: () => boolean
  /** Put a call to Tade. Asked again for the same call after a restart: say it again. */
  ask: (asked: Asked) => void
}

/** The request id a call is asked under: the same for the same call, every time it is asked. */
export function requestIdOf(callId: string): string {
  return `durable-${callId}`
}

const NOT_REACHABLE = 'Tade is not reachable, and approvals are on'

export function gateExtension(opts: GateOptions) {
  return defineExtension({
    name: 'tade-gate',
    hooks: [
      hook(ToolTask, {
        async beforeTool(call, api, context: Context) {
          if (!opts.gated) return undefined
          const requestId = requestIdOf(call.id)
          const decided = await api.readSignal(Decision, requestId, context)
          if (decided?.kind === 'value') {
            return decided.value.allow
              ? undefined
              : { block: decided.value.reason || 'Tade did not allow it' }
          }
          if (decided?.kind === 'expired') return { block: 'Nobody answered in time' }
          if (!opts.reachable()) return { block: NOT_REACHABLE }
          const input = call.arguments
          opts.ask({
            requestId,
            taskId: api.taskId,
            tool: call.name,
            input,
            summary: summaryOf(call.name, input),
          })
          return { sleep: { signals: [Decision.key(requestId)] } }
        },
      }),
    ],
  })
}
