import { type Config, ConfigSchema, type TadeEvent } from '@tade/core'
import { NOTHING } from '@tade/web'
import { RunsAsked } from '../../src/wire/runs-asked.ts'
import type { TreesHeld } from '../../src/wire/web-trees.ts'

/** A config with one project whose only check is its test command. */
export function configOf(root: string, over: Record<string, unknown> = {}): Config {
  return ConfigSchema.parse({ projects: { app: { root, test_command: 'true' } }, ...over })
}

/** A window that holds nothing yet, for what reads a project's work. */
export const held = (home: string, over: Partial<TreesHeld> = {}): TreesHeld => ({
  home,
  config: () => ConfigSchema.parse({}),
  live: () => null,
  known: () => [],
  places: () => ({ work: null, tade: home, home: '/home/somebody' }),
  now: () => Date.parse('2026-12-03T10:00:00Z'),
  calls: async (): Promise<readonly TadeEvent[]> => [],
  judged: () => null,
  asked: new RunsAsked(() => 0),
  reviews: {
    reviews: async () => NOTHING.reviews('off'),
    review: async () => NOTHING.review('off'),
    patch: async () => NOTHING.patch('off'),
  },
  trouble: () => {},
  ...over,
})
