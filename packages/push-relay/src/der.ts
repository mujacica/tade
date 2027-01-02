import { type Bytes, joined, same } from './bytes.ts'

// The little of DER that Apple's two certificates need, so the relay depends on
// no certificate library. It reads a certificate Apple's root has to have
// signed, and throws on anything it does not expect: a proof that cannot be
// read is a proof refused.

interface Item {
  tag: number
  body: Bytes
  /** The item with its tag and length: what a signature is over. */
  whole: Bytes
}

/** The items of a DER body, one after the other. */
export function itemsIn(bytes: Bytes): Item[] {
  const out: Item[] = []
  let at = 0
  while (at < bytes.length) {
    const start = at
    const tag = bytes[at++]
    let length = bytes[at++]
    if (tag === undefined || length === undefined) throw new Error('DER cut short')
    if (length > 0x80) {
      const count = length - 0x80
      if (count > 3) throw new Error('DER too long')
      length = 0
      for (let one = 0; one < count; one++) length = length * 256 + (bytes[at++] ?? 0)
    } else if (length === 0x80) throw new Error('DER with no length')
    if (at + length > bytes.length) throw new Error('DER cut short')
    out.push({ tag, body: bytes.slice(at, at + length), whole: bytes.slice(start, at + length) })
    at += length
  }
  return out
}

function need(items: readonly Item[], at: number, tag: number): Item {
  const one = items[at]
  if (one?.tag !== tag) throw new Error('not the DER it should be')
  return one
}

const SEQUENCE = 0x30
const BITS = 0x03
const OCTETS = 0x04
const INTEGER = 0x02
const OID = 0x06

const hex = (text: string): Bytes =>
  Uint8Array.from(text.match(/../g) ?? [], (one) => Number.parseInt(one, 16))

/** `ecdsa-with-SHA256` and `-SHA384`, `prime256v1` and `secp384r1`. */
const SHA_256 = hex('2a8648ce3d040302')
const SHA_384 = hex('2a8648ce3d040303')
const P_256 = hex('2a8648ce3d030107')
const P_384 = hex('2b81040022')
/** 1.2.840.113635.100.8.2, where Apple puts the nonce it was asked to vouch for. */
const NONCE = hex('2a864886f763640802')

export interface Cert {
  /** What was signed, the signature, and its hash. */
  signed: Bytes
  signature: Bytes
  hash: 'SHA-256' | 'SHA-384'
  from: number
  until: number
  /** The public key, SPKI DER. */
  key: Bytes
  /** Apple's nonce, or null where it has none. */
  nonce: Bytes | null
}

export function certOf(bytes: Bytes): Cert {
  const parts = itemsIn(need(itemsIn(bytes), 0, SEQUENCE).body)
  const signed = need(parts, 0, SEQUENCE)
  const by = need(itemsIn(need(parts, 1, SEQUENCE).body), 0, OID).body
  const hash = same(by, SHA_256) ? 'SHA-256' : same(by, SHA_384) ? 'SHA-384' : null
  if (hash === null) throw new Error('a certificate signed some other way')
  // version, serial, algorithm, issuer, validity, subject, key, … extensions
  const fields = itemsIn(signed.body)
  const dates = itemsIn(need(fields, 4, SEQUENCE).body)
  const extensions = fields.find((one) => one.tag === 0xa3)
  let nonce: Bytes | null = null
  for (const one of extensions ? itemsIn(need(itemsIn(extensions.body), 0, SEQUENCE).body) : []) {
    const inside = itemsIn(one.body)
    if (!same(need(inside, 0, OID).body, NONCE)) continue
    // SEQUENCE { [1] { OCTET STRING } }
    const value = need(inside, inside.length - 1, OCTETS).body
    const held = need(itemsIn(need(itemsIn(value), 0, SEQUENCE).body), 0, 0xa1)
    nonce = need(itemsIn(held.body), 0, OCTETS).body
  }
  return {
    signed: signed.whole,
    signature: need(parts, 2, BITS).body.slice(1),
    hash,
    from: timeOf(dates[0]),
    until: timeOf(dates[1]),
    key: need(fields, 6, SEQUENCE).whole,
    nonce,
  }
}

/** UTCTime or GeneralizedTime, in milliseconds. */
function timeOf(one: Item | undefined): number {
  const text = String.fromCharCode(...(one?.body ?? []))
  const full = one?.tag === 0x17 ? `${Number(text.slice(0, 2)) < 50 ? '20' : '19'}${text}` : text
  const read = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/.exec(full)
  if (read === null) throw new Error('not a certificate’s time')
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = read.slice(1).map(Number)
  return Date.UTC(year, month - 1, day, hour, minute, second)
}

/** A P-256 key's point, which is what Apple names a key by: the last 65 bytes of its SPKI. */
export const pointOf = (spki: Bytes): Bytes => spki.slice(-65)

/** Whether `signature` (DER, as Apple writes one) over `signed` is the key's. */
export async function ecdsa(
  spki: Bytes,
  hash: Cert['hash'],
  signature: Bytes,
  signed: Bytes,
): Promise<boolean> {
  const curve = need(
    itemsIn(need(itemsIn(need(itemsIn(spki), 0, 0x30).body), 0, 0x30).body),
    1,
    OID,
  )
  const wide = same(curve.body, P_384)
  if (!wide && !same(curve.body, P_256)) throw new Error('a key on some other curve')
  const name = wide ? 'P-384' : 'P-256'
  const key = await crypto.subtle.importKey(
    'spki',
    spki,
    { name: 'ECDSA', namedCurve: name },
    false,
    ['verify'],
  )
  const halves = itemsIn(need(itemsIn(signature), 0, SEQUENCE).body)
  const size = wide ? 48 : 32
  const fixed = joined(
    sized(need(halves, 0, INTEGER).body, size),
    sized(need(halves, 1, INTEGER).body, size),
  )
  return crypto.subtle.verify({ name: 'ECDSA', hash }, key, fixed, signed)
}

/** A DER integer as WebCrypto wants it: exactly so many bytes, no sign byte. */
function sized(number: Bytes, size: number): Bytes {
  const from = number.findIndex((one) => one !== 0)
  const plain = from < 0 ? new Uint8Array() : number.slice(from)
  if (plain.length > size) throw new Error('a signature too long for its key')
  const out = new Uint8Array(size)
  out.set(plain, size - plain.length)
  return out
}
