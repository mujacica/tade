import {
  type AnnotateCall,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type WebActing,
} from '@tade/web'
import { type DocumentDeps, documentsOf } from '@tade/workbench'
import { forDocument } from '../comments.ts'
import { type ActingDeps, after, onTask } from './web-acting.ts'
import { documentName } from './web-documents.ts'

// The window's end of Send all on a document's pane (`annotate`): every comment
// written on the passages of a document, said to the task that wrote it as
// **one** message.
//
// **Said by `comments.ts`, as the window's own Send says it** (`forDocument`):
// each passage quoted as the person selected it on the page, their words under
// it. A passage is the page's drawing of the document — what was laid out and
// cleaned of keys before it was shown — so it is quoted as *their selection*,
// never as the document's bytes, and nothing here opens the file: the document
// is found in the journal by its task and name, as `decide` finds it, and a
// writing other than the one the page showed (`written`) is refused, because a
// passage of the old one may not be in it.
//
// **The door is `steer`'s**, as `review`'s is: an agent is running on the task
// and its harness can take a message, or nothing goes; and it writes no line
// of its own — `web_did` is the record, and the words are in the conversation
// the agent read them in.

export type AnnotateActing = Pick<WebActing, 'annotate'>

export interface AnnotateDeps extends Pick<ActingDeps, 'seen' | 'steering'> {
  tade: Pick<ActingDeps['tade'], 'steerAgent'>
  work: DocumentDeps & { home: string }
}

export function annotateActing(deps: AnnotateDeps): AnnotateActing {
  return { annotate: (call) => annotate(deps, call) }
}

async function annotate(deps: AnnotateDeps, call: AnnotateCall): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    if (facts.agents === 0) throw new NotOffered(`no agent is running on ${call.task}`)
    const how = deps.steering(call.task)
    if (how.how === null) throw new NotOffered(how.why)
    const one = (await documentsOf(deps.work)).findLast(
      (each) => each.task === call.task && documentName(deps.work.home, each) === call.name,
    )
    if (one === undefined) {
      throw new NotThere(`there is no document of ${call.task} called ${call.name}`)
    }
    if (one.state !== 'written') {
      throw new NotOffered(`there is no file of ${call.name} to comment on`)
    }
    if ((Date.parse(one.at) || 0) !== call.written) {
      throw new Moved(`${call.name} was written again since that screen was drawn`, after(facts))
    }
    // Exactly as selected and as typed: nothing here trims, tidies or rewords either.
    const message = forDocument(call.passages, call.name, 'desk')
    const count = `${call.passages.length} comment${call.passages.length === 1 ? '' : 's'}`
    try {
      await deps.tade.steerAgent(call.task, message)
    } catch (err) {
      throw new Moved(err instanceof Error ? err.message : String(err), after(facts))
    }
    return {
      did: true,
      rev: after(facts),
      said: how.how === 'now' ? `sent its agent ${count}` : `sent its agent ${count}, ${how.how}`,
    }
  })
}
