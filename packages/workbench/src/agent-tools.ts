import { type EventInput, isThreadAgent, perCompany } from '@tade/core'
import { OFF_MAIN } from '@tade/harnesses-core/agent-tools'
import { offMainSaid } from '@tade/status'
import { ASK, askedByAgent } from './asked.ts'
import { documentAsked } from './asked-document.ts'
import type { BoxedAgents } from './boxed.ts'
import { readExecutiveSummary } from './document-summary.ts'
import { handedOver, type VersionsKept } from './document-versions.ts'
import { personSaidDone } from './done-once.ts'
import { LEFTOVERS, reportLeftovers } from './leftovers.ts'
import { answeredByAgent, PERSON_ANSWERED } from './person-answered.ts'
import { READ_FOR_BOX, READ_FOR_BOX_TOOL, readForBox } from './read-for-box.ts'
import { agentSearchesSaid, SAID, type SaidSearch } from './said.ts'
import { agentSearchesThreads, SEARCH_THREADS } from './search-threads.ts'
import {
  PREVIEW_FROM_BOX,
  PREVIEW_FROM_BOX_TOOL,
  previewFromBox,
  RECORD_FROM_BOX,
  RECORD_FROM_BOX_TOOL,
  recordFromBox,
} from './shown-from-box.ts'
import { producedDetail } from './tasks.ts'
import { THREAD_REPLY, type ThreadAsks } from './thread-asks.ts'
import { agentWaits, WAIT } from './wait.ts'
import type { Workbench } from './workbench.ts'
import type { ExtensionCall } from './workers.ts'
import { WRITE_FOR_BOX, WRITE_FOR_BOX_TOOL, writeForBox } from './write-for-box.ts'

// The tools an agent calls that run in this process: Tade's own first, then
// whichever extension's the name is. Tade's own are answered here and never
// handed on, so no extension can be the one that answers `tade_document_ready`.
//
// Four so far: an agent handing over the document its task produces before it
// has finished, an agent reporting what it found and did not fix
// (`tade_leftovers`, `leftovers.ts`), which `tade_done` sends here too, and an
// agent in a box reading the files of Tade's its box cannot see (`tade_read`,
// `read-for-box.ts`) and writing the one document its task produces there
// (`tade_write`, `write-for-box.ts`).
//
// What the person asked for, in their words: an agent that writes a plan or an
// analysis "informs the orchestrator and requests the user's intervention on
// what to do next". Until this, the only moment a document reached anybody was
// `task_done`, and a planner with a question — which of these, is this right —
// had no way to say so that did not also start everything waiting on it.
//
// One of Tade's own tools rather than an extension's: every harness that
// gives its agent `tade_done` gives it this too, and lends it over the same
// request-and-answer channel extension tools use, so a refusal reaches the
// agent as a failed call it can read (`answerExtensionCall`). The window hears
// the `document_ready` line and tells the orchestrator at once (`eventTell`).
//
// It decides nothing and starts nothing. What follows a document is the
// person's, put to them by the orchestrator; the only thing this line changes
// is that the document is on the list of what is waiting, with its question.

/** The tool's name, as every harness's own side registers it. */
export const DOCUMENT_READY = 'tade_document_ready'

/** Every tool of Tade's own only an agent in a box is lent: what `withReadForBox` lends is out of these. */
export const BOX_TOOLS = [
  READ_FOR_BOX_TOOL,
  WRITE_FOR_BOX_TOOL,
  PREVIEW_FROM_BOX_TOOL,
  RECORD_FROM_BOX_TOOL,
] as const

/** What handing a document over needs: where tasks live, and the journal. */
export interface ReadyDeps {
  home: string
  log: { append(input: EventInput): Promise<unknown> }
}

/** Run a tool an agent called: one of Tade's own, or the extension's it names. */
export async function answerAgentTool(
  deps: ReadyDeps & {
    extensions?: { call(call: ExtensionCall & { project: string }): Promise<string> } | undefined
    /** The workbench, once it is made: whose journal a leftover's list is read from and written to. */
    tasks?: () => Pick<Workbench, 'log' | 'config'> & Partial<Pick<Workbench, 'offMainOf'>>
    /** Where the threads' words are and their journal lines, for a thread agent's search (`search-threads.ts`). */
    threads?: () => Pick<Workbench, 'config' | 'events' | 'home'>
    /** What agents were asked in threads (`thread-asks.ts`): where a reply to one is filed. */
    asks?: () => Pick<ThreadAsks, 'reply'>
    /** The window's search of what agents said and did (`said.ts`), once a window gives one. */
    said?: () => SaidSearch | null
    /** Whatever holds the boxes, where agents work in them: what previews and keeps what they show. */
    held?: { agents?: Pick<BoxedAgents, 'preview' | 'unpreview' | 'keep'> }
  },
  call: ExtensionCall,
): Promise<string> {
  if (call.tool === DOCUMENT_READY)
    return documentReady(deps, call, deps.tasks?.().config.documents)
  // Lent only to an agent in a box, which cannot see Tade's home (`read-for-box.ts`).
  if (call.tool === READ_FOR_BOX) return readForBox(deps.home, call)
  // And its task's own document, which its box cannot write (`write-for-box.ts`).
  if (call.tool === WRITE_FOR_BOX) return writeForBox(deps.home, call)
  // What a boxed agent shows people: a port of its box, and what its test recorded (`shown-from-box.ts`).
  if (call.tool === PREVIEW_FROM_BOX) return previewFromBox(deps.held?.agents ?? {}, call)
  if (call.tool === RECORD_FROM_BOX) return recordFromBox(deps.held?.agents ?? {}, call)
  // Where its harness cannot tell Tade the person typed to it (`person-answered.ts`).
  if (call.tool === PERSON_ANSWERED) return answeredByAgent(deps.log, call)
  // A question it cannot go on without, put to the orchestrator first (`asked.ts`).
  if (call.tool === ASK)
    return askedByAgent(deps.log, call, undefined, (task, words) =>
      documentAsked(deps.log, deps.home, task, words),
    )
  // Its answer to somebody who asked it something in a thread (`thread-asks.ts`).
  if (call.tool === THREAD_REPLY) {
    if (!deps.asks)
      throw new Error('Tade cannot reach the threads here, so it cannot answer in one')
    return deps.asks().reply(call)
  }
  // What it waits for instead of polling, woken by the window (`wait.ts`).
  if (call.tool === WAIT) return agentWaits(deps, call)
  // What agents in its project said and did, searched by the window (`said.ts`).
  if (call.tool === SAID) {
    // A thread is no project's, so "its project's agents" would be every other thread's.
    if (isThreadAgent(call.task) && deps.threads && perCompany(deps.threads().config))
      throw new Error(`a thread's agent searches the threads with ${SEARCH_THREADS}`)
    return agentSearchesSaid(deps.said?.() ?? null, call)
  }
  // What the person said in their other threads, for a thread agent (`search-threads.ts`).
  if (call.tool === SEARCH_THREADS) {
    if (!deps.threads)
      throw new Error('Tade cannot read the threads here, so it cannot search them')
    return agentSearchesThreads(deps.threads(), call)
  }
  // Asked by `tade_done` itself, before anything is finished (`finish`, in the harness).
  // The person's word finishes a task whatever holds it, so there it is asked nothing.
  if (call.tool === OFF_MAIN) {
    const tade = deps.tasks?.()
    if (!tade?.offMainOf || (await personSaidDone(tade.log, call.task))) return ''
    return offMainSaid(await tade.offMainOf(call.task)) ?? ''
  }
  if (call.tool === LEFTOVERS) {
    if (!deps.tasks) throw new Error('Tade cannot keep a list here, so it cannot take a report')
    return reportLeftovers(deps.tasks(), call)
  }
  if (!deps.extensions) throw new Error('Tade has no extensions loaded')
  return deps.extensions.call({ ...call, project: call.task.split('/')[0] ?? '' })
}

/** One agent's call, as the supervisor hands it on. */
export interface ReadyCall {
  run: string
  task: string
  input: Record<string, unknown>
}

/**
 * Write down that a task's document is ready for the person, with what its
 * agent needs them to decide, and say back what happens next.
 *
 * Refused — thrown, so the agent reads why — where there is no readable
 * document, or a Markdown one lacks the opening summary. The Inbox can offer the decision
 * as soon as this line lands, before the orchestrator has read the file.
 */
export async function documentReady(
  deps: ReadyDeps,
  call: ReadyCall,
  kept?: VersionsKept,
): Promise<string> {
  const asked = typeof call.input.ask === 'string' ? call.input.ask.trim() : ''
  // Waiting is what it is for, so only a plain no carries on.
  const waits = call.input.wait !== false
  const made = await producedDetail(deps.home, call.task)
  if (!made.produces) {
    throw new Error(
      'this task names no document it produces, so there is nothing to hand over: say what you need in your reply, and the person reads it there',
    )
  }
  if (made.missing || made.bytes === 0) {
    throw new Error(
      `nothing readable is at ${made.produces} yet: write the document there first, then call this again`,
    )
  }
  const checked = await readExecutiveSummary(deps.home, call.task, made.produces)
  if (!checked.ok) {
    throw new Error(`${checked.problems.join('; ')}. Then call tade_document_ready again.`)
  }
  const documentSummary = checked.summary
  // As it is handed over, so it can be read again and compared once it is written over.
  const { version } = await handedOver(deps, call.task, kept)
  // Its `# title`, or an HTML page's own, read with the summary: what a phone's Inbox card names it by.
  const documentTitle = checked.title
  await deps.log.append({
    type: 'document_ready',
    task: call.task,
    run: call.run,
    // Blocking only while somebody is being waited on: a draft handed over
    // by an agent that carries on is worth knowing, not worth a voice.
    urgency: waits ? 'blocking' : 'notable',
    detail: {
      produces: made.produces,
      ...(documentSummary === null ? {} : { documentSummary }),
      ...(documentTitle === null ? {} : { documentTitle }),
      ...(made.bytes === undefined ? {} : { bytes: made.bytes }),
      ...(asked ? { asked } : {}),
      waits,
      ...(version === undefined ? {} : { version }),
    },
  })
  return waits
    ? `Tade has it: the orchestrator is reading ${made.produces} now and will put ${asked ? 'your question' : 'it'} to the person. Stop here and wait — their answer comes to you as a message. Do not call tade_done until the work is finished.`
    : `Tade has it: the orchestrator is told ${made.produces} is ready to read. Carry on.`
}
