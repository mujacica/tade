import { spawn } from 'node:child_process'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

// A stand-in forge that is git itself: `git http-backend` over the bare
// repositories in `root`, writing down the Authorization each request came
// with. Real git on both ends, so "never mock git" holds through the proxy.

export interface Forge {
  url: string
  seen: { method: string; path: string; authorization: string | null }[]
  close(): Promise<void>
}

export async function fakeForge(root: string): Promise<Forge> {
  const seen: Forge['seen'] = []
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://forge')
    seen.push({
      method: req.method ?? '',
      path: u.pathname,
      authorization: req.headers.authorization ?? null,
    })
    const cgi = spawn('git', ['http-backend'], {
      env: {
        PATH: process.env.PATH,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: '1',
        REMOTE_USER: 'x-access-token',
        REQUEST_METHOD: req.method,
        PATH_INFO: u.pathname,
        QUERY_STRING: u.search.slice(1),
        CONTENT_TYPE: req.headers['content-type'] ?? '',
        ...(req.headers['content-length'] ? { CONTENT_LENGTH: req.headers['content-length'] } : {}),
      },
    })
    req.pipe(cgi.stdin)
    let head = Buffer.alloc(0)
    let started = false
    cgi.stdout.on('data', (chunk: Buffer) => {
      if (started) {
        res.write(chunk)
        return
      }
      head = Buffer.concat([head, chunk])
      const end = head.indexOf('\r\n\r\n')
      if (end < 0) return
      let status = 200
      const headers: Record<string, string> = {}
      for (const line of head.subarray(0, end).toString().split('\r\n')) {
        const [k = '', ...v] = line.split(':')
        if (k.toLowerCase() === 'status') status = Number.parseInt(v.join(':'), 10)
        else headers[k] = v.join(':').trim()
      }
      res.writeHead(status, headers)
      started = true
      res.write(head.subarray(end + 4))
    })
    cgi.stdout.on('end', () => res.end())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}
