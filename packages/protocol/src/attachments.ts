import { z } from 'zod'

// What went with a message, as `tade/1` says it (capability `attachments`):
// the pictures and files said with the person's words to an orchestrator, and
// the pictures sent to an agent, each drawn by a device as a small picture
// under its message that opens whole — as the away view's page draws them.
//
// **Named on the line, asked for by a read.** A `said` line of an
// orchestrator's conversation carries `Message.files` — each one's `id`, its
// name and whether it is a picture — to a device whose hello says
// `attachments`, and to no other. The bytes are the `attachment` read's
// (`place.ts`'s `READS`), for the machine's own place (`here`): `task` is
// `here` for a file of an orchestrator's conversation, or an agent's task for
// a picture sent to it, whose id is the work read's `<n>-<at>` and whose
// record the read's query names (`record=`), as the page's own route asks.
//
// **A small one in one frame, the whole one in pieces.** `size=thumb` answers
// the picture made small on the machine that holds it — at most
// `THUMB_EDGE` pixels on its long side, re-encoded, under `THUMB_BYTES` — so a
// list of messages costs a few kilobytes each. `size=whole` answers the
// picture's own bytes from `from` on, `ATTACHMENT_PIECE` of them at most, and
// says how many there are, so a device asks again from where it got to: only
// once the picture is opened.
//
// **No path crosses either way**: an id is only ever looked up in the
// conversation or the agent's record that said it, and a file Tade did not
// write for it is answered as nothing (`why: 'gone'`).
//
// **A thread's line names its files too** (`threads.ts`'s `ThreadLineSaid.files`):
// the same shape, its ids the 24 hex a device's handed file was given, read
// with the same `attachment` read of `here` — looked up only among the thread
// lines that name that id. One that is no picture is read `whole` too, as
// `application/octet-stream`: a device saves or shares it under the name its line
// says, and never draws it. An older machine answers it `gone`.

/** The most pixels a small picture is on its long side: twice the 160–240 px it is drawn at, for a sharp screen. */
export const THUMB_EDGE = 480

/** The most bytes of a small picture: one read's answer, as base64, well inside a frame. */
export const THUMB_BYTES = 36 * 1024

/** The most bytes of a whole picture one read carries: base64 of it fits `READ_MOST`. */
export const ATTACHMENT_PIECE = 40 * 1024

/** The most files said with one message: the page's `FILES_BOUND`. */
export const FILES_MOST = 10

/**
 * **A device hands a file over in pieces** (capability `hands`): a `hand` frame carries `HAND_PIECE`
 * bytes of it at a time, as standard base64, from where the last one ended; the last piece says
 * `last`, and its `handed` answer names the id the machine kept it by — the 24 hex its away view's
 * `/api/ask/file` gives, the same file twice the same id. A `say` then names those ids in `files`,
 * as a page's message does. Nothing is a path either way, and a file past `HAND_MOST` is refused.
 */
export const HAND_PIECE = 40 * 1024

/** The most bytes of one file handed over: the page's `FILE_BYTES`. */
export const HAND_MOST = 10 * 1024 * 1024

/** A handed file's id: the first of a digest (`FILE_ID`). */
export const HANDED_ID = /^[0-9a-f]{24}$/

/**
 * A file's id of either kind a message names: `<when>-<n>-<which>`, its line in
 * an orchestrator's conversation, or 24 hex — a file handed over for words in
 * a thread (`/api/ask/file`), looked up only among the thread lines that name it.
 */
export const SAID_FILE_ID = /^(?:\d{1,15}-\d{1,6}-\d{1,4}|[0-9a-f]{24})$/

/** One file said with a message: asked for by its `id`, never a path. */
export const AttachmentFile = z.strictObject({
  /** `<when>-<n>-<which>` in a conversation, or a thread's handed file's 24 hex (`SAID_FILE_ID`). */
  id: z.string().regex(SAID_FILE_ID),
  /** Its own name, as it was handed over. */
  name: z.string().min(1).max(200),
  /** Whether it is a picture a device may draw (png, jpeg, gif, webp); otherwise it is named. */
  picture: z.boolean(),
})
export type AttachmentFile = z.infer<typeof AttachmentFile>

/** The files on a `said` line's message, for a device whose hello says `attachments`. */
export const AttachmentFiles = z.array(AttachmentFile).max(FILES_MOST)

/** What an `attachment` read asks: which picture, how big, and from where in it. */
export interface AttachmentWanted {
  id: string
  size: 'thumb' | 'whole'
  /** Where in the whole picture's bytes this piece begins. */
  from: number
  /** The agent's record its id is good for: an agent's picture only. */
  record: string | null
}

/** An id of any kind: a conversation's or a thread's file, or an agent's picture by `<n>-<at>`. */
const ID = /^(?:\d{1,15}-\d{1,6}-\d{1,4}|[0-9a-f]{24}|\d{1,15}-\d{1,3})$/

/**
 * What an `attachment` read's query asks — `id`, `size`, and `from` for a
 * piece of a whole one, `record` for an agent's — or null for anything else.
 */
export function attachmentWanted(task: string, query: string): AttachmentWanted | null {
  const asked = new URLSearchParams(query)
  const known = new Set(['id', 'size', 'from', 'record'])
  if ([...asked.keys()].some((key) => !known.has(key) || asked.getAll(key).length > 1)) return null
  const id = asked.get('id') ?? ''
  const size = asked.get('size') ?? 'thumb'
  const from = asked.get('from') ?? '0'
  const record = asked.get('record')
  if (!ID.test(id) || (size !== 'thumb' && size !== 'whole') || !/^\d{1,12}$/.test(from))
    return null
  if (size === 'thumb' && from !== '0') return null
  // A conversation's file is `here`'s and names no record; an agent's names its record.
  const agents = task !== 'here'
  if (agents !== (record !== null)) return null
  if (record !== null && !/^[\w-]{1,64}$/.test(record)) return null
  if (agents !== /^\d{1,15}-\d{1,3}$/.test(id)) return null
  return { id, size, from: Number(from), record }
}

/** An `attachment` read's answer: a piece of the picture as base64, or why there is none. */
export const AttachmentSaid = z.strictObject({
  id: z.string().max(40),
  size: z.enum(['thumb', 'whole']),
  /**
   * `image/png`, `image/jpeg`, `image/gif` or `image/webp`, or `application/octet-stream` for a file
   * of a thread that is no picture, read whole and only to be saved; null where there is none.
   */
  type: z.string().max(40).nullable(),
  /** Where this piece begins in its picture's bytes; always 0 for a small one. */
  from: z.int().nonnegative(),
  /** How many bytes the picture is: the small one's, or the whole one's. */
  bytes: z.int().nonnegative(),
  /** This piece, as standard base64; empty where there is none. */
  data: z.string().max(Math.ceil((ATTACHMENT_PIECE * 4) / 3) + 4),
  /** Its pixels, where the machine knows them: null where it was small enough to send as it was. */
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  /**
   * Why there is none: `gone` (not kept, or never one Tade wrote), `off`
   * (talking from away is off there), `unread` (it could not be read now).
   */
  why: z.enum(['gone', 'off', 'unread']).nullable(),
})
export type AttachmentSaid = z.infer<typeof AttachmentSaid>

/** An answer with no picture in it. */
export function noAttachment(
  wanted: Pick<AttachmentWanted, 'id' | 'size' | 'from'>,
  why: 'gone' | 'off' | 'unread',
): AttachmentSaid {
  return {
    id: wanted.id,
    size: wanted.size,
    type: null,
    from: wanted.from,
    bytes: 0,
    data: '',
    width: null,
    height: null,
    why,
  }
}

/** The answer for `bytes` of a picture: the piece `wanted` asks for, as base64. */
export function attachmentOf(
  wanted: Pick<AttachmentWanted, 'id' | 'size' | 'from'>,
  picture: { type: string; bytes: Uint8Array; width?: number; height?: number },
): AttachmentSaid {
  const piece = picture.bytes.subarray(wanted.from, wanted.from + ATTACHMENT_PIECE)
  return {
    id: wanted.id,
    size: wanted.size,
    type: picture.type,
    from: Math.min(wanted.from, picture.bytes.length),
    bytes: picture.bytes.length,
    data: Buffer.from(piece).toString('base64'),
    width: picture.width ?? null,
    height: picture.height ?? null,
    why: null,
  }
}
