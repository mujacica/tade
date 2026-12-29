// How hard an agent thinks — its own file, apart from `config.ts`, because the
// agent menu offers these wherever the window is drawn, a browser included
// (`pure.ts`), and the config's schema reaches the disk. `config.ts` hands
// them on, so nothing that imports them from there changes.

/**
 * How hard an agent thinks before it answers, least to most. A harness takes
 * the nearest its model can do: a model that cannot think at all is `off`
 * whatever it is asked.
 */
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type ThinkingLevel = (typeof THINKING_LEVELS)[number]

/**
 * How hard every new agent, chat and orchestrator thinks where nothing is set
 * — no route, size, project, group or orchestrator level, and no model family
 * with a level of its own. Applied once, where a harness starts a run
 * (`DurableAdapter.chosen`), so whatever anybody chose is read first and an
 * agent coming back to its conversation keeps the level it was on.
 */
export const DEFAULT_THINKING: ThinkingLevel = 'high'

/**
 * The level a model that supports `levels` actually runs at when asked for
 * `wanted`: that level where it has it, else the nearest above it, else the
 * nearest below — so a model without `high` gets the most it can, and one
 * that cannot think at all runs at `off`. The same rule as pi's own clamp
 * (`clampThinkingLevel`), which is what happens at the request; this is it
 * said before, where somebody reads what nothing set means.
 */
export function thinkingWithin(
  wanted: ThinkingLevel,
  levels: readonly ThinkingLevel[],
): ThinkingLevel {
  if (levels.includes(wanted)) return wanted
  const at = THINKING_LEVELS.indexOf(wanted)
  const above = THINKING_LEVELS.slice(at + 1).find((level) => levels.includes(level))
  if (above) return above
  const below = THINKING_LEVELS.slice(0, at)
    .reverse()
    .find((level) => levels.includes(level))
  return below ?? levels[0] ?? 'off'
}
