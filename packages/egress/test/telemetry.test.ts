import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { recording } from '../../../test/fixtures/recording-reporter.ts'
import { EgressProxy } from '../src/proxy.ts'
import { ROUTES } from '../src/routes.ts'

// The proxy times what goes through it (`add-reporter`): a tunnel's opening,
// and whether it opened — never its host, which is a box's to name — and a
// request for no route of the box's is refused before anything is timed. A
// route's call is timed in `@tade/node`'s telemetry test, through a real box.

const dir = mkdtempSync(join(tmpdir(), 'tade-egress-telemetry-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A request on a box's socket, answered with its status. */
function asked(socket: string, method: string, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: socket, method, path }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.on('connect', (res, s) => {
      s.destroy()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    req.end()
  })
}

it('times a tunnel’s opening by whether it opened, and nothing of where it was to go', async () => {
  const { reporter, timed } = recording()
  const proxy = new EgressProxy({
    routes: ROUTES,
    secret: () => undefined,
    record: () => {},
    events: () => [],
    report: reporter,
  })
  const socket = join(dir, 'box.sock')
  await proxy.open({
    socket,
    task: 'shop/secret-project',
    person: null,
    harness: 'pi',
    routes: [],
    allow: [],
  })
  try {
    expect(await asked(socket, 'CONNECT', 'private.example.internal:443')).toBe(403)
    expect(await asked(socket, 'POST', '/nowhere/v1/messages')).toBe(404)
    await expect.poll(() => timed.filter((one) => one.ended).length).toBe(1)
    expect(timed.map((one) => [one.work, one.about])).toEqual([
      [
        { name: 'CONNECT through egress', op: 'net.tunnel', attributes: { 'app.harness': 'pi' } },
        { 'app.egress.opened': false },
      ],
    ])
    const said = JSON.stringify(timed)
    expect(said).not.toContain('private.example')
    expect(said).not.toContain('secret-project')
  } finally {
    await proxy.closeAll()
  }
})

it('goes on with its box’s trace, read as its node has it at each call', async () => {
  const { reporter, timed } = recording()
  const proxy = new EgressProxy({
    routes: ROUTES,
    secret: () => undefined,
    record: () => {},
    events: () => [],
    report: reporter,
  })
  const socket = join(dir, 'traced.sock')
  const launched = `${'e'.repeat(32)}-${'f'.repeat(16)}-1`
  let now: { trace: string } | null = { trace: launched }
  await proxy.open({
    socket,
    task: 'shop/fix',
    person: null,
    harness: 'pi',
    routes: [],
    allow: [],
    trace: () => now,
  })
  try {
    expect(await asked(socket, 'CONNECT', 'example.com:443')).toBe(403)
    // A box that is no longer timed, or one whose trace is not of the one shape: its own.
    now = { trace: '../../etc' }
    expect(await asked(socket, 'CONNECT', 'example.com:443')).toBe(403)
    now = null
    expect(await asked(socket, 'CONNECT', 'example.com:443')).toBe(403)
    await expect.poll(() => timed.filter((one) => one.ended).length).toBe(3)
    expect(timed.map((one) => one.work.from ?? null)).toEqual([{ trace: launched }, null, null])
  } finally {
    await proxy.closeAll()
  }
})
