import type { RunResult } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  isServiceItself,
  ownUnit,
  restartAsService,
  type ServiceProcess,
  unitOf,
} from '../src/commands/serve-restart.ts'

// `tade serve` started again from the person's own phone (`serve-restart.ts`):
// systemd's restart of the unit Tade wrote, read out of the process's own
// cgroup, queued without waiting on the stop that ends this very process — and
// nothing at all where nothing would start it again, or where this is not the
// process systemd started for it but one started from inside it.

/** What `systemctl` answers, recording what it was asked. */
function systemctl(answer: Partial<RunResult> = {}) {
  const asked: string[][] = []
  const run = async (command: string, args: readonly string[]): Promise<RunResult> => {
    asked.push([command, ...args])
    return { code: 0, stdout: '', stderr: '', missing: false, timedOut: false, ...answer }
  }
  return { run, asked }
}

/** The process systemd started for the unit: its pid is the one systemd says it exec'd. */
const SERVICE_PID = 4242
function itself(run: ServiceProcess['run']): ServiceProcess {
  return { env: { SYSTEMD_EXEC_PID: String(SERVICE_PID) }, pid: SERVICE_PID, run }
}

describe('the unit `tade serve` runs in', () => {
  it('is read off its cgroup, under either hierarchy', () => {
    expect(
      unitOf('0::/user.slice/user-1000.slice/user@1000.service/app.slice/tade.service\n'),
    ).toBe('tade.service')
    expect(
      unitOf(
        '12:pids:/user.slice\n1:name=systemd:/user.slice/user-1000.slice/user@1000.service/tade.service\n',
      ),
    ).toBe('tade.service')
  })

  it('is no unit where it was started by hand, or cannot be read', () => {
    expect(unitOf('0::/user.slice/user-1000.slice/session-3.scope\n')).toBeNull()
    expect(
      ownUnit(() => {
        throw new Error('ENOENT: no /proc here')
      }),
    ).toBeNull()
  })
})

describe('restarting it', () => {
  it('asks systemd to restart the unit Tade wrote from a unit of its own, outside the one it stops', async () => {
    const { run, asked } = systemctl()
    const restart = await restartAsService('tade.service', itself(run))
    await restart?.()
    expect(asked).toEqual([
      [
        'systemd-run',
        '--user',
        '--no-block',
        '--collect',
        '--quiet',
        'systemctl',
        '--user',
        'restart',
        'tade.service',
      ],
    ])
  })

  it('takes a client SIGTERMed by the restart’s own stop for the restart, not a refusal', async () => {
    const { run } = systemctl({ code: 143 })
    const restart = await restartAsService('tade.service', itself(run))
    await expect(restart?.()).resolves.toBeUndefined()
  })

  it('offers nothing under a unit of somebody else’s, or none', async () => {
    expect(await restartAsService('my-tade.service', itself(systemctl().run))).toBeUndefined()
    expect(await restartAsService(null, itself(systemctl().run))).toBeUndefined()
  })

  // What restarted a box's service every seven minutes: the window's full
  // checks ran inside tade.service, a test there spawned a real `tade serve`
  // and reloaded it, and that child — in the same cgroup, with the service's
  // own environment — asked systemd to restart the real unit.
  it('offers nothing to a `tade serve` started from inside the service, which only shares its cgroup', async () => {
    const { run, asked } = systemctl()
    const child = { env: { SYSTEMD_EXEC_PID: String(SERVICE_PID) }, pid: SERVICE_PID + 7, run }
    expect(await restartAsService('tade.service', child)).toBeUndefined()
    expect(asked).toEqual([])
  })

  it('says what systemd answered where it would not', async () => {
    const { run } = systemctl({ code: 1, stderr: 'Failed to connect to bus: No medium found\n' })
    const restart = await restartAsService('tade.service', itself(run))
    await expect(restart?.()).rejects.toThrow(
      'systemd would not restart tade.service: Failed to connect to bus: No medium found',
    )
  })
})

describe('whether this is the process systemd started for the unit', () => {
  it('is, where systemd says it exec’d this pid, and is not where that pid is a parent’s', async () => {
    const { run, asked } = systemctl()
    expect(await isServiceItself({ env: { SYSTEMD_EXEC_PID: '10' }, pid: 10, run })).toBe(true)
    expect(await isServiceItself({ env: { SYSTEMD_EXEC_PID: '10' }, pid: 11, run })).toBe(false)
    expect(asked).toEqual([])
  })

  it('asks for the unit’s main pid where systemd is too old to say which it exec’d', async () => {
    const main = systemctl({ stdout: '10\n' })
    expect(await isServiceItself({ env: {}, pid: 10, run: main.run })).toBe(true)
    expect(main.asked).toEqual([
      ['systemctl', '--user', 'show', '--property=MainPID', '--value', 'tade.service'],
    ])
    expect(await isServiceItself({ env: {}, pid: 11, run: main.run })).toBe(false)
  })

  it('is not, where systemd could not be asked', async () => {
    const gone = systemctl({ code: 1, stdout: '10\n', stderr: 'Failed to connect to bus' })
    expect(await isServiceItself({ env: {}, pid: 10, run: gone.run })).toBe(false)
  })
})
