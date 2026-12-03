import { mkdirSync, renameSync, rmdirSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { ConfigSchema } from '@tade/core'
import {
  AUTH_BYTES,
  appendDevice,
  appendPush,
  devicesPath,
  digestOf,
  generateVapid,
  P256DH_BYTES,
  readPushes,
} from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { AWAY_CONTROLS } from '../../src/panels/away/state.ts'
import {
  act,
  COOKIE,
  closeAll,
  DEVICE,
  type Machine,
  machine,
  OTHER,
  paired,
  ask as say,
} from './away-harness.ts'
import { until } from './harness.ts'

// A device list that is there and cannot be read, which is not one that names
// nobody: no page is told it was signed out — a page told that deletes what
// somebody typed and did not send — and nothing is let through meanwhile.

afterEach(closeAll)

/** The list, there and not readable: a folder in its place, which root cannot read either. */
function unreadable(home: string): { back(): void } {
  const path = devicesPath(home)
  renameSync(path, `${path}.kept`)
  mkdirSync(path)
  return {
    back: () => {
      rmdirSync(path)
      renameSync(`${path}.kept`, path)
    },
  }
}

/** What a beat started, done: a file read and what it was read for. */
async function settled(): Promise<void> {
  await new Promise((done) => setTimeout(done, 50))
}

interface Got {
  status: number
  text: string
}

function ask(port: number, path: string, cookie = COOKIE): Promise<Got> {
  return new Promise((done, failed) => {
    const req = request(asking(port, path, cookie), (res) => {
      let text = ''
      res.on('data', (chunk: Buffer) => {
        text += chunk.toString('utf8')
      })
      res.on('end', () => done({ status: res.statusCode ?? 0, text }))
    })
    req.on('error', failed)
    req.end()
  })
}

function asking(port: number, path: string, cookie = COOKIE) {
  return {
    host: '127.0.0.1',
    port,
    path,
    headers: {
      host: `127.0.0.1:${port}`,
      cookie,
      'sec-fetch-site': 'same-origin',
    },
  }
}

interface Stream {
  text(): string
  ended(): boolean
  close(): void
}

async function listen(port: number, cookie = COOKIE): Promise<Stream> {
  let said = ''
  let over = false
  const held = await new Promise<Stream>((done, failed) => {
    const req = request(asking(port, '/api/stream', cookie), (res) => {
      res.on('data', (chunk: Buffer) => {
        said += chunk.toString('utf8')
      })
      res.on('end', () => {
        over = true
      })
      done({ text: () => said, ended: () => over, close: () => req.destroy() })
    })
    req.on('error', failed)
    req.end()
  })
  await until('the stream to open', () => said.includes('event: snapshot'))
  return held
}

async function ready(): Promise<Machine> {
  const one = await machine({ talking: true })
  await paired(one.home, one.port)
  await one.away.open()
  return one
}

/** The harness's phone and a second device of the same person. */
async function two(one: Machine): Promise<void> {
  await appendDevice(one.home, {
    kind: 'paired',
    device: OTHER,
    at: new Date().toISOString(),
    label: 'iPad',
    digest: digestOf('B'.repeat(43)),
    host: `127.0.0.1:${one.port}`,
    csrf: 'y'.repeat(43),
    until: new Date(Date.now() + 86_400_000).toISOString(),
    from: '127.0.0.1',
  })
  await one.away.reread()
}

const signOut = (home: string, device: string) =>
  appendDevice(home, {
    kind: 'revoked',
    device,
    at: new Date().toISOString(),
    why: 'revoked at the machine',
  })

const IPAD = `tade_away=${OTHER}.${'B'.repeat(43)}`

describe('a device list that cannot be read', () => {
  it('ends an open page without telling it that it was signed out', async () => {
    const one = await ready()
    const page = await listen(one.port)
    const list = unreadable(one.home)
    await one.refresh()
    await until('the stream to end', () => page.ended())
    expect(page.text()).not.toContain('event: revoked')
    // Who was paired is still drawn, with why it may not be so, and said once.
    expect(one.away.inputs().devices).toBe(1)
    const news = () => one.news.filter((said) => said.includes('could not be read'))
    expect(news()).toHaveLength(1)
    await one.refresh()
    await settled()
    expect(news()).toHaveLength(1)
    list.back()
  })

  it('refuses a request with why, and never as signed out', async () => {
    const one = await ready()
    const list = unreadable(one.home)
    for (const path of ['/api/devices', '/api/snapshot', '/api/stream']) {
      const got = await ask(one.port, path)
      expect(got.status, path).toBe(503)
      expect(JSON.parse(got.text), path).toMatchObject({ error: 'unread' })
    }
    // An act and a typed word, while the page they come from is still open.
    for (const sent of [
      await act(one.port, 'park', { task: one.task }),
      await say(one.port, 'ask', { said: 'hello' }),
    ]) {
      expect(sent).toMatchObject({ status: 503, body: { error: 'unread' } })
    }
    expect(one.said).toEqual([])
    list.back()
    expect((await ask(one.port, '/api/devices')).status).toBe(200)
  })

  it('then readable with one device gone: that one is cut off, and the other carries on', async () => {
    const one = await ready()
    await two(one)
    const [kept, gone] = [await listen(one.port), await listen(one.port, IPAD)]
    const list = unreadable(one.home)
    await one.refresh()
    await until('both to end', () => kept.ended() && gone.ended())
    list.back()
    await signOut(one.home, OTHER)
    expect((await ask(one.port, '/api/devices', IPAD)).status).toBe(401)
    expect((await ask(one.port, '/api/stream', IPAD)).status).toBe(204)
    // Nobody is listening, and the window still finds the list can be read.
    await one.refresh()
    await until('the window to know who is paired', () => one.away.inputs().devices === 1)
    const again = await listen(one.port)
    expect((await ask(one.port, '/api/devices')).status).toBe(200)
    again.close()
  })

  it('that no beat saw: the first good read closes a signed-out page, and says so', async () => {
    const one = await ready()
    await two(one)
    const [kept, gone] = [await listen(one.port), await listen(one.port, IPAD)]
    const list = unreadable(one.home)
    list.back()
    await signOut(one.home, OTHER)
    await one.refresh()
    await until('the signed-out page to end', () => gone.ended())
    expect(gone.text()).toContain('event: revoked')
    expect(kept.ended()).toBe(false)
    kept.close()
  })

  it('arms nothing and answers nobody out of the list it read before', async () => {
    const one = await ready()
    const page = await listen(one.port)
    const list = unreadable(one.home)
    await one.refresh()
    await until('the stream to end', () => page.ended())
    const held = one.away as unknown as {
      trusted(): readonly unknown[]
      mustKnow(): readonly unknown[]
    }
    expect(held.trusted()).toEqual([])
    expect(() => held.mustKnow()).toThrow('could not be read')
    list.back()
  })

  it('opens the away view all the same, and lets nothing in', async () => {
    const one = await machine()
    await paired(one.home, one.port)
    const list = unreadable(one.home)
    await one.away.open()
    expect((await ask(one.port, '/api/snapshot')).status).toBe(503)
    list.back()
    expect((await ask(one.port, '/api/snapshot')).status).toBe(200)
  })

  it('says so on Disconnect everything, and leaves no page open nor code to claim', async () => {
    const one = await ready()
    const page = await listen(one.port)
    const list = unreadable(one.home)
    await one.away.carry(AWAY_CONTROLS.all)
    await until('the stream to end', () => page.ended())
    expect(page.text()).not.toContain('event: revoked')
    expect(one.news).not.toContain('no device was paired')
    one.show()
    expect(one.away.panel()?.away?.problem).toContain('could not be read')
    list.back()
  })

  it('takes no phone’s notifications away', async () => {
    const one = await machine({
      config: ({ root, port }) =>
        ConfigSchema.parse({
          projects: { app: { root } },
          surfaces: {
            web: {
              enabled: true,
              port,
              install: true,
              push: true,
              push_key: generateVapid().privateKey,
            },
          },
        }),
    })
    await paired(one.home, one.port)
    await appendPush(one.home, {
      kind: 'subscribed',
      device: DEVICE,
      at: new Date().toISOString(),
      endpoint: 'https://web.push.apple.com/QDzVM4rMVZ1l0bT8VvPaDQ',
      p256dh: Buffer.alloc(P256DH_BYTES, 4).toString('base64url'),
      auth: Buffer.alloc(AUTH_BYTES, 7).toString('base64url'),
    })
    const list = unreadable(one.home)
    await one.away.open()
    await one.refresh()
    await settled()
    list.back()
    const { pushes } = await readPushes(one.home)
    expect(pushes).toMatchObject([{ device: DEVICE, forgotten: null }])
  })
})

describe('a device list that is not there', () => {
  it('is nobody paired, so an open page is signed out, as it was', async () => {
    const one = await ready()
    const page = await listen(one.port)
    rmSync(devicesPath(one.home))
    await one.refresh()
    await until('the stream to end', () => page.ended())
    expect(page.text()).toContain('event: revoked')
    expect((await ask(one.port, '/api/devices')).status).toBe(401)
  })
})
