import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { hostPaths } from '../src/host-wire.ts'
import { dial, scopedHost, startHost, userServiceOf } from '../src/lane-view.ts'

// The agent host under `tade.service`: started in a scope of its own, where stopping the service
// cannot reach it (proved under systemd 249 in `tade-vps-jammy`: started plainly from the unit, it
// died with every `systemctl --user stop`). No CI runner has a user manager, so here `systemd-run`
// is a script on the PATH that does what the real one does — runs the line in place — or refuses.

const SERVICE = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/tade.service\n'

const hosts: number[] = []
afterEach(() => {
  for (const pid of hosts.splice(0)) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Gone already.
    }
  }
})

async function until(what: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

/** A `systemd-run` that writes down what it was asked, then runs the line in place or refuses. */
function systemdRun(bin: string, refuses: boolean): string {
  const asked = join(bin, 'asked')
  const script = refuses
    ? `#!/bin/sh\necho "$@" > '${asked}'\necho 'Failed to connect to bus' >&2\nexit 1\n`
    : `#!/bin/sh\necho "$@" > '${asked}'\nwhile [ "\${1#--}" != "$1" ]; do shift; done\nexec "$@"\n`
  writeFileSync(join(bin, 'systemd-run'), script)
  chmodSync(join(bin, 'systemd-run'), 0o755)
  return asked
}

async function upIn(dir: string): Promise<void> {
  await until(async () => (await dial(hostPaths(dir).socket)) !== null)
  hosts.push(Number(readFileSync(hostPaths(dir).lock, 'utf8')))
}

describe('where the agent host starts', () => {
  it('reads a service of the user’s own manager, and nothing else, off the cgroup', () => {
    expect(userServiceOf(SERVICE)).toBe('tade.service')
    expect(
      userServiceOf('1:name=systemd:/user.slice/user-1000.slice/user@1000.service/tade.service'),
    ).toBe('tade.service')
    // A login session, a system service, a scope already, a Mac.
    expect(userServiceOf('0::/user.slice/user-1000.slice/session-4.scope')).toBeNull()
    expect(userServiceOf('0::/system.slice/actions-runner.service')).toBeNull()
    expect(
      userServiceOf('0::/user.slice/user-1000.slice/user@1000.service/app.slice/x.scope'),
    ).toBeNull()
    expect(userServiceOf('')).toBeNull()
  })

  it('names the scope after the agents, uniquely, and runs the host’s own line in it', () => {
    expect(scopedHost(['/n/node', '/h.ts', '/d'], '7-a')).toEqual([
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '--unit=tade-agents-7-a',
      '--description=Tade’s agent host',
      '/n/node',
      '/h.ts',
      '/d',
    ])
  })

  it('is in a scope of its own under tade.service', async () => {
    const dir = tmp('tade-host-')
    const bin = tmp('tade-bin-')
    const asked = systemdRun(bin, false)
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` }
    startHost(hostPaths(dir), env, () => SERVICE)
    await upIn(dir)
    expect(readFileSync(asked, 'utf8')).toMatch(
      /^--user --scope .*--unit=tade-agents-.*\/host\.ts /,
    )
  })

  it('starts plainly where it is not under a service, and asks no systemd-run', async () => {
    const dir = tmp('tade-host-')
    const bin = tmp('tade-bin-')
    const asked = systemdRun(bin, false)
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` }
    startHost(hostPaths(dir), env, () => '0::/user.slice/user-1000.slice/session-4.scope\n')
    await upIn(dir)
    expect(existsSync(asked)).toBe(false)
  })

  it('starts plainly where the scope is refused, and says so in its log', async () => {
    const dir = tmp('tade-host-')
    const bin = tmp('tade-bin-')
    const asked = systemdRun(bin, true)
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` }
    startHost(hostPaths(dir), env, () => SERVICE)
    await upIn(dir)
    expect(existsSync(asked)).toBe(true)
    const log = readFileSync(hostPaths(dir).log, 'utf8')
    expect(log).toContain('Failed to connect to bus')
    expect(log).toContain('did not start in a scope of its own (exit 1)')
    expect(log).toContain('stopping tade.service will end every agent it holds')
  })
})
