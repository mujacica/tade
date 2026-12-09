import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// A box's ceiling, held by the scope of the user's systemd the node starts it
// in — and that scope's being outside the node's own unit, so a service that
// stops or restarts leaves its boxes running. Where there is no user systemd
// or no gVisor here, skipped with that reason.
const fixture = new URL('./fixtures/limited-box.ts', import.meta.url).pathname

function canScope(): string | null {
  const tried = spawnSync('systemd-run', ['--user', '--scope', '--quiet', 'true'], {
    timeout: 20_000,
    stdio: 'ignore',
  })
  if (tried.error || tried.status !== 0) return 'there is no user systemd here to make a scope'
  const runsc = spawnSync('runsc', ['--version'], { timeout: 10_000, stdio: 'ignore' })
  if (runsc.error || runsc.status !== 0) return 'runsc is not installed here'
  return null
}

describe('a gVisor box’s limits', () => {
  it('caps a box’s memory in a scope of its own', (ctx) => {
    const missing = canScope()
    if (missing) ctx.skip(missing)
    const root = mkdtempSync(join(tmpdir(), 'tade-gv-lim-'))
    // The fixture removes it; here too, for a fixture that died before it could.
    ctx.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const said = execFileSync(process.execPath, [fixture, root], {
      encoding: 'utf8',
      timeout: 120_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const out = JSON.parse(said.trim().split('\n').at(-1) as string)
    // A user scope may be handed cpu or not, as the machine's systemd says; the
    // answer is then no limits, with that reason, never limits that are not there.
    if (!out.limits) {
      expect(out.why).toMatch(/user manager/)
      ctx.skip(`this machine’s user scopes cannot hold limits: ${out.why}`)
    }
    expect(out.cgroup).toMatch(/\/tade\.slice\/tade-boxes\.slice\/tade-box-limited-\d+\.scope$/)
    expect(out.memoryMax).toBe(String(300 * 1024 ** 2))
    expect(out.cpuMax).toBe('100000 100000')
    expect(out.inCgroup).toBeGreaterThan(0)
    expect(out.held).toBe(false)
    expect(out.events).toMatch(/oom_kill [1-9]/)
  })

  // As `tade-node.service` is stopped or restarted: the node makes a box and
  // ends, and its unit's `KillMode=mixed` ends whatever is left in its cgroup.
  it('outlives the service that made it', async (ctx) => {
    const missing = canScope()
    if (missing) ctx.skip(missing)
    const root = mkdtempSync(join(tmpdir(), 'tade-gv-svc-'))
    const provider = new GvisorProvider({ root })
    ctx.onTestFinished(async () => {
      for (const one of await provider.list()) await (await provider.reopen(one.id))?.destroy()
      rmSync(root, { recursive: true, force: true })
    })
    if (!provider.capabilities.limits)
      ctx.skip(`no scopes here: ${provider.capabilities.why.limits}`)
    const unit = `tade-gv-svc-${process.pid}`
    execFileSync(
      'systemd-run',
      [
        '--user',
        '--wait',
        '--quiet',
        '--collect',
        `--unit=${unit}`,
        '-p',
        'KillMode=mixed',
        process.execPath,
        fixture,
        root,
        'leave',
      ],
      { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    const [left] = await provider.list()
    expect(left?.state).toBe('running')
    const box = await provider.reopen(left?.id as string)
    const ran = await box?.exec(['echo', 'still here'], { timeoutMs: 30_000 })
    expect(ran?.stdout.trim()).toBe('still here')
  })
})
