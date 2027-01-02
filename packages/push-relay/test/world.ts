import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import {
  ASSERTION_HEADER,
  type PassAsk,
  type PassKind,
  RELAY_PATHS,
  RELAY_URL,
  type RelayPush,
  SIGNATURE_HEADER,
  toSign,
} from '@tade/protocol/push-relay'
import { Gate, type Settings, type Sql } from '../src/gate.ts'
import { type Env, makeRelay } from '../src/relay.ts'
import { Maker, Phone, type Proof } from './phone.ts'

// The relay with everything around it scripted: Apple, the clock, the phones and
// the Tades. Its database is real SQLite. Every key in here is made here.

/** What Apple was sent. */
export interface Heard {
  url: string
  headers: Headers
  payload: Record<string, unknown>
}

/** Apple, answering what a test tells it to. */
export class Apple {
  readonly heard: Heard[] = []
  answer: (heard: Heard) => Response | Promise<Response> = () => new Response(null, { status: 200 })

  says(status: number, reason?: string): void {
    this.answer = () =>
      new Response(reason === undefined ? null : JSON.stringify({ reason }), { status })
  }

  /** Takes the request and never answers, until whoever asked gives up. */
  sleeps(): void {
    this.answer = () => new Promise<Response>(() => {})
  }

  readonly fetch: typeof fetch = async (to, init) => {
    const heard = {
      url: String(to),
      headers: new Headers(init?.headers),
      payload: JSON.parse(String(init?.body)) as Record<string, unknown>,
    }
    this.heard.push(heard)
    const signal = init?.signal
    const gaveUp = new Promise<never>((_, no) => {
      signal?.addEventListener('abort', () => no(signal.reason))
    })
    return Promise.race([this.answer(heard), gaveUp])
  }
}

/** A Tade: its secret, and what it signs. */
export class Tade {
  readonly #key = makeDeviceKey()
  readonly identity = this.#key.publicKey
  signed = (body: string): string => signWith(this.#key.privateKey, toSign('send', body))
}

export const ALERT: RelayPush = { kind: 'alert', sealed: 'bG9ja2Vk' }
export const pem = (): string =>
  generateKeyPairSync('ec', { namedCurve: 'P-256' })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString()

export const random = (): string => randomBytes(16).toString('base64url')

/** What came back: the relay's JSON, and its status beside it. */
export type Said = Record<string, unknown> & { status: number }

export class World {
  at = Date.UTC(2027, 0, 2, 12)
  readonly apple = new Apple()
  readonly maker = new Maker()
  readonly db = new DatabaseSync(':memory:')
  /** How many times the gate was asked, which is what is billed. */
  asked = 0
  readonly env: Env
  #gate: Gate
  #relay: ReturnType<typeof makeRelay>

  constructor(settings: Partial<Settings> = {}) {
    this.env = {
      APNS_KEY: pem(),
      APNS_KEY_ID: 'TESTKEY123',
      PASS_KEY: randomBytes(32).toString('base64'),
      APPLE_TEAM: '3WJ3CKJ897',
      APP_ID: 'net.mujacic.tade.mobile',
      SENDS_A_DAY: '200000',
      ...settings,
      GATE: {
        idFromName: (name) => name,
        get: () => ({
          fetch: (request) => {
            this.asked++
            return this.#gate.fetch(request)
          },
        }),
      },
    }
    this.#gate = this.#makeGate()
    this.#relay = this.#makeRelay()
  }

  get sql(): Sql {
    return {
      exec: (query, ...values) => {
        const rows = this.db.prepare(query).all(...values) as Record<string, unknown>[]
        return { toArray: () => rows }
      },
    }
  }

  #makeGate = () => new Gate({ storage: { sql: this.sql } }, this.env, () => this.at)
  #makeRelay = () =>
    makeRelay({ apple: this.apple.fetch, now: () => this.at, root: this.maker.root, waitMs: 50 })

  /** Cloudflare ends the running copies and starts new ones, the database kept. */
  restart(): void {
    this.#gate = this.#makeGate()
    this.#relay = this.#makeRelay()
  }

  async ask(path: string, body?: string, headers: Record<string, string> = {}): Promise<Said> {
    const init = body === undefined ? { headers } : { method: 'POST', body, headers }
    const answer = await this.#relay(new Request(`${RELAY_URL}${path}`, init), this.env)
    return { ...((await answer.json()) as object), status: answer.status }
  }

  async challenge(): Promise<string> {
    return String((await this.ask(RELAY_PATHS.challenge)).challenge)
  }

  async prove(phone: Phone, proof: Proof = {}): Promise<Said> {
    const challenge = await this.challenge()
    return this.ask(
      RELAY_PATHS.phone,
      JSON.stringify({
        challenge,
        keyId: phone.keyId.toString('base64url'),
        attestation: phone.attest(challenge, proof).toString('base64url'),
      }),
    )
  }

  askPass(phone: Phone, ask: PassAsk, by: Phone = phone): Promise<Said> {
    const body = JSON.stringify(ask)
    return this.ask(RELAY_PATHS.pass, body, { [ASSERTION_HEADER]: by.assert(body) })
  }

  /** A phone that paired a Tade, and its pass. */
  async paired(
    tade: Tade,
    { kind = 'device' as PassKind, phone = new Phone(this.maker), pairing = random() } = {},
  ): Promise<{ phone: Phone; pass: string; pairing: string; ticket: string }> {
    const ticket = String((await this.prove(phone)).ticket)
    const challenge = await this.challenge()
    const said = await this.askPass(
      phone,
      phone.asks({ challenge, ticket, tade: tade.identity, pairing, kind }),
    )
    return { phone, pass: String(said.pass), pairing, ticket }
  }

  /** One send's body, as a Tade would sign it. */
  body(pass: string, push: RelayPush = ALERT): string {
    return JSON.stringify({ pass, id: random(), at: this.at, push })
  }

  sendBody(tade: Tade, body: string): Promise<Said> {
    return this.ask(RELAY_PATHS.send, body, { [SIGNATURE_HEADER]: tade.signed(body) })
  }

  send(tade: Tade, pass: string, push: RelayPush = ALERT): Promise<Said> {
    return this.sendBody(tade, this.body(pass, push))
  }
}
