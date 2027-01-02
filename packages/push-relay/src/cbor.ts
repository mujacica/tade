import { type Bytes, textOf } from './bytes.ts'

// The little of CBOR that App Attest writes: maps with text keys, arrays, text,
// bytes and whole numbers. Anything else throws, and the proof is refused.

export type Cbor = number | string | Bytes | Cbor[] | { [key: string]: Cbor }

/** Deeper than any proof Apple makes, and shallow enough that nothing nested can exhaust the stack. */
const DEEPEST = 8

export function cborOf(bytes: Bytes): Cbor {
  let at = 0
  const take = (count: number): Bytes => {
    if (at + count > bytes.length) throw new Error('CBOR cut short')
    at += count
    return bytes.slice(at - count, at)
  }
  const next = (depth: number): Cbor => {
    if (depth > DEEPEST) throw new Error('CBOR too deep')
    const first = take(1)[0] ?? 0
    const small = first & 31
    if (small > 26) throw new Error('CBOR of a kind App Attest does not write')
    const size =
      small < 24 ? small : take(1 << (small - 24)).reduce((sum, one) => sum * 256 + one, 0)
    switch (first >> 5) {
      case 0:
        return size
      case 2:
        return take(size)
      case 3:
        return textOf(take(size))
      case 4: {
        const out: Cbor[] = []
        for (let one = 0; one < size; one++) out.push(next(depth + 1))
        return out
      }
      case 5: {
        const out: { [key: string]: Cbor } = Object.create(null)
        for (let one = 0; one < size; one++) {
          const key = next(depth + 1)
          if (typeof key !== 'string') throw new Error('a CBOR key that is not text')
          out[key] = next(depth + 1)
        }
        return out
      }
      default:
        throw new Error('CBOR of a kind App Attest does not write')
    }
  }
  const out = next(0)
  if (at !== bytes.length) throw new Error('CBOR with something after it')
  return out
}

/** One entry of a map, or throws. */
export function entry(of: Cbor | undefined, key: string): Cbor {
  if (typeof of !== 'object' || Array.isArray(of) || of instanceof Uint8Array)
    throw new Error('not a CBOR map')
  const one = of[key]
  if (one === undefined) throw new Error(`no ${key}`)
  return one
}

export function bytesIn(of: Cbor | undefined): Bytes {
  if (!(of instanceof Uint8Array)) throw new Error('not CBOR bytes')
  return of
}
