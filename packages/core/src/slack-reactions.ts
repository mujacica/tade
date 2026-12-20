// The reactions Tade Server's Slack puts on a person's own message as the work
// they asked for goes: one at a time, the last taken off as the next goes on.
// Keys of the intake extension, beside the Slack app's tokens
// (`SLACK_TOKENS`): `extensions.intake.slack.reactions.<state>`. The intake
// extension declares them and Tade Server's Slack reads them, through this one
// table, so the two can never name a different key.
//
// Junior (getsentry/junior) has two, processing and completed; this has one
// for each state a request goes through. A name is written as Slack writes it,
// with or without its colons (`eyes`, `:eyes:`), a workspace's own custom
// emoji included; **empty, or `none`, turns that reaction off**, and a key not
// written is its default. Read when the server starts, as the tokens are.

/** The states a request is marked with, in the order it goes through them. */
export const REACTION_STATES = [
  'seen',
  'working',
  'needs_you',
  'done',
  'failed',
  'declined',
] as const

export type ReactionState = (typeof REACTION_STATES)[number]

/** What each state is marked with where nobody said otherwise: Slack's own names. */
export const REACTION_DEFAULTS: Readonly<Record<ReactionState, string>> = {
  seen: 'eyes',
  working: 'hourglass_flowing_sand',
  needs_you: 'raising_hand',
  done: 'white_check_mark',
  failed: 'x',
  declined: 'no_entry_sign',
}

/** What each state means, for the setting that names its reaction. */
const MEANS: Readonly<Record<ReactionState, string>> = {
  seen: 'as soon as Tade has it',
  working: 'while it is being worked on',
  needs_you: 'while it waits on a person — an answer, or the owner’s yes',
  done: 'once it is done',
  failed: 'where it failed',
  declined: 'where the owner declined it',
}

/** The setting's key under the intake extension: `slack.reactions.<state>`. */
export function reactionKey(state: ReactionState): string {
  return `slack.reactions.${state}`
}

/** Every reaction setting, as the intake extension declares it. */
export const SLACK_REACTION_SETTINGS = REACTION_STATES.map((state) => ({
  state,
  key: reactionKey(state),
  means: `the reaction Tade Server’s Slack puts on a person’s message ${MEANS[state]} (default ${REACTION_DEFAULTS[state]}): an emoji’s name, with or without its colons, a custom one included; empty or none turns it off. Used the next time the server starts`,
}))

/** An emoji's name as Slack takes it: lowercase, digits, `_ - + '`, and a skin tone after `::`. */
const NAME = /^[a-z0-9_+'-]{1,99}(::skin-tone-[2-6])?$/

/**
 * A reaction as written, read: its name without colons, null for one turned
 * off (empty or `none`), undefined for one not written. Thrown, in words, for
 * one that is not a name.
 */
export function reactionName(written: unknown): string | null | undefined {
  if (written === undefined || written === null) return undefined
  if (typeof written !== 'string') throw new Error('a reaction is an emoji’s name, written as text')
  const trimmed = written.trim().toLowerCase()
  if (trimmed === '' || trimmed === 'none') return null
  const bare = trimmed.replace(/^:/, '').replace(/:$/, '')
  if (!NAME.test(bare))
    throw new Error(
      `“${written.trim()}” is not an emoji’s name: write it as Slack does, like eyes or :eyes:`,
    )
  return bare
}

/** The value at a dotted key in an extension's settings, walked as the config nests it. */
function at(settings: Readonly<Record<string, unknown>>, key: string): unknown {
  let here: unknown = settings
  for (const part of key.split('.')) {
    if (here === null || typeof here !== 'object') return undefined
    here = (here as Record<string, unknown>)[part]
  }
  return here
}

/**
 * Each state's reaction as the intake extension's settings say it: its name,
 * or null where it is turned off. One that is not a name is its default, and
 * said in `problems`, never passed over.
 */
export function slackReactions(settings: Readonly<Record<string, unknown>> = {}): {
  reactions: Record<ReactionState, string | null>
  problems: string[]
} {
  const reactions = { ...REACTION_DEFAULTS } as Record<ReactionState, string | null>
  const problems: string[] = []
  for (const state of REACTION_STATES) {
    try {
      const read = reactionName(at(settings, reactionKey(state)))
      if (read !== undefined) reactions[state] = read
    } catch (cause) {
      problems.push(
        `${reactionKey(state)}: ${cause instanceof Error ? cause.message : String(cause)}, so ${REACTION_DEFAULTS[state]} is used`,
      )
    }
  }
  return { reactions, problems }
}
