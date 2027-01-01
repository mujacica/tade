import { expect, it } from 'vitest'
import { NO_DOCUMENT_FILES, NO_DOCUMENT_VERSIONS } from '../src/client.ts'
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
  } finally {
    socket.close()
    await server.close()
  }
})
