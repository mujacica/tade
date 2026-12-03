import { mkdirSync, readFileSync, renameSync, rmdirSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { appendDevice, DevicesUnread, devicesPath, readDevices, revokeAll } from '../src/devices.ts'
import { writeCode } from '../src/pending.ts'
import { ask, closeAll, homeFor, pair, type Running, said, start } from './harness.ts'

// A device list that is there and cannot be read (`DevicesUnread`), at the door
// and in everything that reads it. A missing one is another case: nobody is paired.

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

function claim(one: Running, ticket: string) {
  return ask(one, '/api/pair', {
    method: 'POST',
    headers: {
      host: one.host,
      origin: `http://${one.host}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ticket, label: 'iPhone' }),
  })
}

describe('reading the list', () => {
  it('is nobody paired where there is no file, and not known where there is one', async () => {
    const home = await homeFor('unread')
    expect(await readDevices(home)).toEqual({ devices: [], skipped: 0, pending: [] })
    mkdirSync(devicesPath(home))
    const read = readDevices(home)
    await expect(read).rejects.toBeInstanceOf(DevicesUnread)
    await expect(read).rejects.toThrow('the paired-device list could not be read (EISDIR)')
  })

  it('never says everything was disconnected, nor mints a code, over one that cannot be read', async () => {
    const home = await homeFor('unread')
    mkdirSync(devicesPath(home))
    await expect(revokeAll(home, new Date())).rejects.toBeInstanceOf(DevicesUnread)
    await expect(writeCode(home, { host: 'h:1', label: '' }, 1)).rejects.toBeInstanceOf(
      DevicesUnread,
    )
  })
})

describe('the door, while the list cannot be read', () => {
  it('refuses a read, a stream and an act with why, and is the same door again after', async () => {
    const one = await start({ acting: true })
    const { cookie, csrf } = await pair(one)
    const list = unreadable(one.home)
    const act = () =>
      ask(one, '/api/act/park', {
        method: 'POST',
        headers: {
          cookie,
          host: one.host,
          origin: one.origin,
          'content-type': 'application/json',
          'x-tade-csrf': csrf,
          'sec-fetch-site': 'same-origin',
        },
        body: '{}',
      })
    for (const answer of [
      await ask(one, '/api/devices', { headers: { cookie } }),
      await ask(one, '/api/snapshot', { headers: { cookie } }),
      // Not the `204` that tells a page its session is over.
      await ask(one, '/api/stream', { headers: { cookie } }),
      await act(),
    ]) {
      expect(answer.status).toBe(503)
      expect(answer.headers['retry-after']).toBe('5')
      expect(said(answer)).toMatchObject({ error: 'unread' })
      expect(String(said(answer).said)).toContain('cannot read its list of paired devices')
    }
    // Said once, with no more than the sentence, however many were refused.
    const lines = one.told.filter(
      (told) => told.type === 'warning' && told.detail.where === 'the paired-device list',
    )
    expect(lines).toHaveLength(1)
    list.back()
    expect((await ask(one, '/api/devices', { headers: { cookie } })).status).toBe(200)
  })

  it('still refuses another address as one, and somebody with no session as that', async () => {
    const one = await start()
    const { cookie } = await pair(one)
    const list = unreadable(one.home)
    const other = await ask(one, '/api/devices', { headers: { cookie, host: 'evil.example' } })
    expect(said(other).error).toBe('bad_origin')
    expect(said(await ask(one, '/api/devices')).error).toBe('no_session')
    list.back()
  })

  it('pairs nobody by either code, and leaves both as good as they were', async () => {
    const one = await start()
    const code = await writeCode(one.home, { host: one.host, label: '' }, Date.now())
    const ticket = one.tickets.mint(`http://${one.host}/`, Date.now()).value
    const list = unreadable(one.home)
    for (const value of [code.secret, ticket]) {
      const answer = await claim(one, value)
      expect(answer.status).toBe(503)
      expect(said(answer).error).toBe('unread')
    }
    expect(one.asked).toEqual([])
    list.back()
    expect((await claim(one, code.secret)).status).toBe(201)
    expect((await claim(one, ticket)).status).toBe(201)
  })

  it('refuses a device that was signed out meanwhile, at the first read that can', async () => {
    const one = await start()
    const kept = await pair(one)
    const gone = await pair(one)
    const list = unreadable(one.home)
    expect((await ask(one, '/api/devices', { headers: { cookie: gone.cookie } })).status).toBe(503)
    list.back()
    await appendDevice(one.home, {
      kind: 'revoked',
      device: gone.device,
      at: new Date().toISOString(),
      why: 'revoked at the machine',
    })
    expect((await ask(one, '/api/devices', { headers: { cookie: gone.cookie } })).status).toBe(401)
    expect((await ask(one, '/api/stream', { headers: { cookie: gone.cookie } })).status).toBe(204)
    expect((await ask(one, '/api/devices', { headers: { cookie: kept.cookie } })).status).toBe(200)
    expect(readFileSync(devicesPath(one.home), 'utf8')).toContain(kept.device)
  })
})
