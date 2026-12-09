// The server name a TLS ClientHello asks for, read from the first bytes a
// client sends through a CONNECT tunnel — without a CA and without decrypting
// anything.
//
// Why: the allow-list says which host a box may tunnel to, by name. A CDN
// serves many names from one address, so a box allowed `cdn.example.net:443`
// could open the tunnel and then ask, inside TLS, for a different site on the
// same CDN (domain fronting). The name a client wants is in the ClientHello's
// `server_name` extension in the clear, so the proxy peeks at it and refuses a
// tunnel whose SNI is not the name it was opened for (egress spike, design
// correction 1).
//
// RFC 8446 §4.1.2 and RFC 6066 §3. A record is `type(1) version(2) length(2)`,
// a handshake `type(1) length(3)`, then the hello's fields; extensions are
// `type(2) length(2) data`, and `server_name` (0) holds a list of
// `type(1) length(2) name`, where type 0 is a host name.

/** What the first bytes of a tunnel say. */
export type HelloRead =
  /** A ClientHello naming this host (lower case, no trailing dot), or none at all. */
  | { kind: 'hello'; sni: string | null }
  /** Not enough bytes yet to tell. */
  | { kind: 'more' }
  /** Not TLS, or a ClientHello that does not parse. */
  | { kind: 'not tls'; why: string }

/** The most a ClientHello may take before it is refused rather than waited for: one record's worth. */
export const HELLO_MOST = 16 * 1024 + 5

export function readHello(bytes: Uint8Array): HelloRead {
  if (bytes.length < 5) return { kind: 'more' }
  if (bytes[0] !== 0x16) return { kind: 'not tls', why: 'the first record is not a handshake' }
  if (bytes[1] !== 0x03) return { kind: 'not tls', why: 'the record is not TLS' }
  const recordLength = (bytes[3]! << 8) | bytes[4]!
  if (recordLength > 16 * 1024)
    return { kind: 'not tls', why: 'the record is longer than TLS allows' }
  if (bytes.length < 5 + recordLength) return { kind: 'more' }
  const hello = bytes.subarray(5, 5 + recordLength)
  if (hello[0] !== 0x01) return { kind: 'not tls', why: 'the first handshake is not a ClientHello' }
  const length = (hello[1]! << 16) | (hello[2]! << 8) | hello[3]!
  // A ClientHello split across records is legal and very rare: refused, never guessed at.
  if (4 + length > hello.length)
    return { kind: 'not tls', why: 'the ClientHello is split across records' }
  let at = 4
  const need = (n: number) => {
    if (at + n > 4 + length) throw new Error('the ClientHello is shorter than its fields')
  }
  try {
    need(2 + 32)
    at += 2 + 32 // version, random
    need(1)
    at += 1 + hello[at]! // session id
    need(2)
    at += 2 + ((hello[at]! << 8) | hello[at + 1]!) // cipher suites
    need(1)
    at += 1 + hello[at]! // compression methods
    if (at === 4 + length) return { kind: 'hello', sni: null }
    need(2)
    const end = at + 2 + ((hello[at]! << 8) | hello[at + 1]!)
    at += 2
    if (end > 4 + length) throw new Error('the extensions run past the ClientHello')
    let sni: string | null = null
    while (at + 4 <= end) {
      const type = (hello[at]! << 8) | hello[at + 1]!
      const size = (hello[at + 2]! << 8) | hello[at + 3]!
      at += 4
      if (at + size > end) throw new Error('an extension runs past the ClientHello')
      if (type === 0) {
        if (sni !== null) throw new Error('server_name is given twice')
        sni = serverName(hello.subarray(at, at + size))
      }
      at += size
    }
    return { kind: 'hello', sni }
  } catch (cause) {
    return { kind: 'not tls', why: (cause as Error).message }
  }
}

function serverName(ext: Uint8Array): string | null {
  if (ext.length < 2) throw new Error('server_name is empty')
  const listEnd = 2 + ((ext[0]! << 8) | ext[1]!)
  if (listEnd > ext.length) throw new Error('server_name runs past its extension')
  let at = 2
  let found: string | null = null
  while (at + 3 <= listEnd) {
    const type = ext[at]!
    const size = (ext[at + 1]! << 8) | ext[at + 2]!
    at += 3
    if (at + size > listEnd) throw new Error('a server name runs past its list')
    if (type === 0) {
      // Two host names is not a thing a client does; one is all there may be.
      if (found !== null) throw new Error('two host names in server_name')
      found = new TextDecoder().decode(ext.subarray(at, at + size))
    }
    at += size
  }
  return found === null ? null : normalName(found)
}

/** A host name as compared: lower case, with no trailing dot. */
export function normalName(name: string): string {
  return name.toLowerCase().replace(/\.$/, '')
}

/**
 * Whether a tunnel opened for `host` may carry this hello. A hello naming
 * another host is fronting; one naming none is refused too, because a client
 * reaching a host by name always says it, and an IP literal is never on an
 * allow-list of names.
 */
export function helloAllowed(
  host: string,
  read: HelloRead,
): { ok: true } | { ok: false; why: string } {
  if (read.kind === 'not tls') return { ok: false, why: `not TLS: ${read.why}` }
  if (read.kind === 'more') return { ok: false, why: 'the ClientHello never finished' }
  if (read.sni === null) return { ok: false, why: 'the ClientHello names no server' }
  if (read.sni !== normalName(host)) {
    return { ok: false, why: `the tunnel is for ${normalName(host)} but TLS asks for ${read.sni}` }
  }
  return { ok: true }
}
