import { readFileSync } from 'node:fs'
import { THINKING_LEVELS } from '@tade/core'
import { z } from 'zod'

// What the adapter hands a durable lane, in a file beside the run: written by `launchSpec`, read
// by `lane.ts` as it starts. A file rather than arguments, so the line Tade writes down to come
// back to an agent stays short and the same every time.

const Ref = z.object({ provider: z.string().min(1), modelId: z.string().min(1) })

export const DurableLaunch = z.object({
  /** The task's own Pi Durable store: one SQLite file, one writer — this lane. */
  store: z.string().min(1),
  /**
   * Where an older Tade kept a copy of what the lane heard. Read by nothing now — every reader
   * reads the store — and accepted so a launch file written before is still one.
   */
  record: z.string().optional(),
  /** Where the lane leaves the last plan reading it heard, for the adapter's `limits()`. */
  limits: z.string().min(1),
  /**
   * The person's own Claude Code folder its account is, and that account's name: its guide and
   * skills are told to the agent (`prompt.ts`). Absent for every other account.
   */
  folder: z.object({ name: z.string().min(1), dir: z.string().min(1) }).optional(),
  /** The account it runs as, null for the own sign-in; absent in a file an older Tade wrote. */
  account: z.string().min(1).nullable().optional(),
  /** That account is a custom endpoint (`endpoint.ts`): it reaches that and nothing else. */
  endpoint: z.boolean().default(false),
  /** Its account's own list of models (`AccountModels`), read as it changes; null where it runs as none. */
  models: z.string().nullable().default(null),
  /** The model a new conversation starts on, or a start gives a resumed conversation. */
  model: Ref.nullable(),
  /**
   * Whether this launch handed a model to replace the one a resumed conversation has.
   * New launches always say; an old file is read by `modelGivenOf` in `resume.ts`.
   */
  modelGiven: z.boolean().optional(),
  strictRoute: z.boolean().optional(),
  /** The family that model came from, where it came from one. */
  family: z.string().nullable().default(null),
  /**
   * The model to move to when the one it is on refuses on content policy, and
   * on nothing else (`WorkerSpec.fallback`). Pi Durable fixes a request's
   * model when the request is prepared, so the move applies from the next
   * request — after a refusal, the next turn — never to the refused request
   * itself. Null where the route names none.
   */
  fallback: Ref.nullable().default(null),
  thinking: z.enum(THINKING_LEVELS).nullable().default(null),
  /** What Tade's extensions and Tade itself tell the agent, after its own instructions. */
  instructions: z.string().default(''),
  /** Skill folders extensions give it. */
  skills: z.array(z.string()).default([]),
  /** pi's own sign-ins (`auth.json`), for every provider but Claude Code; null is pi's default. */
  auth: z.string().nullable().default(null),
  /**
   * pi extension modules to load as tools (`modules.ts`): what a headless run is given
   * Tade's own tools as. A lane takes its tools over its socket instead.
   */
  modules: z.array(z.string()).default([]),
  /** Which orchestrator this is (`core/src/orchestrators.ts`): what it may hear of is read out of the config at every request. */
  orchestrator: z.string().min(1).optional(),
  /**
   * Write down the commits its commands make as its task's, in this home
   * (`WorkerSpec.recordCommits`, `commits-made.ts`). Null where a trailer says it.
   */
  recordCommits: z
    .object({ home: z.string().min(1), task: z.string().min(1) })
    .nullable()
    .default(null),
  /** Where a gate's looks at its work are kept (`WorkerSpec.looks`), for its lane to draw; null for none. */
  looks: z.string().nullable().default(null),
  /** The size its conversation is summarised at, in tokens (`compaction.ts`); null leaves it to Pi Durable. */
  compactAt: z.number().int().positive().nullable().default(null),
  /** Tade's name is taken out of what Tade writes in its requests (`WorkerExtras.plain`, `plain.ts`). */
  plain: z.boolean().default(false),
  /** None of its own coding tools, only Tade's (`WorkerSpec.ownTools: false`). */
  withoutOwnTools: z.boolean().default(false),
})
export type DurableLaunch = z.infer<typeof DurableLaunch>

/**
 * A first instruction no agent host took before Tade closed (`DurableAdapter.detach`), and what its
 * agent was to run on: kept until a host has it. Never its environment, which is written nowhere.
 */
export const Untold = DurableLaunch.pick({
  model: true,
  modelGiven: true,
  strictRoute: true,
  family: true,
  thinking: true,
}).extend({ opening: z.string().min(1) })
export type Untold = z.infer<typeof Untold>

/** A launch file, read and checked; throws in words a person can act on. */
export function readLaunch(path: string): DurableLaunch {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    throw new Error(`could not read ${path}: ${(err as Error).message}`)
  }
  const parsed = DurableLaunch.safeParse(raw)
  if (!parsed.success) {
    throw new Error(`${path} is not a launch Tade wrote: ${parsed.error.issues[0]?.message}`)
  }
  return parsed.data
}
