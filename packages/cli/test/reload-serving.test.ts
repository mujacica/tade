import { spawn } from 'node:child_process'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { until } from '@tade/drivers-core/conformance'
import { assetsDir, readAssets } from '@tade/web'
import { shellOf } from '@tade/web/installable'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// A reload of Tade brings back the away view on the code on disk (28 Dec: a
// reload was thought to have served the morning's page, because the pid and its
// start time stay the same through `execve` — which is on purpose, the terminal
// is the process's, `reloading.ts`). So what changes is said by the server
// itself: a new epoch, minted per start, and the shell version of the files on
// disk now. A page open across it sees its stream end and come back on the new
// epoch, which is how it knows to take the new shell (`install.js`'s `behind`).

const FIXTURE = join(import.meta.dirname, 'fixtures', 'reload-serving.ts')

/** Room for a loaded runner to start Node and load the away view, twice. */
const ROOM_MS = 20_000

/** A port nothing listens on now, so the second listener can take the same one. */
function freePort(): Promise<number> {
  return new Promise((done, failed) => {
    const probe = createServer()
    probe.once('error', failed)
    probe.listen(0, '127.0.0.1', () => {
      const at = probe.address()
      probe.close(() => done(typeof at === 'object' && at !== null ? at.port : 0))
    })
  })
}

interface Got {
  status: number
  headers: Record<string, string | string[] | undefined>
  text: string
}

function get(port: number, path: string, cookie = '', body?: string): Promise<Got> {
  const host = `127.0.0.1:${port}`
  const headers: Record<string, string> = { host, 'sec-fetch-site': 'same-origin' }
  if (cookie !== '') headers.cookie = cookie
  if (body !== undefined) {
    headers.origin = `http://${host}`
    headers['content-type'] = 'application/json'
    headers['content-length'] = String(Buffer.byteLength(body))
  }
  return new Promise((done, failed) => {
    const req = request(
      { host: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST', headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          done({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    req.on('error', failed)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

/** The version `/sw.js` names: the `self.SHELL` line in front of the worker. */
function servedVersion(worker: string): string {
  const line = worker.split('\n').find((one) => one.startsWith('self.SHELL = ')) ?? ''
  return (JSON.parse(line.slice('self.SHELL = '.length)) as { version: string }).version
}

/** A stream held open as a page holds it: what it was sent, and whether it ended. */
function follow(port: number, cookie: string) {
  const held = { text: '', ended: false }
  const req = request(
    {
      host: '127.0.0.1',
      port,
      path: '/api/stream',
      headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', cookie },
    },
    (res) => {
      res.on('data', (chunk: Buffer) => {
        held.text += chunk.toString('utf8')
      })
      res.on('close', () => {
        held.ended = true
      })
    },
  )
  req.on('error', () => {
    held.ended = true
  })
  req.end()
  return { held, stop: () => req.destroy() }
}

describe('a reload of Tade', () => {
  it.skipIf(!process.execve || process.platform === 'win32')(
    'comes back on the same port with a new epoch, serving the files on disk, and an open stream ends to reconnect',
    async () => {
      const dir = tmp('tade-reload-serving-')
      const assets = join(dir, 'assets')
      cpSync(assetsDir(), assets, { recursive: true })
      const log = join(dir, 'said')
      const port = await freePort()
      const child = spawn(process.execPath, [FIXTURE, log, String(port), assets, dir], {
        stdio: ['pipe', 'ignore', 'inherit'],
      })
      const said = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n') : [])
      const up = (generation: number) =>
        said()
          .find((line) => line.startsWith(`${generation} up `))
          ?.split(' ')
          .slice(2) ?? null
      const stream = { stop: () => {} }
      try {
        await until(() => up(1) !== null, { timeout: ROOM_MS })
        const [pid1, epoch1] = up(1) ?? []
        const before = servedVersion((await get(port, '/sw.js')).text)
        expect(before).toBe(shellOf(await readAssets(assets), { serving: true }).version)

        // A page on this machine, let in as this machine, following the stream.
        const paired = await get(
          port,
          '/api/pair',
          '',
          JSON.stringify({ here: true, label: 'mac' }),
        )
        expect(paired.status, paired.text).toBe(201)
        const cookie = String(paired.headers['set-cookie'] ?? '').split(';')[0] ?? ''
        const open = follow(port, cookie)
        stream.stop = open.stop
        await until(() => open.held.text.includes(epoch1 ?? '?'), { timeout: ROOM_MS })

        // An agent changes the away view's code while Tade runs.
        const boot = join(assets, 'next', 'boot.js')
        writeFileSync(
          boot,
          `${readFileSync(boot, 'utf8')}\nexport const CHANGED = 'while Tade ran'\n`,
        )
        const onDisk = shellOf(await readAssets(assets), { serving: true }).version
        expect(onDisk).not.toBe(before)
        // Not served until Tade reloads: the window does not follow its files (`web-halves.ts`).
        expect(servedVersion((await get(port, '/sw.js')).text)).toBe(before)

        child.stdin.write('reload\n')
        await until(() => up(2) !== null, { timeout: ROOM_MS })
        const [pid2, epoch2] = up(2) ?? []
        // The page's stream was told and ended, so it reconnects (`ask.js`).
        await until(() => open.held.ended, { timeout: ROOM_MS })
        expect(open.held.text).toContain('event: notice')

        // The same process — `execve` keeps the pid, and the terminal with it —
        // and a new server: a new epoch, and the version of the files on disk.
        expect(pid2).toBe(pid1)
        expect(epoch2).not.toBe(epoch1)
        expect(servedVersion((await get(port, '/sw.js')).text)).toBe(onDisk)
        expect((await get(port, '/assets/next/boot.js')).text).toContain(
          "CHANGED = 'while Tade ran'",
        )

        // The page reconnects with the cookie it had, and is sent the new epoch.
        const again = follow(port, cookie)
        stream.stop = again.stop
        await until(() => again.held.text.includes(epoch2 ?? '?'), { timeout: ROOM_MS })
        expect(again.held.text).not.toContain(epoch1)
        const devices = JSON.parse((await get(port, '/api/devices', cookie)).text) as {
          shell: { version: string }
        }
        expect(devices.shell.version).toBe(onDisk)
      } finally {
        stream.stop()
        child.kill('SIGKILL')
      }
    },
    ROOM_MS * 4,
  )
})
