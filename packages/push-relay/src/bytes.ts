// Bytes, as WebCrypto takes them. Nothing of Node's: this runs in a Worker.

export type Bytes = Uint8Array<ArrayBuffer>

export const utf8 = (text: string): Bytes => new TextEncoder().encode(text)
export const textOf = (bytes: Bytes): string => new TextDecoder().decode(bytes)

export function joined(...parts: readonly Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, one) => sum + one.length, 0))
  let at = 0
  for (const one of parts) {
    out.set(one, at)
    at += one.length
  }
  return out
}

export function packed(bytes: Bytes): string {
  let text = ''
  for (const one of bytes) text += String.fromCharCode(one)
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** Base64 or base64url. Throws on anything else. */
export function unpacked(text: string): Bytes {
  const plain = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(plain, (one) => one.charCodeAt(0))
}

export const sha256 = async (bytes: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))

/** Whether two are the same. Only ever asked of public values, so it need not take constant time. */
export const same = (a: Bytes, b: Bytes): boolean =>
  a.length === b.length && a.every((one, at) => one === b[at])
