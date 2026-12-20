import type { Setting } from './settings.ts'

/** An advisory read beside a model setting. No credential, and no act until a person presses it. */
export interface ModelSuggestions {
  current: string
  note: string
  choices: readonly { value: string; figures: string; reason: string }[]
}

export type SuggestedSetting = Setting & { suggestions?: ModelSuggestions }

/** This built-in watch tells the person in the Inbox instead of starting work. */
export const BETTER_MODEL = 'models.better-model'
export const MODEL_WATCH_TELLS = 'puts comparisons in your Inbox'

/** An Inbox option built by the model watch, never answered on the person's behalf. */
export function modelQuestion(id: string): boolean {
  return /^model-advisor:(?:small|medium|large|orchestrator|fallback):[0-9a-f]{24}$/.test(id)
}
