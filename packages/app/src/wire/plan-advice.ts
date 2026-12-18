import { type Plan, planCheckSaid, planCheckScore, projectOf, type TadeEvent } from '@tade/core'
import type { Advice, AdvisedAgent, AdviseRequest } from '@tade/extensions-core'
import { type Wiring, why } from './context.ts'

// A plan read by itself (`@tade/extensions-core`'s `advise.ts`), from the
// window that kept it: the extensions asked after `tade_plan` has made the
// tasks, and again after queued work is held because the code moved under it.
//
// **It never slows anything down and never decides anything.** The plan is
// already kept and the queue already has it when this asks; its answer joins
// the plan's own answer only if it is already back by then (`joinAdvice`), and
// otherwise follows it to the orchestrator once it arrives, and only if
// something stood out. A reading that said nothing is not news.
//
// Each reading that read anything is written down as `plan_checked`, so
// whether a flag came true later is a fold over the journal (`planCheckScore`)
// rather than something anybody has to judge.

/** What a reading came back with: lines for the orchestrator, and whether any of them is worth its attention. */
export interface PlanAdvice {
  lines: string[]
  stood: boolean
}

const NOTHING: PlanAdvice = { lines: [], stood: false }

/** The lines the score is folded from: everything a flag can turn into, and the flags. */
const SCORED = ['plan_checked', 'conflict_forecast', 'queue_held', 'queue_changed'] as const

/** Whether any advice found something: a flag on a pair, on an agent, or a brief. */
function stoodOut(advice: readonly Advice[]): boolean {
  return advice.some(
    (one) => (one.pairs?.length ?? 0) > 0 || Object.keys(one.agents ?? {}).length > 0,
  )
}

/** Ask, write what was read, and say it. Never throws: advice that failed is said, not raised. */
async function ask(
  wire: Wiring,
  request: Omit<AdviseRequest, 'signal'>,
): Promise<{ advice: Advice[]; problems: string[] }> {
  const host = wire.opts.extensions
  if (!host) return { advice: [], problems: [] }
  const said = await host
    .advise({ ...request, signal: new AbortController().signal })
    .catch((err: unknown) => ({ advice: [], problems: [why(err)] }))
  for (const one of said.advice) {
    if (!one.read || one.read.length === 0) continue
    await wire.opts.client.log
      .append({
        type: 'plan_checked',
        detail: {
          project: request.project,
          act: request.act,
          by: one.by,
          pairs: one.pairs ?? [],
          read: one.read,
          agents: one.agents ?? {},
          ...(one.unread ? { unread: one.unread } : {}),
          ...(one.version ? { version: one.version } : {}),
        },
      })
      // Never a reason the plan's answer fails, and never silent: a reading
      // that could not be written down is said with the advice.
      .catch((err: unknown) => {
        said.problems.push(`its reading could not be written to the journal (${why(err)})`)
      })
  }
  return said
}

/** The record so far, in a line, from the whole journal: the window's 500 lines are not the record. */
async function recordSaid(wire: Wiring): Promise<string | null> {
  let events: TadeEvent[]
  try {
    events = await wire.opts.client.events({ types: [...SCORED] })
  } catch (err) {
    return `Its record could not be read from the journal (${why(err)}).`
  }
  return planCheckSaid(planCheckScore(events))
}

async function linesOf(
  wire: Wiring,
  said: { advice: Advice[]; problems: string[] },
): Promise<PlanAdvice> {
  const stood = stoodOut(said.advice)
  const lines = said.advice.flatMap((one) => one.lines)
  // What could not be read is said: silence would read as "nothing stood out".
  for (const problem of said.problems) lines.push(`The plan was not read in full: ${problem}.`)
  if (stood) {
    const record = await recordSaid(wire)
    if (record) lines.push(record)
  }
  return { lines, stood }
}

/**
 * What the extensions say about a plan just kept, by project: one reading
 * per repository the plan made tasks in, since a pair across repositories
 * cannot touch the same file.
 */
export async function adviceOnPlan(
  wire: Wiring,
  plan: Plan,
  made: readonly { id: string; project: string }[],
): Promise<PlanAdvice> {
  if (!wire.opts.extensions || made.length < 2) return NOTHING
  const ids = new Set(made.map((task) => task.id))
  const byProject = new Map<string, AdvisedAgent[]>()
  for (const agent of plan.agents) {
    const project = projectOf(plan, agent)
    const task = `${project}/${agent.name}`
    if (!ids.has(task)) continue
    const asked = (agent.said || plan.said).trim()
    const one: AdvisedAgent = {
      task,
      prompt: agent.prompt,
      ...(asked ? { asked } : {}),
      ...(plan.context ? { context: plan.context } : {}),
      touches: agent.touches,
      after: agent.after.map((dep) =>
        dep.agent.includes('/') ? dep.agent : `${project}/${dep.agent}`,
      ),
    }
    byProject.set(project, [...(byProject.get(project) ?? []), one])
  }
  const asked = await Promise.all(
    [...byProject].map(([project, agents]) => ask(wire, { act: 'plan', project, agents })),
  )
  return linesOf(wire, {
    advice: asked.flatMap((one) => one.advice),
    problems: asked.flatMap((one) => one.problems),
  })
}

/**
 * What the extensions say about queued work held because the code moved
 * under it: the held task beside each that is at work there, read against
 * what has actually changed. Once per hold, because the hold is said once.
 */
export async function adviceOnHeld(
  wire: Wiring,
  held: { task: string; project: string; prompt: string; touches: readonly string[] },
  changed: readonly string[],
  by: readonly string[],
): Promise<PlanAdvice> {
  if (!wire.opts.extensions || by.length === 0) return NOTHING
  const live = wire.live?.tasks ?? []
  const working: AdvisedAgent[] = by.map((task) => {
    const known = live.find((one) => one.task === task)
    return { task, prompt: known?.intent ?? known?.title ?? task, touches: [], after: [] }
  })
  const said = await ask(wire, {
    act: 'held',
    project: held.project,
    agents: [
      { task: held.task, prompt: held.prompt, touches: held.touches, after: [] },
      ...working,
    ],
    changed: changed.map(
      (path) => `${path} — ${by.join(', ')}, which ${by.length === 1 ? 'is' : 'are'} working`,
    ),
  })
  return linesOf(wire, said)
}

/**
 * The plan's answer, with the advice in it if the advice is already back, and
 * the advice told afterwards if it is not — but only if something stood out.
 * The answer is never held for it: that is what "advice" means here.
 */
export function joinAdvice(
  answer: string,
  advising: { done: PlanAdvice | null; reading: Promise<PlanAdvice> },
  later: (text: string) => void,
): string {
  if (advising.done) {
    return advising.done.lines.length > 0
      ? `${answer}\n\n${advising.done.lines.join('\n')}`
      : answer
  }
  void advising.reading.then((advice) => {
    if (advice.stood) later(advice.lines.join('\n'))
  })
  return answer
}

/** Start reading, and keep what came back where `joinAdvice` can see whether it is back yet. */
export function startAdvice(reading: Promise<PlanAdvice>): {
  done: PlanAdvice | null
  reading: Promise<PlanAdvice>
} {
  const advising: { done: PlanAdvice | null; reading: Promise<PlanAdvice> } = {
    done: null,
    // A reading that threw is said as the plan not read, with why: it never
    // fails the plan, and it never reads as "nothing stood out".
    reading: reading.catch(
      (err: unknown): PlanAdvice => ({
        lines: [`The plan was not read: ${why(err)}.`],
        stood: true,
      }),
    ),
  }
  void advising.reading.then((advice) => {
    advising.done = advice
  })
  return advising
}
