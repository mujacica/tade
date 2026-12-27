import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinkClient } from '../src/client.ts'
import type { Item, StreamOf } from '../src/frames.ts'
import { makeDeviceKey, signWith } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { type Asker, type Following, LinkServer } from '../src/serve.ts'

// A `tasks` stream whose bounded start could not be read ended with nothing on
// the wire: no `caught`, no `refused`, so a device waited on it for ever. The
// backend says why after it handed the stream back, and the device is told.

/** A backend whose `tasks` backlog start cannot be read, as a journal that fails does. */
class FailingStart extends ScriptedBackend {
  override follow(
    asker: Asker,
    stream: StreamOf,
    after: number,
    deliver: (item: Item) => void,
    caught: (seq: number) => void,
    cut: () => void,
    refused?: (why: string) => void,
  ): Following | string {
    if (stream.kind !== 'tasks') return super.follow(asker, stream, after, deliver, caught, cut)
    let closed = false
    setTimeout(() => {
      if (!closed) refused?.('the journal could not be read: no index')
    }, 0)
    return { close: () => (closed = true) }
  }
}

let server: LinkServer
let url: string
let client: LinkClient | null = null

beforeEach(async () => {
  server = await LinkServer.open({ backend: new FailingStart() })
  url = `http://127.0.0.1:${await server.listen(0)}`
})
afterEach(async () => {
  await client?.close()
  client = null
  await server.close()
})

it('tells the device a tasks stream whose start could not be read was refused', async () => {
  const keys = makeDeviceKey()
  const given = await askToLink({ url, key: keys.publicKey, label: 'phone', kind: 'phone' })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  client = new LinkClient({
    url,
    device: polled.linked.device,
    sign: (text) => signWith(keys.privateKey, text),
    caps: { streams: true },
  })
  client.connect()
  await client.ready()
  const why = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the device was never told')), 5_000)
    client?.subscribe('tasks', null, {
      item: () => {},
      caught: () => reject(new Error('caught over a backlog that was never read')),
      refused: (said) => {
        clearTimeout(timer)
        resolve(said)
      },
    })
  })
  expect(why).toBe('the journal could not be read: no index')
})
