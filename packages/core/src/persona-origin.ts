import type { TaskKind } from './model.ts'
import type { Persona } from './personas.ts'

// A persona for every task, chosen by where the task came from — by rule,
// never by a model, and written into the task file once (`TaskFile.persona`).
//
// Until 16 Dec 2026 a persona reached a task only through a published
// template, and none had ever been published, so all 12,716 tasks of the
// month before ran as "no persona" and the scorecards that can group by one
// (`tade stats --by persona`) had nothing to group. Most of that work already
// arrived in a known shape — 10,427 tasks were another agent's leftovers, 237
// ended in a document, 487 came from a schedule — and the shape is what says
// how the work is best done.
//
// What a persona chosen here does, and what it does not:
//
// - **It tells.** Its body goes into what the agent is told, beside
//   everything else (`composeAgentPrompt`), and its name goes on the task so
//   the window and the away view can show it and the scorecards can count it.
// - **It never overrides what was written.** A task that already names one —
//   a template's step — keeps it, and the orchestrator's own prompt, done rule
//   and document are never replaced.
// - **It sets no start default.** A persona's `done` and `produces` change how
//   a task finishes, and a rule choosing them for twelve thousand tasks a
//   month would be that change arriving without anybody deciding it. Only a
//   template, which a person published, may bring those.
// - **It never says what an agent is allowed** (`PERSONA_RULE`): nothing here
//   reads `approvals`, `extensions`, an account or a workspace, and the
//   persona's own file was already held to that when it was read.
//
// Pure: where a task came from in, a name and the reason out.

/** What a task's origin says about it, as the task file has it. */
export interface PersonaOrigin {
  /** Who made it (`TaskFile.by`, read by `taskOrigin`). */
  by?: string | undefined
  kind?: TaskKind | undefined
  /** A document it ends in. */
  produces?: string | undefined
}

/** The persona the rule picks, and the sentence that says why. */
export interface PersonaChoice {
  name: string
  why: string
}

/**
 * Which persona a task's origin calls for, or null where the origin says
 * nothing a persona could add — the orchestrator's own one-off change, whose
 * prompt is the whole of what its agent needs.
 */
export function personaByOrigin(origin: PersonaOrigin): PersonaChoice | null {
  const by = origin.by ?? ''
  if (origin.kind === 'research' || origin.kind === 'investigate' || origin.produces) {
    return { name: 'researcher', why: 'it ends in a document rather than a change' }
  }
  if (by.startsWith('agent:')) {
    return { name: 'follow-up', why: 'another agent reported it and did not fix it' }
  }
  if (by.startsWith('schedule:') || by.startsWith('extension:') || by.startsWith('intake:')) {
    return { name: 'implementer', why: 'a schedule, a watch or an outside request found it' }
  }
  return null
}

/** What the task file keeps of a persona: its words as they were, and why it was chosen. */
export function personaSnapshot(
  persona: Persona,
  why: string,
): { name: string; title: string; prompt: string; why: string } {
  return { name: persona.name, title: persona.title, prompt: persona.prompt, why }
}
