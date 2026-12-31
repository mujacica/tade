import { inflateSync } from 'node:zlib'

// How much of a screen looks different between two pictures of it, for saying
// which screens a change changed, the most changed first.
//
// Not their bytes: Tade's own harness shot twice at one commit wrote 3 of its
// 131 pictures differently (31 Dec), because a clock on them had ticked a
// second. No threshold tells that from a small change somebody made, so none
// is used to say nothing changed: the share is answered, and the caller shows
// the slight ones only where there is nothing larger (`SLIGHT`). Only what a
// browser and a simulator write is read — 8 bits a channel, not interlaced —
// and anything else is null. Pure; run on a thread (`pixels-away.ts`), since
// one desktop picture is five million pixels.

export interface Pixels {
  width: number
  height: number
  /** Bytes a pixel: 3 or 4. */
  channels: number
  data: Uint8Array
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
/** The most pixels read: past any screen, and no file can ask for more memory than this. */
const MOST = 40_000_000

/** A PNG's pixels, or null where it is not one this reads. */
export function pixelsOf(bytes: Uint8Array): Pixels | null {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (file.length < 33 || SIGNATURE.some((byte, at) => file[at] !== byte)) return null
  const width = file.readUInt32BE(16)
  const height = file.readUInt32BE(20)
  const channels = file[25] === 2 ? 3 : file[25] === 6 ? 4 : 0
  if (file[24] !== 8 || channels === 0 || file[28] !== 0) return null
  if (width === 0 || height === 0 || width * height > MOST) return null
  const parts: Buffer[] = []
  for (let at = 8; at + 12 <= file.length; ) {
    const size = file.readUInt32BE(at)
    if (at + 12 + size > file.length) return null
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT')
      parts.push(file.subarray(at + 8, at + 8 + size))
    at += 12 + size
  }
  const line = width * channels
  let raw: Buffer
  try {
    raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (line + 1) * height })
  } catch (err) {
    // Torn, or more than it says it is: not a picture this reads. Anything else is not about it.
    const code = String((err as NodeJS.ErrnoException).code)
    if (code.startsWith('Z_') || code === 'ERR_BUFFER_TOO_LARGE') return null
    throw err
  }
  if (raw.length !== (line + 1) * height) return null
  const data = new Uint8Array(line * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)] ?? 0
    for (let x = 0; x < line; x++) {
      const at = y * line + x
      const left = x >= channels ? (data[at - channels] ?? 0) : 0
      const up = y > 0 ? (data[at - line] ?? 0) : 0
      const corner = y > 0 && x >= channels ? (data[at - line - channels] ?? 0) : 0
      data[at] = (raw[y * (line + 1) + 1 + x] ?? 0) + predicted(filter, left, up, corner)
    }
  }
  return { width, height, channels, data }
}

/** What PNG's row filters add back to a byte. */
function predicted(filter: number, left: number, up: number, corner: number): number {
  if (filter === 1) return left
  if (filter === 2) return up
  if (filter === 3) return (left + up) >> 1
  if (filter !== 4) return 0
  const guess = left + up - corner
  const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)]
  return a <= b && a <= c ? left : b <= c ? up : corner
}

/** How far a channel may be off before its pixel counts: an edge drawn again is not a change. */
export const CHANNEL_OFF = 24
/** The share of a screen a ticking clock is, at the most seen: 0.13% of a phone's. */
export const SLIGHT = 0.002

/**
 * The share of a screen that looks different, from 0 to 1. One of another size
 * is all of it, and so are two that cannot be read and are not the same bytes.
 */
export function shareApart(before: Uint8Array, after: Uint8Array): number {
  if (Buffer.compare(before, after) === 0) return 0
  const [a, b] = [pixelsOf(before), pixelsOf(after)]
  if (!a || !b || a.width !== b.width || a.height !== b.height || a.channels !== b.channels)
    return 1
  let count = 0
  for (let at = 0; at < a.data.length; at += a.channels) {
    for (let c = 0; c < a.channels; c++) {
      if (Math.abs((a.data[at + c] ?? 0) - (b.data[at + c] ?? 0)) <= CHANNEL_OFF) continue
      count++
      break
    }
  }
  return count / (a.width * a.height)
}
