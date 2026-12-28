import {
  type AccountSwap,
  agentSwapSays,
  type EventInput,
  type PlanChoice,
  type PlanStanding,
  type SwapCandidate,
  type SwapRule,
  swapEndSays,
  swappedTo,
  swapSays,
  swapsDue,
} from '@tade/core'

// One pass of `workers.swap` (`core/src/swap.ts`): the sign-ins due a swap
// moved to the first other one that is signed in, the swaps whose sign-in has
// room again ended, and every running agent that is not where the swaps now
// say moved — between turns only, through the one account-move path there is
// (`setAgentAccount`), its conversation carried. Each a journal line, written
// after the thing happened, and the line is what tells the orchestrator.
//
// Its own file so the rule can be read without the workbench and driven by a
// test without an agent: everything it touches comes in `Balancing`.

/** An agent running now, as the pass needs it. */
export interface RunningAgent {
  task: string
  worktree: string
  /** The harness whose sign-ins it runs on (`signsInAs`): Claude Code's for a durable agent. */
  harness: string
  /** The account it runs as: null for its harness's own sign-in. */
  account: string | null
  /** Between turns, with nothing left running past its last: the only moment it may be moved. */
  idle: boolean
}

/** Everything a pass reads and the three things it may do. */
export interface Balancing {
  rule: SwapRule
  now: number
  standings: readonly PlanStanding[]
  /** The sign-ins new agents and the orchestrator run as, by the person's settings: before any swap. */
  newAgents: readonly PlanChoice[]
  running: readonly RunningAgent[]
  /** The swaps in force and each moved agent's home, as of every line written so far. */
  current(): {
    swaps: ReadonlyMap<string, AccountSwap>
    homes: ReadonlyMap<string, { home: string | null; on: string | null }>
  }
  /** Whether a sign-in is still one of its harness's: a swap onto one removed since is no swap. */
  exists(harness: string, account: string | null): boolean
  /** Whether a sign-in that has said nothing about its plan is signed in at all. */
  signedIn(harness: string, account: string | null): Promise<boolean>
  ownName(harness: string, account: string | null): string | null
  /** Append a line and fold it into `current`. */
  write(line: EventInput): Promise<void>
  /**
   * Move one agent, its conversation carried where its harness can. Null where it stays because the
   * account it would go to does not have its model, which whoever moves it has said.
   */
  move(agent: RunningAgent, to: string | null): Promise<{ carried: boolean } | null>
}

/** The sign-in work meant for `account` runs as now, ignoring a swap onto one that has gone. */
export function swappedHere(
  swaps: ReadonlyMap<string, AccountSwap>,
  exists: (harness: string, account: string | null) => boolean,
  harness: string,
  account: string | null,
): string | null {
  const to = swappedTo(swaps, harness, account)
  return exists(harness, to) ? to : account
}

/** One pass. Throws what it could not do; what it did before that is written down. */
export async function balanceAccounts(b: Balancing): Promise<void> {
  const here = (harness: string, account: string | null) =>
    swappedHere(b.current().swaps, b.exists, harness, account)
  const inUse = [...b.newAgents, ...b.running].map((one) => ({
    harness: one.harness,
    account: here(one.harness, one.account),
  }))
  for (const due of swapsDue(b.standings, b.current().swaps, inUse, b.rule, b.now)) {
    if (due.kind === 'swap') {
      const to = await firstSignedIn(due.candidates, b)
      if (!to) continue
      await b.write({
        type: 'account_swapped',
        detail: {
          harness: due.harness,
          from: due.from,
          to: to.account,
          until: due.until,
          used: Math.round(due.used),
          window: due.window,
          says: swapSays(due, to, b.rule, b.now),
        },
      })
      continue
    }
    const { swap, kind } = due
    await b.write({
      type: 'account_swapped',
      detail: {
        harness: swap.harness,
        from: swap.from,
        to: swap.to,
        ...(kind === 'back' ? { back: true } : { settled: true }),
        says: swapEndSays(swap, kind, (account) => b.ownName(swap.harness, account)),
      },
    })
  }
  for (const agent of b.running) {
    if (!agent.idle) continue
    const kept = b.current().homes.get(agent.task)
    const home = kept && kept.on === agent.account ? kept.home : agent.account
    const want = here(agent.harness, home)
    // Its home may be a sign-in turned off since: it stays where it runs.
    if (want === agent.account || !b.exists(agent.harness, want)) continue
    const moved = await b.move(agent, want)
    if (!moved) continue
    const { carried } = moved
    await b.write({
      type: 'account_swapped',
      task: agent.task,
      detail: {
        harness: agent.harness,
        from: agent.account,
        to: want,
        home,
        carried,
        says: agentSwapSays(agent.task, agent.harness, agent.account, want, carried, (account) =>
          b.ownName(agent.harness, account),
        ),
      },
    })
  }
}

/** The best candidate that is signed in: one with a reading has been, and the rest are asked. */
async function firstSignedIn(
  candidates: readonly SwapCandidate[],
  b: Balancing,
): Promise<SwapCandidate | null> {
  for (const one of candidates) {
    if (!b.exists(one.harness, one.account)) continue
    if (one.used !== null || (await b.signedIn(one.harness, one.account))) return one
  }
  return null
}
