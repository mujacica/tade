import { createHash, verify } from 'node:crypto'
import {
  ACTIVITY_PASS_MS,
  CHALLENGE_MS,
  PAIRING_DAY_MOST,
  PAIRING_WINDOW_MOST,
  PASS_MS,
  RELAY_BODY_MOST,
  RELAY_PATHS,
  RENEW_AFTER_MS,
  type RelayPush,
  SEALED_MOST,
  SEND_WINDOW_MS,
  SIGNATURE_HEADER,
} from '@tade/protocol/push-relay'
import { describe, expect, it } from 'vitest'
import { DAY_MS, TOKEN_MS } from '../src/gate.ts'
import worker, { Gate } from '../src/worker.ts'
import { APP, Phone } from './phone.ts'
import { ALERT, pem, random, Tade, World } from './world.ts'

const STATE = { mark: 'needs-you', waiting: 2, working: 3 } as const
const jwtOf = (authorization: string | null) =>
  (authorization ?? '').replace('bearer ', '').split('.')

describe('a push', () => {
  it('reaches the phone that gave the pass, signed with the relay’s key', async () => {
    const world = new World()
    const tade = new Tade()
    const { phone, pass } = await world.paired(tade)
    expect(await world.send(tade, pass)).toEqual({ status: 200, ok: true })
    const [heard] = world.apple.heard
    expect(heard?.url).toBe(`https://api.push.apple.com/3/device/${phone.token}`)
    const [head = '', claims = '', signature = ''] = jwtOf(
      heard?.headers.get('authorization') ?? '',
    )
    const json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())
    expect(json(head)).toEqual({ alg: 'ES256', kid: 'TESTKEY123' })
    expect(json(claims)).toEqual({ iss: '3WJ3CKJ897', iat: world.at / 1000 })
    const key = { key: world.env.APNS_KEY ?? '', dsaEncoding: 'ieee-p1363' as const }
    const signed = Buffer.from(`${head}.${claims}`)
    expect(verify('sha256', signed, key, Buffer.from(signature, 'base64url'))).toBe(true)
  })

  it('goes to Apple’s test system for a build run from Xcode', async () => {
    const world = new World({ APNS_KEY_SANDBOX: pem(), APNS_KEY_ID_SANDBOX: 'TESTKEY456' })
    const tade = new Tade()
    const phone = new Phone(world.maker)
    const ticket = String((await world.prove(phone, { where: 'appattestdevelop' })).ticket)
    const ask = async (sandbox: boolean) => {
      const challenge = await world.challenge()
      const of = { challenge, ticket, tade: tade.identity, pairing: random() }
      return world.askPass(phone, { ...phone.asks(of), sandbox })
    }
    expect(await ask(false)).toMatchObject({ status: 403, code: 'test', kind: 'refused' })
    await world.send(tade, String((await ask(true)).pass))
    const [heard] = world.apple.heard
    expect(heard?.url).toMatch(/^https:\/\/api\.sandbox\.push\.apple\.com\//)
    const [head = ''] = jwtOf(heard?.headers.get('authorization') ?? '')
    expect(Buffer.from(head, 'base64url').toString()).toContain('TESTKEY456')
  })

  it('goes only where its pass is for', async () => {
    const world = new World()
    const tade = new Tade()
    const pushes: RelayPush[] = [
      ALERT,
      { kind: 'badge', badge: 0 },
      { kind: 'background' },
      { kind: 'start', badge: 2, state: STATE },
      { kind: 'update', badge: 2, state: STATE, loud: false },
      { kind: 'end', badge: 0, state: STATE },
    ]
    const took: Record<string, string[]> = {}
    for (const kind of ['device', 'start', 'activity'] as const) {
      const { pass } = await world.paired(tade, { kind })
      took[kind] = []
      for (const push of pushes) {
        const said = await world.send(tade, pass, push)
        if (said.ok) took[kind].push(push.kind)
        else expect(said).toMatchObject({ status: 400, code: 'kind', kind: 'refused' })
      }
    }
    expect(took).toEqual({
      device: ['alert', 'badge', 'background'],
      start: ['start'],
      activity: ['update', 'end'],
    })
  })

  it('takes a number on its own, and none on a silent push', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    expect(await world.send(tade, pass, { kind: 'badge', badge: 0 })).toMatchObject({ ok: true })
    expect(world.apple.heard[0]?.payload).toEqual({ aps: { badge: 0 } })
    for (const push of [
      { kind: 'background', badge: 1 },
      { kind: 'badge' },
      { kind: 'badge', badge: -1 },
      { kind: 'badge', badge: 1, sealed: 'x' },
    ])
      expect(await world.send(tade, pass, push as unknown as RelayPush)).toMatchObject({
        status: 400,
        code: 'shape',
      })
    expect(world.apple.heard).toHaveLength(1)
  })

  it('has no room for words in the clear', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade, { kind: 'activity' })
    for (const more of [
      { reason: 'fixing the login' },
      { mark: 'fixing the login' },
      { rev: 'fixing.the.login' },
      { top: { says: 'rm -rf' } },
    ]) {
      const push = { kind: 'update', badge: 1, loud: true, state: { ...STATE, ...more } }
      expect(await world.send(tade, pass, push as unknown as RelayPush)).toMatchObject({
        status: 400,
        code: 'shape',
      })
    }
    expect(world.apple.heard).toEqual([])
  })
})

describe('a pass is no use to', () => {
  it('another Tade, which cannot sign for the one it names', async () => {
    const world = new World()
    const { pass } = await world.paired(new Tade())
    const asked = world.asked
    expect(await world.send(new Tade(), pass)).toMatchObject({
      status: 403,
      code: 'signature',
      kind: 'refused',
    })
    // And it is turned away before anything is counted or billed for it.
    expect(world.asked).toBe(asked)
    expect(world.apple.heard).toEqual([])
  })

  it('a thief with no signature, or one from another request', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    const body = world.body(pass)
    const other = tade.signed(world.body(pass))
    for (const signature of ['', 'nonsense', other])
      expect(
        await world.ask(RELAY_PATHS.send, body, { [SIGNATURE_HEADER]: signature }),
      ).toMatchObject({ code: 'signature' })
    expect(world.apple.heard).toEqual([])
  })

  it('anybody once it is changed, or made up', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    for (let at = 4; at < pass.length - 1; at += 13) {
      const changed = `${pass.slice(0, at)}${pass[at] === 'A' ? 'B' : 'A'}${pass.slice(at + 1)}`
      expect(await world.send(tade, changed)).toMatchObject({
        status: 401,
        code: 'pass',
        kind: 'gone',
      })
    }
    const ticket = String((await world.prove(new Phone(world.maker))).ticket)
    expect(await world.send(tade, `tp1.${ticket.slice(4)}`)).toMatchObject({ code: 'pass' })
    expect(world.apple.heard).toEqual([])
  })

  it('anybody once it has run out', async () => {
    const world = new World()
    const tade = new Tade()
    const phone = new Phone(world.maker)
    const long = await world.paired(tade, { phone })
    const short = await world.paired(tade, { phone, kind: 'activity' })
    const update: RelayPush = { kind: 'update', badge: 1, state: STATE, loud: true }
    world.at += ACTIVITY_PASS_MS
    expect(await world.send(tade, short.pass, update)).toMatchObject({ ok: true })
    world.at += 1
    expect(await world.send(tade, short.pass, update)).toMatchObject({
      status: 410,
      code: 'expired',
      kind: 'gone',
    })
    expect(await world.send(tade, long.pass)).toMatchObject({ ok: true })
    world.at += PASS_MS
    expect(await world.send(tade, long.pass)).toMatchObject({ code: 'expired' })
  })

  it('anybody once its phone took it back, with every other of that pairing', async () => {
    const world = new World()
    const tade = new Tade()
    const first = await world.paired(tade)
    const { phone, pairing } = first
    const renewed = await world.paired(tade, { phone, pairing })
    const elsewhere = await world.paired(new Tade(), { phone, pairing })
    const again = await world.paired(tade, { phone })
    expect(renewed.pass).not.toBe(first.pass)
    const cancel = JSON.stringify({ pass: first.pass })
    expect(await world.ask(RELAY_PATHS.cancel, cancel)).toEqual({ status: 200, ok: true })
    expect(await world.ask(RELAY_PATHS.cancel, cancel)).toEqual({ status: 200, ok: true })
    world.restart()
    for (const pass of [first.pass, renewed.pass])
      expect(await world.send(tade, pass)).toMatchObject({
        status: 410,
        code: 'cancelled',
        kind: 'gone',
      })
    // Nor is a new one made for it. Another Tade, and a new pairing, are untouched.
    const challenge = await world.challenge()
    const of = { challenge, ticket: first.ticket, tade: tade.identity, pairing }
    expect(await world.askPass(phone, phone.asks(of))).toMatchObject({ code: 'cancelled' })
    expect(elsewhere.pass).toMatch(/^tp1\./)
    expect(await world.send(tade, again.pass)).toMatchObject({ ok: true })
  })

  it('a Tade that was blocked, for as long as it is', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    // README.md's own statements, in the order they are written there.
    world.db.exec(`INSERT OR REPLACE INTO loud VALUES ('${hashOf(tade)}', '2027-01-02')`)
    world.db.exec(`INSERT INTO blocked SELECT tade FROM loud WHERE tade = '${hashOf(tade)}'`)
    expect(await world.send(tade, pass)).toMatchObject({
      status: 403,
      code: 'blocked',
      kind: 'refused',
    })
    const asked = world.asked
    await world.send(tade, pass)
    expect(world.asked).toBe(asked)
    world.db.exec('DELETE FROM blocked')
    world.at += 61_000
    expect(await world.send(tade, pass)).toMatchObject({ ok: true })
  })
})

/** A Tade as the gate knows it. */
const hashOf = (tade: Tade): string =>
  createHash('sha256').update(tade.identity).digest('base64url')

describe('a request', () => {
  it('sent again is refused, after a restart and across midnight too', async () => {
    const world = new World()
    world.at = Date.UTC(2027, 0, 2, 23, 59)
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    const body = world.body(pass)
    expect(await world.sendBody(tade, body)).toMatchObject({ ok: true })
    const no = { status: 409, code: 'replayed', kind: 'refused' }
    expect(await world.sendBody(tade, body)).toMatchObject(no)
    world.restart()
    world.at += 2 * 60_000
    expect(await world.sendBody(tade, body)).toMatchObject(no)
    world.at += SEND_WINDOW_MS
    expect(await world.sendBody(tade, body)).toMatchObject({ code: 'clock' })
    expect(world.apple.heard).toHaveLength(1)
  })

  it('from a clock that is off says what time it is', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    const body = world.body(pass)
    for (const off of [SEND_WINDOW_MS + 1, -SEND_WINDOW_MS - 1]) {
      world.at += off
      expect(await world.sendBody(tade, body)).toMatchObject({
        status: 401,
        code: 'clock',
        now: world.at,
      })
      world.at -= off
    }
  })

  it('that is not one is refused in words', async () => {
    const world = new World()
    expect(await world.ask('/')).toMatchObject({ status: 404, code: 'path' })
    expect(await world.ask('/relay/2/send', '{}')).toMatchObject({ code: 'path' })
    expect(await world.ask(RELAY_PATHS.send)).toMatchObject({ code: 'path' })
    expect(await world.ask(RELAY_PATHS.try, '{}')).toMatchObject({ code: 'path' })
    expect(await world.ask(RELAY_PATHS.send, 'not json')).toMatchObject({
      status: 400,
      code: 'shape',
      why: 'The relay could not read that request.',
    })
    const long = 'x'.repeat(RELAY_BODY_MOST + 1)
    expect(await world.ask(RELAY_PATHS.send, long)).toMatchObject({ status: 413, code: 'size' })
    const declared = { 'content-length': String(RELAY_BODY_MOST + 1) }
    expect(await world.ask(RELAY_PATHS.send, '{}', declared)).toMatchObject({ code: 'size' })
    expect(await world.ask(RELAY_PATHS.cancel, '{"pass":"tp1.x"}')).toMatchObject({ code: 'shape' })
    const unknown = JSON.stringify({ pass: `tp1.${'A'.repeat(200)}` })
    expect(await world.ask(RELAY_PATHS.cancel, unknown)).toMatchObject({ code: 'pass' })
    expect(world.asked).toBe(0)
  })
})

describe('a phone', () => {
  it('proves itself once, and then asks for as many passes as it needs', async () => {
    const world = new World()
    const phone = new Phone(world.maker)
    const proved = await world.prove(phone)
    expect(proved).toMatchObject({ ok: true, until: world.at + PASS_MS })
    const challenge = await world.challenge()
    const of = { challenge, ticket: String(proved.ticket), pairing: random() }
    for (const kind of ['device', 'start'] as const)
      expect(
        await world.askPass(phone, phone.asks({ ...of, kind, tade: new Tade().identity })),
      ).toMatchObject({ until: world.at + PASS_MS, renew: world.at + RENEW_AFTER_MS })
    world.at += PASS_MS + 1
    const late = { ...of, challenge: await world.challenge(), tade: new Tade().identity }
    expect(await world.askPass(phone, phone.asks(late))).toMatchObject({
      status: 401,
      code: 'ticket',
    })
  })

  it('that Apple does not vouch for gets nothing, and is told why', async () => {
    const world = new World()
    const stranger = new Phone(new World().maker)
    expect(await world.prove(stranger)).toMatchObject({
      status: 403,
      code: 'app',
      kind: 'refused',
      why: 'Apple does not confirm that this is the Tade app.',
      reason: 'not signed by Apple',
    })
    const other = await world.prove(new Phone(world.maker), { app: `${APP}.other` })
    expect(other).toMatchObject({ code: 'app', reason: 'another app' })
    const challenge = await world.challenge()
    const body = { challenge, keyId: 'A'.repeat(43), attestation: 'A'.repeat(1_000) }
    expect(await world.ask(RELAY_PATHS.phone, JSON.stringify(body))).toMatchObject({ code: 'app' })
    expect(world.asked).toBe(0)
  })

  it('answers a challenge within ten minutes, and only the relay’s own', async () => {
    const world = new World()
    const phone = new Phone(world.maker)
    const ticket = String((await world.prove(phone)).ticket)
    const challenge = await world.challenge()
    const of = { challenge, ticket, tade: new Tade().identity, pairing: random() }
    world.at += CHALLENGE_MS + 1
    const no = { status: 401, code: 'challenge' }
    expect(await world.askPass(phone, phone.asks(of))).toMatchObject(no)
    const made = { ...of, challenge: `tc1.${'A'.repeat(60)}` }
    expect(await world.askPass(phone, phone.asks(made))).toMatchObject(no)
  })

  it('cannot have its request signed, or changed, by anybody else', async () => {
    const world = new World()
    const phone = new Phone(world.maker)
    const ticket = String((await world.prove(phone)).ticket)
    const challenge = await world.challenge()
    const ask = phone.asks({ challenge, ticket, tade: new Tade().identity, pairing: random() })
    const no = { status: 403, code: 'phone', kind: 'refused' }
    expect(await world.askPass(phone, ask, new Phone(world.maker))).toMatchObject(no)
    const body = JSON.stringify(ask)
    const assertion = { 'tade-assertion': phone.assert(body) }
    const thief = JSON.stringify({ ...ask, tade: new Tade().identity })
    expect(await world.ask(RELAY_PATHS.pass, thief, assertion)).toMatchObject(no)
    expect(await world.ask(RELAY_PATHS.pass, body)).toMatchObject(no)
    expect(await world.ask(RELAY_PATHS.pass, body, assertion)).toMatchObject({ ok: true })
  })
})

describe('a flood', () => {
  it('from one pairing stops at its ceiling, and then costs nothing', async () => {
    const world = new World()
    const tade = new Tade()
    const { phone, pass } = await world.paired(tade)
    for (let one = 0; one < PAIRING_WINDOW_MOST; one++) await world.send(tade, pass)
    expect(world.apple.heard).toHaveLength(PAIRING_WINDOW_MOST)
    expect(await world.send(tade, pass)).toMatchObject({
      status: 429,
      code: 'ceiling',
      kind: 'later',
      again: SEND_WINDOW_MS / 1000,
    })
    const asked = world.asked
    for (let one = 0; one < 20; one++)
      expect(await world.send(tade, pass)).toMatchObject({ code: 'ceiling' })
    expect(world.asked).toBe(asked)
    expect(world.apple.heard).toHaveLength(PAIRING_WINDOW_MOST)
    // Who it was can be found and blocked; nobody else is held up by it.
    expect(world.sql.exec('SELECT tade FROM loud').toArray()).toEqual([{ tade: hashOf(tade) }])
    const other = await world.paired(new Tade(), { phone })
    expect(other.pass).toMatch(/^tp1\./)
    world.at += SEND_WINDOW_MS + 1
    expect(await world.send(tade, pass)).toMatchObject({ ok: true })
  })

  it('spread over a day stops at the day’s ceiling, until midnight', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    await world.send(tade, pass)
    world.db.exec(`UPDATE pairings SET sent = ${PAIRING_DAY_MOST}, ids = '[]'`)
    expect(await world.send(tade, pass)).toMatchObject({ code: 'ceiling', again: 12 * 3_600 })
    world.at += DAY_MS / 2
    expect(await world.send(tade, pass)).toMatchObject({ ok: true })
  })

  it('from everybody stops at the relay’s own daily stop', async () => {
    const world = new World({ SENDS_A_DAY: '4' })
    const tade = new Tade()
    const one = await world.paired(tade)
    const two = await world.paired(tade)
    await world.send(tade, one.pass)
    await world.send(tade, two.pass)
    const no = { status: 503, code: 'day', kind: 'later', again: 12 * 3_600 }
    expect(await world.send(tade, one.pass)).toMatchObject(no)
    const asked = world.asked
    expect(await world.send(tade, two.pass)).toMatchObject(no)
    expect(world.asked).toBe(asked)
    expect(world.apple.heard).toHaveLength(2)
    // Taking a pass back is never stopped.
    const cancel = JSON.stringify({ pass: one.pass })
    expect(await world.ask(RELAY_PATHS.cancel, cancel)).toMatchObject({ ok: true })
    world.at += DAY_MS / 2
    expect(await world.send(tade, two.pass)).toMatchObject({ ok: true })
  })

  it('is stopped altogether where the daily stop cannot be read', async () => {
    const world = new World({ SENDS_A_DAY: 'plenty' })
    const { pass } = await world.paired(new Tade())
    expect(pass).toBe('undefined')
  })
})

describe('Apple', () => {
  it.each([
    [410, 'Unregistered', { status: 410, code: 'gone', kind: 'gone' }],
    [410, 'ExpiredToken', { status: 410, code: 'gone', kind: 'gone' }],
    [400, 'BadDeviceToken', { status: 502, code: 'apple-refused', kind: 'refused' }],
    [403, 'InvalidProviderToken', { status: 502, code: 'apple-key', kind: 'later', again: 900 }],
    [429, 'TooManyRequests', { status: 503, code: 'apple-busy', kind: 'later', again: 60 }],
    [500, 'InternalServerError', { status: 503, code: 'apple-busy', kind: 'later', again: 900 }],
    [503, undefined, { status: 503, code: 'apple-busy', kind: 'later', again: 900 }],
  ])('saying %i %s is passed on', async (status, reason, expected) => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    world.apple.says(status, reason)
    const said = await world.send(tade, pass)
    expect(said).toMatchObject(reason === undefined ? expected : { ...expected, reason })
    expect(world.apple.heard).toHaveLength(1)
  })

  it('being slow is given up on, and being away is said', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    world.apple.sleeps()
    expect(await world.send(tade, pass)).toMatchObject({
      status: 504,
      code: 'apple-slow',
      kind: 'later',
      again: 60,
    })
    world.apple.answer = () => Promise.reject(new TypeError('no route'))
    expect(await world.send(tade, pass)).toMatchObject({ status: 502, code: 'apple-away' })
  })

  it('is signed one token for everybody, made again after forty minutes', async () => {
    const world = new World()
    const tade = new Tade()
    const passes = await Promise.all([1, 2, 3].map(() => world.paired(tade)))
    await Promise.all(passes.map(({ pass }) => world.send(tade, pass)))
    world.restart()
    await world.send(tade, passes[0]?.pass ?? '')
    const tokens = () => new Set(world.apple.heard.map((one) => one.headers.get('authorization')))
    expect(tokens().size).toBe(1)
    world.at += TOKEN_MS
    await world.send(tade, passes[0]?.pass ?? '')
    expect(tokens().size).toBe(2)
    // A key that is replaced is used from the next push on.
    world.env.APNS_KEY = pem()
    await world.send(tade, passes[0]?.pass ?? '')
    expect(tokens().size).toBe(3)
  })

  it('is asked about an address no phone has, once a minute at most', async () => {
    const world = new World()
    world.apple.says(400, 'BadDeviceToken')
    expect(await world.ask(RELAY_PATHS.try)).toMatchObject({
      status: 200,
      works: true,
      apple: { live: 'BadDeviceToken', test: 'BadDeviceToken' },
    })
    expect(world.apple.heard.map((one) => new URL(one.url).host).sort()).toEqual([
      'api.push.apple.com',
      'api.sandbox.push.apple.com',
    ])
    expect(world.apple.heard.every((one) => one.url.endsWith(`/${'0'.repeat(64)}`))).toBe(true)
    world.at += 20_000
    expect(await world.ask(RELAY_PATHS.try)).toMatchObject({ status: 429, code: 'soon', again: 40 })
    const asked = world.asked
    expect(await world.ask(RELAY_PATHS.try)).toMatchObject({ code: 'soon', again: 40 })
    expect(world.asked).toBe(asked)
    world.at += 40_000
    world.apple.says(403, 'InvalidProviderToken')
    expect(await world.ask(RELAY_PATHS.try)).toMatchObject({
      works: false,
      apple: { live: 'InvalidProviderToken' },
    })
  })
})

describe('the relay', () => {
  it('is off while it is switched off, and says so before it is set up', async () => {
    expect(await new World({ RELAY_OFF: 'on' }).ask(RELAY_PATHS.challenge)).toMatchObject({
      status: 503,
      code: 'off',
      kind: 'later',
      again: 3_600,
    })
    for (const gone of ['APNS_KEY', 'APNS_KEY_ID', 'PASS_KEY'])
      expect(await new World({ [gone]: undefined }).ask(RELAY_PATHS.challenge)).toMatchObject({
        status: 503,
        code: 'unready',
      })
  })

  it('says a secret is wrong, and nothing of what is in it', async () => {
    const key = new World({ APNS_KEY: 'c2VjcmV0IHdvcmRz' })
    const said = await key.ask(RELAY_PATHS.try)
    expect(said).toMatchObject({ code: 'unready' })
    expect(JSON.stringify(said)).not.toContain('c2Vj')
    const short = await new World({ PASS_KEY: 'c2hvcnQ=' }).ask(RELAY_PATHS.challenge)
    expect(short).toMatchObject({ code: 'trouble', reason: 'PASS_KEY is not 32 bytes' })
  })

  it('says it is in trouble where its memory is, and forgets nobody for it', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    world.env.GATE.get = () => ({ fetch: () => Promise.reject(new Error('Exceeded allowed rows')) })
    const said = await world.send(tade, pass)
    expect(said).toMatchObject({ status: 503, code: 'trouble', kind: 'later', again: 300 })
    expect(JSON.stringify(said)).not.toContain('Exceeded')
  })

  it('keeps no address, no words, no key and no name', async () => {
    const world = new World()
    const tade = new Tade()
    const { phone, pass, pairing } = await world.paired(tade)
    await world.send(tade, pass, { kind: 'alert', sealed: 'U0VBTEVE', collapse: 'MARK' })
    await world.ask(RELAY_PATHS.cancel, JSON.stringify({ pass }))
    world.at += 2_000
    await world.paired(tade)
    const tables = world.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray()
    const kept = JSON.stringify(
      tables.map(({ name }) => world.sql.exec(`SELECT * FROM ${name}`).toArray()),
    )
    for (const one of [phone.token, pass, pairing, tade.identity, 'U0VBTEVE', 'MARK'])
      expect(kept).not.toContain(one)
    expect(world.sql.exec('SELECT * FROM totals ORDER BY kind').toArray()).toEqual([
      { day: '2027-01-02', kind: 'alert', sent: 1 },
      { day: '2027-01-02', kind: 'pass', sent: 2 },
    ])
  })

  it('forgets a total after ninety days, and a cancelled pairing after a year', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    await world.ask(RELAY_PATHS.cancel, JSON.stringify({ pass }))
    const rows = (table: string) => world.sql.exec(`SELECT * FROM ${table}`).toArray().length
    world.at += 91 * DAY_MS
    await world.paired(tade)
    world.at += 2_000
    await world.paired(tade)
    expect(rows('cancelled')).toBe(1)
    expect(world.sql.exec('SELECT DISTINCT day FROM totals').toArray()).toEqual([
      { day: '2027-04-03' },
    ])
    world.at += PASS_MS
    await world.paired(tade)
    expect(rows('cancelled')).toBe(0)
  })

  it('takes the longest words it allows, inside what Apple allows', async () => {
    const world = new World()
    const tade = new Tade()
    const { pass } = await world.paired(tade)
    const push = {
      kind: 'alert',
      sealed: 'A'.repeat(SEALED_MOST),
      collapse: 'c'.repeat(64),
    } as const
    expect(await world.send(tade, pass, push)).toMatchObject({ ok: true })
    const bytes = Buffer.byteLength(JSON.stringify(world.apple.heard[0]?.payload))
    expect(bytes).toBeLessThanOrEqual(4_096)
  })

  it('is what Cloudflare is given', async () => {
    const world = new World()
    const answer = await worker.fetch(new Request('https://push.tade.sh/'), world.env)
    expect(answer.status).toBe(404)
    expect(answer.headers.get('cache-control')).toBe('no-store')
    // Cloudflare makes one with two arguments, and its own clock.
    const gate = new Gate({ storage: { sql: world.sql } }, world.env)
    expect(await gate.answer({ what: 'cancel', pairing: 'x' })).toEqual({ ok: true })
  })
})
