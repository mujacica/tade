import {
  cutOffBy,
  documentSize,
  documentsIn,
  keptOf,
  keptSaid,
  producedClause,
  refusalOf,
  STOPPED_REASON,
  scratchSaid,
  type TadeEvent,
  THEIR_WORDS,
  unsentSaid,
} from '@tade/core'
import { withoutCredentials } from '@tade/web'
import { listedThere, type Machine, type Machines } from './machines.ts'
import type { TaskSnapshot } from './model.ts'
import type { Subject } from './notices.ts'

// What Tade tells the orchestrator without being asked.
//
// Two kinds, because they cost different things. News — an agent finished,
// one failed, the queue started one — is worth knowing and not worth a turn of
// its own: it waits, and goes with the next thing you say, so what answers you
// already knows it. Something that needs deciding cannot wait for you to speak,
// so it is told on its own, after whatever turn the orchestrator is on.
//
// Pure: what happened, in; what to send, out.

export interface News {
  at: number
  text: string
  /**
   * Set when this is an agent that is no longer there. Kept apart from the
   * words so a batch of them — the cleanup button closing six at once — is
   * said as one line with a count, rather than six lines to read.
   */
  ended?: Ended
  /** What it is about: it is not said once all of it is settled (`standingOf`). */
  about?: readonly Subject[]
}

/** An agent that is no longer there, and why, in the words the orchestrator is told. */
export interface Ended {
  task: string
  /** Stopped, removed with its task, exited on its own, or its lane went. */
  why: string
  /**
   * How much this event knows, for the several the journal writes about one
   * ending: the lane closing behind a stop says less than the stop did, and
   * the removal that follows both says more. The most knowing one is said.
   */
  knows: number
}

/** Enough for a morning away; older news falls off the front. */
export const NEWS_MAX = 40

/** Kept once: the same thing said twice in a row is one thing. */
export function addNews(
  news: readonly News[],
  text: string,
  at: number,
  about?: readonly Subject[],
): News[] {
  if (news.at(-1)?.text === text) return [...news]
  return [...news, { at, text, ...(about ? { about } : {}) }].slice(-NEWS_MAX)
}

/**
 * An agent ending, from the journal: who ended and why, or null when the event
 * is about something else. Read from the log rather than written at each place
 * that ends one, because there are five of those — the window's stop and its
 * cleanup, `tade_run_stop`, `tade_run_cleanup`, removing a task — and an agent
 * that quit on its own is a sixth nobody calls at all.
 */
export function agentEnded(event: TadeEvent): Ended | null {
  if (!event.task) return null
  const task = event.task
  // Closed by rule once it finished, which says more than the stop and the
  // lane going just before it, and the work is all still there.
  if (event.type === 'agent_closed') {
    if (event.detail.idle_ms !== undefined)
      return {
        task,
        why: 'it had done nothing for a while, and closed by itself; it is not marked done, and can be opened again',
        knows: 2,
      }
    return { task, why: 'it finished, and closed by itself; it can be opened again', knows: 2 }
  }
  // Removal ends the agent and takes the work with it, which is the most any
  // of these events knows: it lands after the stop that precedes it.
  if (event.type === 'task_removed') {
    const kept = keptOf(event.detail)
    const why = kept
      ? `the task was removed; ${keptSaid(kept)}`
      : 'the task was removed, worktree and all'
    return { task, why, knows: 2 }
  }
  if (event.type === 'run_exited') {
    if (event.detail.stopped === true) return { task, why: 'stopped', knows: 1 }
    const code = event.detail.code
    if (typeof code === 'number') {
      return {
        task,
        why: code === 0 ? 'it exited on its own' : `it exited on its own, code ${code}`,
        knows: 1,
      }
    }
    // No code and nobody stopped it: the lane went out from under it.
    return { task, why: 'its lane went', knows: 1 }
  }
  // An agent's own lane closed, which is how one nobody was supervising ends:
  // the run said nothing, because there was no run to say it.
  if (event.type === 'lane_closed' && event.lane === `${task}/agent`) {
    return { task, why: 'its lane was closed', knows: 0 }
  }
  return null
}

/**
 * Whether a task's agent is up now, by its lane as the driver hands it back, or by its box on a
 * server (`runs`): an ended line read after the agent came back must not say it is gone. A close
 * was told as "finished, closed by itself" for an agent the orchestrator had reopened at once.
 */
export function stillUp(
  client: {
    lane(id: never): { alive: boolean } | null | undefined
    runs(): readonly { task: string }[]
  },
  task: string,
): boolean {
  if (client.lane(`${task}/agent` as never)?.alive === true) return true
  return client.runs().some((run) => run.task === task)
}

/**
 * What one of them reads as on its own, and in the transcript. Never "the task
 * ended", which is what `task_done` means and this is not: the work may be
 * half done, and all that is known is that nothing is working on it.
 */
export function endedText(ended: Ended): string {
  return `${ended.task}: its agent is gone (${ended.why})`
}

/**
 * An agent ending, as news. One line per task, the reason that knows most
 * winning: stopping an agent and removing its task writes three events between
 * them, and one agent went.
 */
export function addEnded(news: readonly News[], ended: Ended, at: number): News[] {
  const already = news.find((one) => one.ended?.task === ended.task)?.ended
  if (already && already.knows > ended.knows) return [...news]
  const kept = news.filter((one) => one.ended?.task !== ended.task)
  return [...kept, { at, text: endedText(ended), ended }].slice(-NEWS_MAX)
}

/**
 * An agent is working on it again, so it is not gone. Dropped rather than
 * followed by a correction: an agent stopped and started again — a harness
 * changed under it, a lane relaunched — never ended as far as anyone asking
 * where we are is concerned.
 */
export function unended(news: readonly News[], task: string): News[] {
  return news.filter((one) => one.ended?.task !== task)
}

/**
 * Agents that are gone, as one line: which, how many, and why each. It says to
 * go and ask, because this is a notification and not a second list to steer
 * from — what is running is `tade_status`'s to answer, as it always was.
 */
export function endedNews(ended: readonly Ended[]): string {
  const ask = 'tade_status says what is running.'
  if (ended.length === 1 && ended[0]) return `${endedText(ended[0])}. ${ask}`
  const each = ended.map((one) => `${one.task} (${one.why})`).join(', ')
  return `${ended.length} agents are gone: ${each}. ${ask}`
}

/**
 * What changed about tasks between two looks at them, as news. Only what moved
 * while this window watched: a task already finished when it opened is not
 * something that just happened.
 */
export function taskNews(
  before: readonly TaskSnapshot[],
  after: readonly TaskSnapshot[],
): string[] {
  const was = new Map(before.map((task) => [task.task, task.state]))
  const out: string[] = []
  for (const task of after) {
    const previous = was.get(task.task)
    if (previous === undefined || previous === task.state) continue
    const why = task.reason ? `: ${task.reason}` : ''
    if (task.state === 'merged') out.push(`${task.task} was merged${why}`)
    else if (task.state === 'review') out.push(`${task.task} has work to review${why}`)
    // A finished task whose agent has gone reads `failed` where it committed
    // nothing, which is what finishing a document looks like: not news. Nor is
    // one somebody stopped before it did anything, whose stop is told already.
    else if (task.state === 'failed' && !task.finished && task.reason !== STOPPED_REASON)
      out.push(`${task.task} failed${why}`)
  }
  return out
}

/**
 * What a journal event is worth telling, when it is: a task finishing, who
 * said so, and the document it produced — or an agent the machine cut off
 * being put back to work.
 *
 * A task that was made to plan, audit or research says what it writes, and
 * that path goes on the line that says it finished — so a research task
 * reaching the orchestrator is a document it can go and read rather than one
 * line about one, which is the step somebody used to have to ask for every
 * time. Nothing has been done about it at this moment by construction: Tade
 * tells, and starts nothing off a document by itself.
 *
 * A sleeping laptop is the same shape: Tade is what noticed and what put the
 * agents back to work, and the orchestrator hears it happened rather than
 * being the thing that does it — which would be a model deciding, one message
 * in each agent's conversation, behind the one conversation the sleep also
 * cut off. It is told here because this is the channel it is already told
 * through, and because an agent that went quiet over lunch and is working
 * again is exactly the kind of thing it would otherwise steer into.
 */
export function eventNews(
  event: TadeEvent,
  /**
   * Every key Tade knows of here (`knownHere`), asked only for a line that
   * says a command: a key that is not shaped like one is still taken out.
   */
  known: () => readonly string[] = () => [],
): string | null {
  // Work moved off a plan running low, or back (`workers.swap`): news, since
  // the person asked not to be the one doing it, and the next thing they ask
  // about an agent may well be why it is on another account. A sign-in's line
  // has no task; a start that merely went where the swap said is not news.
  if (event.type === 'account_swapped') {
    const says = typeof event.detail.says === 'string' ? event.detail.says.trim() : ''
    return event.detail.started === true || !says ? null : says
  }
  if (!event.task) return null
  if (event.type === 'task_bumped' || event.type === 'task_bump_held') {
    const { from, to, model, reason, undo } = event.detail
    const why = typeof reason === 'string' ? reason : 'no reason was recorded'
    return event.type === 'task_bump_held'
      ? `${event.task} stayed ${from}: ${why}.`
      : `${event.task} ${undo ? 'undid its size bump' : 'went up one size'} (${from} → ${to}, ${model}): ${why}.`
  }
  if (event.type === 'agent_continued') {
    return `${event.task} was cut off mid-turn while ${cutOffBy(event.detail)}, and has been told to carry on where it stopped. Nobody needs to start it again.`
  }
  // Mended already, so news: what its calls said meanwhile — "Tade isn't
  // open" — is what it may still be acting on, and its report may need asking for.
  if (event.type === 'agent_unheard' && typeof event.detail.mended === 'string') {
    return `${event.task}'s agent could not reach Tade — ${unheardWhy(event)} — so every Tade call it made, tade_done and checks_run included, was refused as "Tade isn't open". It was ${event.detail.mended}, and can reach Tade now; anything it said it could not report, it can be asked for again.`
  }
  // Words for its agent that were not said to it. Not the words: they may be a
  // comment's or another agent's, and the person has them in the window.
  const unsent = unsentSaid(event)
  if (unsent) return unsent
  // Something of a removed task is left on this disk: where, and why.
  const scratch = scratchSaid(event)
  if (scratch) return scratch
  // A person decided about a document at the machine, so the orchestrator
  // stops being told it is unread — and hears what they decided, in their
  // words, because the next thing they say may well assume it.
  // Decided by answering a question about it: the answer's own message said so.
  if (
    event.type === 'document_triaged' &&
    event.detail.via !== 'inbox' &&
    event.detail.via !== 'answer'
  ) {
    const decided = typeof event.detail.decided === 'string' ? event.detail.decided.trim() : ''
    const by = event.detail.by === 'person' ? 'The person' : 'Somebody'
    return `${by} read the document ${event.task} produced and decided: ${decided || 'nothing said'}. It is no longer waiting on anybody.`
  }
  // The person answered an agent in its own lane, which the orchestrator never
  // sees: what it asked them, or was about to, is answered.
  const answered = answeredSaid(event, known)
  if (answered) return answered
  // Work that stopped moving (`stalls.ts`), found by this window's own look:
  // news, not now — it has been waiting hours, and goes with the next thing
  // said. Written once per occurrence, so the line is what tells it once.
  if (event.type === 'stall_found') {
    const says = typeof event.detail.says === 'string' ? event.detail.says.trim() : ''
    return event.detail.gone === true || !says ? null : says
  }
  const prompted = promptAnswered(event, known)
  if (prompted) return prompted
  if (event.type !== 'task_done') return null
  const summary = typeof event.detail.summary === 'string' ? event.detail.summary.trim() : ''
  const who =
    event.detail.by === 'agent'
      ? 'its agent said so'
      : event.detail.by === 'rule'
        ? `its rule, ${String(event.detail.rule ?? '')}, was met`
        : event.detail.by === 'orchestrator'
          ? 'you marked it'
          : 'the person marked it'
  const head = `${event.task} finished (${who})${summary ? `: ${summary}` : ''}`
  const path = typeof event.detail.produces === 'string' ? event.detail.produces.trim() : ''
  if (!path) return head
  const clause = producedClause({
    path,
    missing: event.detail.missing === true,
    bytes: typeof event.detail.bytes === 'number' ? event.detail.bytes : null,
  })
  // A summary is somebody's own sentence and may or may not end in a stop:
  // two full stops in the middle of one line read as a bug.
  return `${head}${/[.!?]$/.test(head) ? '' : '.'} It ${clause}`
}

/** How much of what the person typed in a lane the orchestrator is told: the rest is in the lane. */
export const ANSWER_SAID_MAX = 1_200

/**
 * The person answering an agent in its own lane (`person_answered`), as news:
 * whose, their words — keys taken out, as a yes/no's are, since a key typed to
 * an agent is still a key — and what to do with it, which is to stop treating
 * the question as open. Where its agent said so rather than its harness, it is
 * said as the agent's word, because it is.
 */
export function answeredSaid(
  event: TadeEvent,
  known: () => readonly string[] = () => [],
): string | null {
  if (event.type !== 'person_answered' || !event.task) return null
  const typed = typeof event.detail.words === 'string' ? event.detail.words.trim() : ''
  if (!typed) return null
  const clean = withoutCredentials(typed, known())
  const words =
    clean.length > ANSWER_SAID_MAX
      ? `${clean.slice(0, ANSWER_SAID_MAX)}… (and more, in its lane)`
      : clean
  const asked = typeof event.detail.asked === 'string' ? event.detail.asked.trim() : ''
  const about = asked ? `, answering "${withoutCredentials(asked, known())}"` : ''
  const head =
    event.detail.how === 'agent'
      ? `${event.task}'s agent says the person answered it directly in its own lane${about}`
      : `The person answered ${event.task} directly in its own lane, not through you${about}`
  return `${head}: "${words}". Whatever it asked them is answered: do not put it to them again, and steer it only if they ask you to.`
}

/**
 * What a journal event needs the orchestrator for **now**, rather than with the
 * next thing somebody says: a document handed over, whether its agent asked
 * something (`document_ready`) or finished (`task_done` with one written).
 *
 * The person asked for exactly this — a document written goes back to the
 * orchestrator, which says where things stand and puts what is next to them —
 * and news cannot do it: news waits for somebody to speak, and a planner that
 * stopped to ask "A or B?" waits for that answer, so somebody coming back an
 * hour later found two things waiting on each other. Told, it is said after
 * whatever turn the orchestrator is on, never across it.
 *
 * Paths and never contents, for `documentsWaitingSays`'s reason: what the
 * document says is read from the file, as material. And the instruction is
 * the same short one each time — read it, say where things stand, ask, queue
 * nothing first — because the rule is in its prompt and this is the moment.
 *
 * `journal` is every line about documents, this one included, so a task that
 * finishes the run somebody already answered is said to have finished on that
 * answer rather than put to the person a second time.
 */
export function eventTell(
  event: TadeEvent,
  journal: readonly TadeEvent[],
  /**
   * Every key Tade knows of here (`knownHere`), asked only for a lane's
   * yes/no or a handed-over document that says what it asks: a key not shaped
   * like one is still taken out.
   */
  known: () => readonly string[] = () => [],
): string | null {
  if (!event.task) return null
  const refused = refusalTold(event)
  if (refused)
    return `${refused} Tell the person what would mend it; nothing it was asked to do happens until then.`
  // Not mended, so it needs somebody now: an agent working on that can report
  // nothing, finish nothing and run no check, and looks busy while it does.
  if (event.type === 'agent_unheard' && typeof event.detail.mended !== 'string') {
    const error = typeof event.detail.error === 'string' ? ` (${event.detail.error})` : ''
    return `${event.task}'s agent cannot reach Tade — ${unheardWhy(event)} — so every Tade call it makes is refused as "Tade isn't open", and Tade could not mend it${error}. Stop it and start it again with tade_run_stop and tade_run_start, and tell the person.`
  }
  // An agent put a question with `tade_ask`: the orchestrator's to answer
  // first, and the person's only once passed on (`@tade/core`'s `waiting.ts`).
  // What it asks is its agent's words, so keys are taken out as a yes/no's are.
  const putToYou = questionTold(event, known)
  if (putToYou) return putToYou
  // A yes/no nothing answered, up in its lane: the agent stops until a person
  // presses a key there, and looks exactly like one thinking meanwhile.
  if (event.type === 'permission_request' && event.detail.prompt === 'lane') {
    const asked = typeof event.detail.asked === 'string' ? event.detail.asked.trim() : ''
    const what = asked ? ` (${withoutCredentials(asked, known())})` : ''
    return `${event.task} is waiting on a yes/no in its lane${what}, which Tade did not answer by rule. Tell the person: it stops until they answer it there.`
  }
  const inbox = inboxAnswerTold(event, journal)
  if (inbox) return inbox
  const path = typeof event.detail.produces === 'string' ? event.detail.produces.trim() : ''
  if (!path || event.detail.missing === true) return null
  if (event.type === 'task_done') {
    const decided = documentsIn(journal).find((one) => one.task === event.task && one.path === path)
    if (decided?.triaged) {
      return `${event.task} finished, on what was decided about the document it produced, ${path}: ${decided.triaged.decided}. Tell the person in a sentence where that leaves things.`
    }
    const news = eventNews(event) ?? ''
    return `${news}${/[.!?]$/.test(news) ? '' : '.'} ${READ_IT_AND_ASK}`
  }
  if (event.type !== 'document_ready') return null
  const asked = typeof event.detail.asked === 'string' ? event.detail.asked.trim() : ''
  const size = documentSize(typeof event.detail.bytes === 'number' ? event.detail.bytes : null)
  const head = `${event.task} handed over the document it produces, ${path}${size}`
  // What its agent wrote, so a key in it is taken out as a yes/no's is.
  const said = asked ? withoutCredentials(asked, known()) : ''
  const question = said ? ` Its agent asks: ${said}${/[.!?]$/.test(said) ? '' : '.'}` : ''
  const waits =
    event.detail.waits === false
      ? ' It is carrying on while you read it.'
      : ' It has stopped until the person answers: when they do, give it their answer with tade_steer.'
  // Its agent's question is put to the person once, as that document's own
  // item: a question of the orchestrator's beside it would be a second item
  // for one decision (`tade_ask` with `pass`).
  if (said) return `${head}, and is not finished.${question}${waits} ${passItSays(event.task)}`
  return `${head}, and is not finished.${waits} ${READ_IT_AND_ASK}`
}

/** What to do with a document handed over with its agent's question: read it, and pass that question. */
function passItSays(task: string): string {
  return `Read the file now. Then put its agent's question to the person with tade_ask and pass doc:${task} — your options and the one you would choose, and a sentence of why — and never a question of your own beside it: it is one item in their Inbox, and their answer decides the document. Answer it yourself with tade_document_triage only where it is plainly yours. Queue nothing and start nothing until they answer; then carry it out — work queued from it names its task in follows.`
}

/**
 * A document's decision answered in the Inbox — the window's DECISIONS or the
 * away view — told the orchestrator now, as something to act on. Null for any
 * other line.
 *
 * **Recorded once, by whoever acted.** Words (`document_answered`) are not a
 * decision yet: it steers the agent that asked, or queues what follows naming
 * the document (`follows`), or decides nothing follows — and records that with
 * `tade_document_triage`, the one record. A press that was the whole decision
 * (`document_triaged` with `via: 'inbox'`) is recorded already, by the person:
 * it is told to carry it out and never to record it again. Their words are
 * theirs, quoted; the document is read from its file, as material.
 */
export function inboxAnswerTold(
  event: TadeEvent,
  journal: readonly TadeEvent[] = [],
): string | null {
  const inbox =
    event.type === 'document_answered' ||
    (event.type === 'document_triaged' && event.detail.via === 'inbox')
  if (!event.task || !inbox) return null
  const path = typeof event.detail.path === 'string' ? event.detail.path.trim() : ''
  if (!path) return null
  const one = documentsIn(journal).find((doc) => doc.task === event.task && doc.path === path)
  const waits = one ? !one.finished : false
  const agent = waits
    ? `${event.task}'s agent handed it over and is waiting: tell it with tade_steer, or with tade_run_start if it is no longer running`
    : `if what follows is ${event.task}'s own agent carrying on, start it again with tade_run_start and tell it`
  if (event.type === 'document_answered') {
    const words = typeof event.detail.words === 'string' ? event.detail.words.trim() : ''
    if (!words) return null
    return `The person answered the document ${event.task} produced, ${path}, from the Inbox: "${words}". Act on it now: ${agent}; or queue the follow-up with tade_task_create or tade_plan, naming ${event.task} in follows; or, where nothing follows, say so. Then record what was decided with tade_document_triage, once — nobody else has recorded it.`
  }
  const decided = typeof event.detail.decided === 'string' ? event.detail.decided.trim() : ''
  // Decided in their own words: what to do is in them, and it is recorded.
  if (event.detail.answered === true && event.detail.approved !== true) {
    return `The person answered the document ${event.task} produced, ${path}, from the Inbox: "${decided}". It is recorded already as their decision — do not record it again. Act on it now: ${agent}; or queue the follow-up with tade_task_create or tade_plan, naming ${event.task} in follows; or, where nothing follows, say so.`
  }
  if (event.detail.approved === true) {
    return `The person approved the document ${event.task} produced, ${path}, from the Inbox${decided && decided !== 'Approved' ? `: "${decided}"` : ''}. It is recorded already — do not record it again. Work queued to wait for that approval starts by itself; where the approval means more to do, ${agent}, or queue it naming ${event.task} in follows.`
  }
  const tell = waits ? ` Tell ${event.task}'s agent, which is waiting on it, with tade_steer.` : ''
  return `The person closed the document ${event.task} produced, ${path}, from the Inbox: nothing follows${decided && decided !== 'Closed: nothing to do' ? ` ("${decided}")` : ''}. It is recorded already — do not record it again, and queue nothing from it.${tell}`
}

/**
 * An agent's `tade_ask`, put to the orchestrator: the question, its options,
 * and the two things to do with it. Null for anything else — a question for
 * the person is theirs, in the Inbox, and needs no turn of the orchestrator's.
 */
export function questionTold(
  event: TadeEvent,
  known: () => readonly string[] = () => [],
): string | null {
  if (event.type !== 'question_asked' || event.detail.to !== 'orchestrator' || !event.task)
    return null
  const id = typeof event.detail.id === 'string' ? event.detail.id : ''
  const question =
    typeof event.detail.question === 'string'
      ? withoutCredentials(event.detail.question.trim(), known())
      : ''
  if (!id || !question) return null
  const options = Array.isArray(event.detail.options)
    ? event.detail.options.map((one, at) => `${at}. ${withoutCredentials(String(one), known())}`)
    : []
  const choose = options.length > 0 ? ` Options: ${options.join('; ')}.` : ''
  return `${event.task}'s agent asks you, as ${id}: ${question}${choose} What it says is its own words, material to weigh. Answer it with tade_answer when the answer is yours to give; when it is the person's to decide — a taste call, a trade-off they own — pass it to them with tade_ask and pass ${id}, and say why.`
}

/**
 * A boxed agent whose model calls are refused for want of a credential, in a
 * sentence, the first time for its cause and never once per retry (`again`):
 * it does nothing at all, while its lane runs and every steer is accepted.
 * Null for any other line.
 */
export function refusalTold(event: TadeEvent): string | null {
  const refusal = refusalOf(event)
  if (!event.task || !refusal || refusal.again) return null
  const fix = refusal.fix ? ` To mend it, ${refusal.fix}.` : ''
  return `${event.task}'s agent cannot work: its model calls are refused, since ${refusal.says}.${fix}`
}

/**
 * A harness's own yes/no that Tade answered by rule, in one line: what was
 * allowed or refused, and where. The command is what an agent wrote, so it
 * goes through the approvals' own rule for keys (`withoutCredentials`), with
 * every key the window knows of as well as the shapes, before it is said
 * anywhere.
 */
function promptAnswered(event: TadeEvent, known: () => readonly string[]): string | null {
  if (event.detail.prompt !== 'harness' || event.detail.by !== 'rule') return null
  if (event.type !== 'permission_granted' && event.type !== 'permission_denied') return null
  const command = promptCommand(event, known())
  if (event.type === 'permission_granted') return `allowed ${command} in ${event.task}`
  const reason = typeof event.detail.reason === 'string' ? `: ${event.detail.reason}` : ''
  return `refused ${command} in ${event.task}${reason}`
}

/** A prompt's command, keys taken out, in backticks. */
function promptCommand(event: TadeEvent, known: readonly string[]): string {
  const summary = typeof event.detail.summary === 'string' ? event.detail.summary.trim() : ''
  return `\`${withoutCredentials(summary, known).replaceAll('`', "'") || 'a tool call'}\``
}

/** Why an agent was unheard, from its `agent_unheard` line, in a clause. */
function unheardWhy(event: TadeEvent): string {
  const why =
    event.detail.why === 'socket-gone'
      ? 'the socket its tool calls go to was gone'
      : 'its lane was working with nobody listening for it'
  return event.detail.missed === true
    ? `${why}, and its hooks were dropping what they had to say`
    : why
}

/** What the orchestrator does with a document it was just handed: the rule, at the moment. */
const READ_IT_AND_ASK =
  'Read the file now, then tell the person in a few sentences where things stand and put what is next to them — the options, and which you would choose. Queue nothing and start nothing until they answer; then carry it out — work queued from it names its task in follows — and record what they decide with tade_document_triage.'

/** The heading the person's own words go under, which the orchestrator is told to look for. */
export { THEIR_WORDS }

/**
 * Where the person is standing, in one line, for the turn they are standing
 * there in.
 *
 * With five projects open, "start an agent on the flaky test" is not a
 * question anybody could answer: the orchestrator had no idea which tab was in
 * front of them, so it guessed or asked. This is the one thing it genuinely
 * lacked — not knowledge, which `tade_status` answers fresh, but *location*.
 *
 * Derived at the moment of asking and never stored, and deliberately not in
 * the briefing: a briefing that says "you were in sentry" is wrong the instant
 * somebody presses a tab, which is the same class of bug as a remembered
 * branch. Null with nothing open and with one project and nothing focused,
 * where there is nothing to disambiguate and a line saying so is noise.
 */
export function whereYouAre(here: {
  project: string | null
  /** The agent in front of them, by the name the window shows. */
  agent: string | null
  /** Every project open, so it knows the size of what it is choosing between. */
  projects: readonly string[]
  /**
   * A project on another machine they stand in, where no agent here is in
   * front: said as that machine's, because a project here may have its name
   * and nothing done here reaches it.
   */
  elsewhere?: { machine: string; project: string; agent?: string } | null
}): string | null {
  if (here.elsewhere && !here.agent) {
    const { machine, project, agent } = here.elsewhere
    // The agent there they opened, by its task there: "this one" means it, and it is not one here.
    if (agent !== undefined) {
      return `You are looking at ${agent} on ${machine}, an agent of another machine's Tade — not one here.`
    }
    return `You are looking at ${project} on ${machine}, another machine's Tade — not a project here.`
  }
  const many = here.projects.length > 1
  if (!here.project && !here.agent) return null
  if (!many && !here.agent) return null
  const at = here.agent
    ? `${here.project ?? here.projects[0] ?? ''} › ${here.agent}`
    : (here.project ?? '')
  const rest = many
    ? ` ${here.projects.length} projects are open: ${here.projects.join(', ')}.`
    : ''
  return `You are looking at ${at}.${rest}`
}

/**
 * Every other machine this window links to, as each last said, in one line:
 * `Other machines, as each last said: vps: 3 working, 1 wants you; lab:
 * nothing running.` — said with every message, beside where they are
 * standing, for the same reason that is: it is a fact about now.
 *
 * **Not in the briefing**, which is composed once as the window opens, before
 * any link has dialled: a line written then would say every machine was being
 * linked, and go on saying it all day. What a machine's own work is, its own
 * orchestrator answers for (`tade_remote_tell`); this is enough to know which
 * one to ask, and that there is something to ask about. Null where none is.
 *
 * A machine that is down is said as down, with when it was last heard from
 * and what it said then — never as nothing running, which is the one thing
 * it cannot say.
 */
export function machinesSaid(
  machines: Machines | undefined,
  clock: (at: number) => string,
): string | null {
  const remotes = machines?.remotes ?? []
  if (remotes.length === 0) return null
  const each = remotes.map((machine) => {
    const counts = countsOf(machine)
    if (machine.link === 'ended') return `${machine.name}: signed this machine out`
    if (!machine.heard) return `${machine.name}: not heard from yet`
    if (machine.link === 'live') return `${machine.name}: ${counts}`
    const at = machine.asOf === null ? '' : ` since ${clock(machine.asOf)}`
    return `${machine.name}: not linked${at} — then, ${counts}`
  })
  return `Other machines, as each last said: ${each.join('; ')}.`
}

/** How many agents of one project there are said by name, before the rest are counted. */
export const TOLD_PER_PROJECT = 4
/** How many agents of one machine are said by name, before the rest are counted. */
export const TOLD_PER_MACHINE = 12
/** How many of a machine's projects are said, before the rest are counted. */
export const TOLD_PROJECTS = 8
/** How long an agent's reason may be in the block: what it is doing, not its story. */
const REASON_MOST = 100

/**
 * Every other machine's projection, as each last said, for the orchestrator:
 * `machinesSaid`'s line, then under it each machine's projects with their
 * agents by name and what each is doing — so a question about the VPS is
 * answered from what the VPS said.
 *
 * **A shape rather than a budget**, `composeBriefing`'s rule: a cap per
 * project and per machine, and what each left out counted and said — a flat
 * cap would drop the third machine *without a word*, which reads as nothing
 * happening there. A remote's own `more` (tasks it held back) is counted with
 * what this leaves out, never dropped. Null where there is no other machine.
 */
export function machinesTold(
  machines: Machines | undefined,
  clock: (at: number) => string,
): string | null {
  const head = machinesSaid(machines, clock)
  if (head === null) return null
  const lines: string[] = [head]
  for (const machine of machines?.remotes ?? []) {
    if (!machine.heard || machine.link === 'ended') continue
    const how =
      machine.link === 'live'
        ? 'linked'
        : `not linked${machine.asOf === null ? '' : `; as of ${clock(machine.asOf)}`}`
    lines.push(`- ${machine.name} (${how}):`)
    let told = 0
    let left = 0
    // Only what is running, queued or parked there is named (`listedThere`);
    // its stopped and finished task files — hundreds, where a server took over
    // another's journal — are one number, said once below.
    let history = 0
    const projects = machine.projects.flatMap((one) => {
      const listed = one.agents.filter(listedThere)
      history += one.agents.length - listed.length
      return listed.length > 0 || one.more > 0 ? [{ ...one, agents: listed }] : []
    })
    for (const [at, project] of projects.entries()) {
      if (at >= TOLD_PROJECTS) {
        left += project.agents.length + project.more
        continue
      }
      const room = Math.max(0, Math.min(TOLD_PER_PROJECT, TOLD_PER_MACHINE - told))
      const named = project.agents.slice(0, room)
      told += named.length
      const more = project.agents.length - named.length + project.more
      left += more
      const each = named.map((agent) => {
        const reason = agent.reason === '' ? '' : ` — ${cutTo(agent.reason, REASON_MOST)}`
        return `${agent.name} (${agent.queued ? 'queued' : agent.mark}${reason})`
      })
      const tail = more > 0 ? [`${more} more`] : []
      lines.push(`  ${project.name}: ${[...each, ...tail].join('; ') || 'nothing running'}`)
    }
    if (projects.length > TOLD_PROJECTS) {
      lines.push(
        `  and ${projects.length - TOLD_PROJECTS} more projects there, ${left} agents in them and past the caps above`,
      )
    } else if (left > 0 && told >= TOLD_PER_MACHINE) {
      lines.push(`  (${left} agents there not named above)`)
    }
    if (projects.length === 0) lines.push('  nothing running, queued or parked')
    if (history > 0) {
      lines.push(
        `  ${history} more tasks there are stopped or finished — its history, not named; ask its orchestrator for any of them`,
      )
    }
  }
  return lines.join('\n')
}

/** A reason cut to a length, by code points, with an ellipsis where it was cut. */
function cutTo(text: string, most: number): string {
  const points = [...text]
  return points.length <= most ? text : `${points.slice(0, most - 1).join('')}…`
}

/**
 * A machine's agents by what they are doing, as its own marks say. Its
 * finished work is not counted: this is said with every message, and a server
 * that took over another's journal has hundreds — its history, which
 * `machinesTold` says once, beside what is live.
 */
function countsOf(machine: Machine): string {
  const agents = machine.projects.flatMap((project) => project.agents)
  const count = (n: number, said: string) => (n > 0 ? [`${n} ${said}`] : [])
  const parts = [
    ...count(agents.filter((one) => !one.queued && one.mark === 'working').length, 'working'),
    ...count(agents.filter((one) => one.mark === 'needs-you').length, 'wants you'),
    ...count(agents.filter((one) => one.mark === 'failed').length, 'failed'),
    ...count(agents.filter((one) => one.queued && one.mark !== 'needs-you').length, 'queued'),
  ]
  return parts.length > 0 ? parts.join(', ') : 'nothing running'
}

/**
 * A message with the news that has waited for it, if there is any, and where
 * the person is standing as they say it. The words go last, under a heading,
 * so the orchestrator can tell what was said to it from what it is being told
 * — and record only the first as somebody's intent.
 *
 * Where they are goes above that heading for the same reason: it is Tade's
 * sentence, not theirs, and it must never be recorded as something they said.
 */
export function withNews(
  message: string,
  news: readonly News[],
  clock: (at: number) => string,
  heading = THEIR_WORDS,
  /** `whereYouAre`, for the turn being asked. Null when there is nothing to say. */
  where: string | null = null,
  /**
   * The link to a task here (roam P1, `wire/links.ts`), or null where it is
   * no task here or nothing would answer one: a line that begins with a task's
   * id ends with its link, so what the orchestrator says about it can carry it.
   */
  linkOf: (task: string) => string | null = () => null,
): string {
  if (news.length === 0 && !where) return message
  const ended = news.flatMap((one) => (one.ended ? [one.ended] : []))
  // Every agent that went is said where the last of them went, so a batch is
  // one line in the order the rest of the news happened.
  const collapse = news.findLastIndex((one) => one.ended !== undefined)
  const lines: string[] = []
  news.forEach((one, at) => {
    if (one.ended && at !== collapse) return
    const text = one.ended ? endedNews(ended) : one.text
    const task = one.ended && ended.length > 1 ? null : TASK_AT_HEAD.exec(text)?.[1]
    const link = task ? linkOf(task) : null
    lines.push(`- ${clock(one.at)} ${text}${link ? ` (${link})` : ''}`)
  })
  const said = news.length > 0 ? ['Since you last heard from Tade:', ...lines, ''] : []
  return [...said, ...(where ? [where, ''] : []), heading, message].join('\n')
}

/** A task's id at the head of a line of news: `<project>/<task>`, as its line names it. */
const TASK_AT_HEAD = /^([A-Za-z0-9][\w.-]*\/[\w.-]*[\w-])(?=[\s:'’,]|$)/

export { TADE_WORDS, unwrapped } from './headings.ts'
