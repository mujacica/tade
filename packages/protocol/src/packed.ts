import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { type BoxExtras, BoxExtras as BoxExtrasSchema, CALLED_MOST } from './node.ts'

// What a boxed agent is told and lent (`BoxExtras`), packed to ride in one
// `launch`: Tade's agent prompt and the extensions' tool list are tens of
// kilobytes of English and JSON, near a frame's whole 64 KiB, and deflated
// they are a fifth of that. Only the server and its nodes pack and unpack,
// never a device's page, so this is the one module of the protocol that
// imports Node.

/** The most a packed `extras` may be (`Launch.extras`). */
export const PACKED_MOST = 56_000

/** Extras packed for a `launch`; thrown, in words, where even packed they would not fit one. */
export function packExtras(extras: BoxExtras): string {
  const json = JSON.stringify(BoxExtrasSchema.parse(extras))
  const packed = deflateRawSync(Buffer.from(json, 'utf8'), { level: 9 }).toString('base64')
  if (packed.length > PACKED_MOST)
    throw new Error(
      `what the agent is told and lent is ${json.length} characters, ${packed.length} packed, past the ${PACKED_MOST} one launch can carry to a box`,
    )
  return packed
}

/** Extras unpacked from a `launch`, read as `BoxExtras` before anything believes them. */
export function unpackExtras(packed: string): BoxExtras {
  let json: unknown
  try {
    // Bounded: a packed launch cannot unpack to more than what a box is given.
    const text = inflateRawSync(Buffer.from(packed, 'base64'), {
      maxOutputLength: 2_000_000,
    }).toString('utf8')
    json = JSON.parse(text)
  } catch (cause) {
    throw new Error(`its extras could not be unpacked: ${(cause as Error).message}`)
  }
  const read = BoxExtrasSchema.safeParse(json)
  if (!read.success)
    throw new Error(`its extras are not a box's: ${read.error.issues[0]?.message ?? 'wrong shape'}`)
  return read.data
}

/**
 * A tool's answer, cut to what one `called` frame carries (`CALLED_MOST`), as
 * it is written out — so newlines and quotes count twice — and saying how
 * much was left out, so the agent knows it read part of it.
 */
export function fitCalled(text: string): string {
  if (JSON.stringify(text).length <= CALLED_MOST) return text
  let low = 0
  let high = text.length
  // The longest start of it that fits once it is written out.
  while (low < high) {
    const keep = Math.ceil((low + high) / 2)
    if (JSON.stringify(text.slice(0, keep)).length <= CALLED_MOST - 120) low = keep
    else high = keep - 1
  }
  return `${text.slice(0, low)}\n\n[cut: ${text.length - low} more characters did not fit what a box is answered in]`
}
