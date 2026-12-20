import { describe, expect, it } from 'vitest'
import { restartUnit } from '../src/restart-unit.ts'
import type { RunResult } from '../src/run.ts'

// A service restarted from inside itself (`restart-unit.ts`): asked of a
// transient unit outside the one it stops, a client ended by that stop taken
// for the restart, and systemd's own words where it refused. Stand-ins write
// down what they were asked: no real service is touched.

function stand(answers: Record<string, Partial<RunResult>> = {}) {
  const asked: string[] = []
  const run = async (command: string, args: readonly string[]): Promise<RunResult> => {
    asked.push([command, ...args].join(' '))
    return {
      code: 0,
      stdout: '',
      stderr: '',
      timedOut: false,
      missing: false,
      ...(answers[command] ?? {}),
    }
  }
  return { asked, run }
}

describe('restarting the unit this process runs in', () => {
  it('asks a transient unit of its own to run the restart, so the stop cannot reach it', async () => {
    const { asked, run } = stand()
    await restartUnit('tade.service', run)
    expect(asked).toEqual([
      'systemd-run --user --no-block --collect --quiet systemctl --user restart tade.service',
    ])
  })

  it('takes a client SIGTERMed by the stop it asked for as the restart', async () => {
    for (const code of [143, 15])
      await expect(
        restartUnit('tade.service', stand({ 'systemd-run': { code } }).run),
      ).resolves.toBeUndefined()
  })

  it('falls back to systemctl where systemd-run is not here, under the same rule', async () => {
    const { asked, run } = stand({
      'systemd-run': { missing: true, code: 127 },
      systemctl: { code: 143 },
    })
    await restartUnit('tade.service', run)
    expect(asked.at(-1)).toBe('systemctl --user restart --no-block tade.service')
  })

  it('says systemd’s first line where it refused, or the program and its code', async () => {
    await expect(
      restartUnit(
        'tade.service',
        stand({ 'systemd-run': { code: 1, stderr: 'Failed to connect to bus\nmore' } }).run,
      ),
    ).rejects.toThrow('systemd would not restart tade.service: Failed to connect to bus')
    await expect(
      restartUnit('tade.service', stand({ 'systemd-run': { code: 4 } }).run),
    ).rejects.toThrow('systemd would not restart tade.service: systemd-run exited 4')
  })
})
