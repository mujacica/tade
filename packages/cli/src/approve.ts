import { createInterface } from 'node:readline'
import { parseUtterance, phraseNames, printableLines, Tier } from '@tade/core'
import { type RunId, WORKER_ENV } from '@tade/harnesses-core'
import type { PendingApproval, Workbench } from '@tade/workbench'

// Letting a waiting command run, from a shell (`tade approve`).
//
// **A hard command takes its phrase, typed in answer to a question at a
// terminal**, as by voice and in the orchestrator's tools. An agent's lane is a
// shell too. With no window open, one that named its own next command ahead
// (`<run>-<n>`, the number in the journal) had a force push allowed by running
// this in a loop, on 2 December 2026: 30 tries, and nobody asked.
//
// **This does not contain an agent.** It runs as the same person, and can clear
// its environment or make a terminal of its own. What this ends is a
// command allowed by a plain command line that nobody was asked about.
//
// An ordinary command was allowed the same way, so nothing is approved from a
// lane. In a person's own terminal an ordinary one needs nothing, as before, and
// denying needs nothing anywhere.

/** The person at this terminal. A test hands its own. */
export interface Typing {
  /** Whether there is a real terminal to ask at. */
  terminal: boolean
  /** What they typed, or null at the end of input. */
  ask(question: string): Promise<string | null>
}

const ELSEWHERE =
  "Approve it in Tade instead: press Allow on its card, in the window or on Tade's page, or say “confirm” and what it does."

const IN_A_LANE = `A command cannot be approved from inside an agent's lane. ${ELSEWHERE}`

const NO_TERMINAL = `This command is dangerous, so approving it here takes a phrase typed at a terminal, and this is not one. ${ELSEWHERE}`

const NOT_CONFIRMED = `Not approved: that was not “confirm” and words that fit this command and no other one waiting. Run it again, or approve it in Tade: press Allow on its card, in the window or on Tade's page.`

const CHANGED = `Not approved: that command is no longer the one waiting. Look again with tade approvals.`

export async function approve(
  tade: Pick<Workbench, 'pendingApprovals' | 'decideApproval'>,
  run: string,
  request: string,
  typing: Typing,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  const command = waiting(tade, run, request)
  // Before the tier is looked at. One that is not there is refused by the
  // supervisor, in its own words.
  if (command && inLane(env)) throw new Error(IN_A_LANE)
  if (!command || command.tier === Tier.soft || command.tier === Tier.auto) {
    await tade.decideApproval(run as RunId, request, { allow: true })
    return
  }
  if (!typing.terminal) throw new Error(NO_TERMINAL)
  const said = await typing.ask(
    `${printableLines(command.summary, 'whole')}\n\nThis is dangerous. To let it run, type “confirm” and what it does: `,
  )
  const others = tade
    .pendingApprovals()
    .filter((one) => one.run !== run || one.requestId !== request)
  if (said === null || !confirms(said, command) || others.some((one) => confirms(said, one))) {
    throw new Error(NOT_CONFIRMED)
  }
  const now = waiting(tade, run, request)
  if (now?.summary !== command.summary || now.tool !== command.tool || now.at !== command.at) {
    throw new Error(CHANGED)
  }
  await tade.decideApproval(run as RunId, request, { allow: true, said })
}

/** The person at this process's own terminal, where it has one. A test hands its own streams. */
export function typed(
  input: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
  output: NodeJS.WritableStream & { isTTY?: boolean } = process.stderr,
): Typing {
  return {
    terminal: input.isTTY === true && output.isTTY === true,
    ask: async (question) => {
      const rl = createInterface({ input, output })
      try {
        rl.setPrompt(question)
        rl.prompt()
        // Iterated, because `question()` never settles at the end of input.
        for await (const line of rl) return line
        return null
      } finally {
        rl.close()
      }
    },
  }
}

/** Whether this shell is inside an agent Tade started, as its environment says. */
function inLane(env: NodeJS.ProcessEnv): boolean {
  return [WORKER_ENV.run, WORKER_ENV.task, WORKER_ENV.socket].some((name) => Boolean(env[name]))
}

function waiting(
  tade: Pick<Workbench, 'pendingApprovals'>,
  run: string,
  request: string,
): PendingApproval | undefined {
  return tade.pendingApprovals().find((one) => one.run === run && one.requestId === request)
}

function confirms(said: string, command: PendingApproval): boolean {
  const intent = parseUtterance(said, { tasks: [], projects: [] })
  return intent.kind === 'confirm' && phraseNames(intent.phrase, command.summary)
}
