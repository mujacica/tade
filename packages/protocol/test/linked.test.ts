import { generateKeyPairSync } from 'node:crypto'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { fingerprintOf, makeDeviceKey, publicKeyOf, signedBy, signWith } from '../src/keys.ts'
import { clientOf, keepLinked, listLinked, readLinked, StreamCopy } from '../src/linked.ts'
import { askToLink, pollOnce, waitToBeLinked } from '../src/linking.ts'
import { ScriptedServer } from '../src/scripted.ts'

// What local Tade keeps of a server it linked to, and the device's side of
// linking, in process.

const servers: ScriptedServer[] = []
afterEach(async () => {
  for (const one of servers.splice(0)) await one.stop()
})

async function scripted(): Promise<ScriptedServer> {
  const server = new ScriptedServer()
  await server.start()
  servers.push(server)
  return server
}

describe('a device key', () => {
  it('signs with Ed25519, and with P-256 the way WebCrypto does, and says whose a signature is', () => {
    const ed = makeDeviceKey()
    expect(signedBy(ed.publicKey, 'hello', signWith(ed.privateKey, 'hello'))).toBe(true)
    expect(signedBy(ed.publicKey, 'hello!', signWith(ed.privateKey, 'hello'))).toBe(false)
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const p256 = {
      publicKey: ec.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
      privateKey: ec.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
    }
    expect(signedBy(p256.publicKey, 'hello', signWith(p256.privateKey, 'hello'))).toBe(true)
    expect(signedBy(p256.publicKey, 'hello', signWith(ed.privateKey, 'hello'))).toBe(false)
    expect(fingerprintOf(ed.publicKey)).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){3}$/)
  })

  it('refuses a key that is no key, and one of a kind a device does not hold', () => {
    expect(publicKeyOf('not a key')).toEqual({
      ok: false,
      why: 'not a public key: SPKI DER, base64url',
    })
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 })
    const spki = rsa.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url')
    expect(publicKeyOf(spki)).toEqual({ ok: false, why: 'a device key is Ed25519 or P-256' })
    expect(signedBy(spki, 'x', 'AAAA')).toBe(false)
  })
})

describe('linking a device', () => {
  it('waits for the person, and comes back linked once they approve', async () => {
    const server = await scripted()
    const key = makeDeviceKey()
    const given = await askToLink({
      url: server.url,
      key: key.publicKey,
      label: 'laptop',
      kind: 'local',
    })
    let polls = 0
    const linked = await waitToBeLinked(server.url, given, {
      wait: async () => {
        polls++
        await server.link.claim(given.user_code)!.finish(true)
      },
    })
    expect(polls).toBe(1)
    expect(linked).toMatchObject({ user: 'u_1' })
  })

  it('comes back with nothing when the code is refused, and says why a server would not link', async () => {
    const server = await scripted()
    const key = makeDeviceKey()
    const given = await askToLink({
      url: server.url,
      key: key.publicKey,
      label: 'laptop',
      kind: 'local',
    })
    await server.link.claim(given.user_code)!.finish(false)
    expect(await waitToBeLinked(server.url, given, { wait: async () => {} })).toBeNull()
    await expect(
      askToLink({ url: server.url, key: key.publicKey, label: 'laptop', kind: 'browser' }),
    ).rejects.toThrow(
      /would not link a device \(400: a browser signs in with a passkey at the desk\)/,
    )
    await expect(pollOnce(server.url, 'x'.repeat(100))).rejects.toThrow(
      /answered a link poll with 400/,
    )
  })
})

describe('what local Tade keeps of a linked server', () => {
  it('keeps the device readable by its owner alone, lists it, and reads with it', async () => {
    const server = await scripted()
    const home = tmp('tade-linked-')
    const key = makeDeviceKey()
    const given = await askToLink({
      url: server.url,
      key: key.publicKey,
      label: 'laptop',
      kind: 'local',
    })
    await server.link.claim(given.user_code)!.finish(true)
    const polled = await pollOnce(server.url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    const dir = join(home, 'servers', 'dev')
    expect(await readLinked(dir)).toBeNull()
    await keepLinked(dir, {
      name: 'dev',
      url: server.url,
      ...polled.linked,
      key,
      linked: '2026-12-09T12:00:00.000Z',
    })
    expect(statSync(join(dir, 'device.json')).mode & 0o777).toBe(0o600)
    const all = await listLinked(join(home, 'servers'))
    expect(all.map((one) => one.name)).toEqual(['dev'])
    expect(await listLinked(join(home, 'nowhere'))).toEqual([])

    const states: string[] = []
    const client = clientOf(all[0]!, { onState: (state) => states.push(state) })
    client.connect()
    await client.ready()
    expect(states).toContain('open')
    await client.close()
  })

  it('keeps a copy of a stream to show offline, resumes it by cursor, and throws it away on a resync', async () => {
    const dir = tmp('tade-linked-')
    const copy = new StreamCopy(dir, 'conversation/orchestrator:u_1')
    expect(await copy.read()).toEqual({ items: [], cursor: null })
    const item = {
      seq: 4,
      ts: '2026-12-09T12:00:00.000Z',
      type: 'said',
      urgency: 'routine' as const,
      actor: 'u_1',
      for: 'u_1',
      task: null,
      detail: {},
    }
    await copy.add(item, { epoch: 'e1', seq: 4 })
    await copy.at({ epoch: 'e1', seq: 9 })
    expect(await copy.read()).toEqual({ items: [item], cursor: { epoch: 'e1', seq: 9 } })
    await copy.forget()
    expect(await copy.read()).toEqual({ items: [], cursor: null })
  })
})
