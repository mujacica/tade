import { readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { createNodePiImages } from '@earendil-works/pi-durable/images/pi-images/node'
import {
  DEFAULT_IMAGE_LIMITS,
  type ImageProcessor,
  type PreparedImage,
} from '@earendil-works/pi-durable/tools'

// Pictures shrunk to what a model takes. A Retina screenshot is routinely 3000 px wide, and the
// providers take 2000x2000 at most: Claude Code shrinks one itself when it reads it, Pi Durable's
// `read` only when it is given a processor — without one it refused, and a durable agent could
// not see most of what was pasted to it. pi-images is WebAssembly Pi Durable itself depends on —
// nothing native, nothing a release has to build — and it runs in a worker thread that starts on
// the first picture and exits 30 s after the last, so nothing holds its memory between pictures
// and nobody's event loop waits on it.

/** The one processor in this process: what Pi Durable's `read` is given, and what fits a copy. */
export function pictureProcessor(): Promise<ImageProcessor> {
  made ??= createNodePiImages()
  return made
}

let made: Promise<ImageProcessor> | undefined

/**
 * A processor of its own, on the calling thread: what a picture the shared one failed is prepared
 * again with (`healRead`), so a worker that died is not asked twice. Its instance goes a second
 * after its last picture.
 */
export function ownProcessor(): Promise<ImageProcessor> {
  return createNodePiImages({ worker: false })
}

/** How long a copy is waited for: somebody is waiting for their message to go. */
export const FIT_MS = 10_000

/**
 * A copy of the picture at `path` that fits a model, written beside it as
 * `<name>.fitted.<png|jpg>`, for a harness that cannot shrink one itself: its
 * path, or null where the picture fits as it is or is not one a processor can
 * decode. Throws where it could not look — the file unreadable, the copy not
 * written, no answer in `ms` — so whoever hands the picture on says so rather
 * than passing a refusal off as a picture that fitted.
 */
export async function fittingCopy(
  path: string,
  ms = FIT_MS,
  processor: Promise<ImageProcessor> = pictureProcessor(),
): Promise<string | null> {
  if (!TYPES[extname(path).toLowerCase()]) return null
  const prepared = await pictureForModel(await readFile(path), path, ms, processor)
  if (!prepared || !changed(prepared)) return null
  const copy = join(
    dirname(path),
    `${basename(path, extname(path))}.fitted.${prepared.mimeType === 'image/jpeg' ? 'jpg' : 'png'}`,
  )
  await writeFile(copy, Buffer.from(prepared.data, 'base64'), { mode: 0o600 })
  return copy
}

/**
 * The picture in `bytes` as a model takes it, shrunk where it is too big, by the kind its
 * `name` says it is; null for a name that is no picture's, and bytes that cannot be decoded.
 * Throws where there is no answer in `ms`.
 */
export async function pictureForModel(
  bytes: Uint8Array,
  name: string,
  ms = FIT_MS,
  processor: Promise<ImageProcessor> = pictureProcessor(),
): Promise<PreparedImage | null> {
  const mimeType = TYPES[extname(name).toLowerCase()]
  if (!mimeType) return null
  let timer: NodeJS.Timeout | undefined
  try {
    const prepared = await Promise.race([
      processor.then((one) => one.prepare(bytes, mimeType, DEFAULT_IMAGE_LIMITS)),
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error(`not shrunk within ${ms / 1000} s`)), ms)
        timer.unref()
      }),
    ])
    return prepared ?? null
  } finally {
    clearTimeout(timer)
  }
}

/** Whether preparing made a different picture: smaller, or another format. */
function changed(prepared: PreparedImage): boolean {
  return prepared.resized !== undefined || prepared.convertedFrom !== undefined
}

/** What a picture is, by its extension: the formats a processor reads. */
const TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
}
