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
// **The person decides, and it is written down once, here, as theirs.** An
// answer in their own words, a button that is the whole decision — approve,
// nothing follows — each is the person acting, so it is written as theirs
// (`triageDocument`, `via: 'inbox'`, their words as `said`) and the document
// leaves the Inbox at once, with nothing left to do there. The orchestrator is
// told it now (`eventTell`) to carry out — tell the agent, queue what follows —
// and never to record it again. Nothing here steers an agent itself: that is
// the orchestrator's, so an agent is never told one answer twice. (An older
// Tade wrote words as `document_answered` for the orchestrator to record; that
// line is still read.)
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
  const answered = call.decision === 'answer'
  const decided = await triageDocument(deps.work, {
    task: call.task,
    path: one.path,
    decided: words || WORDS[call.decision === 'answer' ? 'nothing' : call.decision],
    by: 'person',
    approved: call.decision === 'approve',
    via: 'inbox',
    ...(answered ? { answered: true } : {}),
    ...(words ? { said: words } : {}),
  })
  if (answered) return { did: true, rev: revOf(decided), said: ANSWERED }
  const done = call.decision === 'approve' ? 'Approved' : 'Closed: nothing to do'
  return { did: true, rev: revOf(decided), said: `${done}, and Tade was told.` }
}

/** What answering says: that it is decided, and who carries it out. */
export const ANSWERED = 'Decided, in your words: Tade tells its agent or queues what follows.'

const revOf = (one: Document): string =>
  documentRev({ at: Date.parse(one.at) || 0, decided: one.triaged })
