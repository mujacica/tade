import { personaProposalsIn, personaRecord, readPersonas } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { decidePersona, proposePersona } from '@tade/workbench/persona-proposals'

// The `ToolHost` methods behind the persona tools (`tools-personas.ts`):
// reading the record, proposing one and deciding one. What each act may do,
// and why none of it waits on the person, is in `@tade/core`'s
// `persona-proposals.ts` and `@tade/workbench`'s `persona-proposals.ts`.

type Handler = (params: Record<string, unknown>) => Promise<string>

/** How far back the record goes: the month a persona's briefs are judged by. */
const RECORD_MS = 30 * 86_400_000

/** The lines the record and the proposals are folded from. */
const READS = [
  'task_created',
  'task_done',
  'queue_changed',
  'leftovers_reported',
  'persona_proposed',
  'persona_decided',
] as const

export function personaMethods(tade: Workbench): Record<string, Handler> {
  const place = () => ({ home: tade.home, log: tade.log })
  return {
    'persona/list': async () => {
      const events = await tade.events({ types: [...READS] })
      const record = personaRecord(events, Date.now() - RECORD_MS)
      const { personas, source } = await readPersonas(tade.home)
      const lines = ['Personas new tasks are told as, and how their tasks went in 30 days:']
      for (const [name, persona] of personas) {
        const count = record.get(name)
        lines.push(
          `- ${name} (${persona.title}, ${source.get(name) ?? 'built-in'}): ${
            count
              ? `${count.tasks} tasks, ${count.done} finished, ${count.retold} retold, ${count.leftovers} left something behind`
              : 'no tasks yet'
          }`,
        )
      }
      const none = record.get('')
      if (none) {
        lines.push(
          `- no persona: ${none.tasks} tasks, ${none.done} finished, ${none.retold} retold, ${none.leftovers} left something behind`,
        )
      }
      const waiting = personaProposalsIn(events).filter((one) => one.settled === null)
      lines.push(
        waiting.length === 0
          ? 'Nothing is proposed.'
          : `Proposed and waiting on your decision: ${waiting.map((one) => `${one.name} (${one.why})`).join('; ')}.`,
      )
      return lines.join('\n')
    },
    'persona/propose': async (p) =>
      proposePersona(place(), {
        name: String(p.name ?? ''),
        title: String(p.title ?? ''),
        prompt: String(p.prompt ?? ''),
        why: String(p.why ?? ''),
        by: 'orchestrator',
      }),
    'persona/decide': async (p) =>
      decidePersona(place(), {
        name: String(p.name ?? ''),
        decision: String(p.decision ?? ''),
        because: String(p.because ?? ''),
        by: 'orchestrator',
      }),
  }
}
