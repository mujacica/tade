import { createHash } from 'node:crypto'
import { pictureProcessor } from '@tade/harnesses-core/fit'
import { THUMB_BYTES, THUMB_EDGE } from '@tade/protocol/attachments'
import { pictureType, type SaidPicture } from '@tade/web'

// A picture made small for the row under its message: the away view's
// `?thumb=1` and `tade/1`'s `attachment` read at `size=thumb`, so a list of
// screenshots costs a few kilobytes each, and the whole picture is sent only
// when somebody opens it.
//
// **Made off the window's thread**: by the one picture processor Tade already
// holds for fitting a picture to a model (`pictureProcessor`, pi-images'
// WebAssembly in a worker that exits when idle), and **never waited on past
// `THUMB_MS`** — the window answers keys four times a second. A picture it
// could not make small in time, or not at all, is answered as itself where it
// is no bigger than a small one may be, and otherwise not: `null`, which a
// page draws as its name.
//
// **Kept a little while, in memory alone**, by the bytes' own digest: a page
// that scrolls back past a row asks again, and nothing about it is written
// anywhere.

/** How long making one small is waited for. */
export const THUMB_MS = 4_000

/** How many small pictures are kept at once. */
const KEPT = 64

/** A small picture, with its pixels where they are known. */
export interface Thumb extends SaidPicture {
  width: number | null
  height: number | null
}

const kept = new Map<string, Thumb | null>()

/**
 * The picture made small, or null where it could not be and is too big to be its own small one.
 * Why the processor could not read it goes to `trouble`, once a picture, as what is made is kept.
 */
export async function thumbOf(
  picture: SaidPicture,
  trouble: (err: unknown) => void,
  ms = THUMB_MS,
  processor = pictureProcessor,
): Promise<Thumb | null> {
  const key = createHash('sha256').update(picture.bytes).digest('hex')
  if (kept.has(key)) return kept.get(key) ?? null
  const made = await small(picture, trouble, ms, processor)
  kept.set(key, made)
  if (kept.size > KEPT) kept.delete(kept.keys().next().value as string)
  return made
}

async function small(
  picture: SaidPicture,
  trouble: (err: unknown) => void,
  ms: number,
  processor: typeof pictureProcessor,
): Promise<Thumb | null> {
  const as = (): Thumb | null =>
    picture.bytes.length <= THUMB_BYTES ? { ...picture, width: null, height: null } : null
  let timer: NodeJS.Timeout | undefined
  try {
    const prepared = await Promise.race([
      processor().then((one) =>
        one.prepare(new Uint8Array(picture.bytes), picture.type, {
          maxWidth: THUMB_EDGE,
          maxHeight: THUMB_EDGE,
          // Base64's length: the bytes come to three quarters of it.
          maxBytes: Math.floor((THUMB_BYTES * 4) / 3),
        }),
      ),
      new Promise<undefined>((done) => {
        timer = setTimeout(() => done(undefined), ms)
        timer.unref()
      }),
    ])
    if (prepared === undefined) return as()
    const bytes = Buffer.from(prepared.data, 'base64')
    const type = pictureType(bytes)
    if (type === null || bytes.length > THUMB_BYTES) return as()
    const size = prepared.resized?.to ?? null
    return { type, bytes, width: size?.width ?? null, height: size?.height ?? null }
  } catch (err) {
    // A picture the processor could not read is drawn as its name, or as itself where it is small,
    // and why is said where somebody reads it: the page only shows a name.
    trouble(err)
    return as()
  } finally {
    clearTimeout(timer)
  }
}
