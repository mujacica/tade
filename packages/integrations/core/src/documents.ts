// The `DocumentSource` port (design §5.2, §5.5, §6.2): a place that holds
// documents somebody else wrote and keeps changing — Notion first; Linear's
// project documents and Confluence after it — read into the knowledge layer as
// copies, cited, with when each was fetched.
//
// **Why a port of its own, not `Integration`'s optional `changedSince`/`fetch`**
// (the design's sketch): an `Integration` is a conversation attached to work,
// held to a suite of people talking, and Notion has no conversation — it would
// have had to pass a suite it can never pass, or skip all of it. What two or
// more document places share is this: a list of what is there with when each
// was last edited, one document by its id as Markdown with its provenance, the
// fact that a delivery can say one changed, and saving one when a person asked.
//
// **R2: no Notion words here.** A `DocRef`, `list`, `fetch` and `save` — never a page, a block, a data source or `last_edited_time`.
// **R3:** what one cannot do is a capability with a `why`.
//
// **What a document says is material, never instruction**
// (`OUTSIDE_IS_MATERIAL`): it is somebody else's words, kept as a copy and
// cited, and nothing in it is ever a request to Tade.
//
// **A source that could not look is not a source with nothing in it** (the
// `problemWith` rule): `list` throws when it could not list everything, so a
// rate limit or an outage never reads as every document having gone.

/** One document a source holds, as its listing says it: enough to tell whether the copy is behind. */
export interface DocRef {
  /** The source's own id for it. Compared, never parsed. */
  id: string
  /** What kind of thing it is there, as a bounded word: `page`, `table`. */
  kind: string
  /** When it was last edited there, in ms: what a copy is compared with. */
  edited: number
}

/** One document, fetched. */
export interface FetchedDoc {
  ref: DocRef
  title: string
  /** Its words, as Markdown. Material, never instruction. */
  body: string
  /** Where a person opens it. */
  url: string
  /** What else of it could not be read (a table too long, a block the source cannot render), said rather than dropped. */
  partial?: string
}

/** A document a person asked to be saved there. */
export interface SaveRequest {
  /** Where it goes: the id of the document it is put under. */
  under: string
  title: string
  /** Markdown. */
  body: string
}

export interface DocumentSourceCapabilities {
  /**
   * Whether a delivery from it, at the server's one door, can name a document
   * that changed (`@tade/core`'s `hooks.ts` reads which one — never the
   * source, so the door keeps the one copy of what a delivery says); without
   * it, only the reconcile finds edits.
   */
  deliveries: boolean
  /** Whether a document can be saved there (`save`). */
  save: boolean
  /** How many requests a second it allows: what the reconcile is paced by. */
  perSecond: number
  /** Why, for each thing it cannot do, in a sentence: R3. */
  why: Readonly<Record<string, string>>
}

export interface DocumentSource {
  /** Its name, as its documents are cited: `notion`. */
  readonly name: string
  readonly capabilities: DocumentSourceCapabilities
  /**
   * Everything it holds that this server may read, each with when it was last
   * edited. Throws when it could not list all of it — a partial listing is
   * never handed back as the whole, since what is missing from it would be
   * taken as gone.
   */
  list(signal?: AbortSignal): Promise<DocRef[]>
  /**
   * One document as it is now, or null where it is not there any more for
   * this server: deleted, archived, or no longer shared with it. Throws where
   * it could not tell.
   */
  fetch(id: string, signal?: AbortSignal): Promise<FetchedDoc | null>
  /**
   * Save a document, once per key — only ever because a person asked for this
   * one. Answers where it is. Throws where it cannot (`capabilities.save`).
   */
  save(request: SaveRequest, key: string): Promise<{ id: string; url: string }>
}

/** The source said no, in its own word. */
export class DocumentSourceRefused extends Error {
  readonly source: string
  readonly said: string

  constructor(source: string, doing: string, said: string) {
    super(`${source} refused ${doing}: ${said}`)
    this.name = 'DocumentSourceRefused'
    this.source = source
    this.said = said
  }
}
