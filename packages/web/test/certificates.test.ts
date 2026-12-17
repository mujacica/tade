import { X509Certificate } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:https'
import { join } from 'node:path'
import { connect } from 'node:tls'
import { describe, expect, it } from 'vitest'
import {
  CA_DAYS,
  derOf,
  fingerprintOf,
  LEAF_DAYS,
  makeAuthority,
  makeLeaf,
} from '../src/certificates.ts'
import { authorityHolds, leafHolds, NETWORK_TLS_DIR, networkTls } from '../src/network-tls.ts'
import { homeFor } from './harness.ts'

// The home network's certificates (`certificates.ts`), read back by Node's own
// X.509 parser and by a TLS handshake that trusts nothing but the CA — a
// different codebase from the one that wrote the DER, which is the most a
// machine here can say. Whether an iPhone installs and honours one is the
// person's to try, and named as outstanding in the recipe.

const NAME = 'studio.local'
const NOW = Date.parse('2026-12-16T12:00:00.000Z')
const DAY = 86_400_000

/** A handshake to a server holding `leaf`, trusting `ca` alone, for `name`. */
async function handshake(leaf: { key: string; cert: string }, ca: string, name: string) {
  const server = createServer({ key: leaf.key, cert: leaf.cert }, (_req, res) => res.end())
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const port = (server.address() as { port: number }).port
  try {
    return await new Promise<{ ok: true } | { ok: false; code: string; said: string }>((done) => {
      const socket = connect({ host: '127.0.0.1', port, servername: name, ca: [ca] }, () => {
        socket.end()
        done({ ok: true })
      })
      socket.on('error', (error: NodeJS.ErrnoException) =>
        done({ ok: false, code: error.code ?? '', said: error.message }),
      )
    })
  } finally {
    server.close()
  }
}

describe('a certificate authority for one name', () => {
  it('is a CA, names itself for the machine, and lasts ten years', () => {
    const ca = new X509Certificate(makeAuthority(NAME, NOW).cert)
    expect(ca.ca).toBe(true)
    expect(ca.subject).toBe(`CN=Tade on ${NAME}`)
    expect(Date.parse(ca.validTo) - NOW).toBe(CA_DAYS * DAY)
    // An hour back, for a phone a little behind.
    expect(NOW - Date.parse(ca.validFrom)).toBe(3_600_000)
  })

  it('signs a certificate for the name, which a phone asks serverAuth and the name of', () => {
    const authority = makeAuthority(NAME, NOW)
    const leaf = new X509Certificate(makeLeaf(authority, NAME, NOW).cert)
    const ca = new X509Certificate(authority.cert)
    expect(leaf.ca).toBe(false)
    expect(leaf.checkHost(NAME)).toBe(NAME)
    expect(leaf.subjectAltName).toBe(`DNS:${NAME}`)
    expect(leaf.keyUsage).toEqual(['1.3.6.1.5.5.7.3.1'])
    expect(leaf.verify(ca.publicKey)).toBe(true)
    expect(leaf.checkIssued(ca)).toBe(true)
    // Under the 825 days Apple allows and the 398 public CAs keep to.
    expect(Date.parse(leaf.validTo) - NOW).toBe(LEAF_DAYS * DAY)
  })

  it('makes a TLS connection that trusts nothing but it', async () => {
    const authority = makeAuthority(NAME, Date.now())
    const leaf = makeLeaf(authority, NAME, Date.now())
    expect(await handshake(leaf, authority.cert, NAME)).toEqual({ ok: true })
    // Another CA is somebody else's, and the name is checked.
    const other = makeAuthority(NAME, Date.now())
    expect((await handshake(leaf, other.cert, NAME)).ok).toBe(false)
    expect((await handshake(leaf, authority.cert, 'elsewhere.local')).ok).toBe(false)
  })

  it('can name nothing else: a certificate it signs for another site is refused', async () => {
    // Whoever holds the key — an agent here can read it — cannot stand in for
    // another site on a phone that installed it: `nameConstraints`, critical.
    const authority = makeAuthority(NAME, Date.now())
    const forged = makeLeaf(authority, 'bank.example.com', Date.now())
    // The signature is good; the constraint is what refuses it.
    expect(
      new X509Certificate(forged.cert).verify(new X509Certificate(authority.cert).publicKey),
    ).toBe(true)
    // The name matches the certificate; OpenSSL refuses the chain for the constraint.
    const refused = await handshake(forged, authority.cert, 'bank.example.com')
    expect(refused.ok).toBe(false)
    expect(refused.ok ? '' : refused.said).toMatch(/permitted subtree violation/)
  })

  it('is always readable: its serial is never a padded INTEGER', () => {
    // One serial in 256 began with a nought and OpenSSL refused the certificate
    // ("illegal padding"), which failed a test now and then and a machine's door
    // for good. 2,000 tries: the old one failed this nearly always.
    for (let n = 0; n < 2_000; n++) {
      const serial = new X509Certificate(makeAuthority(NAME, NOW).cert).serialNumber
      expect(serial).toMatch(/^[4-7]/)
      expect(serial).toHaveLength(32)
    }
  })

  it('gives the fingerprint a phone draws, over the DER', () => {
    const authority = makeAuthority(NAME, NOW)
    const fingerprint = fingerprintOf(derOf(authority.cert))
    expect(fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
    expect(fingerprint).toBe(new X509Certificate(authority.cert).fingerprint256)
  })
})

describe('where they are kept', () => {
  it('makes them once, in a folder of its own with every key 0600, and reads them back', async () => {
    const home = await homeFor('tls')
    const made = await networkTls(home, NAME, NOW)
    const dir = join(home, NETWORK_TLS_DIR)
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    for (const file of ['ca.key', 'ca.pem', 'leaf.key', 'leaf.pem']) {
      expect((await stat(join(dir, file))).mode & 0o777, file).toBe(0o600)
    }
    const again = await networkTls(home, NAME, NOW + DAY)
    expect(again.ca).toBe(made.ca)
    expect(again.cert).toBe(made.cert)
    expect(again.fingerprint).toBe(made.fingerprint)
    expect(await readFile(join(dir, 'ca.pem'), 'utf8')).toBe(made.ca)
  })

  it('makes the certificate for the name again a month before it ends, and keeps the CA', async () => {
    const home = await homeFor('tls')
    const made = await networkTls(home, NAME, NOW)
    const late = NOW + (LEAF_DAYS - 29) * DAY
    const renewed = await networkTls(home, NAME, late)
    expect(renewed.ca).toBe(made.ca)
    expect(renewed.cert).not.toBe(made.cert)
    expect(
      leafHolds(
        { key: renewed.key, cert: renewed.cert },
        { key: '', cert: renewed.ca },
        NAME,
        late,
      ),
    ).toBe(true)
  })

  it('makes a new CA for a new name, which every phone installs again', async () => {
    const home = await homeFor('tls')
    const made = await networkTls(home, NAME, NOW)
    const moved = await networkTls(home, 'renamed.local', NOW)
    expect(moved.ca).not.toBe(made.ca)
    expect(new X509Certificate(moved.cert).checkHost('renamed.local')).toBe('renamed.local')
  })

  it('holds a CA only for its own name and while it has more than a month left', () => {
    const ca = makeAuthority(NAME, NOW)
    expect(authorityHolds(ca, NAME, NOW)).toBe(true)
    expect(authorityHolds(ca, 'other.local', NOW)).toBe(false)
    expect(authorityHolds(ca, NAME, NOW + (CA_DAYS - 29) * DAY)).toBe(false)
    expect(authorityHolds({ key: '', cert: 'not a certificate' }, NAME, NOW)).toBe(false)
  })
})
