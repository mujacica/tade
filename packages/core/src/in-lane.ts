import { z } from 'zod'

// What an agent has put up in its own lane for a person, and an answer to it.
//
// A harness's own yes/no ("Claude needs your permission"), or a question put
// up as a form, holds the agent's turn open until somebody answers it at that
// terminal. Its harness reads what is up off its own structured channel — a
// hook, never the screen — and says it in this shape, so the window, a status
// reason and a phone all read one thing. Answering it is the harness's too:
// the keys a person would press, written into the lane (`answerInLane`).
//
// Pure and dependency-free past zod, because the port, the workbench, status
// and the away projection all carry it.

export const IN_LANE_KINDS = ['permission', 'question', 'plan'] as const
export type InLaneKind = (typeof IN_LANE_KINDS)[number]

export const InLaneOption = z.object({
  label: z.string(),
  /** What the form says under the label, where it says anything. */
  detail: z.string().nullable().default(null),
})
export type InLaneOption = z.infer<typeof InLaneOption>

export const InLaneQuestion = z.object({
  /** The question, in the agent's own words, or the harness's for a yes/no. */
  ask: z.string(),
  /** The form's short heading for it, where it has one. */
  header: z.string().nullable().default(null),
  /** More than one option may be picked. */
  many: z.boolean().default(false),
  options: z.array(InLaneOption),
})
export type InLaneQuestion = z.infer<typeof InLaneQuestion>

export const InLane = z.object({
  /**
   * Which one is up: a form's call, or a yes/no's own id. A new prompt is a new
   * id, so an answer meant for the last one never answers this one.
   */
  id: z.string().min(1),
  kind: z.enum(IN_LANE_KINDS),
  /**
   * In one line: the question, or what wants permission — for a yes/no the
   * call as the harness summarises it, which may hold a command and a path,
   * so it leaves this machine only as a command does.
   */
  says: z.string(),
  /** The tool a yes/no is about, where the harness said. */
  tool: z.string().nullable().default(null),
  questions: z.array(InLaneQuestion).default([]),
  /**
   * Whether it can be answered from elsewhere by picking its options, as its
   * harness writes the keys for them. Where it cannot, `why` says so in the
   * harness's words, and it is answered at its own screen or by a message.
   */
  pressable: z.boolean(),
  why: z.string().nullable().default(null),
  /** When it went up, as its harness saw it (ms since the epoch), or null where it did not say. */
  since: z.number().nullable().optional(),
  /**
   * How long its harness leaves it up before it gives up by itself — refusing a
   * yes/no nobody answered — in ms, as the harness declares it; null where it
   * waits for as long as it takes, or did not say. A page counts down from it.
   */
  waits: z.number().int().positive().nullable().optional(),
})
export type InLane = z.infer<typeof InLane>

/** An answer: for each question, the options picked, by their place in its list. */
export type InLanePicks = readonly (readonly number[])[]

/** The most questions, and options in one, that an answer is read for. */
export const PICKS_MOST = { questions: 8, options: 9 } as const

/**
 * What is wrong with an answer to what is up, in a sentence, or null for
 * nothing: one list of picks per question, each an option it has, none twice,
 * exactly one where only one may be picked and at least one where several may.
 */
export function picksProblem(up: InLane, picks: InLanePicks): string | null {
  if (!up.pressable) return up.why ?? 'it is answered at its own screen'
  if (picks.length !== up.questions.length) {
    return `it asks ${up.questions.length} question${up.questions.length === 1 ? '' : 's'}, and ${picks.length} were answered`
  }
  for (const [at, question] of up.questions.entries()) {
    const picked = picks[at] ?? []
    if (picked.length === 0) return `nothing was picked for "${question.ask}"`
    if (!question.many && picked.length > 1) return `only one may be picked for "${question.ask}"`
    if (new Set(picked).size !== picked.length) return 'an option was picked twice'
    for (const one of picked) {
      if (!Number.isInteger(one) || one < 0 || one >= question.options.length) {
        return `"${question.ask}" has no option ${one + 1}`
      }
    }
  }
  return null
}

/** The options picked, in words, one question to a line: what the record says was answered. */
export function picksSaid(up: InLane, picks: InLanePicks): string {
  return up.questions
    .map((question, at) =>
      (picks[at] ?? [])
        .map((one) => question.options[one]?.label ?? `option ${one + 1}`)
        .join(', '),
    )
    .join('; ')
}

/**
 * The reason a task waiting on it is given, as `deriveState` writes it: a
 * question is asked of you, a yes/no wants permission.
 */
export function inLaneReason(up: Pick<InLane, 'kind' | 'says'>): string {
  return up.kind === 'permission' ? `wants permission: ${up.says}` : `asks you: ${up.says}`
}
