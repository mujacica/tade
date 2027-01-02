import { type Bytes, joined, same, sha256, unpacked, utf8 } from './bytes.ts'
import { bytesIn, cborOf, entry } from './cbor.ts'
import { certOf, ecdsa, pointOf } from './der.ts'

// App Attest, as Apple says to check it ("Validating apps that connect to your
// server"): the proof that a key was made by the real app on a real iPhone
// (`attested`), and what that key signed afterwards (`asserted`).
//
// Two of Apple's steps are done differently, and CONTRACT.md says why it is
// enough: the key is not stored but handed back locked, as the phone's ticket,
// and the assertion's counter is read but not remembered.

/**
 * The public key of "Apple App Attestation Root CA", SPKI DER, from
 * apple.com/certificateauthority/Apple_App_Attestation_Root_CA.pem, whose
 * SHA-256 is 1CB9823B…6242C932 and which runs until 15 March 2045. A test holds
 * it to Apple's own sample proof.
 */
export const APPLE_ROOT =
  'MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdhNbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9auYen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41'

const LIVE = joined(utf8('appattest'), new Uint8Array(7))
const TEST = utf8('appattestdevelop')

export interface Attested {
  /** The phone's key, SPKI DER. */
  key: Bytes
  /** Made in Apple's test system, which is a build run from Xcode. */
  test: boolean
}

/** Checks a proof, and throws with what is wrong with it. */
export async function attested(opts: {
  attestation: Bytes
  keyId: Bytes
  /** What the app handed `attestKey`. */
  clientDataHash: Bytes
  /** `<team>.<bundle id>`. */
  app: string
  root: string
  now: number
}): Promise<Attested> {
  const proof = cborOf(opts.attestation)
  if (entry(proof, 'fmt') !== 'apple-appattest') throw new Error('not an App Attest proof')
  const data = bytesIn(entry(proof, 'authData'))
  const chain = entry(entry(proof, 'attStmt'), 'x5c')
  if (!Array.isArray(chain) || chain.length !== 2) throw new Error('not Apple’s two certificates')
  const leaf = certOf(bytesIn(chain[0]))
  const between = certOf(bytesIn(chain[1]))
  for (const one of [leaf, between])
    if (opts.now < one.from || opts.now > one.until) throw new Error('a certificate out of date')
  if (!(await ecdsa(unpacked(opts.root), between.hash, between.signature, between.signed)))
    throw new Error('not signed by Apple')
  if (!(await ecdsa(between.key, leaf.hash, leaf.signature, leaf.signed)))
    throw new Error('not signed by Apple')
  const nonce = await sha256(joined(data, opts.clientDataHash))
  if (leaf.nonce === null || !same(leaf.nonce, nonce)) throw new Error('another challenge')
  if (!same(await sha256(pointOf(leaf.key)), opts.keyId)) throw new Error('another key')
  await ours(data, opts.app)
  if (counterOf(data) !== 0) throw new Error('a key used before')
  const where = data.slice(37, 53)
  const test = same(where, TEST)
  if (!test && !same(where, LIVE)) throw new Error('neither of Apple’s systems')
  // The credential: two bytes of length, then the key's identifier again.
  if (data[53] !== 0 || data[54] !== 32 || !same(data.slice(55, 87), opts.keyId))
    throw new Error('another key')
  return { key: leaf.key, test }
}

/** Whether `assertion` is this phone's key over `clientDataHash`. Throws on one it cannot read. */
export async function asserted(opts: {
  assertion: Bytes
  key: Bytes
  clientDataHash: Bytes
  app: string
}): Promise<boolean> {
  const said = cborOf(opts.assertion)
  const data = bytesIn(entry(said, 'authenticatorData'))
  await ours(data, opts.app)
  if (counterOf(data) === 0) return false
  const nonce = await sha256(joined(data, opts.clientDataHash))
  return ecdsa(opts.key, 'SHA-256', bytesIn(entry(said, 'signature')), nonce)
}

async function ours(data: Bytes, app: string): Promise<void> {
  if (data.length < 37) throw new Error('authenticator data cut short')
  if (!same(data.slice(0, 32), await sha256(utf8(app)))) throw new Error('another app')
}

const counterOf = (data: Bytes): number =>
  data.slice(33, 37).reduce((sum, one) => sum * 256 + one, 0)
