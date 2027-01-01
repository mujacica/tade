import { THUMB_BYTES } from '@tade/protocol/attachments'
import {
  DOCUMENT_READ_PIECE,
  DOCUMENT_TILE_PICTURES,
  DOCUMENT_TILE_WORDS,
  DOCUMENT_WORDS,
  DOCUMENTS_READ_PAGE,
  type DocumentPieceSaid,
  type DocumentSaid,
  type DocumentSmallSaid,
  type DocumentsSaid,
  type DocumentTileSaid,
} from '@tade/protocol/documents'
import {
  DOCUMENT_WHYS,
  type DocumentRow,
  PICTURE_NAME,
  type SaidPicture,
  type WebDocuments,
} from '@tade/web'
import type { WebDocumentReads } from '@tade/web/reads'

// The documents agents wrote, as `tade/1` reads them (`documents` and
// `document piece`, `@tade/protocol`'s `documents.ts`): **the very half this
// machine's own Away's `/api/documents` answers with** (`documentsFor`) — the
// same fold, the same folder checks, the same cleaning — said in the
// protocol's words, so a laptop's Away and a Tade Server's held Tade answer a
// phone the same way. Nothing here reads a file itself.
//
// **Fitted to a frame**: a list is one project's page of at most
// `DOCUMENTS_READ_PAGE`, shortened from its end where it is still too long and
// its `next` moved back; a piece is `DOCUMENT_READ_PIECE` bytes of the file,
// asked again at half where its cleaned words are still too long, never cut
// in the middle of a line.

const cut = (text: string, most: number) => (text.length > most ? text.slice(0, most) : text)

/**
 * A row of the page's, said as the protocol says one; `loose`, with the mark of a file beside them;
 * `gallery`, with the folder of pictures it stands for (`set`).
 */
export function documentSaid(
  row: DocumentRow,
  waiting: boolean,
  loose: boolean,
  gallery = false,
): DocumentSaid {
  const words = (said: DocumentRow['asked']) =>
    said === null || said === undefined ? null : cut(said.words, DOCUMENT_WORDS)
  return {
    task: row.task,
    name: row.name,
    title: row.title == null ? null : cut(row.title.words, 300),
    at: row.at,
    state: row.state,
    bytes: row.bytes,
    waiting,
    decided:
      row.decided === null
        ? null
        : { by: cut(row.decided.by, 120), approved: row.decided.approved, at: row.decided.at },
    asked: words(row.asked),
    summary: words(row.summary),
    rev: cut(row.rev, 64),
    ...(loose && row.loose === true ? { loose: true as const } : {}),
    ...(gallery && row.set
      ? { set: { name: cut(row.set.name, 300), pictures: row.set.pictures } }
      : {}),
  }
}

/** Why there is nothing, in the page's own words for it. */
const whySaid = (why: string | null): string | null =>
  why === null ? null : (DOCUMENT_WHYS[why as keyof typeof DOCUMENT_WHYS] ?? why).slice(0, 300)

/** How many bytes a body is once it rides in a frame: as UTF-8, escaped as a JSON string. */
const bytes = (body: string) => new TextEncoder().encode(JSON.stringify(body)).length

/** A picture made small, with its pixels where they are known (`web-thumbs.ts`). */
type Small = (
  picture: SaidPicture,
) => Promise<(SaidPicture & { width?: number | null; height?: number | null }) | null>

/**
 * The protocol's reads over this machine's own documents half; `small`, what makes a picture
 * small for the gallery (`document small`), as Away's own `/api/documents/small` is made.
 */
export function documentReads(
  half: () => WebDocuments | undefined,
  small?: Small,
): WebDocumentReads {
  return {
    async list(project, from, most, loose, gallery = false) {
      const documents = half()
      if (documents === undefined) return JSON.stringify(none(from, DOCUMENT_WHYS.off))
      // The half lists every project's, undecided first; one project's is a filter of it.
      const every: DocumentRow[] = []
      let waitingAll = 0
      for (let at = 0; ; ) {
        const page = await documents.list({ from: at, of: '' })
        if (page.why !== null) return JSON.stringify(none(from, whySaid(page.why)))
        if (at === 0) waitingAll = page.waiting
        every.push(...page.documents)
        at += page.documents.length
        if (page.documents.length === 0 || at >= page.all) break
      }
      const mine = every
        // The half sorts those waiting on the person first (`waitingDocuments`), and counts them.
        .map((row, at) => ({ row, waiting: at < waitingAll }))
        // The files beside them, last as the half sorts them, only to a device that reads their mark.
        // A picture beside them is listed only to a device that draws the gallery, which shows it
        // small (`document small`); any other reads words, and has none for it.
        .filter(
          ({ row }) =>
            (row.loose !== true || (loose && (gallery || !PICTURE_NAME.test(row.name)))) &&
            row.task.startsWith(`${project}/`),
        )
      const page = mine.slice(from, from + DOCUMENTS_READ_PAGE)
      const out = (kept: typeof page): DocumentsSaid => ({
        documents: kept.map(({ row, waiting }) => documentSaid(row, waiting, loose, gallery)),
        all: mine.length,
        waiting: mine.filter((one) => one.waiting).length,
        from,
        next: from + kept.length < mine.length ? from + kept.length : null,
        why: null,
      })
      let kept = page
      while (kept.length > 1 && bytes(JSON.stringify(out(kept))) > most)
        kept = kept.slice(0, Math.ceil(kept.length / 2))
      return JSON.stringify(out(kept))
    },

    async piece(task, name, from, file, most, loose) {
      const documents = half()
      if (documents === undefined) return JSON.stringify(nothing(from, DOCUMENT_WHYS.off))
      for (let size = DOCUMENT_READ_PIECE; ; size = Math.floor(size / 2)) {
        const got = await documents.piece({ task, name, from, file, most: size })
        const row = got.row
        const said: DocumentPieceSaid = {
          // Waiting is the list's to say; a piece says how it stands, and what was decided.
          document: row === null ? null : documentSaid(row, false, loose),
          words: got.words,
          from: got.from,
          next: got.next,
          bytes: got.bytes,
          file: cut(got.file, 64),
          why: whySaid(got.why),
        }
        const body = JSON.stringify(said)
        if (bytes(body) <= most) return body
        // Its words cleaned and escaped past a frame: a smaller piece, down to a line's worth.
        if (size <= 1024) return JSON.stringify(nothing(from, DOCUMENT_WHYS['long line']))
      }
    },

    async tile(task, name) {
      const documents = half()
      const said = (tile: DocumentTileSaid) => JSON.stringify(tile)
      if (documents === undefined) return said({ words: '', pictures: [], why: DOCUMENT_WHYS.off })
      const got = await documents.tile({ task, name })
      return said({
        words: cut(got.words, DOCUMENT_TILE_WORDS),
        pictures: got.pictures.filter((one) => one.length <= 300).slice(0, DOCUMENT_TILE_PICTURES),
        why: whySaid(got.why),
      })
    },

    async small(task, name) {
      const documents = half()
      const none = (why: string): string => {
        const said: DocumentSmallSaid = {
          type: null,
          bytes: 0,
          data: '',
          width: null,
          height: null,
          why: why.slice(0, 300),
        }
        return JSON.stringify(said)
      }
      if (documents === undefined) return none(DOCUMENT_WHYS.off)
      // As the page's own route asks it: the document's file, by its own name in its folder.
      const src = encodeURIComponent(name.split('/').at(-1) ?? '')
      const got = await documents.picture({ task, name, src })
      if (got.why !== null) return none(whySaid(got.why) ?? DOCUMENT_WHYS.unread)
      const whole: SaidPicture & { width?: number | null; height?: number | null } = {
        type: got.type,
        bytes: Buffer.from(got.data, 'base64'),
      }
      const made = small === undefined ? whole : await small(whole)
      // One that could not be made small enough to ride in one frame is its name on the tile.
      if (made === null || made.bytes.length > THUMB_BYTES) return none(DOCUMENT_WHYS['too big'])
      const said: DocumentSmallSaid = {
        type: made.type,
        bytes: made.bytes.length,
        data: Buffer.from(made.bytes).toString('base64'),
        width: made.width ?? null,
        height: made.height ?? null,
        why: null,
      }
      return JSON.stringify(said)
    },
  }
}

function none(from: number, why: string | null): DocumentsSaid {
  return { documents: [], all: 0, waiting: 0, from, next: null, why }
}

function nothing(from: number, why: string): DocumentPieceSaid {
  return { document: null, words: '', from, next: null, bytes: 0, file: '', why }
}
