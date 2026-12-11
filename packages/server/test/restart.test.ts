import type { RunResult } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { restartSelf } from '../src/restart.ts'

// Tade Server started again from its desk (`restart.ts`): only under the unit
// the install wrote, only by the process systemd started for it, and a
// refusal said in systemd's words. `systemctl` is a stand-in that writes down
// what it was asked: no real service is touched.

const UNIT = 'tade-server.service'

function stand(answers: Record<string, Partial<RunResult>> = {}) {
  const asked: string[] = []
  return {
    asked,
    run: async (command: string, args: readonly string[]): Promise<RunResult> => {
      const line = [command, ...args].join(' ')
      asked.push(line)
      return {
        code: 0,
        stdout: '',
        stderr: '',
        timedOut: false,
        missing: false,
        ...(answers[args[1] ?? ''] ?? {}),
      }
    },
  }
}

describe('restarting the server from its desk', () => {
  it('asks systemd for a restart that does not wait on this process, under its own unit', async () => {
    const proc = stand()
    const restart = await restartSelf(UNIT, UNIT, {
      env: { SYSTEMD_EXEC_PID: '42' },
      pid: 42,
      run: proc.run,
    })
    expect(restart).not.toBeNull()
    await restart?.()
    expect(proc.asked).toEqual([`systemctl --user restart --no-block ${UNIT}`])
  })

  it('offers none outside its unit, nor to a process started inside it', async () => {
    const proc = stand()
    expect(await restartSelf(null, UNIT, { env: {}, pid: 1, run: proc.run })).toBeNull()
    expect(await restartSelf('other.service', UNIT, { env: {}, pid: 1, run: proc.run })).toBeNull()
    expect(
      await restartSelf(UNIT, UNIT, { env: { SYSTEMD_EXEC_PID: '7' }, pid: 42, run: proc.run }),
    ).toBeNull()
    expect(proc.asked).toEqual([])
  })

  it('asks the unit’s main process where systemd is too old to say it, and says systemd’s refusal', async () => {
    const proc = stand({
      show: { stdout: '42\n' },
      restart: { code: 1, stderr: 'Failed to restart: Access denied\nmore' },
    })
    const restart = await restartSelf(UNIT, UNIT, { env: {}, pid: 42, run: proc.run })
    await expect(restart?.()).rejects.toThrow(
      'systemd would not restart tade-server.service: Failed to restart: Access denied',
    )
    expect(
      await restartSelf(UNIT, UNIT, {
        env: {},
        pid: 43,
        run: stand({ show: { stdout: '42' } }).run,
      }),
    ).toBeNull()
  })
})
