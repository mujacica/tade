import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto'

// A device's own key pair (design §8.4): made on the device, and only its
// public half ever leaves it. A session is minted by signing the server's
// nonce with it (`sessionProof`), so what a server keeps of a device is a
// public key, and a stolen session token lapses within the hour.
//
// Ed25519 from `node:crypto`, so nothing new to depend on. A browser that
// cannot make Ed25519 in WebCrypto makes P-256 instead, so a server accepts
// both: SPKI DER, base64url, either way.

export interface DeviceKey {
  /** SPKI DER, base64url: what is sent. */
  publicKey: string
  /** PKCS#8 DER, base64url: what is kept, on the device alone. */
  privateKey: string
}

/** A new Ed25519 key pair for a device. */
export function makeDeviceKey(): DeviceKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
  }
}

/**
 * A public key's fingerprint, as a person compares it between the terminal and
 * the desk: the first 64 bits of its SHA-256, in groups of four.
 */
export function fingerprintOf(spki: string): string {
  const hex = createHash('sha256').update(Buffer.from(spki, 'base64url')).digest('hex').slice(0, 16)
  return (hex.match(/..../g) ?? []).join(' ')
}

/** A public key a device may hold, or why not. */
export function publicKeyOf(
  spki: string,
): { ok: true; key: KeyObject } | { ok: false; why: string } {
  let key: KeyObject
  try {
    key = createPublicKey({ key: Buffer.from(spki, 'base64url'), format: 'der', type: 'spki' })
  } catch {
    return { ok: false, why: 'not a public key: SPKI DER, base64url' }
  }
  if (key.asymmetricKeyType === 'ed25519') return { ok: true, key }
  if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1')
    return { ok: true, key }
  return { ok: false, why: 'a device key is Ed25519 or P-256' }
}

/** Sign with a device's private key. Ed25519, or P-256 with SHA-256 in the fixed-width form WebCrypto makes. */
export function signWith(privateKey: string, text: string): string {
  const key = createPrivateKey({
    key: Buffer.from(privateKey, 'base64url'),
    format: 'der',
    type: 'pkcs8',
  })
  const data = Buffer.from(text, 'utf8')
  const signature =
    key.asymmetricKeyType === 'ed25519'
      ? sign(null, data, key)
      : sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' })
  return signature.toString('base64url')
}

/** Whether a signature over `text` is the key's. Never throws. */
export function signedBy(spki: string, text: string, signature: string): boolean {
  const got = publicKeyOf(spki)
  if (!got.ok) return false
  const data = Buffer.from(text, 'utf8')
  const sig = Buffer.from(signature, 'base64url')
  try {
    return got.key.asymmetricKeyType === 'ed25519'
      ? verify(null, data, got.key, sig)
      : verify('sha256', data, { key: got.key, dsaEncoding: 'ieee-p1363' }, sig)
  } catch {
    return false
  }
}
