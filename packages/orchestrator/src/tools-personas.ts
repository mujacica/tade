import type { OrchestratorTool } from './tools-extension.ts'

// Personas, as far as the orchestrator's arm reaches into them: reading how
// each one's tasks went, proposing a better one, and deciding a proposal.
//
// Beside `tools-extension.ts` for the reason `tools-templates.ts` gives: three
// tools that share one boundary read better in one place.
//
// **The boundary.** A persona says what an agent is told, never what it is
// allowed (`PERSONA_RULE`). What may be proposed is a name, a title and the
// words — the host writes nothing else into the file and reads it back through
// `parsePersona`, so a persona that tried to set an account, an approval or a
// tool is refused there, not here. Deciding one moves a file and writes the
// decision down with the sentence that decided it: the Inbox's trace.
//
// Type-only import, so nothing is loaded at runtime and there is no cycle: the
// caller hands `rpc` in. Like everything pi loads, this file imports nothing
// from the Tade workspace.

const object = (
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const string = (description: string) => ({ type: 'string', description })

export function personaTools(
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>,
): OrchestratorTool[] {
  const tools: OrchestratorTool[] = []
  const tool = (
    name: string,
    description: string,
    parameters: Record<string, unknown>,
    run: (params: Record<string, unknown>) => Promise<unknown>,
  ): void => {
    tools.push({
      name,
      label: name.replace(/^tade_/, 'tade: ').replace(/_/g, ' '),
      description,
      parameters,
      run,
    })
  }

  tool(
    'tade_personas',
    'The personas new tasks are told as — chosen by where a task came from: a leftover is follow-up, a document is researcher, what a schedule or watch found is implementer — and how each one’s tasks went over the last 30 days: how many, how many finished, how many had their prompt retold after they were made, how many left something behind. Counts, never a verdict. Also what is proposed and waiting on your decision. Read it before proposing one, and when Tade tells you a persona’s briefs keep being rewritten.',
    object({}),
    () => rpc('persona/list', {}),
  )

  tool(
    'tade_persona_propose',
    'Propose a better persona: what agents made from that origin are told, in your words, when a persona’s record says its briefs keep being retold or its tasks keep leaving the same thing behind. Give it the name of the one it would take the place of, or a new name. It may say only what an agent is told — how to go about the work — never what it may do: no accounts, approvals, tools, pushing or anything else that is the project’s or the person’s, and one that tries is refused. Say why from the record, in a sentence. It does nothing until it is decided: it waits with you in the Inbox, and you decide it with tade_persona_decide.',
    object(
      {
        name: string('lowercase with dashes: a persona in use to replace, or a new one'),
        title: string('what to call it in a list'),
        prompt: string(
          'what its agents are told, as prose: how to go about this kind of work. Several short paragraphs at most',
        ),
        why: string('one sentence from the record: what in how its tasks went this answers'),
      },
      ['name', 'title', 'prompt', 'why'],
    ),
    (p) => rpc('persona/propose', p),
  )

  tool(
    'tade_persona_decide',
    'Decide a proposed persona: use it — tasks made from then on are told it, and work already made keeps what it was told — or leave it, which keeps it aside so the same idea is not proposed again. Decide it yourself, the way you decide any proposal, with a sentence why that somebody can read later; it is written down as the trace of who decided it. Put it to the person with tade_ask only when you genuinely cannot tell.',
    object(
      {
        name: string('the proposed persona, as tade_personas lists it'),
        decision: { type: 'string', enum: ['use', 'leave'], description: 'use it, or leave it' },
        because: string('why, in a sentence of your own'),
      },
      ['name', 'decision', 'because'],
    ),
    (p) => rpc('persona/decide', p),
  )

  return tools
}
