import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// A box's ceiling, held by the cgroup the node makes for it. Run the way the
// node runs on a server — in a cgroup delegated to it, alone — by asking the
// user's systemd for a scope with `Delegate=yes`. Where there is no user
// systemd or no gVisor here, skipped with that reason.
const fixture = new URL('./fixtures/limited-box.ts', import.meta.url).pathname

function canScope(): string | null {
  const tried = spawnSync(
    'systemd-run',
    ['--user', '--scope', '--quiet', '-p', 'Delegate=yes', 'true'],
    {
      timeout: 20_000,
      stdio: 'ignore',
    },
  )
  if (tried.error || tried.status !== 0)
    return 'there is no user systemd here to make a delegated scope'
  const runsc = spawnSync('runsc', ['--version'], { timeout: 10_000, stdio: 'ignore' })
  if (runsc.error || runsc.status !== 0) return 'runsc is not installed here'
  return null
}

describe('a gVisor box’s limits', () => {
  it('caps a box’s memory in a cgroup of its own, where the node’s is delegated', (ctx) => {
    const missing = canScope()
    if (missing) ctx.skip(missing)
    const root = mkdtempSync(join(tmpdir(), 'tade-gv-lim-'))
    // The fixture removes it; here too, for a fixture that died before it could.
    ctx.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const said = execFileSync(
      'systemd-run',
      ['--user', '--scope', '--quiet', '-p', 'Delegate=yes', process.execPath, fixture, root],
      { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const out = JSON.parse(said.trim().split('\n').at(-1) as string)
    // A user scope may be handed cpu or not, as the machine's systemd says; the
    // answer is then no limits, with that reason, never limits that are not there.
    if (!out.limits) {
      expect(out.why).toMatch(/Delegate=yes/)
      ctx.skip(`this machine’s user scopes are not delegated enough: ${out.why}`)
    }
    expect(out.memoryMax).toBe(String(300 * 1024 ** 2))
    expect(out.cpuMax).toBe('100000 100000')
    expect(out.inCgroup).toBeGreaterThan(0)
    expect(out.held).toBe(false)
    expect(out.events).toMatch(/oom_kill [1-9]/)
  })
})
