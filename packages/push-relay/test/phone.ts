import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto'
import type { PassAsk, PassKind } from '@tade/protocol/push-relay'
import { toSign } from '@tade/protocol/push-relay'

// An iPhone with App Attest, made here: the certificates Apple would sign, from
// a root of the test's own, and the two things its key signs. What it writes is
// read by the code under test and by nothing else, so the same mistake in both
// would pass; `attest.test.ts` holds the reading to Apple's own sample too.

type Part = Uint8Array | string

function der(tag: number, ...parts: Part[]): Buffer {
  const body = Buffer.concat(parts.map((one) => Buffer.from(one as Uint8Array)))
  const long = body.length.toString(16)
  const size = Buffer.from(long.length % 2 === 0 ? long : `0${long}`, 'hex')
  const length = body.length < 128 ? size : Buffer.concat([Buffer.from([0x80 + size.length]), size])
  return Buffer.concat([Buffer.from([tag]), length, body])
}
const oid = (hex: string) => der(0x06, Buffer.from(hex, 'hex'))
const utc = (text: string) => der(0x17, Buffer.from(text))

/** CBOR, as much as App Attest writes. */
export function cbor(what: unknown): Buffer {
  const head = (kind: number, size: number): Buffer => {
    if (size < 24) return Buffer.from([(kind << 5) | size])
    if (size < 256) return Buffer.from([(kind << 5) | 24, size])
    return Buffer.from([(kind << 5) | 25, size >> 8, size & 255])
  }
  if (typeof what === 'number') return head(0, what)
  if (typeof what === 'string') return Buffer.concat([head(3, what.length), Buffer.from(what)])
  if (what instanceof Uint8Array) return Buffer.concat([head(2, what.length), what])
  if (Array.isArray(what)) return Buffer.concat([head(4, what.length), ...what.map(cbor)])
  const entries = Object.entries(what as object)
  return Buffer.concat([
    head(5, entries.length),
    ...entries.flatMap(([k, v]) => [cbor(k), cbor(v)]),
  ])
}

const sha256 = (...parts: Part[]) => {
  const hash = createHash('sha256')
  for (const one of parts) hash.update(one)
  return hash.digest()
}
const spki = (key: KeyObject) => key.export({ format: 'der', type: 'spki' })
const ec = (namedCurve: string) => generateKeyPairSync('ec', { namedCurve })

interface CertOpts {
  key: KeyObject
  by: KeyObject
  hash: 'sha256' | 'sha384'
  nonce?: Uint8Array
  from?: string
  until?: string
}

function cert(opts: CertOpts): Buffer {
  const algorithm = der(0x30, oid(opts.hash === 'sha384' ? '2a8648ce3d040303' : '2a8648ce3d040302'))
  const name = der(0x30)
  const body = der(
    0x30,
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([7])),
    algorithm,
    name,
    der(0x30, utc(opts.from ?? '260101000000Z'), utc(opts.until ?? '460101000000Z')),
    name,
    spki(opts.key),
    ...(opts.nonce === undefined
      ? []
      : [
          der(
            0xa3,
            der(
              0x30,
              // One it has to step over, marked critical, as Apple's have.
              der(0x30, oid('551d0f'), der(0x01, Buffer.from([255])), der(0x04, der(0x05))),
              der(
                0x30,
                oid('2a864886f763640802'),
                der(0x04, der(0x30, der(0xa1, der(0x04, opts.nonce)))),
              ),
            ),
          ),
        ]),
  )
  return der(0x30, body, algorithm, der(0x03, Buffer.from([0]), sign(opts.hash, body, opts.by)))
}

/** Whoever signs for Apple: the root, and the certificate between. */
export class Maker {
  readonly #root = ec('P-384')
  readonly #between = ec('P-384')
  /** `Seams.root`. */
  readonly root = spki(this.#root.publicKey).toString('base64')

  chain(key: KeyObject, nonce: Uint8Array, dates: Pick<CertOpts, 'from' | 'until'> = {}): Buffer[] {
    return [
      cert({ key, by: this.#between.privateKey, hash: 'sha256', nonce, ...dates }),
      cert({ key: this.#between.publicKey, by: this.#root.privateKey, hash: 'sha384' }),
    ]
  }
}

export const APP = '3WJ3CKJ897.net.mujacic.tade.mobile'

export interface Proof {
  app?: string
  counter?: number
  where?: string
  /** The identifier inside the proof, where it is not the key's own. */
  inside?: Uint8Array
  dates?: Pick<CertOpts, 'from' | 'until'>
}

export class Phone {
  readonly #key = ec('P-256')
  readonly #maker: Maker
  #counter = 0
  readonly keyId = sha256(spki(this.#key.publicKey).subarray(-65))
  /** What iOS calls this app on this phone. */
  readonly token = randomBytes(32).toString('hex')

  constructor(maker: Maker) {
    this.#maker = maker
  }

  attest(challenge: string, proof: Proof = {}): Buffer {
    const count = Buffer.alloc(4)
    count.writeUInt32BE(proof.counter ?? 0)
    const authData = Buffer.concat([
      sha256(proof.app ?? APP),
      Buffer.from([0x40]),
      count,
      Buffer.from((proof.where ?? 'appattest').padEnd(16, '\0')),
      Buffer.from([0, 32]),
      proof.inside ?? this.keyId,
    ])
    const nonce = sha256(authData, sha256(challenge))
    return cbor({
      fmt: 'apple-appattest',
      attStmt: {
        x5c: this.#maker.chain(this.#key.publicKey, nonce, proof.dates),
        receipt: randomBytes(600),
      },
      authData,
    })
  }

  /** What goes in `ASSERTION_HEADER`. */
  assert(body: string, { app = APP, counter = ++this.#counter } = {}): string {
    const count = Buffer.alloc(4)
    count.writeUInt32BE(counter)
    const authenticatorData = Buffer.concat([sha256(app), Buffer.from([0x40]), count])
    const nonce = sha256(authenticatorData, sha256(toSign('pass', body)))
    const signature = sign('sha256', nonce, this.#key.privateKey)
    return cbor({ signature, authenticatorData }).toString('base64url')
  }

  /** What it asks a pass with, for one Tade. */
  asks(
    of: Pick<PassAsk, 'challenge' | 'ticket' | 'tade' | 'pairing'> & { kind?: PassKind },
  ): PassAsk {
    return { kind: 'device', token: this.token, sandbox: false, ...of }
  }
}
