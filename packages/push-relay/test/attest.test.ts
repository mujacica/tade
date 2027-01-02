import { describe, expect, it } from 'vitest'
import { APPLE_ROOT, asserted, attested } from '../src/attest.ts'
import { type Bytes, sha256, unpacked, utf8 } from '../src/bytes.ts'
import { bytesIn, cborOf, entry } from '../src/cbor.ts'
import { itemsIn } from '../src/der.ts'
import { SAMPLE } from './apple-sample.ts'
import { APP, cbor, Maker, Phone, type Proof } from './phone.ts'

const bytes = (from: Uint8Array): Bytes => Uint8Array.from(from)

describe('Apple’s own sample proof', () => {
  const sample = {
    attestation: unpacked(SAMPLE.attestation),
    keyId: unpacked(SAMPLE.keyId),
    // The sample hands `attestKey` the challenge itself rather than its hash.
    clientDataHash: utf8(SAMPLE.challenge),
    app: SAMPLE.app,
    root: APPLE_ROOT,
    now: SAMPLE.at,
  }

  it('is accepted, against Apple’s real root', async () => {
    expect((await attested(sample)).test).toBe(false)
  })

  it.each([
    ['another app', { app: '1234567890.com.example.other' }],
    ['another challenge', { clientDataHash: utf8('another') }],
    ['another key', { keyId: new Uint8Array(32) }],
    ['a certificate out of date', { now: Date.UTC(2026, 3, 24) }],
    ['not signed by Apple', { root: new Maker().root }],
  ])('is refused as %s', async (why, changed) => {
    await expect(attested({ ...sample, ...changed })).rejects.toThrow(why)
  })
})

describe('a proof', () => {
  const maker = new Maker()
  const check = async (phone: Phone, proof: Proof = {}, by = maker) =>
    attested({
      attestation: bytes(phone.attest('challenge', proof)),
      keyId: bytes(phone.keyId),
      clientDataHash: await sha256(utf8('challenge')),
      app: APP,
      root: by.root,
      now: Date.UTC(2027, 0, 2),
    })

  it('says whether it came from Apple’s test system', async () => {
    expect((await check(new Phone(maker))).test).toBe(false)
    expect((await check(new Phone(maker), { where: 'appattestdevelop' })).test).toBe(true)
  })

  it.each<[string, Proof]>([
    ['another app', { app: '3WJ3CKJ897.net.mujacic.tade.mac' }],
    ['a key used before', { counter: 1 }],
    ['neither of Apple’s systems', { where: 'somewhere' }],
    ['another key', { inside: new Uint8Array(32) }],
    ['a certificate out of date', { dates: { until: '261231000000Z' } }],
    ['a certificate out of date', { dates: { from: '270103000000Z' } }],
  ])('is refused as %s', async (why, proof) => {
    await expect(check(new Phone(maker), proof)).rejects.toThrow(why)
  })

  it('is refused where somebody other than Apple signed it', async () => {
    await expect(check(new Phone(new Maker()))).rejects.toThrow('not signed by Apple')
  })

  it('is refused, and nothing worse, wherever it is cut short', async () => {
    const whole = bytes(new Phone(maker).attest('challenge'))
    for (let length = 0; length < whole.length; length += 7)
      expect(() => cborOf(whole.slice(0, length))).toThrow('CBOR')
  })
})

describe('an assertion', () => {
  it('is the phone’s own key over those very bytes, for this app', async () => {
    const maker = new Maker()
    const phone = new Phone(maker)
    const { key } = await attested({
      attestation: bytes(phone.attest('challenge')),
      keyId: bytes(phone.keyId),
      clientDataHash: await sha256(utf8('challenge')),
      app: APP,
      root: maker.root,
      now: Date.UTC(2027, 0, 2),
    })
    const check = async (assertion: string, body: string) =>
      asserted({
        assertion: unpacked(assertion),
        key,
        clientDataHash: await sha256(utf8(`tade-push/1\npass\n${body}`)),
        app: APP,
      })
    expect(await check(phone.assert('{"a":1}'), '{"a":1}')).toBe(true)
    expect(await check(phone.assert('{"a":1}'), '{"a":2}')).toBe(false)
    expect(await check(new Phone(maker).assert('{"a":1}'), '{"a":1}')).toBe(false)
    expect(await check(phone.assert('{"a":1}', { counter: 0 }), '{"a":1}')).toBe(false)
    await expect(check(phone.assert('{}', { app: 'another' }), '{}')).rejects.toThrow('another app')
  })
})

describe('the two readers', () => {
  it('refuse what Apple never writes', () => {
    const read = (hex: string) => () => cborOf(bytes(Buffer.from(hex, 'hex')))
    expect(read('20')).toThrow('a kind') // a negative number
    expect(read('5f')).toThrow('a kind') // bytes of no length
    expect(read('a10102')).toThrow('not text')
    expect(read('0000')).toThrow('after it')
    expect(read('81'.repeat(20))).toThrow('too deep')
    expect(() => entry(3, 'fmt')).toThrow('not a CBOR map')
    expect(() => entry(cborOf(bytes(cbor({ a: 1 }))), 'fmt')).toThrow('no fmt')
    expect(() => bytesIn('text')).toThrow('not CBOR bytes')
    const der = (hex: string) => () => itemsIn(bytes(Buffer.from(hex, 'hex')))
    expect(der('30')).toThrow('cut short')
    expect(der('3005')).toThrow('cut short')
    expect(der('3080')).toThrow('no length')
    expect(der('308400000001')).toThrow('too long')
  })

  it('do not take a name every object has for one of the map’s', () => {
    expect(() => entry(cborOf(bytes(cbor({ a: 1 }))), 'constructor')).toThrow('no constructor')
  })
})
