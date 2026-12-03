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

// The window's end of what a page decides about a document: the person's own
// decision, written down by the door `tade_document_triage` writes one through
// (`triageDocument`), as theirs. What is read again at the act is the journal:
// the document is still the writing that was on the screen and nobody has
// decided about it since.
//
// **An approval starts nothing here.** It is a line, and work somebody planned
// to wait for it starts by the queue's own rule once the document's task has
// finished. An agent that handed the document over and waits is told what was
// decided, in a message into the turn it is in, and only where it is running.

/** The doors this needs past the ones every verb has. */
export interface DecideDoors extends DocumentDeps {
  home: string
}

/** What is written down where a button alone says it. */
const WORDS = { approve: 'Approved', nothing: 'Nothing follows' } as const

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
  if (call.decision !== 'nothing' && one.state !== 'written') {
    throw new NotOffered(`there is no file of ${call.name} to decide about`)
  }
  const words = call.said.trim()
  // Answering is being told: where its agent cannot be, nothing is written down.
  if (call.decision === 'answer') await toldIt(deps, call, words)
  const decided = await triageDocument(deps.work, {
    task: call.task,
    path: one.path,
    decided: call.decision === 'answer' ? words : words || WORDS[call.decision],
    by: 'person',
    approved: call.decision === 'approve',
  })
  const told = call.decision !== 'answer' && !one.finished && (await toldOf(deps, call, words))
  return { did: true, rev: revOf(decided), said: saidOf(call, told) }
}

const revOf = (one: Document): string =>
  documentRev({ at: Date.parse(one.at) || 0, decided: one.triaged })

/** Say it to its agent; a refusal in words where no agent is there to hear it. */
async function toldIt(deps: ActingDeps, call: DecideCall, words: string): Promise<void> {
  const facts = deps.seen(call.task)
  if (facts === null || facts.agents === 0) {
    throw new NotOffered(`no agent is running on ${call.task}`)
  }
  const how = deps.steering(call.task)
  if (how.how === null) throw new NotOffered(how.why)
  try {
    await deps.tade.steerAgent(call.task, words)
  } catch (err) {
    throw new Moved(err instanceof Error ? err.message : String(err), call.was)
  }
}

/** Tell the agent that waits what was decided. Whether it heard: the decision stands either way. */
async function toldOf(deps: ActingDeps, call: DecideCall, words: string): Promise<boolean> {
  const decided =
    call.decision === 'approve'
      ? `The person approved ${call.name}.`
      : `The person read ${call.name} and decided that nothing follows from it.`
  try {
    await toldIt(deps, call, words === '' ? decided : `${decided} They said: ${words}`)
    return true
  } catch (err) {
    if (err instanceof NotOffered || err instanceof Moved) return false
    throw err
  }
}

function saidOf(call: DecideCall, told: boolean): string {
  if (call.decision === 'answer') return 'told its agent, and written down'
  const done = call.decision === 'approve' ? 'approved' : 'written down: nothing follows'
  return told ? `${done}, and its agent was told` : done
}
