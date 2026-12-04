import { request } from 'node:http'
import { appendDevice } from '@tade/web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COOKIE, closeAll, DEVICE, machine, paired } from './away-harness.ts'
import { until } from './harness.ts'

// A beat starts a read of the device list and does not wait for it, so on a
// busy machine that read can end after one that started later. Here it is made
// to: the read has the old list in hand, and is let go of after the new one.
const slow = vi.hoisted(() => ({ held: null as null | Promise<void>, reading: false }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  // Held as it lets go of the file, once what it read is in hand (`KeptLines`).
  const open = async (...asked: Parameters<typeof fs.open>) => {
    const handle = await fs.open(...asked)
    const held = String(asked[0]).endsWith('web-devices.jsonl') ? slow.held : null
    if (held === null) return handle
    slow.held = null
    const close = handle.close.bind(handle)
    handle.close = async () => {
      slow.reading = true
      await held
      return close()
    }
    return handle
  }
  return { ...fs, open, default: { ...fs, open } }
})

afterEach(closeAll)

/** A phone's stream, open: a beat reads the list only while there is one. */
function listen(port: number): Promise<{ text(): string; close(): void }> {
  return new Promise((done, failed) => {
    let said = ''
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: '/api/stream',
        headers: {
          host: `127.0.0.1:${port}`,
          cookie: COOKIE,
          accept: 'text/event-stream',
          'sec-fetch-site': 'same-origin',
        },
      },
      (res) => {
        res.on('data', (chunk: Buffer) => {
          said += chunk.toString('utf8')
        })
        done({ text: () => said, close: () => req.destroy() })
      },
    )
    req.on('error', failed)
    req.end()
  })
}

describe('a read of the device list that ends after one that started later', () => {
  it('does not put back a device that was disconnected in between', async () => {
    const one = await machine()
    await paired(one.home, one.port)
    await one.away.open()
    const phone = await listen(one.port)
    await until('the stream to open', () => phone.text().includes('event: snapshot'))
    expect(one.away.inputs().devices).toBe(1)

    let release = (): void => {}
    slow.held = new Promise((done) => {
      release = done
    })
    await one.refresh()
    await until('the beat to have read the list', () => slow.reading)

    await appendDevice(one.home, {
      kind: 'revoked',
      device: DEVICE,
      at: new Date().toISOString(),
      why: 'revoked at the machine',
    })
    await one.away.reread()
    expect(one.away.inputs().devices).toBe(0)

    release()
    // All that is left of the beat's read is promises already settled.
    await new Promise((done) => setImmediate(done))
    expect(one.away.inputs().devices).toBe(0)
    phone.close()
  })
})
