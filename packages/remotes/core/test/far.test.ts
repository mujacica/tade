import { mkdirSync, renameSync, rmdirSync } from 'node:fs'
import { request } from 'node:http'
import { devicesPath } from '@tade/web'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type FarEnd, startFarEnd } from '../src/far.ts'

// The far end's own beat, where the device list there cannot be read.

let far: FarEnd | null = null
afterEach(async () => {
  await far?.close()
  far = null
})

interface Stream {
  status: number
  text(): string
  ended(): boolean
}

function stream(port: number, cookie: string): Promise<Stream> {
  return new Promise((done, failed) => {
    let said = ''
    let over = false
    const req = request(
      {
        host: 'localhost',
        port,
        path: '/api/stream',
        headers: { host: `localhost:${port}`, cookie: `tade_away=${cookie}` },
      },
      (res) => {
        res.on('data', (chunk: Buffer) => {
          said += chunk.toString('utf8')
        })
        res.on('end', () => {
          over = true
        })
        done({ status: res.statusCode ?? 0, text: () => said, ended: () => over })
      },
    )
    req.on('error', failed)
    req.end()
  })
}

const soon = (ready: () => boolean) =>
  vi.waitFor(() => expect(ready()).toBe(true), { timeout: 45_000, interval: 10 })

describe('a far end whose device list cannot be read', () => {
  it('ends a link’s stream without signing it out, refuses it meanwhile, and takes it back', async () => {
    far = await startFarEnd()
    const session = await far.pair('mac')
    const link = await stream(far.port, session.cookie)
    expect(link.status).toBe(200)
    await soon(() => link.text().includes('event: snapshot'))

    const path = devicesPath(far.home)
    renameSync(path, `${path}.kept`)
    mkdirSync(path)
    await soon(() => link.ended())
    expect(link.text()).not.toContain('event: revoked')
    expect((await stream(far.port, session.cookie)).status).toBe(503)

    rmdirSync(path)
    renameSync(`${path}.kept`, path)
    const again = await stream(far.port, session.cookie)
    expect(again.status).toBe(200)
    await far.revoke(session.device)
    await soon(() => again.text().includes('event: revoked'))
    expect((await stream(far.port, session.cookie)).status).toBe(204)
  })
})
