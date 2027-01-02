import { randomUUID } from 'node:crypto'
import {
  type Asked,
  answeredFrom,
  askedIn,
  askedOpen,
  DOCUMENT_EVENTS,
  documentOf,
  documentsIn,
  EXECUTIVE_SUMMARY_MOST,
  isPage,
  overrunQuestion,
  proposalsIn,
  REMINDER_READS,
  remindersIn,
  resolveAbout,
  type TadeEvent,
  type Waiting,
  waitingItems,
} from '@tade/core'
import { modelQuestion } from '@tade/core/model-suggestions'
import { surfaceQuestion } from '@tade/core/surface-questions'
import { documentAsked, theirLine, type Workbench } from '@tade/workbench'
import { setsAsked } from './host-sets.ts'

// The `ToolHost` methods behind `tade_ask`, `tade_answer`, `tade_ask_withdraw`
// and `tade_inbox` (`tools-inbox.ts`): a question written down, one answered
// and its asker told, one of its own taken back, and what is open. Their own
// file for `host-documents.ts`' reason.
//
// **Every question is a line**, and what is open is the fold over them
// (`askedIn`) — never a list kept here. Who answered is written on the
// answer, and the orchestrator's answer is always `by: orchestrator`: what the
// person decides arrives as their own press or their own words, never as a
// tool argument claiming to be theirs.
//
// **Taking a question back is not answering it** (`inbox/withdraw`). On ipax
// the orchestrator's own stale questions sat in the person's Inbox for days:
// nothing refused `tade_answer` on them, but answering its own question would
// have written an answer to an item the trace counts as the person's, and
// there was no other way to close one. A withdrawal needs a reason, writes
// `question_withdrawn` and no answer at all, and is refused for an agent's
// question it passed on — that one is still somebody's to answer.

type Handler = (params: Record<string, unknown>) => Promise<string>

/** The lines a question is folded from: asked, answered, and answered in its agent's lane. */
const LINES = [
  'question_asked',
  'question_answered',
  'question_withdrawn',
  'person_answered',
] as const

/**
 * The lines the fold an `about` is resolved against reads: questions,
 * documents, proposals and personas, and what settles each — the window's
 * own fold less the task rows, which no question is about.
 */
const ABOUT_LINES = [
  ...LINES,
  ...DOCUMENT_EVENTS,
  ...REMINDER_READS,
  'watch_found',
  'schedule_fired',
  'task_created',
  'leftovers_reported',
  'proposal_decided',
  'task_removed',
  'task_done',
  'run_started',
  'box_started',
  'state_change',
] as const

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
  return `- [${one.id}] ${who} asked ${one.to === 'person' ? 'the person' : 'you'}, ${age(one.at, now)} ago: ${one.question}${one.details ? ` Details: ${one.details}` : ''}${options}`
}

/** The options a tool call gave, trimmed, at most twenty. */
function optionsOf(p: Record<string, unknown>): string[] {
  return Array.isArray(p.options)
    ? p.options
        .map((one) => String(one).trim())
        .filter((one) => one !== '')
        .slice(0, 20)
    : []
}

/** The recommended option, where it points at one of `options`. */
function recommendedOf(
  p: Record<string, unknown>,
  options: readonly string[],
): { recommended?: number } {
  return typeof p.recommended === 'number' && p.recommended >= 0 && p.recommended < options.length
    ? { recommended: Math.floor(p.recommended) }
    : {}
}

/**
 * Required only for a decision about a document, not for other questions, and
 * never for an HTML page: its item opens the page, and shows no summary of it.
 */
function executiveSummary(
  p: Record<string, unknown>,
  item: Waiting | undefined,
): { executiveSummary?: string } {
  if (!summarised(item)) return {}
  const words = typeof p.summary === 'string' ? p.summary.trim() : ''
  if (!words || words.length > EXECUTIVE_SUMMARY_MOST) {
    throw new Error(
      `Include the document's executive summary in summary (up to ${EXECUTIVE_SUMMARY_MOST} characters): what it found, the options and what you recommend.`,
    )
  }
  return { executiveSummary: words }
}

/** Whether an item is about a document somebody reads a summary of: any but an HTML page. */
const summarised = (item: Waiting | undefined): boolean => {
  const on = item === undefined ? null : (documentOf(item) ?? item.aboutDocument ?? null)
  return on !== null && !isPage(on.path)
}

const SUMMARISE = ' Give them the executive summary as well as the question now.'

export function inboxMethods(
  tade: Pick<Workbench, 'events' | 'log' | 'steerAgent'> &
    Partial<Pick<Workbench, 'config' | 'schedules' | 'home'>>,
  now: () => number = Date.now,
): Record<string, Handler> {
  /** The document a question's words name, where it is there (`documentAsked`): its item opens it. */
  const named = async (task: string | null, words: string) => {
    const document =
      tade.home === undefined ? null : await documentAsked(tade.log, tade.home, task, words)
    return document === null ? {} : { document }
  }
  const questions = async (): Promise<Asked[]> => askedIn(await tade.events({ types: [...LINES] }))
  /** What waits that a question could be about, folded as the window folds it. */
  const waiting = async (): Promise<Waiting[]> => {
    const lines = await tade.events({ types: [...ABOUT_LINES] })
    return waitingItems({
      tasks: [],
      documents: documentsIn(lines),
      proposals: proposalsIn(lines),
      asked: askedIn(lines),
      reminders: remindersIn(lines),
      now: now(),
    })
  }
  /** The question a document was handed over with, put to the person once (`pass` with its key). */
  const passDocument = async (
    key: string,
    why: string,
    p: Record<string, unknown>,
  ): Promise<string> => {
    const target = resolveAbout(await waiting(), key)
    if (documentOf(target) === null) throw new Error(`${key} is not a document`)
    if (target.asked) {
      throw new Error(
        `${target.key} has a question on it already, ${target.asked}: pass that one by its id`,
      )
    }
    const own = target.says.trim()
    if (!own || target.group !== 'asks') {
      throw new Error(
        `${target.key} was handed over with no question of its agent’s to pass: ask yours with about`,
      )
    }
    const options = optionsOf(p)
    const id = randomUUID().slice(0, 8)
    await tade.log.append({
      type: 'question_asked',
      task: target.task,
      urgency: 'blocking',
      detail: {
        id,
        question: own,
        ...(options.length > 0 ? { options } : {}),
        ...recommendedOf(p, options),
        to: 'person',
        by: 'orchestrator',
        about: target.key,
        ...executiveSummary(p, target),
        ...(why ? { passing: why } : {}),
      },
    })
    return `Its agent’s question is the person’s now, as ${id}, on the document in their Inbox with your options${summarised(target) ? ' and summary' : ''}: one item. Their answer decides the document and comes back to you.${summarised(target) ? SUMMARISE : ' Tell them in a sentence now.'}`
  }
  return {
    'inbox/ask': async (p) => {
      const question = String(p.question ?? '').trim()
      const pass = typeof p.pass === 'string' ? p.pass.trim() : ''
      // A change on an option is the orchestrator's own proposal, never an agent's question's.
      if (pass && p.sets !== undefined && p.sets !== null)
        throw new Error(
          'sets goes on a question of your own: pass on the agent’s question without it, and ask yours',
        )
      if (pass) {
        // A document an agent handed over with its question: that question,
        // put to the person once, with the options and the reason given here.
        if (/^(?:doc|document):/.test(pass)) return passDocument(pass, question, p)
        const one = (await questions()).find((each) => each.id === pass)
        if (!one) throw new Error(`there is no question ${pass}: tade_inbox lists the open ones`)
        if (one.answered) throw new Error(`${pass} was answered already: ${one.answered.answer}`)
        if (one.withdrawn) throw new Error(`${pass} was withdrawn: ${one.withdrawn.why}`)
        if (one.to === 'person') throw new Error(`${pass} is the person’s already`)
        const document =
          one.about !== null || (one.by === 'agent' && one.task !== null)
            ? (await waiting()).find((item) => item.kind === 'document' && item.asked === pass)
            : undefined
        await tade.log.append({
          type: 'question_asked',
          task: one.task,
          urgency: 'blocking',
          detail: {
            id: one.id,
            to: 'person',
            by: 'orchestrator',
            ...(one.document ? {} : await named(one.task, `${one.question}\n${one.details ?? ''}`)),
            ...executiveSummary(p, document),
            ...(question ? { passing: question } : {}),
          },
        })
        return `The question is the person’s now, in their Inbox with your reason. Their answer comes back to you, and to the agent that asked.${summarised(document) ? SUMMARISE : ' Tell them in a sentence now.'}`
      }
      if (!question)
        throw new Error('say the question: a question with no words cannot be answered')
      const options = optionsOf(p)
      const recommended = recommendedOf(p, options).recommended ?? null
      // Each option's exact changes, resolved now so the card draws what a press applies.
      const sets = setsAsked(p.sets, options, tade)
      const details = typeof p.details === 'string' ? p.details.trim().slice(0, 4_000) : ''
      const about = typeof p.about === 'string' ? p.about.trim() : ''
      // Resolved against what waits, or refused with what it could have named:
      // a guess that matches nothing makes a second item of one decision.
      const target = about ? resolveAbout(await waiting(), about) : null
      if (target?.asked && modelQuestion(target.asked)) {
        throw new Error('That comparison is already in the person’s Inbox, for them to decide.')
      }
      if (target?.asked && target.key !== `asked:${target.asked}`) {
        throw new Error(
          `${target.key} has a question on it already, ${target.asked}: pass that one with pass, or answer it with tade_answer, rather than asking again`,
        )
      }
      const document = target?.kind === 'document' ? target : undefined
      const id = randomUUID().slice(0, 8)
      await tade.log.append({
        type: 'question_asked',
        // On the task it is about, so the item is drawn where that work is.
        task: target?.task ?? null,
        urgency: 'blocking',
        detail: {
          id,
          question,
          ...(details ? { details } : {}),
          ...(options.length > 0 ? { options } : {}),
          ...(recommended === null ? {} : { recommended }),
          ...(sets === null ? {} : { sets }),
          to: 'person',
          by: 'orchestrator',
          ...(target ? { about: target.key } : await named(null, `${question}\n${details}`)),
          ...executiveSummary(p, document),
        },
      })
      const applies =
        sets === null
          ? ''
          : ' Each option shows the settings it changes, and pressing it applies exactly those as theirs: do not change them again when they answer.'
      return `Asked, as ${id}${target ? `, about ${target.key}` : ''}: it waits in the person’s Inbox until they answer, and their answer comes back to you as a message.${applies}${summarised(document) ? SUMMARISE : ' Say the question to them in a sentence now.'}`
    },
    'inbox/answer': async (p) => {
      const id = String(p.id ?? '').trim()
      const answer = String(p.answer ?? '').trim()
      if (!answer) throw new Error('say the answer')
      const one = (await questions()).find((each) => each.id === id)
      if (!one) throw new Error(`there is no question ${id}: tade_inbox lists the open ones`)
      if (modelQuestion(id))
        throw new Error('Only the person can answer a model comparison in their Inbox.')
      // Whose an account is, or what a stranger may have: a link to the owner is theirs alone.
      if (surfaceQuestion(id))
        throw new Error(
          'Only the person can answer this in their Inbox: it links an account to them, or takes on what somebody not linked asked.',
        )
      if (one.answered) {
        throw new Error(`${id} was answered already, by ${one.answered.by}: ${one.answered.answer}`)
      }
      if (one.withdrawn) throw new Error(`${id} was withdrawn: ${one.withdrawn.why}`)
      const picked =
        typeof p.picked === 'number' && p.picked >= 0 && p.picked < one.options.length
          ? Math.floor(p.picked)
          : null
      // Their line, where this carries out what they said: checked, never taken on trust.
      const said =
        typeof p.said === 'string' && p.said.trim() ? await theirLine(tade, p.said, 'answer') : null
      // Its own question to the person, with no words of theirs: an answer here
      // would be its own decision written onto an item that was theirs.
      if (said === null && one.by === 'orchestrator' && one.to === 'person') {
        throw new Error(
          `${id} is your own question to the person: answer it only with their words in said, or take it back with tade_ask_withdraw and a reason if it no longer needs them`,
        )
      }
      await tade.log.append({
        type: 'question_answered',
        task: one.task,
        detail: {
          id,
          answer,
          ...(picked === null ? {} : { picked }),
          by: 'orchestrator',
          ...(said ? { said } : {}),
        },
      })
      if (one.by !== 'agent' || !one.task) return `Answered ${id}, and written down as yours.`
      try {
        await tade.steerAgent(one.task, `Your question "${one.question}" is answered: ${answer}`)
        return `Answered ${id}, written down as yours, and told to ${one.task}'s agent.`
      } catch (err) {
        return `Answered ${id} and written down as yours, but ${one.task}'s agent could not be told (${err instanceof Error ? err.message : String(err)}): tell it with tade_steer.`
      }
    },
    'inbox/withdraw': async (p) => {
      const id = String(p.id ?? '').trim()
      const reason = String(p.reason ?? '').trim()
      if (!reason) {
        throw new Error(
          'say why it no longer needs them, in a sentence: it is written down as the reason it left their Inbox',
        )
      }
      const one = (await questions()).find((each) => each.id === id)
      if (!one) throw new Error(`there is no question ${id}: tade_inbox lists the open ones`)
      if (modelQuestion(id))
        throw new Error('Only the person can answer a model comparison in their Inbox.')
      if (surfaceQuestion(id))
        throw new Error(
          'Only the person can answer this in their Inbox: it is their Tade Server asking them.',
        )
      if (overrunQuestion(id))
        throw new Error(
          'Tade asks this and takes it back itself: work running long is the person’s to keep going or stop.',
        )
      if (one.answered) {
        throw new Error(`${id} was answered already, by ${one.answered.by}: ${one.answered.answer}`)
      }
      if (one.withdrawn) throw new Error(`${id} was withdrawn already: ${one.withdrawn.why}`)
      if (one.by !== 'orchestrator') {
        throw new Error(
          one.to === 'person'
            ? `${id} is ${one.task ?? 'an'} agent's question you passed on to the person: it is theirs to answer, never yours to take back`
            : `${id} is ${one.task ?? 'an'} agent's question to you: answer it with tade_answer, or pass it on with tade_ask`,
        )
      }
      await tade.log.append({
        type: 'question_withdrawn',
        task: one.task,
        detail: { id, withdrawing: reason.slice(0, 600) },
      })
      return `Withdrew ${id}: it has left the person’s Inbox, with your reason in the journal. Nothing was answered for them; if it still needs them later, ask again.`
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
      const open = askedIn(lines).filter(askedOpen)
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
