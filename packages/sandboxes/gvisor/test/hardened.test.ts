import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// Boxes under the hardening tade.service runs with (`tade host service`), which
// whatever it starts — the checks included — inherits. Under it, a box whose
// egress socket runsc bound by itself died before it started:
// `RestrictSUIDSGID=yes` refuses the socket-typed mount point runsc makes
// ("function not implemented"), so the folder is bound instead
// (`EGRESS_DIR_INSIDE`). Run as a transient user service with the same
// settings; skipped, with the reason, where there is no user systemd or runsc.
const HARDENING = [
  'NoNewPrivileges=yes',
  'UMask=0077',
  'RestrictSUIDSGID=yes',
  'LockPersonality=yes',
  'RestrictRealtime=yes',
  'SystemCallArchitectures=native',
  'SystemCallFilter=~@clock @cpu-emulation @module @obsolete @raw-io @reboot @swap',
]
const fixture = new URL('./fixtures/egress-box.ts', import.meta.url).pathname

function missing(): string | null {
  const tried = spawnSync('systemd-run', ['--user', '--quiet', '--wait', '--collect', 'true'], {
    timeout: 20_000,
    stdio: 'ignore',
  })
  if (tried.error || tried.status !== 0)
    return 'there is no user systemd here to run a hardened service'
  const runsc = spawnSync('runsc', ['--version'], { timeout: 10_000, stdio: 'ignore' })
  if (runsc.error || runsc.status !== 0) return 'runsc is not installed here'
  return null
}

describe('a gVisor box under tade.service’s hardening', () => {
  it('starts with its way out, and reaches it', (ctx) => {
    const why = missing()
    if (why) ctx.skip(why)
    const ran = spawnSync(
      'systemd-run',
      [
        '--user',
        '--quiet',
        '--wait',
        '--pipe',
        '--collect',
        `-p`,
        `Environment=PATH=${process.env.PATH ?? ''}`,
        ...HARDENING.flatMap((p) => ['-p', p]),
        process.execPath,
        fixture,
      ],
      { encoding: 'utf8', timeout: 120_000 },
    )
    const out = JSON.parse(ran.stdout.trim().split('\n').at(-1) ?? '{}')
    expect(out.failed, ran.stderr).toBeUndefined()
    expect(out.heard).toBe('egress heard you\n')
  })
})
