import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  X509Certificate,
} from 'node:crypto'

// The home network's https, made on this machine: a certificate authority
// that may name **one** name — this machine's own `<host>.local` — and a
// certificate for that name it signs (`surfaces.web.network`).
//
// **Why a CA of its own, and not a tailnet's or a public one.** A passkey needs
// a secure context and a name (an address is never a relying party), and a
// phone at home has no reason to trust anything this machine says. The three
// ways out were weighed on 16 Dec: a tailnet's certificate needs Tailscale on
// the phone too (and still works — a tailnet name is `trusted_hosts`, served by
// `tailscale serve`, and logs in like any https name); a public certificate
// needs a public name and DNS; a CA of this machine's own needs the phone to
// install one file once, and then works on any home wifi with nothing else
// running anywhere. The last is the one that is on by default.
//
// **Name-constrained, so installing it trusts this machine for its own name
// and nothing else.** A CA on a phone can otherwise name any site, and its key
// is a file in Tade's home that an agent here can read (`NETWORK_CA_IS_HERE`
// says so where it is decided). `nameConstraints` (RFC 5280 §4.2.1.10, marked
// critical) permits exactly `<host>.local`, so a certificate it signs for
// another name is refused by the phone whoever holds the key.
//
// **Hand-built DER, and no dependency for it.** Node makes the keys and signs;
// it has no API that writes a certificate. What is written is small and fixed —
// a v3 certificate with ECDSA P-256 and SHA-256, six extensions — and
// `test/certificates.test.ts` reads every one back with Node's own
// `X509Certificate` and makes a TLS connection that trusts nothing but it.
//
// **What a phone asks of a server certificate** (Apple's, since iOS 13): the
// name in `subjectAltName`, `serverAuth` in the extended key usage, and no more
// than 825 days — this is 397, the public CAs' own limit, renewed a month
// before it ends (`RENEW_MS`). The CA's is ten years: renewing it is every
// phone installing it again.

/** How long the CA is good for. Replacing it means every phone installs it again. */
export const CA_DAYS = 3650

/** How long the certificate for the name is good for: under every browser's limit. */
export const LEAF_DAYS = 397

/** How long before the end a certificate is made again. */
export const RENEW_MS = 30 * 86_400_000

/** A key and its certificate, both PEM. */
export interface Pem {
  key: string
  cert: string
}

/** What the network listener serves with, and what a phone installs. */
export interface NetworkTls {
  /** The name it is for: `<host>.local`. */
  name: string
  /** The CA a phone installs, PEM, and its DER for the download. */
  ca: string
  caDer: Buffer
  /** SHA-256 of the CA's DER, as `AB:CD:…` — what a phone shows when it installs it. */
  fingerprint: string
  /** The certificate for the name and its key. */
  key: string
  cert: string
}

/** A certificate authority that may name `name` and nothing else. */
export function makeAuthority(name: string, now: number): Pem {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const spki = publicKey.export({ type: 'spki', format: 'der' })
  const subject = nameOf(`Tade on ${name}`)
  const ski = keyId(spki)
  const tbs = sequence(
    explicit(0, int(Buffer.from([2]))),
    serial(),
    ECDSA_SHA256,
    subject,
    validity(now, CA_DAYS),
    subject,
    spki,
    explicit(
      3,
      sequence(
        extension(BASIC_CONSTRAINTS, true, sequence(bool(true), int(Buffer.from([0])))),
        // keyCertSign and cRLSign, and digitalSignature.
        extension(KEY_USAGE, true, bits(Buffer.from([0x86]), 1)),
        extension(
          NAME_CONSTRAINTS,
          true,
          sequence(tagged(0xa0, sequence(tagged(0x82, ascii(name))))),
        ),
        extension(SUBJECT_KEY_ID, false, octets(ski)),
      ),
    ),
  )
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: pemOf(signed(tbs, privateKey)),
  }
}

/** A certificate for `name`, signed by `authority`. */
export function makeLeaf(authority: Pem, name: string, now: number): Pem {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const spki = publicKey.export({ type: 'spki', format: 'der' })
  const caSpki = createPublicKey(authority.key).export({ type: 'spki', format: 'der' })
  const tbs = sequence(
    explicit(0, int(Buffer.from([2]))),
    serial(),
    ECDSA_SHA256,
    // The issuer is the CA's own subject, read off it: one `CN`, written by `makeAuthority`.
    nameOf(new X509Certificate(authority.cert).subject.replace(/^CN=/, '')),
    validity(now, LEAF_DAYS),
    nameOf(name),
    spki,
    explicit(
      3,
      sequence(
        extension(BASIC_CONSTRAINTS, true, sequence()),
        extension(KEY_USAGE, true, bits(Buffer.from([0x80]), 7)),
        extension(EXT_KEY_USAGE, false, sequence(oid(SERVER_AUTH))),
        extension(ALT_NAME, false, sequence(tagged(0x82, ascii(name)))),
        extension(SUBJECT_KEY_ID, false, octets(keyId(spki))),
        extension(AUTHORITY_KEY_ID, false, sequence(tagged(0x80, keyId(caSpki)))),
      ),
    ),
  )
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: pemOf(signed(tbs, authority.key)),
  }
}

/** The DER inside a PEM certificate. */
export function derOf(pem: string): Buffer {
  const body = pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '')
  return Buffer.from(body, 'base64')
}

/** A certificate's SHA-256 fingerprint, as a phone draws it: `AB:CD:…`. */
export function fingerprintOf(der: Buffer): string {
  const hex = createHash('sha256').update(der).digest('hex').toUpperCase()
  return hex.match(/../g)?.join(':') ?? ''
}

// ── DER, as little of it as a certificate needs ─────────────────────────────

const ECDSA_SHA256 = sequence(oid('1.2.840.10045.4.3.2'))
const COMMON_NAME = '2.5.4.3'
const BASIC_CONSTRAINTS = '2.5.29.19'
const KEY_USAGE = '2.5.29.15'
const EXT_KEY_USAGE = '2.5.29.37'
const ALT_NAME = '2.5.29.17'
const NAME_CONSTRAINTS = '2.5.29.30'
const SUBJECT_KEY_ID = '2.5.29.14'
const AUTHORITY_KEY_ID = '2.5.29.35'
const SERVER_AUTH = '1.3.6.1.5.5.7.3.1'

function signed(tbs: Buffer, key: Parameters<typeof sign>[2]): Buffer {
  const signature = sign('sha256', tbs, key)
  return sequence(tbs, ECDSA_SHA256, bits(signature, 0))
}

function pemOf(der: Buffer): string {
  const lines = der.toString('base64').match(/.{1,64}/g) ?? []
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`
}

function keyId(spki: Buffer): Buffer {
  return createHash('sha1').update(spki).digest()
}

function nameOf(common: string): Buffer {
  return sequence(
    tagged(0x31, sequence(oid(COMMON_NAME), tagged(0x0c, Buffer.from(common, 'utf8')))),
  )
}

function validity(now: number, days: number): Buffer {
  // An hour back, for a phone whose clock is a little behind this machine's.
  return sequence(time(now - 3_600_000), time(now + days * 86_400_000))
}

/** UTCTime before 2050 and GeneralizedTime from it, as RFC 5280 §4.1.2.5 says. */
function time(at: number): Buffer {
  const iso = new Date(at).toISOString()
  const digits = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`
  const year = new Date(at).getUTCFullYear()
  return year < 2050
    ? tagged(0x17, Buffer.from(digits.slice(2), 'ascii'))
    : tagged(0x18, Buffer.from(digits, 'ascii'))
}

function serial(): Buffer {
  const bytes = randomBytes(16)
  // Positive, and never a leading nought: DER's INTEGER is its shortest form,
  // and OpenSSL refuses a padded one ("illegal padding"), which a first byte of
  // 0x00 made of one certificate in 256.
  bytes[0] = ((bytes[0] ?? 0) & 0x7f) | 0x40
  return int(bytes)
}

function extension(id: string, critical: boolean, value: Buffer): Buffer {
  return critical ? sequence(oid(id), bool(true), octets(value)) : sequence(oid(id), octets(value))
}

function sequence(...parts: Buffer[]): Buffer {
  return tagged(0x30, Buffer.concat(parts))
}

function explicit(n: number, inner: Buffer): Buffer {
  return tagged(0xa0 | n, inner)
}

function int(bytes: Buffer): Buffer {
  // A positive INTEGER whose top bit is set needs a leading nought.
  return tagged(0x02, (bytes[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes)
}

function bool(value: boolean): Buffer {
  return tagged(0x01, Buffer.from([value ? 0xff : 0]))
}

function bits(bytes: Buffer, unused: number): Buffer {
  return tagged(0x03, Buffer.concat([Buffer.from([unused]), bytes]))
}

function octets(bytes: Buffer): Buffer {
  return tagged(0x04, bytes)
}

function ascii(text: string): Buffer {
  return Buffer.from(text, 'ascii')
}

function oid(dotted: string): Buffer {
  const arcs = dotted.split('.').map(Number)
  const out = [40 * (arcs[0] ?? 0) + (arcs[1] ?? 0)]
  for (const arc of arcs.slice(2)) {
    const base128 = [arc & 0x7f]
    for (let rest = arc >>> 7; rest > 0; rest >>>= 7) base128.unshift((rest & 0x7f) | 0x80)
    out.push(...base128)
  }
  return tagged(0x06, Buffer.from(out))
}

function tagged(tag: number, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), length(body.length), body])
}

function length(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  for (let rest = n; rest > 0; rest >>>= 8) bytes.unshift(rest & 0xff)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}
