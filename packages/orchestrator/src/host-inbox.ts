import { randomUUID } from 'node:crypto'
import { type Asked, answeredFrom, askedIn, type TadeEvent } from '@tade/core'
import type { Workbench } from '@tade/workbench'

// The `ToolHost` methods behind `tade_ask`, `tade_answer` and `tade_inbox`
// (`tools-inbox.ts`): a question written down, one answered and its asker
// told, and what is open. Their own file for `host-documents.ts`' reason.
//
// **Every question is a line**, and what is open is the fold over them
// (`askedIn`) — never a list kept here. Who answered is written on the
// answer, and the orchestrator's answer is always `by: orchestrator`: what the
// person decides arrives as their own press or their own words, never as a
// tool argument claiming to be theirs.

type Handler = (params: Record<string, unknown>) => Promise<string>

/** The lines a question is folded from: asked, answered, and answered in its agent's lane. */
const LINES = ['question_asked', 'question_answered', 'person_answered'] as const

/** Ages in the fewest words: `4 min`, `2 h`, `3 d`. */
function age(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`
}

/** One question, said to the orchestrator in a line. */
function askedSays(one: Asked, now: number): string {
  const who = one.by === 'agent' && one.task ? `${one.task}'s agent` : 'you'
  const options =
    one.options.length > 0
      ? ` Options: ${one.options.map((option, at) => `${at}. ${option}${one.recommended === at ? ' (recommended)' : ''}`).join('; ')}.`
      : ''
  return `- [${one.id}] ${who} asked ${one.to === 'person' ? 'the person' : 'you'}, ${age(one.at, now)} ago: ${one.question}${options}`
}

/**
 * The task an `about` names: a proposal's, or a document's (`doc:<task>`,
 * `doc:<task>:<path>`, `document:<task>` — `aboutIn`'s shapes), or null.
 */
export function aboutTask(about: string): string | null {
  const named = /^(?:proposal|doc|document):([^:]+)/.exec(about.trim())
  return named?.[1] ?? null
}

export function inboxMethods(
  tade: Pick<Workbench, 'events' | 'log' | 'steerAgent'>,
  now: () => number = Date.now,
): Record<string, Handler> {
  const questions = async (): Promise<Asked[]> => askedIn(await tade.events({ types: [...LINES] }))
  return {
    'inbox/ask': async (p) => {
      const question = String(p.question ?? '').trim()
      const pass = typeof p.pass === 'string' ? p.pass.trim() : ''
      if (pass) {
        const one = (await questions()).find((each) => each.id === pass)
        if (!one) throw new Error(`there is no question ${pass}: tade_inbox lists the open ones`)
        if (one.answered) throw new Error(`${pass} was answered already: ${one.answered.answer}`)
        if (one.to === 'person') throw new Error(`${pass} is the person’s already`)
        await tade.log.append({
          type: 'question_asked',
          task: one.task,
          urgency: 'blocking',
          detail: {
            id: one.id,
            to: 'person',
            by: 'orchestrator',
            ...(question ? { passing: question } : {}),
          },
        })
        return `The question is the person’s now, in their Inbox with your reason. Tell them in a sentence; their answer comes back to you, and to the agent that asked.`
      }
      if (!question)
        throw new Error('say the question: a question with no words cannot be answered')
      const options = Array.isArray(p.options)
        ? p.options
            .map((one) => String(one).trim())
            .filter((one) => one !== '')
            .slice(0, 20)
        : []
      const recommended =
        typeof p.recommended === 'number' && p.recommended >= 0 && p.recommended < options.length
          ? Math.floor(p.recommended)
          : null
      const about = typeof p.about === 'string' ? p.about.trim() : ''
      const id = randomUUID().slice(0, 8)
      await tade.log.append({
        type: 'question_asked',
        // On the task it is about, so the item is drawn where that work is.
        task: aboutTask(about),
        urgency: 'blocking',
        detail: {
          id,
          question,
          ...(options.length > 0 ? { options } : {}),
          ...(recommended === null ? {} : { recommended }),
          to: 'person',
          by: 'orchestrator',
          ...(about ? { about } : {}),
        },
      })
      return `Asked, as ${id}: it waits in the person’s Inbox until they answer, and their answer comes back to you as a message. Say the question to them in a sentence now.`
    },
    'inbox/answer': async (p) => {
      const id = String(p.id ?? '').trim()
      const answer = String(p.answer ?? '').trim()
      if (!answer) throw new Error('say the answer')
      const one = (await questions()).find((each) => each.id === id)
      if (!one) throw new Error(`there is no question ${id}: tade_inbox lists the open ones`)
      if (one.answered) {
        throw new Error(`${id} was answered already, by ${one.answered.by}: ${one.answered.answer}`)
      }
      const picked =
        typeof p.picked === 'number' && p.picked >= 0 && p.picked < one.options.length
          ? Math.floor(p.picked)
          : null
      await tade.log.append({
        type: 'question_answered',
        task: one.task,
        detail: { id, answer, ...(picked === null ? {} : { picked }), by: 'orchestrator' },
      })
      if (one.by !== 'agent' || !one.task) return `Answered ${id}, and written down as yours.`
      try {
        await tade.steerAgent(one.task, `Your question "${one.question}" is answered: ${answer}`)
        return `Answered ${id}, written down as yours, and told to ${one.task}'s agent.`
      } catch (err) {
        return `Answered ${id} and written down as yours, but ${one.task}'s agent could not be told (${err instanceof Error ? err.message : String(err)}): tell it with tade_steer.`
      }
    },
    'inbox/list': async () => {
      const lines: TadeEvent[] = await tade.events({
        types: [
          ...LINES,
          'permission_granted',
          'permission_denied',
          'document_triaged',
          'proposal_decided',
        ],
      })
      const at = now()
      const open = askedIn(lines).filter((one) => one.answered === null)
      const yours = open.filter((one) => one.to === 'orchestrator')
      const theirs = open.filter((one) => one.to === 'person')
      const answered = answeredFrom(lines, at - 86_400_000).slice(0, 10)
      const said = [
        yours.length > 0
          ? `Put to you, to answer with tade_answer or pass on with tade_ask:\n${yours.map((one) => askedSays(one, at)).join('\n')}`
          : 'Nothing is put to you.',
        theirs.length > 0
          ? `Waiting on the person:\n${theirs.map((one) => askedSays(one, at)).join('\n')}`
          : 'No question waits on the person.',
      ]
      if (answered.length > 0) {
        said.push(
          `Answered in the last day:\n${answered
            .map(
              (one) =>
                `- ${one.task ?? 'Tade'}: ${one.answer || one.says} — by ${one.by}, ${age(one.at, at)} ago`,
            )
            .join('\n')}`,
        )
      }
      return said.join('\n\n')
    },
  }
}
