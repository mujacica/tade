import { X509Certificate } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { narrow } from '@tade/core/private'
import { rename } from '@tade/core/rename'
import {
  derOf,
  fingerprintOf,
  makeAuthority,
  makeLeaf,
  type NetworkTls,
  type Pem,
  RENEW_MS,
} from './certificates.ts'

// Where the home network's certificates live, and when they are made again
// (`certificates.ts` says what they are).
//
// **In Tade's home, never in a project**, in a folder of its own at `0700`
// with every key `0600` — which keeps them from other people, and an agent is
// not another person (`NETWORK_CA_IS_HERE`). The CA is kept as long as it is
// good for this name; the certificate for the name is made again whenever it
// would end within a month, no longer names this machine's name, or is not the
// CA's. A CA that no longer holds — another name, nearly out, unreadable — is
// made again, and every phone installs the new one: said on the page that
// serves it, by its fingerprint.

/** The folder under Tade's home. */
export const NETWORK_TLS_DIR = 'away-tls'

/** The CA and the certificate for `name`, made where they are missing or no longer hold. */
export async function networkTls(home: string, name: string, now: number): Promise<NetworkTls> {
  const dir = join(home, NETWORK_TLS_DIR)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await narrow(dir, 0o700)
  let ca = await readPem(dir, 'ca')
  if (ca === null || !authorityHolds(ca, name, now)) {
    ca = makeAuthority(name, now)
    await writePem(dir, 'ca', ca)
  }
  let leaf = await readPem(dir, 'leaf')
  if (leaf === null || !leafHolds(leaf, ca, name, now)) {
    leaf = makeLeaf(ca, name, now)
    await writePem(dir, 'leaf', leaf)
  }
  const caDer = derOf(ca.cert)
  return {
    name,
    ca: ca.cert,
    caDer,
    fingerprint: fingerprintOf(caDer),
    key: leaf.key,
    cert: leaf.cert,
  }
}

/** Whether a CA is still the one for this name, and good for more than a month. */
export function authorityHolds(ca: Pem, name: string, now: number): boolean {
  const seen = certificateOf(ca.cert)
  if (seen === null || !seen.ca) return false
  if (seen.subject !== `CN=Tade on ${name}`) return false
  return Date.parse(seen.validTo) - now > RENEW_MS && Date.parse(seen.validFrom) <= now
}

/** Whether a certificate names `name`, is the CA's, and is good for more than a month. */
export function leafHolds(leaf: Pem, ca: Pem, name: string, now: number): boolean {
  const seen = certificateOf(leaf.cert)
  const authority = certificateOf(ca.cert)
  if (seen === null || authority === null) return false
  if (seen.checkHost(name) !== name || !seen.verify(authority.publicKey)) return false
  return Date.parse(seen.validTo) - now > RENEW_MS && Date.parse(seen.validFrom) <= now
}

/**
 * The certificate a file holds, or null where OpenSSL could not read one out
 * of it — a file cut short or written by hand, which is made again. Anything
 * else thrown is not a bad file, and is thrown.
 */
function certificateOf(pem: string): X509Certificate | null {
  try {
    return new X509Certificate(pem)
  } catch (error) {
    if (String((error as { code?: unknown }).code ?? '').startsWith('ERR_OSSL_')) return null
    throw error
  }
}

async function readPem(dir: string, base: string): Promise<Pem | null> {
  try {
    const [key, cert] = await Promise.all([
      readFile(join(dir, `${base}.key`), 'utf8'),
      readFile(join(dir, `${base}.pem`), 'utf8'),
    ])
    return { key, cert }
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return null
    throw error
  }
}

/** Each file written beside itself and renamed over, so a reader never meets half of one. */
async function writePem(dir: string, base: string, pem: Pem): Promise<void> {
  for (const [file, text] of [
    [`${base}.key`, pem.key],
    [`${base}.pem`, pem.cert],
  ] as const) {
    const at = join(dir, file)
    await writeFile(`${at}.new`, text, { mode: 0o600 })
    await narrow(`${at}.new`)
    await rename(`${at}.new`, at)
  }
}
