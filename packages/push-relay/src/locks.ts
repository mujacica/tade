import { type Bytes, joined, packed, textOf, unpacked, utf8 } from './bytes.ts'

// What the relay hands out and only it can open: challenges, tickets and
// passes. AES-256-GCM, so one changed anywhere does not open at all, under a key
// of its own per kind (HKDF from `PASS_KEY`), so a ticket can never be a pass.
//
// This is why the relay keeps no phones: everything it would have to remember
// about one is carried by whoever it is about.

export type LockKind = 'tc1' | 'tt1' | 'tp1'

export interface Locks {
  lock(kind: LockKind, what: object): Promise<string>
  /** What was locked, or null for anything this relay did not lock. */
  open<T>(kind: LockKind, text: string): Promise<T | null>
}

/** Throws where `secret` is not 32 bytes, base64. */
export function locksFrom(secret: string): Locks {
  const bytes = unpacked(secret.trim())
  if (bytes.length !== 32) throw new Error('PASS_KEY is not 32 bytes')
  const made = new Map<LockKind, Promise<CryptoKey>>()
  const keyFor = (kind: LockKind): Promise<CryptoKey> => {
    const held = made.get(kind) ?? derived(bytes, kind)
    made.set(kind, held)
    return held
  }
  return {
    async lock(kind, what) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const shut = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: utf8(kind) },
        await keyFor(kind),
        utf8(JSON.stringify(what)),
      )
      return `${kind}.${packed(joined(iv, new Uint8Array(shut)))}`
    },
    async open<T>(kind: LockKind, text: string) {
      if (!text.startsWith(`${kind}.`)) return null
      const key = await keyFor(kind)
      try {
        const held = unpacked(text.slice(kind.length + 1))
        const opened = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: held.slice(0, 12), additionalData: utf8(kind) },
          key,
          held.slice(12),
        )
        return JSON.parse(textOf(new Uint8Array(opened))) as T
      } catch (error) {
        // WebCrypto's one answer for a changed or made-up one, and `atob`'s.
        if (error instanceof DOMException) return null
        throw error
      }
    },
  }
}

async function derived(secret: Bytes, kind: LockKind): Promise<CryptoKey> {
  const from = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: utf8(`tade-push ${kind}`) },
    from,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}
