import {
  PAIRING_DAY_MOST,
  PAIRING_WINDOW_MOST,
  PASS_MS,
  type RefusalCode,
  SEND_WINDOW_MS,
} from '@tade/protocol/push-relay'
import { providerToken } from './apple.ts'
import { packed, sha256, utf8 } from './bytes.ts'

// The one thing the relay remembers, and the one place it can say no for a
// reason that is not in the request: a pairing taken back, a Tade blocked, a
// send it already had, one pairing's ceiling, and the whole relay's daily stop.
//
// **One object for everybody, asked once per push.** The daily stop is a count
// of everything, so one place has to hold it; the rest sits beside it rather
// than costing a second request. It never waits on Apple, so it is awake for an
// instant per push, and even awake all month one object is 324,000 GB-s of the
// 400,000 the paid plan includes.
//
// It also holds Apple's provider token. Workers run in many places at once, and
// Apple refuses a key that signs itself a new token more than every twenty
// minutes, so one place makes it and everybody borrows it.
//
// **Nobody is named.** A pairing is a hash of a random number, a Tade a hash of
// its public key, and neither is in the totals.

export const DAY_MS = 86_400_000
/** A provider token is made again at this age: Apple wants it between 20 and 60 minutes. */
export const TOKEN_MS = 40 * 60_000
/** Totals are kept this many days, and a Tade that hit the ceiling this many. */
export const TOTALS_DAYS = 90
export const LOUD_DAYS = 7
/** The least between two looks at whether Apple is reached, whoever asks. */
export const TRY_MS = 60_000
/**
 * The total is written once a second or every fifty, whichever is first,
 * because each row written is billed. An object ended in between forgets fewer
 * than fifty, which against a stop of 200,000 is nothing.
 */
const WRITE_MS = 1_000
const WRITE_EVERY = 50

/** The Worker's settings (`wrangler.jsonc`) and secrets (README.md). */
export interface Settings {
  APNS_KEY?: string
  APNS_KEY_ID?: string
  /** A second key, for Apple's test system: needed only where the first is for the real one alone. */
  APNS_KEY_SANDBOX?: string
  APNS_KEY_ID_SANDBOX?: string
  PASS_KEY?: string
  /** Anything at all in it switches the relay off. */
  RELAY_OFF?: string
  APPLE_TEAM: string
  APP_ID: string
  SENDS_A_DAY: string
}

/** The SQLite a Durable Object is given (`ctx.storage.sql`), as much as is used of it. */
export interface Sql {
  exec(query: string, ...values: (string | number)[]): { toArray(): Record<string, unknown>[] }
}

export type GateAsk =
  /** One push: may it go, and with which token. */
  | {
      what: 'send'
      pairing: string
      tade: string
      id: string
      at: number
      kind: string
      sandbox: boolean
    }
  /** One pass about to be made. */
  | { what: 'pass'; pairing: string; tade: string }
  | { what: 'cancel'; pairing: string }
  /** Both tokens, at most once a minute. */
  | { what: 'try' }

export type GateNo = { ok: false; code: RefusalCode; again?: number; reason?: string }
export type GateSaid = { ok: true; bearer?: string; test?: string } | GateNo

export class Gate {
  readonly #sql: Sql
  readonly #env: Settings
  readonly #now: () => number
  #day = ''
  #sent = 0
  /** What is counted and not yet written, by kind. */
  #counted = new Map<string, number>()
  #written = 0
  #tried = 0
  #making = new Map<string, Promise<string>>()

  constructor(state: { storage: { sql: Sql } }, env: Settings, now: () => number = Date.now) {
    this.#sql = state.storage.sql
    this.#env = env
    // Cloudflare hands a Durable Object two arguments; only a test hands it a clock.
    this.#now = typeof now === 'function' ? now : Date.now
    for (const table of [
      'pairings (pairing TEXT PRIMARY KEY, day TEXT, sent INTEGER, ids TEXT)',
      'cancelled (pairing TEXT PRIMARY KEY, until INTEGER)',
      'blocked (tade TEXT PRIMARY KEY)',
      'loud (tade TEXT PRIMARY KEY, day TEXT)',
      'totals (day TEXT, kind TEXT, sent INTEGER, PRIMARY KEY (day, kind))',
      'tokens (name TEXT PRIMARY KEY, token TEXT, at INTEGER)',
    ])
      this.#sql.exec(`CREATE TABLE IF NOT EXISTS ${table} WITHOUT ROWID`)
  }

  async fetch(request: Request): Promise<Response> {
    return Response.json(await this.answer((await request.json()) as GateAsk))
  }

  async answer(ask: GateAsk): Promise<GateSaid> {
    const now = this.#now()
    this.#turn(now)
    // Before every stop: taking a pass back always works.
    if (ask.what === 'cancel') {
      if (!this.#has('cancelled', 'pairing', ask.pairing))
        this.#sql.exec('INSERT INTO cancelled VALUES (?, ?)', ask.pairing, now + PASS_MS)
      return { ok: true }
    }
    if (ask.what === 'try') {
      const wait = this.#tried + TRY_MS - now
      if (wait > 0) return { ok: false, code: 'soon', again: Math.ceil(wait / 1000) }
      this.#tried = now
      return this.#signed(async () => ({
        ok: true,
        bearer: await this.#token(false),
        test: await this.#token(true),
      }))
    }
    if (this.#has('blocked', 'tade', ask.tade)) return { ok: false, code: 'blocked' }
    if (this.#has('cancelled', 'pairing', ask.pairing)) return { ok: false, code: 'cancelled' }
    // A stop nobody can read is a stop at nought, never no stop.
    if (!(this.#sent < Number(this.#env.SENDS_A_DAY)))
      return { ok: false, code: 'day', again: toMidnight(now) }
    if (ask.what === 'pass') {
      this.#count('pass', now)
      return { ok: true }
    }
    return (
      this.#admit(ask, now) ??
      this.#signed(async () => ({ ok: true, bearer: await this.#token(ask.sandbox) }))
    )
  }

  /** Counts one push in, or says why not. Nothing in it waits, so two cannot both be the last. */
  #admit(ask: Extract<GateAsk, { what: 'send' }>, now: number): GateNo | null {
    const [row] = this.#sql
      .exec('SELECT day, sent, ids FROM pairings WHERE pairing = ?', ask.pairing)
      .toArray()
    const sent = row?.day === this.#day ? Number(row.sent) : 0
    // Each id is kept until a request signed at its moment would be too old anyway.
    const ids = (JSON.parse(String(row?.ids ?? '[]')) as [string, number][]).filter(
      ([, at]) => at + SEND_WINDOW_MS >= now,
    )
    if (ids.some(([id]) => id === ask.id)) return { ok: false, code: 'replayed' }
    if (sent >= PAIRING_DAY_MOST || ids.length >= PAIRING_WINDOW_MOST) {
      this.#sql.exec('INSERT OR REPLACE INTO loud VALUES (?, ?)', ask.tade, this.#day)
      const again = sent >= PAIRING_DAY_MOST ? toMidnight(now) : SEND_WINDOW_MS / 1000
      return { ok: false, code: 'ceiling', again }
    }
    this.#sql.exec(
      'INSERT OR REPLACE INTO pairings VALUES (?, ?, ?, ?)',
      ask.pairing,
      this.#day,
      sent + 1,
      JSON.stringify([...ids, [ask.id, ask.at]]),
    )
    this.#count(ask.kind, now)
    return null
  }

  #has(table: 'blocked' | 'cancelled', column: 'tade' | 'pairing', value: string): boolean {
    return this.#sql.exec(`SELECT 1 FROM ${table} WHERE ${column} = ?`, value).toArray().length > 0
  }

  /** A day's first request, or this object's: what is over goes, and the day's count is read. */
  #turn(now: number): void {
    const day = dayOf(now)
    if (day === this.#day) return
    this.#write(now)
    this.#day = day
    // Yesterday's stay: a request signed before midnight may come again after it.
    this.#sql.exec('DELETE FROM pairings WHERE day < ?', dayOf(now - DAY_MS))
    this.#sql.exec('DELETE FROM cancelled WHERE until < ?', now)
    this.#sql.exec('DELETE FROM loud WHERE day < ?', dayOf(now - LOUD_DAYS * DAY_MS))
    this.#sql.exec('DELETE FROM totals WHERE day < ?', dayOf(now - TOTALS_DAYS * DAY_MS))
    const [row] = this.#sql
      .exec('SELECT SUM(sent) AS sent FROM totals WHERE day = ?', day)
      .toArray()
    this.#sent = Number(row?.sent ?? 0)
  }

  #count(kind: string, now: number): void {
    this.#sent++
    this.#counted.set(kind, (this.#counted.get(kind) ?? 0) + 1)
    const waiting = [...this.#counted.values()].reduce((sum, one) => sum + one, 0)
    if (now - this.#written >= WRITE_MS || waiting >= WRITE_EVERY) this.#write(now)
  }

  #write(now: number): void {
    for (const [kind, sent] of this.#counted)
      this.#sql.exec(
        'INSERT INTO totals VALUES (?, ?, ?) ON CONFLICT (day, kind) DO UPDATE SET sent = sent + excluded.sent',
        this.#day,
        kind,
        sent,
      )
    this.#counted.clear()
    this.#written = now
  }

  /** An answer that needs the key, or that the key could not be read: a wrong paste, most likely. */
  async #signed(make: () => Promise<GateSaid>): Promise<GateSaid> {
    try {
      return await make()
    } catch (error) {
      const reason = `the key: ${error instanceof Error ? error.name : 'unreadable'}`
      return { ok: false, code: 'unready', again: 3_600, reason }
    }
  }

  /** Apple's token for one of its two systems, made once however many ask at the same moment. */
  async #token(sandbox: boolean): Promise<string> {
    const env = this.#env
    const own = sandbox && env.APNS_KEY_SANDBOX && env.APNS_KEY_ID_SANDBOX
    const id = ((own ? env.APNS_KEY_ID_SANDBOX : env.APNS_KEY_ID) ?? '').trim()
    const pem = (own ? env.APNS_KEY_SANDBOX : env.APNS_KEY) ?? ''
    // By the key's hash and not its id alone: a key put right is used at once.
    const name = packed(await sha256(utf8(`${id}\n${pem}`)))
    const now = this.#now()
    const [row] = this.#sql.exec('SELECT token, at FROM tokens WHERE name = ?', name).toArray()
    if (row !== undefined && now - Number(row.at) < TOKEN_MS) return String(row.token)
    const held = this.#making.get(name)
    if (held !== undefined) return held
    const making = providerToken({ pem, id, team: env.APPLE_TEAM }, now)
      .then((token) => {
        this.#sql.exec('DELETE FROM tokens WHERE at < ?', now - TOKEN_MS)
        this.#sql.exec('INSERT OR REPLACE INTO tokens VALUES (?, ?, ?)', name, token, now)
        return token
      })
      .finally(() => this.#making.delete(name))
    this.#making.set(name, making)
    return making
  }
}

/** A moment's day, UTC: `2027-01-02`. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
const toMidnight = (now: number): number => Math.ceil((DAY_MS - (now % DAY_MS)) / 1000)
