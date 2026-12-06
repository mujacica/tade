import type { InLane, InLanePicks } from '@tade/core'

// What Claude Code puts up in its lane for a person, read off its own tools'
// input as a hook hands it over, and the keys a person presses to answer it.
//
// The keys are what Claude Code 2.1.332 was seen to take in a lane
// (`live-lane.test.ts` holds them against the real binary):
//
// - Its yes/no (`Do you want to proceed? ❯ 1. Yes  2. No`): `1` allows, Escape
//   refuses — whichever number No has, Escape is its "cancel". A refusal ends
//   the turn ("Interrupted · What should Claude do instead?") and runs no hook.
// - A form (AskUserQuestion): a digit picks that option of the question in
//   front, and moves on; one question with one choice is sent by that press.
//   Where several may be picked, each digit ticks one, and → moves on. A form
//   of several questions, or with one that takes several, ends on a review
//   whose `1` is "Submit answers".
//
// What is never pressed from elsewhere is what would change how the agent asks
// from then on — "don't ask again", a plan's "auto-accept edits" — which is
// decided at its own screen, and free words, which are a message.

/** The most options a digit can pick. */
const DIGITS = 9

/** Why a plan is not answered by a press from elsewhere. */
export const PLAN_AT_ITS_SCREEN =
  'a plan is approved at its own screen, or answered with a message: its choices also decide how it asks permission from then on'

/** The yes/no's question and its two answers, as Claude Code draws them. */
const YES_NO = {
  ask: 'Do you want to proceed?',
  header: null,
  many: false,
  options: [
    { label: 'Yes', detail: null },
    { label: 'No', detail: null },
  ],
}

/**
 * How long Claude Code leaves its own yes/no up before it refuses it by itself:
 * about two minutes, seen against 2.1.332 (an unattended prompt ends as a "no"
 * and the turn goes on), which is all the time somebody away has to answer it.
 * A form waits for as long as it takes, as far as anybody has seen.
 */
export const YES_NO_WAITS_MS = 120_000

/** Claude Code's own yes/no about `tool` (null where it did not say), as one `id`, up since `since`. */
export function permissionInLane(
  id: string,
  says: string,
  tool: string | null,
  since: number | null = null,
): InLane {
  return {
    id,
    kind: 'permission',
    says,
    tool,
    questions: [YES_NO],
    pressable: true,
    why: null,
    since,
    waits: YES_NO_WAITS_MS,
  }
}

/**
 * The form a tool call puts up, as `id` (its call): every question with its
 * options, or null for a tool that puts none up. `says` is its one line.
 */
export function formInLane(id: string, tool: unknown, input: unknown, says: string): InLane | null {
  if (tool === 'ExitPlanMode') {
    return {
      id,
      kind: 'plan',
      says,
      tool: null,
      questions: [],
      pressable: false,
      why: PLAN_AT_ITS_SCREEN,
    }
  }
  if (tool !== 'AskUserQuestion') return null
  const asked = (input as { questions?: unknown } | null | undefined)?.questions
  const questions = (Array.isArray(asked) ? asked : []).map((one) => {
    const q = (one ?? {}) as Record<string, unknown>
    const options = (Array.isArray(q.options) ? q.options : []).map((option) => {
      const o = (option ?? {}) as Record<string, unknown>
      return { label: textOf(o.label), detail: textOf(o.description) || null }
    })
    return {
      ask: textOf(q.question),
      header: textOf(q.header) || null,
      many: q.multiSelect === true,
      options,
    }
  })
  const why = whyNotPressed(questions)
  return {
    id,
    kind: 'question',
    says,
    tool: null,
    questions,
    pressable: why === null,
    why,
  }
}

/** Why a form's options cannot all be pressed, or null where they can. */
function whyNotPressed(questions: InLane['questions']): string | null {
  if (questions.length === 0)
    return 'it asks nothing Tade could read, so it is answered at its own screen'
  for (const question of questions) {
    if (question.options.length === 0)
      return `"${question.ask}" is answered in words, with a message`
    if (question.options.length > DIGITS) {
      return `"${question.ask}" has more options than a key can pick, so it is answered at its own screen`
    }
    if (question.options.some((one) => one.label === '')) {
      return `an option of "${question.ask}" has no name to press it by`
    }
  }
  return null
}

/**
 * The keys a person presses to answer what is up with `picks`, one press to a
 * string, to be written in order with a moment between them so each is drawn.
 * `picks` has been checked against it (`picksProblem`).
 */
export function pressesFor(up: InLane, picks: InLanePicks): string[] {
  if (up.kind === 'permission') return picks[0]?.[0] === 0 ? ['1'] : [ESCAPE]
  const keys: string[] = []
  for (const [at, question] of up.questions.entries()) {
    const picked = picks[at] ?? []
    for (const one of picked) keys.push(String(one + 1))
    // Ticking stays on the question; → is what moves on from it.
    if (question.many) keys.push(RIGHT)
  }
  // One question with one choice is sent by its press; anything else ends on
  // the review, where `1` submits.
  const reviewed = up.questions.length > 1 || up.questions.some((one) => one.many)
  if (reviewed) keys.push('1')
  return keys
}

/** Whether an answer to a yes/no refuses it: Escape, which ends the turn and runs no hook. */
export function refuses(up: InLane, picks: InLanePicks): boolean {
  return up.kind === 'permission' && picks[0]?.[0] !== 0
}

const ESCAPE = '\x1b'
const RIGHT = '\x1b[C'

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}
