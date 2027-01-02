import { isPage, scratchSaid, type TadeEvent, unsentSaid } from '@tade/core'
import { withoutCredentials } from '@tade/web'
import { eventTell, refusalTold } from '../inbox.ts'
import { withTranscript } from '../model.ts'
import { aboutEvent, type NoticeFacts, type NoticeText } from '../notices.ts'
import { tadeDid, tadeTrouble } from '../transcript.ts'
import { type Wiring, why } from './context.ts'
import { offerLeftovers } from './leftovers.ts'
import { knownHere } from './web-lanes.ts'

// A document handed over, told to the orchestrator now (`eventTell`).
//
// A free function over the wiring rather than a method on `Orchestrator`,
// which is at its budget, and because what it decides is small: told now,
// or kept as news — while there is no orchestrator yet to tell, and when a
// tell did not reach it — so the document goes with the next thing somebody
// says rather than nowhere. A tell that failed is said on screen too:
// nothing goes wrong silently, and a document waiting on the person is the
// last thing that may.

/**
 * What a journal line needs the orchestrator for now rather than as news, told:
 * a document handed over (`eventTell`), or what an agent left unfixed
 * (`offerLeftovers`). Whether it was, so the rest can wait as news.
 */
export function tellNow(wire: Wiring, orchestrator: Tellable, event: TadeEvent): boolean {
  // An agent that could not reach Tade is said on screen too, mended or not:
  // it is the one thing that went wrong without a word for four hours.
  if (event.type === 'agent_unheard') sayUnheard(wire, event)
  // An agent whose model calls are refused does nothing, and looks busy: said on screen too.
  const refused = refusalTold(event)
  if (refused)
    wire.put(withTranscript(wire.state, tadeDid(wire.state.transcript, refused, wire.now())))
  // Where a removed task's unfinished work was saved, or that its temporary
  // folder was kept and why: nothing looks at either again by itself.
  const scratch = scratchSaid(event)
  if (scratch)
    wire.put(withTranscript(wire.state, tadeDid(wire.state.transcript, scratch, wire.now())))
  // Words for an agent that were not said to it: waiting, perhaps typed, or lost.
  const unsent = unsentSaid(event, (words) =>
    withoutCredentials(words, knownHere(wire, wire.opts.config)),
  )
  if (unsent)
    wire.put(withTranscript(wire.state, tadeDid(wire.state.transcript, unsent, wire.now())))
  // A refusal is told of whatever line said it: nothing once its task is over.
  const about: NoticeFacts =
    refused && event.task ? { about: [{ kind: 'task', task: event.task }] } : aboutEvent(event)
  const told = eventTell(event, wire.live?.queueFacts().events ?? [], () =>
    knownHere(wire, wire.opts.config),
  )
  if (told) {
    const summary =
      (event.type === 'document_ready' || event.type === 'task_done') &&
      !isPage(String(event.detail.produces ?? ''))
        ? ' If you ask the person to decide about this document, give them an executive summary in the conversation — findings, options and your recommendation — and pass it as summary to tade_ask on their Inbox item.'
        : ''
    tellOrKeep(wire, orchestrator, told + summary, 'a document was handed over', about)
  } else if (event.type === 'leftovers_reported') offerLeftovers(wire, orchestrator, event)
  else return false
  return true
}

/** An agent that could not reach Tade, in the window's transcript, in Tade's own words. */
function sayUnheard(wire: Wiring, event: TadeEvent): void {
  const mended = typeof event.detail.mended === 'string' ? event.detail.mended : null
  const said = mended
    ? `${event.task} could not reach Tade — every Tade call it made was refused — so it was ${mended}.`
    : `${event.task} cannot reach Tade: every Tade call it makes is refused, and it could not be mended${typeof event.detail.error === 'string' ? ` (${event.detail.error})` : ''}. Stop it and start it again.`
  wire.put(withTranscript(wire.state, tadeTrouble(wire.state.transcript, said, wire.now())))
}

/** What telling needs of the orchestrator: whether it is there, and its two channels. */
export interface Tellable {
  readonly started: boolean
  /** Settles once it is sent, or held until it can be (`Notices`). */
  tell(text: NoticeText, facts?: NoticeFacts): Promise<void>
  note(text: string, facts?: NoticeFacts): void
}

/**
 * Tell it now, or keep it as news where it cannot be told, saying why on
 * screen. `what` is what was being told, in a clause: a document, a schedule
 * that came due, what a watch found.
 */
export function tellOrKeep(
  wire: Wiring,
  orchestrator: Tellable,
  text: string,
  what = 'a document was handed over',
  /** What it is about, so it is not said once that is settled. */
  facts: NoticeFacts = {},
): void {
  if (!orchestrator.started) {
    orchestrator.note(text, facts)
    return
  }
  void orchestrator.tell(text, facts).catch((err) => {
    orchestrator.note(text, facts)
    const said = `Could not tell the orchestrator ${what} (${why(err)}), so it goes with the next thing you say.`
    wire.put(withTranscript(wire.state, tadeTrouble(wire.state.transcript, said, wire.now())))
  })
}
