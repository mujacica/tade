import type { Document, Triage } from '@tade/core'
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
import { alreadyDecided, dayOn, documentName } from './web-documents.ts'

// The window's end of what a page decides about a document, from the away
// view's Inbox or the window's DECISIONS alike (`decisions.ts` presses through
// here). What is read again at the act is the list the card was drawn from
// (`documentsListed`), never another reading of the journal: on 1 Jan 2027 the
// two differed, and every press on a document long decided was refused as changed.
//
// **A press is always answered.** One decided already says so and when, as an
// answer and not a refusal, so it leaves the screen; only a newer writing than
// the one on the screen is refused, with a sentence saying that.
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

export interface DecideDeps extends ActingDeps {
  work: DecideDoors
  /** The documents as the card lists them (`documentsListed`); the journal's where absent or null. */
  documents?: (() => Promise<readonly Document[] | null>) | undefined
}

/** What is written down where a button alone says it. */
const WORDS = { approve: 'Approved', nothing: 'Closed: nothing to do' } as const

export function decideActing(deps: DecideDeps): Pick<WebActing, 'decide'> {
  const busy = new Set<string>()
  return {
    async decide(call, from) {
      const which = `${call.task} ${call.name}`
      if (busy.has(which)) {
        throw new Moved(
          `${call.name} is being decided about`,
          call.was,
          'It is being decided right now: look again in a moment.',
        )
      }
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
  deps: DecideDeps,
  call: DecideCall,
  // The device is on the act's own line (`web_did`); the decision is the person's.
  _from: From,
): Promise<Outcome> {
  const named = (each: Document) =>
    each.task === call.task && documentName(deps.work.home, each) === call.name
  const kept = (await documentsOf(deps.work)).findLast(named)
  const one = (await deps.documents?.())?.findLast(named) ?? kept
  if (one === undefined) {
    throw new NotThere(`there is no document of ${call.task} called ${call.name}`)
  }
  const now = revOf(one)
  // A decision the journal has and this window has not heard yet is a decision.
  const triaged = one.triaged ?? kept?.triaged ?? null
  const rewritten = (Date.parse(one.at) || 0) > writtenAt(call.was)
  if (triaged !== null && (call.decision !== 'approve' || triaged.approved)) {
    return { did: false, rev: now, said: decidedSays(triaged, call, deps.now()) }
  }
  if (rewritten) {
    throw new Moved(
      `${call.name} was written again since that screen was drawn`,
      now,
      `It was written again ${dayOn(Date.parse(one.at), deps.now())}, after the version you were shown. The new version is here now: read it, then decide.`,
    )
  }
  // Answered already and with Tade: a second answer before it acted would be two.
  if (one.answered !== undefined) {
    return { did: false, rev: now, said: 'Answered already, and Tade is acting on it.' }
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

/** When the writing a revision names was written (`documentRev`); 0 where it does not say. */
function writtenAt(rev: string): number {
  const at = /^d([0-9a-z]+)\.[uad]$/.exec(rev)?.[1]
  return at === undefined ? 0 : Number.parseInt(at, 36)
}

/** That it was decided already, and that words sent with the press went nowhere. */
function decidedSays(triaged: Triage, call: DecideCall, now: number): string {
  const said = alreadyDecided(triaged, now)
  return call.said.trim() === ''
    ? said
    : `${said} Your words were not added: say them to Tade if they change anything.`
}
