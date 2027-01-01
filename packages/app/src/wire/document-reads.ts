import { THUMB_BYTES } from '@tade/protocol/attachments'
import {
  DOCUMENT_CAPTIONS_PIECE,
  DOCUMENT_FILE_PIECE,
  DOCUMENT_HANDED_PAGE,
  DOCUMENT_READ_PIECE,
  DOCUMENT_TILE_PICTURES,
  DOCUMENT_TILE_WORDS,
  DOCUMENT_VERSIONS_PAGE,
  DOCUMENT_WORDS,
  DOCUMENTS_READ_PAGE,
  type DocumentCaptionsSaid,
  type DocumentFileSaid,
  type DocumentFilesSaid,
  type DocumentHanded,
  type DocumentPieceSaid,
  type DocumentSaid,
  type DocumentSmallSaid,
  type DocumentsSaid,
  type DocumentTileSaid,
  type DocumentVersionsSaid,
} from '@tade/protocol/documents'
import { DOCUMENT_DOWNLOAD_PIECE, type DocumentDownloadSaid } from '@tade/protocol/pages'
import {
  DOCUMENT_WHYS,
  type DocumentRow,
  documentsWanted,
  FILM_NAME,
  noVersions,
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
 * The reads whose answer is a file's bytes as base64. Any other answer has the paths taken out of
 * its words before it leaves; bytes carry none, and one letter changed in them is a broken film.
 */
export const BASE64_READS: ReadonlySet<string> = new Set([
  'attachment',
  'document small',
  'document file',
  'document download',
  'gate picture',
])

/** One part of a document's file from `from` on, as base64, or why there is none, in words. */
async function partOf(
  documents: WebDocuments | undefined,
  wanted: { task: string; name: string; any?: boolean },
  from: number,
  file: string,
  most: number,
): Promise<{ bytes: number; data: string; file: string } | string> {
  if (documents === undefined) return DOCUMENT_WHYS.off
  const one = await documents.ranged(wanted)
  if (one === null) return DOCUMENT_WHYS.none
  const moved = file !== '' && file !== one.file
  const parts: Buffer[] = []
  try {
    if (moved || from >= one.bytes) await one.close()
    else {
      const to = Math.min(from + most, one.bytes) - 1
      for await (const part of one.read(from, to)) parts.push(part)
    }
  } catch (err) {
    one.failed(err)
    return DOCUMENT_WHYS.unread
  }
  if (moved) return DOCUMENT_WHYS.moved
  return { bytes: one.bytes, data: Buffer.concat(parts).toString('base64'), file: one.file }
}

/**
 * A part of any document's own bytes (`document download`): the file the page's Download sends,
 * found and confined by the same half (`wholeOf`), as it is and never cleaned. Null is a name that
 * is none.
 */
export async function downloadPart(
  documents: WebDocuments | undefined,
  asked: { task: string; name: string; from: number; file: string | null },
): Promise<DocumentDownloadSaid | null> {
  const { task, name, from } = asked
  if (documentsWanted('file', new URLSearchParams({ task, name })) === null) return null
  const wanted = { task, name, any: true }
  const part = await partOf(documents, wanted, from, asked.file ?? '', DOCUMENT_DOWNLOAD_PIECE)
  return typeof part === 'string'
    ? { from, bytes: 0, data: '', file: '', why: part }
    : { from, ...part, why: null }
}

/**
 * The protocol's reads over this machine's own documents half; `small`, what makes a picture
 * small for the gallery (`document small`), as Away's own `/api/documents/small` is made.
 */
export function documentReads(
  half: () => WebDocuments | undefined,
  small?: Small,
): WebDocumentReads {
  /** One piece of a document's words, or of what a version of it was. */
  async function pieced(
    of: { task: string; name: string; version?: string },
    from: number,
    file: string,
    most: number,
    loose: boolean,
  ): Promise<string> {
    const documents = half()
    if (documents === undefined) return JSON.stringify(nothing(from, DOCUMENT_WHYS.off))
    for (let size = DOCUMENT_READ_PIECE; ; size = Math.floor(size / 2)) {
      const got = await documents.piece({ ...of, from, file, most: size })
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
  }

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

    piece: (task, name, from, file, most, loose) => pieced({ task, name }, from, file, most, loose),

    version: (task, name, version, from, file, most) =>
      pieced({ task, name, version }, from, file, most, false),

    async versions(task, name, from, most) {
      const documents = half()
      const got = (await documents?.versions({ task, name })) ?? noVersions('off')
      const page = got.versions.slice(from, from + DOCUMENT_VERSIONS_PAGE).map((one) => ({
        id: one.id,
        n: one.n,
        at: one.at,
        bytes: one.bytes,
        said: one.said === null ? null : cut(one.said.words, DOCUMENT_WORDS),
      }))
      const out = (kept: typeof page): DocumentVersionsSaid => ({
        versions: kept,
        all: got.versions.length,
        now: got.now,
        refresh: got.refresh,
        from,
        next: from + kept.length < got.versions.length ? from + kept.length : null,
        why: whySaid(got.why),
      })
      let kept = page
      while (kept.length > 1 && bytes(JSON.stringify(out(kept))) > most)
        kept = kept.slice(0, Math.ceil(kept.length / 2))
      return JSON.stringify(out(kept))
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

    async file(task, name, from, file) {
      const none = (why: string): string => {
        const said: DocumentFileSaid = { type: null, from, bytes: 0, data: '', file: '', why }
        return JSON.stringify(said)
      }
      const part = await partOf(half(), { task, name }, from, file, DOCUMENT_FILE_PIECE)
      if (typeof part === 'string') return none(part)
      const said: DocumentFileSaid = {
        type: FILM_NAME.test(name) ? 'video/mp4' : 'application/pdf',
        from,
        ...part,
        why: null,
      }
      return JSON.stringify(said)
    },

    async captions(task, name, from) {
      const documents = half()
      const words = (await documents?.captions({ task, name })) ?? ''
      const end = from + DOCUMENT_CAPTIONS_PIECE
      const said: DocumentCaptionsSaid = {
        words: words.slice(from, end),
        from,
        next: end < words.length ? end : null,
        why: documents === undefined ? DOCUMENT_WHYS.off : null,
      }
      return JSON.stringify(said)
    },

    async files(task, name, from, most) {
      const documents = half()
      const got = (await documents?.files({ task, name })) ?? { files: [], sources: [], why: 'off' }
      const handed = (row: (typeof got.files)[number], source: boolean): DocumentHanded => ({
        // Waiting is the list's to say, as it is of a piece.
        ...documentSaid(row, false, true, true),
        ...(row.poster === undefined || row.poster.length > 300 ? {} : { poster: row.poster }),
        ...(row.seconds === undefined ? {} : { seconds: row.seconds }),
        ...(source ? { source: true as const } : {}),
      })
      const every = [
        ...got.files.map((row) => handed(row, false)),
        ...got.sources.map((row) => handed(row, true)),
      ]
      const out = (kept: DocumentHanded[]): DocumentFilesSaid => ({
        files: kept,
        all: every.length,
        sources: got.sources.length,
        from,
        next: from + kept.length < every.length ? from + kept.length : null,
        why: whySaid(got.why),
      })
      let kept = every.slice(from, from + DOCUMENT_HANDED_PAGE)
      while (kept.length > 1 && bytes(JSON.stringify(out(kept))) > most)
        kept = kept.slice(0, Math.ceil(kept.length / 2))
      return JSON.stringify(out(kept))
    },
  }
}

function none(from: number, why: string | null): DocumentsSaid {
  return { documents: [], all: 0, waiting: 0, from, next: null, why }
}

function nothing(from: number, why: string): DocumentPieceSaid {
  return { document: null, words: '', from, next: null, bytes: 0, file: '', why }
}
