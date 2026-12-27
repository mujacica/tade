import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stateOf } from '../src/api.ts'

describe.skipIf(process.platform === 'win32')('the Firecracker API socket', () => {
  it('does not reuse a keep-alive connection when the process exits during a restart', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tade-fc-api-'))
    const socket = join(root, 'api.sock')
    let connections = 0
    let exiting = false
    const server = createServer((req, res) => {
      // The old process resets a request arriving on its kept-alive connection.
      // A new process answers a new connection, as it does after started().
      if (exiting && req.headers.connection !== 'close') {
        req.socket.destroy()
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ state: 'Running' }))
    })
    server.on('connection', () => {
      connections += 1
    })
    await new Promise<void>((resolve) => server.listen(socket, resolve))
    try {
      expect(await stateOf(socket)).toBe('Running')
      exiting = true
      expect(await stateOf(socket)).toBe('Running')
      expect(connections).toBe(2)
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      rmSync(root, { recursive: true, force: true })
    }
  })
})
