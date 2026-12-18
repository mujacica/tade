import type { Document } from '@tade/core'
import {
  type DecideCall,
  documentRev,
  type From,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type WebActing,
} from '@tade/web'
import { type DocumentDeps, documentsOf, triageDocument } from '@tade/workbench'
import type { ActingDeps } from './web-acting.ts'
import { documentName } from './web-documents.ts'

// The window's end of what a page decides about a document, from the away
// view's Inbox or the window's DECISIONS alike (`decisions.ts` presses through
// here). What is read again at the act is the journal: the document is still
// the writing that was on the screen and nobody has decided about it since.
//
// **The orchestrator acts on it, and the decision is written down once, by
// whoever acted.** An answer in the person's own words is not a decision yet —
// it is what to do: tell the agent that asked, queue what follows, or nothing.
// So it is written as `document_answered` and the orchestrator is told it at
// once (`eventTell`); it steers or queues, and records the decision with
// `tade_document_triage`, the one time it is recorded. A button that is the
// whole decision — approve, nothing follows — is the person acting, so it is
// written as theirs here (`via: 'inbox'`), and the orchestrator is told it to
// carry out, never to record it again. Nothing here steers an agent itself:
// that is the orchestrator's, so an agent is never told one answer twice.
//
// **An approval starts nothing here.** It is a line, and work somebody planned
// to wait for it starts by the queue's own rule once the document's task has
// finished.

/** The doors this needs past the ones every verb has. */
export interface DecideDoors extends DocumentDeps {
  home: string
}

/** What is written down where a button alone says it. */
const WORDS = { approve: 'Approved', nothing: 'Closed: nothing to do' } as const

export function decideActing(deps: ActingDeps & { work: DecideDoors }): Pick<WebActing, 'decide'> {
  const busy = new Set<string>()
  return {
    async decide(call, from) {
      const which = `${call.task} ${call.name}`
      if (busy.has(which)) throw new Moved(`${call.name} is being decided about`, call.was)
      busy.add(which)
      try {
        return await decide(deps, call, from)
      } finally {
        busy.delete(which)
      }
    },
  }
}

async function decide(
  deps: ActingDeps & { work: DecideDoors },
  call: DecideCall,
  // The device is on the act's own line (`web_did`); the decision is the person's.
  _from: From,
): Promise<Outcome> {
  const one = (await documentsOf(deps.work)).findLast(
    (each) => each.task === call.task && documentName(deps.work.home, each) === call.name,
  )
  if (one === undefined) {
    throw new NotThere(`there is no document of ${call.task} called ${call.name}`)
  }
  const now = revOf(one)
  if (now !== call.was) {
    throw new Moved(`${call.name} was written or decided about since that screen was drawn`, now)
  }
  if (one.triaged !== null && (call.decision !== 'approve' || one.triaged.approved)) {
    throw new NotOffered(`${call.name} is decided about already`)
  }
  // Answered already and with Tade: a second answer before it acted would be two.
  if (one.answered !== undefined) {
    throw new NotOffered(`${call.name} was answered already, and Tade is acting on it`)
  }
  if (call.decision !== 'nothing' && one.state !== 'written') {
    throw new NotOffered(`there is no file of ${call.name} to decide about`)
  }
  const words = call.said.trim()
  if (call.decision === 'answer') {
    // Their words, handed to the orchestrator to act on: it is told at once.
    await deps.work.log.append({
      type: 'document_answered',
      task: call.task,
      detail: { path: one.path, words, by: 'person' },
    })
    return { did: true, rev: now, said: ANSWERED }
  }
  const decided = await triageDocument(deps.work, {
    task: call.task,
    path: one.path,
    decided: words || WORDS[call.decision],
    by: 'person',
    approved: call.decision === 'approve',
    via: 'inbox',
  })
  const done = call.decision === 'approve' ? 'Approved' : 'Closed: nothing to do'
  return { did: true, rev: revOf(decided), said: `${done}, and Tade was told.` }
}

/** What answering says: who acts on it, and that it is written down once. */
export const ANSWERED =
  'Handed to Tade: it tells its agent or queues what follows, and writes down what was decided.'

const revOf = (one: Document): string =>
  documentRev({ at: Date.parse(one.at) || 0, decided: one.triaged })
