import { appendFileSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GvisorProvider, logsOf } from '../src/index.ts'

// A box that fails to start says why, from runsc's own logs: runsc's error
// names only the first call that found the sandbox gone ("SetNetworkArgs …
// connection reset by peer … see the sandbox logs"), and the reason is the
// gofer's. A live box keeps those logs in its folder, held to a size, and
// they go with it. Skipped, with the reason, where runsc cannot make a box.

const dir = mkdtempSync(join(tmpdir(), 'tade-gv-failed-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const provider = new GvisorProvider({ root: join(dir, 'gv'), cgroup: 'off' })

describe('a gVisor box', () => {
  it('that cannot start says what stopped it, and leaves nothing behind', async (ctx) => {
    const probe = await provider.probe()
    if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    // Made to fail: shown a folder that is not there, which the gofer cannot open.
    const gone = join(dir, 'never-made')
    const id = `failed-${process.pid}`
    const made = provider.create({
      id,
      task: 'suite/failed',
      env: {},
      egress: null,
      shared: [{ path: gone }],
    })
    await expect(made).rejects.toThrow(`gVisor could not start ${id}`)
    const message = await made.then(
      () => '',
      (err: Error) => err.message,
    )
    expect(message).toContain("runsc's logs say why: gofer: ")
    expect(message).toContain(`${gone}: no such file or directory`)
    expect(existsSync(join(dir, 'gv', 'boxes', id))).toBe(false)
  }, 120_000)

  it('that started keeps runsc’s logs, cut to their end when they grow, and gone with it', async (ctx) => {
    const probe = await provider.probe()
    if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    const box = await provider.create({
      id: `logged-${process.pid}`,
      task: 'suite/failed',
      env: {},
      egress: null,
    })
    const logs = logsOf(join(dir, 'gv', 'boxes', box.info.id))
    try {
      const names = readdirSync(logs)
      expect(names.some((n) => n.endsWith('.boot.txt'))).toBe(true)
      expect(names.some((n) => n.endsWith('.gofer.txt'))).toBe(true)
      // The sentry's log grown past its bound, as a box that ran for weeks would.
      const boot = join(logs, names.find((n) => n.endsWith('.boot.txt')) as string)
      appendFileSync(boot, `${'x'.repeat(99)}\n`.repeat(30_000))
      expect(statSync(boot).size).toBeGreaterThan(1024 ** 2)
      const ran = await box.exec(['true'])
      expect(ran.code).toBe(0)
      expect(statSync(boot).size).toBeLessThanOrEqual(256 * 1024 + 64 * 1024)
      expect(statSync(boot).size).toBeGreaterThan(0)
    } finally {
      await box.destroy()
    }
    expect(existsSync(logs)).toBe(false)
  }, 120_000)
})
