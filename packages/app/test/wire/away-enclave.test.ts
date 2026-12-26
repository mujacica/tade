import { generateKeyPairSync } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SESSION_REFUSED } from '@tade/protocol/client'
import { type DeviceKind, sessionProof } from '@tade/protocol/frames'
import { type DeviceKey, makeDeviceKey, signWith } from '@tade/protocol/keys'
import { askToLink, pollOnce } from '@tade/protocol/linking'
import type { LinkAt } from '@tade/web'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { AwayLink, standsIn } from '../../src/wire/away-link.ts'

// A phone's Face ID–locked Secure Enclave key standing in for the passkey off
// this machine's door (decided 26 Dec), through the real `AwayLink` and the
// protocol's own server: a session it signs at a public door lasts
// `passkey_hours` from that signature, is proved then for that device alone,
// is welcomed only at that door, and ends with the device. Every other key is
// told its login lapsed there, as a device with no passkey is.
//
// The door is told by a header here, which only a test may do: Away's listener
// decides it from its own socket and guard (`linkDoor`), never from a request.

const DOOR = 'x-test-door'
const HOURS = 12 * 3_600_000

/** This machine's own door, and its public name behind Caddy. */
const DOORS: Record<string, LinkAt> = {
  here: {
    at: 'http://127.0.0.1:7654',
    origin: { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
  },
  away: {
    at: 'https://mac.example.com',
    origin: { scheme: 'https', host: 'mac.example.com', listener: 'public' },
  },
}

let link: AwayLink
let http: Server
let url: string
let now: number
let passkeyMs: number

beforeEach(async () => {
  now = Date.parse('2026-12-26T12:00:00Z')
  passkeyMs = HOURS
  link = await AwayLink.open({
    home: tmp('tade-enclave-'),
    passkeyMs: () => passkeyMs,
    epoch: () => 'e1',
    journal: { read: async () => [], subscribe: () => () => {} },
    server: () => null,
    own: () => null,
    asked: () => {},
    clock: () => now,
  })
  const web = link.web()
  http = createServer((req, res) => {
    void web.answer(req, res, DOORS[String(req.headers[DOOR])] ?? DOORS.here!)
  })
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', () => done()))
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
})

afterEach(async () => {
  http.closeAllConnections()
  await new Promise<void>((done) => http.close(() => done()))
  await link.close()
})

/** A P-256 key, as the Secure Enclave makes one: SPKI and PKCS#8, base64url. */
function enclaveKey(): DeviceKey {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return {
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
  }
}

/** A device linked by the Approve at this machine: the first pairing's proof. */
async function linked(key: DeviceKey, kind: DeviceKind = 'phone'): Promise<string> {
  const given = await askToLink({ url, key: key.publicKey, label: 'iPhone', kind })
  expect(await link.approve(given.user_code, true)).not.toBeNull()
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked once approved')
  return polled.linked.device
}

async function post(path: string, body: unknown, door: string) {
  const answer = await fetch(new URL(path, url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', [DOOR]: door },
    body: JSON.stringify(body),
  })
  return { status: answer.status, json: (await answer.json()) as Record<string, unknown> }
}

async function nonceAt(device: string, door: string): Promise<string> {
  return (await post('/v1/sessions/challenge', { device }, door)).json.nonce as string
}

/** A session asked for at a door, signed by `key` over that door's origin and this device. */
async function mint(device: string, key: DeviceKey, door: string, nonce?: string) {
  const asked = nonce ?? (await nonceAt(device, door))
  const signature = signWith(key.privateKey, sessionProof(DOORS[door]!.at, device, asked))
  return post('/v1/sessions', { device, nonce: asked, signature }, door)
}

describe('a phone’s enclave key standing in for the passkey off this machine’s door', () => {
  it('mints a session at the public door that lasts the login, proved when it was signed', async () => {
    const key = enclaveKey()
    const device = await linked(key)
    const minted = await mint(device, key, 'away')
    expect(minted.status).toBe(201)
    expect(Date.parse(minted.json.until as string)).toBe(now + HOURS)
    const token = minted.json.token as string
    const held = link.web().sessionOf?.(token, DOORS.away!)
    expect(held).toMatchObject({ proved: now, until: now + HOURS, device: { id: device } })
    // Its own device alone, and at this door alone.
    expect(link.web().sessionOf?.(token, DOORS.here!)).toBeNull()
  })

  it('lapses with the login, and signing again under Face ID is a new one', async () => {
    const key = enclaveKey()
    const device = await linked(key)
    const token = (await mint(device, key, 'away')).json.token as string
    now += HOURS
    expect(link.web().sessionOf?.(token, DOORS.away!)).toBeNull()
    const again = await mint(device, key, 'away')
    expect(again.status).toBe(201)
    expect(link.web().sessionOf?.(again.json.token as string, DOORS.away!)?.proved).toBe(now)
  })

  it('refuses a replayed signature: a nonce signs once', async () => {
    const key = enclaveKey()
    const device = await linked(key)
    const nonce = await nonceAt(device, 'away')
    expect((await mint(device, key, 'away', nonce)).status).toBe(201)
    const replayed = await mint(device, key, 'away', nonce)
    expect(replayed.status).toBe(401)
    expect(replayed.json.why).toBe(SESSION_REFUSED.nonce)
    // And one signed for the other door's origin is no session at this one.
    const other = await nonceAt(device, 'away')
    const crossed = await post(
      '/v1/sessions',
      {
        device,
        nonce: other,
        signature: signWith(key.privateKey, sessionProof(DOORS.here!.at, device, other)),
      },
      'away',
    )
    expect(crossed.status).toBe(401)
    expect(crossed.json.why).toBe(SESSION_REFUSED.signature)
  })

  it('refuses a key from another device: only the key bound at the Approve signs for it', async () => {
    const mine = enclaveKey()
    const theirs = enclaveKey()
    const device = await linked(mine)
    await linked(theirs)
    const forged = await mint(device, theirs, 'away')
    expect(forged.status).toBe(401)
    expect(forged.json.why).toBe(SESSION_REFUSED.signature)
  })

  it('ends with the device: a revoked one has no session, and mints none', async () => {
    const key = enclaveKey()
    const device = await linked(key)
    const token = (await mint(device, key, 'away')).json.token as string
    expect(await link.revoke(device)).toBe(true)
    expect(link.web().sessionOf?.(token, DOORS.away!)).toBeNull()
    const asked = await post('/v1/sessions/challenge', { device }, 'away')
    expect(asked.status).toBe(404)
    expect(asked.json.why).toBe(SESSION_REFUSED.device)
  })

  it('lets no other key sign a login away: an Ed25519 phone, a P-256 node, or with no login set', async () => {
    const ed = makeDeviceKey()
    const edPhone = await linked(ed)
    const p256 = enclaveKey()
    const node = await linked(p256, 'local')
    for (const [device, key] of [
      [edPhone, ed],
      [node, p256],
    ] as const) {
      const refused = await mint(device, key, 'away')
      expect(refused.status).toBe(401)
      expect(refused.json.why).toBe(SESSION_REFUSED.login)
      // On this machine's own door nothing more is asked, as for every route.
      expect((await mint(device, key, 'here')).status).toBe(201)
    }
    const phone = enclaveKey()
    const device = await linked(phone)
    passkeyMs = 0
    expect((await mint(device, phone, 'away')).json.why).toBe(SESSION_REFUSED.login)
  })

  it('says which keys may stand in, and that a revoked one may not', () => {
    const p256 = enclaveKey().publicKey
    expect(standsIn({ kind: 'phone', key: p256, revoked: false })).toBe(true)
    expect(standsIn({ kind: 'phone', key: p256, revoked: true })).toBe(false)
    expect(standsIn({ kind: 'local', key: p256, revoked: false })).toBe(false)
    expect(standsIn({ kind: 'phone', key: makeDeviceKey().publicKey, revoked: false })).toBe(false)
    expect(standsIn({ kind: 'phone', key: 'x'.repeat(60), revoked: false })).toBe(false)
  })
})
