import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// A box's environment may hold a subscription's token (`routeEnv`), and both
// `box.json` and the bundle's `config.json` name it, so both are kept as a key
// is: `0600`, and a box made before that is narrowed as it is taken back.
// Skipped, with the reason, where runsc cannot make a box.

const dir = mkdtempSync(join(tmpdir(), 'tade-gv-kept-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const provider = new GvisorProvider({ root: join(dir, 'gv'), cgroup: 'off' })
const modeOf = (path: string) => statSync(path).mode & 0o777

describe('a gVisor box’s environment', () => {
  it('is kept for the node’s user alone, and narrowed where it was written wider', async (ctx) => {
    const probe = await provider.probe()
    if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    const box = await provider.create({
      id: `kept-${process.pid}`,
      task: 'suite/kept',
      env: {},
      egress: null,
    })
    const boxDir = join(dir, 'gv', 'boxes', box.info.id)
    const files = ['box.json', 'config.json'].map((name) => join(boxDir, name))
    try {
      for (const file of files) expect(modeOf(file)).toBe(0o600)
      for (const file of files) chmodSync(file, 0o664)
      expect(await provider.reopen(box.info.id)).not.toBeNull()
      for (const file of files) expect(modeOf(file)).toBe(0o600)
    } finally {
      await box.destroy()
    }
  }, 120_000)
})
