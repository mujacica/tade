import { expect, it } from 'vitest'
import {
  LinkClient,
  NO_DOCUMENT_FILES,
  NO_DOCUMENT_VERSIONS,
  NO_SHARE_EDITS,
} from '../src/client.ts'
import { LINK_PATH, PROTOCOL, ServerFrame, sessionProof } from '../src/frames.ts'
import { makeDeviceKey, signWith } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { LinkServer } from '../src/serve.ts'

// A server whose own Tade sends no film or PDF, or keeps no versions, says so in its welcome, and
// refuses the reads with the same words where a device asks all the same. One that does is the
// conformance suite's.

it('says it sends no film, PDF or version where its Tade does not, and refuses one asked for', async () => {
  const backend = new ScriptedBackend()
  backend.capabilities.documentFiles = false
  backend.capabilities.documentVersions = false
  backend.capabilities.documentShares = false
  backend.capabilities.documentDownloads = false
  backend.capabilities.linkAddress = false
  const server = await LinkServer.open({ backend })
  const url = `http://127.0.0.1:${await server.listen(0)}`
  const post = async (path: string, body: object) =>
    (
      await fetch(`${url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    ).json() as Promise<Record<string, string>>
  const keys = makeDeviceKey()
  const given = await askToLink({ url, key: keys.publicKey, label: 'phone', kind: 'local' })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  const device = polled.linked.device
  const nonce = (await post('/v1/sessions/challenge', { device })).nonce ?? ''
  const signature = signWith(keys.privateKey, sessionProof(url, device, nonce))
  const session = (await post('/v1/sessions', { device, nonce, signature })).token

  const socket = new WebSocket(`${url.replace('http', 'ws')}${LINK_PATH}`)
  try {
    const next = <T extends ServerFrame['t']>(t: T) =>
      new Promise<Extract<ServerFrame, { t: T }>>((done) => {
        const heard = (message: MessageEvent) => {
          const frame = ServerFrame.parse(JSON.parse(String(message.data)))
          if (frame.t !== t) return
          socket.removeEventListener('message', heard)
          done(frame as Extract<ServerFrame, { t: T }>)
        }
        socket.addEventListener('message', heard)
      })
    await new Promise((done) => socket.addEventListener('open', done, { once: true }))
    const welcomed = next('welcome')
    const caps = { documentFiles: true, documentVersions: true }
    socket.send(JSON.stringify({ t: 'hello', v: PROTOCOL, session, caps, why: {} }))
    const welcome = await welcomed
    expect(welcome.caps.documentFiles).not.toBe(true)
    expect(welcome.why.documentFiles).toBe(NO_DOCUMENT_FILES)
    expect(welcome.caps.documentVersions).not.toBe(true)
    expect(welcome.why.documentVersions).toBe(NO_DOCUMENT_VERSIONS)
    for (const [name, refused] of [
      ['document file', NO_DOCUMENT_FILES],
      ['document captions', NO_DOCUMENT_FILES],
      ['document versions', NO_DOCUMENT_VERSIONS],
      ['document version', NO_DOCUMENT_VERSIONS],
    ]) {
      const readed = next('readed')
      const ask = { name, task: 'demo/plan', n: null, query: 'name=a.mp4' }
      socket.send(JSON.stringify({ t: 'read', id: name, place: 'here', ask }))
      expect(await readed).toMatchObject({ body: null, refused })
    }
    // Nor shares, downloads or says where its links go: each said why, and refused when asked for.
    for (const [cap, name, task] of [
      ['documentShares', 'document share', 'demo/plan'],
      ['documentDownloads', 'document download', 'demo/plan'],
      ['linkAddress', 'link address', 'here'],
    ] as const) {
      expect(welcome.caps[cap], cap).not.toBe(true)
      expect(welcome.why[cap], cap).toBeTruthy()
      const readed = next('readed')
      const ask = { name, task, n: null, query: task === 'here' ? '' : 'name=a.md' }
      socket.send(JSON.stringify({ t: 'read', id: cap, place: 'here', ask }))
      const got = await readed
      expect(got.body, name).toBeNull()
      expect(got.refused, name).toBeTruthy()
    }
    const acted = next('acted')
    const body = { key: 'k'.repeat(16), press: 'make', task: 'demo/plan', document: 'a.md' }
    socket.send(JSON.stringify({ t: 'act', id: 's1', verb: 'share', body }))
    expect(await acted).toMatchObject({ outcome: null, refused: welcome.why.documentShares })
    expect(backend.shares.size).toBe(0)
  } finally {
    socket.close()
    await server.close()
  }
})

it('asks an older Tade for no link, no bytes and no address, and says so in words', async () => {
  const backend = new ScriptedBackend()
  for (const cap of ['documentShares', 'documentDownloads', 'linkAddress'] as const)
    backend.capabilities[cap] = false
  const reached: string[] = []
  const act = backend.act.bind(backend)
  backend.act = (...given) => {
    reached.push(given[1])
    return act(...given)
  }
  const server = await LinkServer.open({ backend })
  const url = `http://127.0.0.1:${await server.listen(0)}`
  const keys = makeDeviceKey()
  const given = await askToLink({ url, key: keys.publicKey, label: 'phone', kind: 'local' })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  const client = new LinkClient({
    url,
    device: polled.linked.device,
    sign: (text) => signWith(keys.privateKey, text),
  })
  try {
    client.connect()
    await client.ready()
    const shared = await client.act('share', {
      key: 'k'.repeat(16),
      press: 'make',
      task: 'demo/plan',
      document: 'a.md',
    })
    expect(shared).toMatchObject({ outcome: null, again: false })
    expect(shared.refused).toBeTruthy()
    const id = '0'.repeat(16)
    for (const press of [
      { press: 'set', comments: false },
      { press: 'people', to: null },
    ])
      expect(
        (await client.act('share', { key: 'e'.repeat(16), id, ...press })).refused,
      ).toBeTruthy()
    expect(reached).toEqual([])
    for (const [name, task, query] of [
      ['document share', 'demo/plan', 'name=a.md'],
      ['document download', 'demo/plan', 'name=a.md'],
      ['link address', 'here', ''],
    ] as const)
      await expect(client.read('here', { name, task, n: null, query }), name).rejects.toThrow(
        /older than this device|update it/,
      )
  } finally {
    client.close()
    await server.close()
  }
})

it('changes no link at a Tade that only makes them and takes them back, and says so', async () => {
  const backend = new ScriptedBackend()
  backend.capabilities.shareEdits = false
  const server = await LinkServer.open({ backend })
  const url = `http://127.0.0.1:${await server.listen(0)}`
  const keys = makeDeviceKey()
  const given = await askToLink({ url, key: keys.publicKey, label: 'phone', kind: 'local' })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  const client = new LinkClient({
    url,
    device: polled.linked.device,
    sign: (text) => signWith(keys.privateKey, text),
  })
  try {
    client.connect()
    await client.ready()
    expect(client.welcome?.caps.documentShares).toBe(true)
    expect(client.welcome?.why.shareEdits).toBe(NO_SHARE_EDITS)
    const id = '0'.repeat(16)
    const set = { key: 'e'.repeat(16), press: 'set', id, comments: false }
    expect(await client.act('share', set)).toMatchObject({ refused: NO_SHARE_EDITS })
    // What it did before it does still, and its read says nothing of a linked server.
    const back = { key: 'r'.repeat(16), press: 'revoke', id }
    expect(await client.act('share', back)).toMatchObject({ refused: null })
    const ask = { name: 'document share', task: 'demo/plan', n: null, query: 'name=a.md' } as const
    const look = await client.read('here', ask)
    expect(JSON.parse(look.body ?? '{}')).not.toHaveProperty('picks')
  } finally {
    client.close()
    await server.close()
  }
})
