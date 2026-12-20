import { z } from 'zod'

// One table for the config parser and tade_settings. Counts backed by Doings
// cannot exceed the number of turns it keeps.
export const BUMP_SETTINGS = {
  enabled: [true, 'Automatically move eligible agents up one configured task size'],
  repeated_failure: [true, 'Detect repeated failures of the same tool and problem'],
  repeats: [3, 'Completed failures of the same tool and problem', 2, 20],
  window_minutes: [15, 'Minutes of comparable tool and correction evidence', 1, 60],
  failed_correction: [
    true,
    'Detect the same failure on a new attempt after a delivered correction',
  ],
  same_check: [true, 'Detect repeated failures of an attributable required check'],
  check_failures: [3, 'Failures of one required check with no intervening pass', 2, 20],
  jev_circles: [
    true,
    'Surface Jev circles notices for a decision; a judge alone cannot move an agent',
  ],
  jev_confirmed: [false, 'Use cited, confirmed human or orchestrator verdicts about this task'],
  no_progress: [true, 'Detect fully observed successful turns with no attributable progress'],
  still_turns: [6, 'Consecutive turns with no commit, successful retry or recorded write', 3, 12],
  over_time: [true, 'Detect active work far past the median for its size'],
  median_multiple: [
    3,
    'Multiple of the median active time for a completed task of this size',
    2,
    20,
  ],
  median_samples: [10, 'Completed tasks of this size needed before using a median', 5, 100],
  median_min_minutes: [15, 'Minimum active minutes before comparing with the median', 1, 120],
} as const

type BumpSettings = {
  [K in keyof typeof BUMP_SETTINGS]: (typeof BUMP_SETTINGS)[K][0] extends boolean ? boolean : number
}

const fields = Object.fromEntries(
  Object.entries(BUMP_SETTINGS).map(([key, row]) => [
    key,
    row.length === 2
      ? z.boolean().default(row[0])
      : z.int().min(row[2]).max(row[3]).default(row[0]),
  ]),
) as unknown as {
  [K in keyof BumpSettings]: z.ZodDefault<z.ZodType<BumpSettings[K], BumpSettings[K]>>
}

export const BumpConfig = z.strictObject(fields).prefault({})
export type BumpConfig = z.infer<typeof BumpConfig>
