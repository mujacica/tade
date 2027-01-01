import type { Document } from '@tade/core'
import {
  type AnnotateCall,
  type From,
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
import { type SendDeps, sendTo } from './web-send.ts'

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
// **The door is `review`'s** (`web-send.ts`): `steer`'s while an agent is
// running on the task, and where it has stopped — the task finished, say — the
// message it is opened again with, where it left off, if it was told something
// before; never the first thing an agent is told. It writes no line of its
// own — `web_did` is the record, and the words are in the conversation the
// agent read them in.

export type AnnotateActing = Pick<WebActing, 'annotate'>

export interface AnnotateDeps extends Pick<ActingDeps, 'seen'>, SendDeps {
  work: DocumentDeps & { home: string }
  /** As the page listed them (`documentsListed`); the journal's where absent or null. */
  documents?: (() => Promise<readonly Document[] | null>) | undefined
}

export function annotateActing(deps: AnnotateDeps): AnnotateActing {
  return { annotate: (call, from) => annotate(deps, call, from) }
}

async function annotate(deps: AnnotateDeps, call: AnnotateCall, from: From): Promise<Outcome> {
  return onTask(deps, call, async (facts) => {
    const listed = (await deps.documents?.()) ?? (await documentsOf(deps.work))
    const one = listed.findLast(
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
    return sendTo(deps, call.task, facts, from, message, count)
  })
}
