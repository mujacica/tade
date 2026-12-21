import { parentPort, workerData } from 'node:worker_threads'
import type { Places } from './command.ts'
import { type CallWaiting, callOf, type TurnIn, turnOf } from './conversation.ts'
import { usePathRoots } from './fields.ts'
import { cleanText } from './screen.ts'

// The thread one large answer, an agent's long turns or the conversation's large calls are cleaned on
// (`cleaning.ts`): the same rule as everywhere else, run once on what it was
// started with, said back, and gone.

const job = workerData as { roots: string[] } & (
  | { text: string; known: string[] }
  | { turns: TurnIn[]; known: string[]; places: Places }
  | {
      calls: Pick<CallWaiting, 'input' | 'result' | 'call'>[]
      known: string[]
      places: Places
    }
)
usePathRoots(new Set(job.roots))
parentPort?.postMessage(
  'turns' in job
    ? job.turns.map((one) => turnOf(one, job.known, job.places))
    : 'calls' in job
      ? job.calls.map((one) => callOf(one.input, one.result, job.known, job.places, one.call).call)
      : cleanText(job.text, job.known),
)
