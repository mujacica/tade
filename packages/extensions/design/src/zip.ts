import { inflateRawSync } from 'node:zlib'

// The few files of a .pptx a style is read out of. A zip and nothing more of
// one: what is encrypted, past 4 GB or packed any way but the usual two is
// answered as not there. What it unpacks is bounded, since somebody else made it.

/** The most one file inside may unpack to. */
const MOST = 20 * 1024 * 1024

export interface Zipped {
  name: string
  bytes: number
  read(): Buffer | null
}

/** What is in a zip, or null where it is not one. */
export function unzipped(file: Buffer): Zipped[] | null {
  // Its table is at its end, under at most 64 KB of comment.
  const end = file.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
  if (end < 0 || end + 22 > file.length) return null
  const count = file.readUInt16LE(end + 10)
  let at = file.readUInt32LE(end + 16)
  const out: Zipped[] = []
  for (let n = 0; n < count; n++) {
    if (at + 46 > file.length || file.toString('latin1', at, at + 4) !== 'PK\x01\x02') return null
    const how = file.readUInt16LE(at + 10)
    const packed = file.readUInt32LE(at + 20)
    const bytes = file.readUInt32LE(at + 24)
    const named = file.readUInt16LE(at + 28)
    const start = file.readUInt32LE(at + 42)
    const locked = (file.readUInt16LE(at + 8) & 1) === 1
    out.push({
      name: file.toString('utf8', at + 46, at + 46 + named),
      bytes,
      read: () => {
        if (locked || bytes > MOST || start + 30 > file.length) return null
        const from = start + 30 + file.readUInt16LE(start + 26) + file.readUInt16LE(start + 28)
        const held = file.subarray(from, from + packed)
        if (how === 0) return held
        if (how !== 8) return null
        try {
          return inflateRawSync(held, { maxOutputLength: MOST })
        } catch (err) {
          // Torn, or more than it said it was. Anything else is not about the file.
          const code = String((err as NodeJS.ErrnoException).code)
          if (code.startsWith('Z_') || code === 'ERR_BUFFER_TOO_LARGE') return null
          throw err
        }
      },
    })
    at += 46 + named + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32)
  }
  return out
}
