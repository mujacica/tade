import { type createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import {
  connect,
  createServer,
  type Http2Server,
  type IncomingHttpHeaders,
  type ServerHttp2Stream,
} from 'node:http2'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  APNS_BACKOFF_MS,
  APNS_HOST,
  APNS_SANDBOX_HOST,
  APNS_TOKEN_FLOOR_MS,
  APNS_TOKEN_REFRESH_MS,
  APNS_TRIES,
  type ApnsKey,
  type ApnsNotice,
  apnsAnswerFor,
  apnsBadgePayloadOf,
  apnsKeyFrom,
  apnsPayloadOf,
  apnsPusher,
  DEVICE_PUSHERS,
  providerToken,
  reasonIn,
} from '../src/apns-out.ts'
import type { Resolved } from '../src/endpoint.ts'
import { ITEM_SAYS_MOST, type LiveItem, type LivePush, livePayloadOf } from '../src/live-out.ts'
import { PUSH_TTL_S } from '../src/push-out.ts'

// The APNs sender, driven against a fake Apple: a real HTTP/2 server on
// loopback, cleartext, so what is checked is this file's own request — the
// provider token verified with `node:crypto` against the key's public half,
// the headers Apple routes and collapses by, the body, the retries and the
// deadline — and not a stand-in's idea of HTTP/2.
//
// What it replaces is the connection's *destination* and nothing else: the
// sender resolves Apple's name, checks the address and hands the pinned
// `lookup` and the name to `connect`, which a test records and then points at
// loopback. Real delivery to a phone is a manual check, as Web Push's is.

/** A `.p8` as Apple hands one out: PKCS #8 PEM over P-256. */
function p8(): { pem: string; publicKey: ReturnType<typeof createPublicKey> } {
  const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return {
    pem: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: pair.publicKey,
  }
}

const TOKEN = 'ab'.repeat(32)
const NOTICE: ApnsNotice = {
  title: 'Tade',
  body: '[Approve] An agent',
  tag: 'tade',
  category: 'approval',
  badge: 2,
}

function keyOf(pem = p8().pem): ApnsKey {
  return apnsKeyFrom({
    keyId: 'ABCDE12345',
    teamId: 'TEAM123456',
    topic: 'sh.tade.mobile',
    p8: pem,
  })
}

/** One request the fake Apple was handed. */
interface Got {
  headers: IncomingHttpHeaders
  body: string
}

/** What the fake answers each request with, in order; past the end, `200`. */
type Answer = { status: number; reason?: string } | 'silent'

const servers: Http2Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((one) => new Promise((done) => one.close(done))))
})

async function fakeApple(answers: Answer[] = []) {
  const got: Got[] = []
  const server = createServer()
  servers.push(server)
  server.on('stream', (stream: ServerHttp2Stream, headers) => {
    const chunks: Buffer[] = []
    stream.on('data', (chunk: Buffer) => chunks.push(chunk))
    stream.on('end', () => {
      got.push({ headers, body: Buffer.concat(chunks).toString('utf8') })
      const answer = answers.shift() ?? { status: 200 }
      if (answer === 'silent') return
      stream.respond({ ':status': answer.status, 'apns-id': 'x' })
      stream.end(answer.reason === undefined ? '' : JSON.stringify({ reason: answer.reason }))
    })
    stream.on('error', () => {})
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const port = (server.address() as AddressInfo).port
  const asked: { authority: string; servername: string; lookup: unknown }[] = []
  return {
    got,
    asked,
    connect: (authority: string, options: { servername: string; lookup: unknown }) => {
      asked.push({ authority, ...options })
      return connect(`http://127.0.0.1:${port}`)
    },
  }
}

const publicAddress = (): Promise<readonly Resolved[]> =>
  Promise.resolve([{ address: '17.188.143.34', family: 4 }])

function decoded(jwt: string): { header: unknown; claims: unknown; signed: string; sig: Buffer } {
  const [h = '', c = '', s = ''] = jwt.split('.')
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString()),
    claims: JSON.parse(Buffer.from(c, 'base64url').toString()),
    signed: `${h}.${c}`,
    sig: Buffer.from(s, 'base64url'),
  }
}

describe('the team’s key', () => {
  it('reads a .p8 with or without its PEM lines and line breaks', () => {
    const { pem } = p8()
    expect(keyOf(pem).keyId).toBe('ABCDE12345')
    const flat = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')
    expect(keyOf(flat).teamId).toBe('TEAM123456')
  })

  it('refuses what is not one, in its own words and never quoting the key', () => {
    const base = { keyId: 'ABCDE12345', teamId: 'TEAM123456', topic: 'sh.tade.mobile' }
    const tried = (over: Partial<typeof base & { p8: string }>) => {
      try {
        apnsKeyFrom({ ...base, p8: p8().pem, ...over })
        return ''
      } catch (error) {
        return (error as Error).message
      }
    }
    expect(tried({ p8: 'c2VjcmV0LW5vdC1hLWtleQ' })).toBe('the APNs key is not a .p8 private key')
    expect(tried({ p8: 'c2VjcmV0LW5vdC1hLWtleQ' })).not.toContain('c2VjcmV0')
    expect(tried({ keyId: 'short' })).toContain('key id')
    expect(tried({ teamId: 'abc' })).toContain('team id')
    expect(tried({ topic: 'sh.tade\r\nx: y' })).toContain('bundle id')
    // A key on another curve is not Apple's.
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 })
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString()
    expect(tried({ p8: rsa })).toContain('P-256')
  })
})

describe('the provider token', () => {
  it('is an ES256 JWT naming the key and the team, signed so Apple’s check passes', () => {
    const { pem, publicKey } = p8()
    const jwt = providerToken(keyOf(pem), 1_700_000_123_456)
    const { header, claims, signed, sig } = decoded(jwt)
    expect(header).toEqual({ alg: 'ES256', kid: 'ABCDE12345' })
    // `iat` in seconds, and nothing else Apple does not ask for.
    expect(claims).toEqual({ iss: 'TEAM123456', iat: 1_700_000_123 })
    // The JOSE encoding: r and s, 32 bytes each, not DER.
    expect(sig).toHaveLength(64)
    expect(
      verify('sha256', Buffer.from(signed), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig),
    ).toBe(true)
  })

  it('is kept between sends and minted again once it is old, never per send', async () => {
    const apple = await fakeApple()
    let now = 1_700_000_000_000
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      now: () => now,
    })
    const to = { service: 'apns', token: TOKEN, sandbox: false } as const
    await send.send(to, NOTICE)
    now += 60_000
    await send.send(to, NOTICE)
    now += APNS_TOKEN_REFRESH_MS
    await send.send(to, NOTICE)
    const tokens = apple.got.map((one) => String(one.headers.authorization))
    expect(tokens[0]).toBe(tokens[1])
    expect(tokens[2]).not.toBe(tokens[1])
    expect(decoded(tokens[2]?.replace('bearer ', '') ?? '').claims).toMatchObject({
      iat: Math.floor(now / 1000),
    })
  })

  it('mints a fresh one once when Apple calls it expired, and not where minting is too soon', async () => {
    const to = { service: 'apns', token: TOKEN, sandbox: false } as const
    // Fresh: Apple saying expired is the clock, and minting again would be
    // `TooManyProviderTokenUpdates` — so it is a refusal, tried once.
    const young = await fakeApple([{ status: 403, reason: 'ExpiredProviderToken' }])
    const soon = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: young.connect as never,
    })
    expect((await soon.send(to, NOTICE)).kind).toBe('refused')
    expect(young.got).toHaveLength(1)
    // Old enough: one fresh token, one retry, sent.
    const apple = await fakeApple([
      { status: 200 },
      { status: 403, reason: 'ExpiredProviderToken' },
    ])
    let now = 1_700_000_000_000
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      now: () => now,
    })
    await send.send(to, NOTICE)
    now += APNS_TOKEN_FLOOR_MS
    expect(await send.send(to, NOTICE)).toEqual({ kind: 'sent', status: 200 })
    const tokens = apple.got.map((one) => String(one.headers.authorization))
    expect(tokens).toHaveLength(3)
    expect(tokens[1]).toBe(tokens[0])
    expect(tokens[2]).not.toBe(tokens[1])
  })
})

describe('one request to Apple', () => {
  it('names the push type, the topic, the collapse id and the token, at the production host', async () => {
    const apple = await fakeApple()
    const now = 1_700_000_000_000
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      now: () => now,
    })
    const answer = await send.send({ service: 'apns', token: TOKEN, sandbox: false }, NOTICE)
    expect(answer).toEqual({ kind: 'sent', status: 200 })
    const [one] = apple.got
    expect(one?.headers[':method']).toBe('POST')
    expect(one?.headers[':path']).toBe(`/3/device/${TOKEN}`)
    expect(one?.headers['apns-push-type']).toBe('alert')
    expect(one?.headers['apns-topic']).toBe('sh.tade.mobile')
    expect(one?.headers['apns-collapse-id']).toBe('tade')
    expect(one?.headers['apns-priority']).toBe('10')
    expect(one?.headers['apns-expiration']).toBe(String(Math.floor(now / 1000) + PUSH_TTL_S))
    expect(String(one?.headers.authorization)).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/)
    expect(JSON.parse(one?.body ?? '{}')).toEqual(apnsPayloadOf(NOTICE))
    // The name for TLS, and the address that was checked for the socket.
    expect(apple.asked[0]?.authority).toBe(`https://${APNS_HOST}`)
    expect(apple.asked[0]?.servername).toBe(APNS_HOST)
    const lookup = apple.asked[0]?.lookup as (
      host: string,
      o: { all?: boolean },
      cb: (e: unknown, a: unknown) => void,
    ) => void
    let addresses: unknown = null
    lookup('anything', { all: true }, (_e, a) => {
      addresses = a
    })
    expect(addresses).toEqual([{ address: '17.188.143.34', family: 4 }])
  })

  it('sends a background refresh with no alert, at background priority', async () => {
    const apple = await fakeApple()
    const now = 1_700_000_000_000
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      now: () => now,
    })
    const answer = await send.background({ service: 'apns', token: TOKEN, sandbox: false }, 0)
    expect(answer).toEqual({ kind: 'sent', status: 200 })
    const [one] = apple.got
    expect(one?.headers).toMatchObject({
      'apns-push-type': 'background',
      'apns-topic': 'sh.tade.mobile',
      'apns-priority': '5',
      'apns-collapse-id': 'tade-refresh',
      'apns-expiration': String(Math.floor(now / 1000) + PUSH_TTL_S),
    })
    expect(JSON.parse(one?.body ?? '{}')).toEqual({
      aps: { 'content-available': 1 },
      tade: { answered: true },
    })
  })

  it('sends only the number as an alert, with its own collapse id and nought included', async () => {
    const apple = await fakeApple()
    const now = 1_700_000_000_000
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      now: () => now,
    })
    const to = { service: 'apns', token: TOKEN, sandbox: false } as const
    expect(await send.badge(to, 2)).toEqual({ kind: 'sent', status: 200 })
    expect(await send.badge(to, 0)).toEqual({ kind: 'sent', status: 200 })
    expect(apple.got).toHaveLength(2)
    for (const [at, count] of [2, 0].entries()) {
      const one = apple.got[at]
      expect(one?.headers).toMatchObject({
        'apns-push-type': 'alert',
        'apns-topic': 'sh.tade.mobile',
        'apns-priority': '10',
        'apns-collapse-id': 'tade-badge',
        'apns-expiration': String(Math.floor(now / 1000) + PUSH_TTL_S),
      })
      expect(JSON.parse(one?.body ?? '{}')).toEqual(apnsBadgePayloadOf(count))
      expect(JSON.parse(one?.body ?? '{}')).toEqual({ aps: { badge: count } })
      expect(JSON.parse(one?.body ?? '{}').aps).not.toHaveProperty('alert')
      expect(JSON.parse(one?.body ?? '{}').aps).not.toHaveProperty('sound')
    }
  })

  it('goes to the sandbox host for a development build’s token', async () => {
    const apple = await fakeApple()
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
    })
    await send.send({ service: 'apns', token: TOKEN, sandbox: true }, NOTICE)
    expect(apple.asked[0]?.servername).toBe(APNS_SANDBOX_HOST)
  })

  it('never connects where Apple’s name resolves to a private address', async () => {
    const apple = await fakeApple()
    const send = apnsPusher({
      key: keyOf(),
      resolve: () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
      connect: apple.connect as never,
    })
    const answer = await send.send({ service: 'apns', token: TOKEN, sandbox: false }, NOTICE)
    expect(answer.kind).toBe('refused')
    expect(apple.asked).toEqual([])
  })

  it('refuses a token that is not one without connecting', async () => {
    const apple = await fakeApple()
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
    })
    for (const token of ['', 'zz'.repeat(32), 'ab'.repeat(10), `${'ab'.repeat(32)}/../x`]) {
      const answer = await send.send({ service: 'apns', token, sandbox: false }, NOTICE)
      expect(answer.kind, token).toBe('refused')
    }
    expect(apple.asked).toEqual([])
  })

  it('is a `later` where the name cannot be looked up: offline is not a gone token', async () => {
    const send = apnsPusher({
      key: keyOf(),
      resolve: () => Promise.reject(new Error('ENOTFOUND')),
      connect: () => {
        throw new Error('never')
      },
    })
    const answer = await send.send({ service: 'apns', token: TOKEN, sandbox: false }, NOTICE)
    expect(answer.kind).toBe('later')
  })
})

describe('what Apple’s answers mean', () => {
  it('drops a 410 Unregistered token, and nothing else that is not a retry', async () => {
    const apple = await fakeApple([{ status: 410, reason: 'Unregistered' }])
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
    })
    const answer = await send.send({ service: 'apns', token: TOKEN, sandbox: false }, NOTICE)
    expect(answer.kind).toBe('gone')
    expect(answer.kind === 'gone' && answer.why).toContain('Unregistered')
    // Tried once: gone is not retried.
    expect(apple.got).toHaveLength(1)
    // A development token sent to production is a 400, and forgetting on it
    // would make one wrong setting forget every phone.
    expect(apnsAnswerFor(400, 'BadDeviceToken').kind).toBe('refused')
    expect(apnsAnswerFor(403, 'InvalidProviderToken').kind).toBe('refused')
    expect(apnsAnswerFor(200, '').kind).toBe('sent')
  })

  it('reads Apple’s reason as a word, and says so where the answer is not one', () => {
    expect(reasonIn(Buffer.from('{"reason":"Unregistered"}'))).toBe('Unregistered')
    expect(reasonIn(Buffer.from('{"reason":"Bad\\r\\nInjected: yes"}'))).toBe('BadInjectedyes')
    expect(reasonIn(Buffer.from(''))).toBe('')
    expect(apnsAnswerFor(500, reasonIn(Buffer.from('<html>'))).kind === 'later').toBe(true)
    expect(reasonIn(Buffer.from('<html>'))).toContain('not JSON')
  })

  it('retries a 429 and a 5xx with a doubling backoff, and sends', async () => {
    const apple = await fakeApple([
      { status: 429, reason: 'TooManyRequests' },
      { status: 503, reason: 'ServiceUnavailable' },
    ])
    const waits: number[] = []
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      sleep: (ms) => {
        waits.push(ms)
        return Promise.resolve()
      },
    })
    const answer = await send.send({ service: 'apns', token: TOKEN, sandbox: false }, NOTICE)
    expect(answer).toEqual({ kind: 'sent', status: 200 })
    expect(apple.got).toHaveLength(3)
    expect(waits).toEqual([APNS_BACKOFF_MS, APNS_BACKOFF_MS * 2])
  })

  it('stops after its tries and answers `later`, leaving the rest to the window', async () => {
    const apple = await fakeApple(Array.from({ length: 10 }, () => ({ status: 500 })))
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      sleep: () => Promise.resolve(),
    })
    const answer = await send.send({ service: 'apns', token: TOKEN, sandbox: false }, NOTICE)
    expect(answer.kind).toBe('later')
    expect(apple.got).toHaveLength(APNS_TRIES)
  })

  it('gives up at the deadline when Apple never answers', async () => {
    const apple = await fakeApple(['silent'])
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      deadlineMs: 150,
    })
    const started = performance.now()
    const answer = await send.send({ service: 'apns', token: TOKEN, sandbox: false }, NOTICE)
    expect(answer).toEqual({ kind: 'later', status: 0, why: 'no answer in 0.15s' })
    // Bounded by the deadline, not by Apple: generous for a loaded runner.
    expect(performance.now() - started).toBeLessThan(5_000)
  })

  it('never waits past the deadline for a retry', async () => {
    const apple = await fakeApple([{ status: 503 }, { status: 503 }])
    const waits: number[] = []
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      deadlineMs: APNS_BACKOFF_MS / 2,
      sleep: (ms) => {
        waits.push(ms)
        return Promise.resolve()
      },
    })
    const answer = await send.send({ service: 'apns', token: TOKEN, sandbox: false }, NOTICE)
    expect(answer.kind).toBe('later')
    expect(waits).toEqual([])
    expect(apple.got).toHaveLength(1)
  })
})

describe('what a notification carries to the app', () => {
  it('is the alert, the category and the thread, and nothing of the work without details', () => {
    expect(apnsPayloadOf(NOTICE)).toEqual({
      aps: {
        alert: { title: 'Tade', body: '[Approve] An agent' },
        badge: 2,
        sound: 'default',
        'thread-id': 'tade',
        category: 'approval',
      },
    })
  })

  it('carries the work’s address and revision only where the notice names it', () => {
    const named: ApnsNotice = { ...NOTICE, opens: '/t/shop/refunds', rev: 'p0.a1.q0' }
    expect(apnsPayloadOf(named).tade).toEqual({ opens: '/t/shop/refunds', rev: 'p0.a1.q0' })
  })

  it('names the thread its notice belongs to, and leaves it out where there is none', () => {
    for (const thread of [
      'task:shop/refunds',
      'topic:k7f2',
      'finding:sentry-errors:SHOP-1A',
      'run:nightly:2026-12-28T09:00:00Z',
    ]) {
      expect(apnsPayloadOf({ ...NOTICE, thread }).tade).toEqual({ thread })
    }
    expect(apnsPayloadOf(NOTICE).tade).toBeUndefined()
    expect(apnsPayloadOf({ ...NOTICE, thread: 'not-a-thread' }).tade).toBeUndefined()
  })

  const ITEM: LiveItem = {
    key: 'asked:q1',
    kind: 'asked',
    from: 'ios-build',
    machine: 'ipax',
    says: 'Which signing team should the alpha build use?',
    task: 'vrolta/ios-build',
    rev: 'p0.a0.q1',
    options: ['Private', 'Company'],
    recommended: 0,
    asked: 'q1',
  }

  it('says the Inbox item’s own words and carries its own answers, under details', () => {
    const named = { ...NOTICE, opens: '/t/vrolta/ios-build', rev: 'stale', item: ITEM }
    const payload = apnsPayloadOf(named)
    expect(payload.aps).toMatchObject({
      alert: { title: 'ios-build asks · ipax', body: `[Question] ${ITEM.says}` },
      category: 'asked',
      'mutable-content': 1,
    })
    expect(payload.tade).toEqual({
      opens: '/t/vrolta/ios-build',
      rev: 'p0.a0.q1',
      key: 'asked:q1',
      machine: 'ipax',
      options: ['Private', 'Company'],
      recommended: 0,
      asked: 'q1',
    })
  })

  it('names an approval’s machine and says its command, never “Tade needs you”', () => {
    const approval: LiveItem = {
      ...ITEM,
      kind: 'approval',
      from: 'release-0-6-0',
      machine: 'laptop',
      says: 'git push --follow-tags origin main',
      options: [],
      recommended: null,
      asked: null,
    }
    const alert = apnsPayloadOf({ ...NOTICE, opens: '/t/tade/release-0-6-0', item: approval })
      .aps as { alert: Record<string, string>; category: string }
    expect(alert.alert).toEqual({
      title: 'release-0-6-0 · laptop',
      body: '[Approve] git push --follow-tags origin main',
    })
    expect(alert.category).toBe('approval')
  })

  it('drops an item a notice with no address carries: details off names nothing', () => {
    expect(apnsPayloadOf({ ...NOTICE, item: ITEM })).toEqual(apnsPayloadOf(NOTICE))
  })

  it('says the orchestrator’s own question, which names no task, by the item it is about', () => {
    // The 29 Dec question: no task, so no address — the notice names its item by key.
    const question: LiveItem = {
      ...ITEM,
      key: 'asked:df8e7323',
      from: 'tade',
      machine: 'laptop',
      task: null,
      rev: null,
      options: ['Bottom tab bar', 'Side rail'],
      recommended: 0,
      asked: 'df8e7323',
      changes: false,
    }
    const payload = apnsPayloadOf({
      ...NOTICE,
      category: 'asked',
      about: question.key,
      item: question,
    })
    expect(payload.aps).toMatchObject({
      alert: { title: 'tade asks · laptop', body: `[Question] ${question.says}` },
      category: 'asked',
      'mutable-content': 1,
    })
    expect(payload.tade).toEqual({
      key: 'asked:df8e7323',
      machine: 'laptop',
      options: ['Bottom tab bar', 'Side rail'],
      recommended: 0,
      asked: 'df8e7323',
      // Known plain, so the app may offer its options as buttons.
      optionsChangeSettings: false,
    })
  })

  it('names an item’s own kind as the category: a document is a document', () => {
    const document: LiveItem = {
      ...ITEM,
      key: 'document:q1',
      kind: 'document',
      says: 'Read the plan',
      options: [],
      asked: null,
    }
    const aps = apnsPayloadOf({ ...NOTICE, opens: '/t/vrolta/ios-build', item: document }).aps as {
      category: string
      alert: Record<string, string>
    }
    expect(aps.category).toBe('document')
    expect(aps.alert).toEqual({ title: 'ios-build · ipax', body: '[Decide] Read the plan' })
  })

  it('leads every Inbox item alert with its status and drops the old subtitle', () => {
    const cases = [
      ['approval', 'Approve'],
      ['asked', 'Question'],
      ['document', 'Decide'],
      ['blocked', 'Stopped'],
      ['stuck', 'Failed'],
      ['red', 'Failed'],
      ['held', 'Held'],
      ['proposal', 'Proposal'],
      ['request', 'Request'],
      ['guest', 'Comments'],
      ['reminder', 'Reminder'],
    ] as const
    for (const [kind, status] of cases) {
      const item: LiveItem = {
        ...ITEM,
        key: kind === 'reminder' ? 'reminder:todo' : `${kind}:q1`,
        kind: kind === 'reminder' ? 'held' : kind,
        says: 'Words',
        options: [],
        recommended: null,
        asked: null,
      }
      const aps = apnsPayloadOf({ ...NOTICE, about: item.key, item }).aps as {
        category: string
        alert: Record<string, string>
      }
      expect(aps.alert, kind).toEqual({
        title: kind === 'asked' ? 'ios-build asks · ipax' : 'ios-build · ipax',
        body: `[${status}] Words`,
      })
      expect(aps.category, kind).toBe(kind === 'reminder' ? 'held' : kind)
    }
  })

  it('keeps the status inside the item’s word bound when a long alert is cut', () => {
    const item: LiveItem = { ...ITEM, says: 'x'.repeat(500) }
    const aps = apnsPayloadOf({ ...NOTICE, about: item.key, item }).aps as {
      alert: { title: string; body: string }
    }
    expect(aps.alert.body).toHaveLength(ITEM_SAYS_MOST)
    expect(aps.alert.body.startsWith('[Question] ')).toBe(true)
    expect(aps.alert.body.endsWith('…')).toBe(true)
  })

  it('is one sender per service, registered by name (R1)', () => {
    expect(Object.keys(DEVICE_PUSHERS)).toEqual(['apns'])
  })
})

describe('a Live Activity push to Apple', () => {
  const STATE = { mark: 'needs-you', reason: '', since: null, waiting: 2, working: 3 }
  const at = Date.UTC(2026, 11, 27, 9, 0, 0)

  async function lived(push: LivePush) {
    const apple = await fakeApple()
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
      now: () => at,
    })
    const answer = await send.live(
      { service: 'apns', token: TOKEN, sandbox: false },
      { ...push, badge: 2 },
    )
    return { answer, got: apple.got }
  }

  it('starts the summary at its own topic and push type, naming nothing but Tade', async () => {
    const { answer, got } = await lived({ event: 'start', state: STATE })
    expect(answer.kind).toBe('sent')
    expect(got[0]?.headers).toMatchObject({
      ':path': `/3/device/${TOKEN}`,
      'apns-push-type': 'liveactivity',
      'apns-topic': 'sh.tade.mobile.push-type.liveactivity',
      'apns-priority': '10',
    })
    const aps = JSON.parse(got[0]?.body ?? '{}').aps
    expect(aps).toMatchObject({
      event: 'start',
      badge: 2,
      'attributes-type': 'TadeActivity',
      attributes: { task: null, project: '', name: 'Tade' },
      alert: { title: 'Tade', body: '2 need you · 3 agents working' },
      'content-state': { mark: 'needs-you', reason: '', waiting: 2, working: 3 },
      timestamp: Math.floor(at / 1000),
    })
    // No collapse id: Apple refuses one on a Live Activity push.
    expect(got[0]?.headers['apns-collapse-id']).toBeUndefined()
  })

  it('updates loud only for news, and quietly for a step', async () => {
    const loud = await lived({ event: 'update', state: STATE, loud: true })
    expect(loud.got[0]?.headers['apns-priority']).toBe('10')
    const step = await lived({ event: 'update', state: STATE, loud: false })
    expect(step.got[0]?.headers['apns-priority']).toBe('5')
    expect(JSON.parse(step.got[0]?.body ?? '{}').aps).toMatchObject({ event: 'update', badge: 2 })
  })

  it('ends one at once, and drops a token Apple calls gone', async () => {
    const { got } = await lived({ event: 'end', state: STATE })
    const aps = JSON.parse(got[0]?.body ?? '{}').aps
    expect(aps.event).toBe('end')
    expect(aps.badge).toBe(2)
    expect(aps['dismissal-date']).toBe(Math.floor(at / 1000))
    const apple = await fakeApple([{ status: 410, reason: 'Unregistered' }])
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
    })
    const gone = await send.live(
      { service: 'apns', token: TOKEN, sandbox: true },
      { event: 'update', state: STATE, loud: true, badge: 2 },
    )
    expect(gone.kind).toBe('gone')
    expect(apple.asked[0]?.servername).toBe(APNS_SANDBOX_HOST)
  })

  it('shares one provider token with notifications', async () => {
    const apple = await fakeApple()
    const send = apnsPusher({
      key: keyOf(),
      resolve: publicAddress,
      connect: apple.connect as never,
    })
    const to = { service: 'apns', token: TOKEN, sandbox: false } as const
    await send.send(to, NOTICE)
    await send.live(to, { event: 'update', state: STATE, loud: false, badge: 2 })
    expect(apple.got[0]?.headers.authorization).toBe(apple.got[1]?.headers.authorization)
  })

  it('carries since as a Swift date, which the app decodes', () => {
    const since = Date.UTC(2026, 11, 27, 8, 0, 0)
    const aps = livePayloadOf(
      { event: 'update', state: { ...STATE, since }, loud: true, badge: 2 },
      at,
    ).aps as Record<string, Record<string, unknown>>
    // Seconds since 2001-01-01, `JSONDecoder`'s default for a `Date`.
    expect(aps['content-state']?.since).toBe(since / 1000 - 978_307_200)
  })
})
