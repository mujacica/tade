import { describe, expect, it } from 'vitest'
import { restartHow, SERVER_UNIT_NAME, unitHere } from '../src/unit.ts'

describe('how the server is started again', () => {
  it('names the install’s own line under its unit, as root on the server’s user manager', () => {
    expect(restartHow(SERVER_UNIT_NAME, 'tade-server')).toEqual({
      says: 'To use it now, start the server again, as root on its machine:',
      run: 'systemctl --user -M tade-server@ restart tade-server',
    })
  })

  it('names no unit it does not run in, and no user name a shell would read as more', () => {
    const byHand = restartHow(null, 'tade-server')
    expect(byHand.run).toBeNull()
    expect(byHand.says).toContain('tade server run')
    expect(restartHow('tade.service', 'tade-server')).toEqual(byHand)
    expect(restartHow(SERVER_UNIT_NAME, 'x; rm -rf ~')).toEqual(byHand)
    expect(restartHow(SERVER_UNIT_NAME, '')).toEqual(byHand)
  })

  it('reads the unit off the last .service on the cgroup’s path, v2 and v1', () => {
    const v2 = '0::/user.slice/user-998.slice/user@998.service/app.slice/tade-server.service\n'
    expect(unitHere(() => v2)).toBe('tade-server.service')
    const v1 = '12:pids:/user.slice\n1:name=systemd:/system.slice/sshd.service\n'
    expect(unitHere(() => v1)).toBe('sshd.service')
    expect(unitHere(() => '0::/\n')).toBeNull()
    const missing = Object.assign(new Error('no /proc here'), { code: 'ENOENT' })
    expect(
      unitHere(() => {
        throw missing
      }),
    ).toBeNull()
    // A look that failed for another reason is said, never passed off as no unit.
    const refused = Object.assign(new Error('not allowed'), { code: 'EACCES' })
    expect(() =>
      unitHere(() => {
        throw refused
      }),
    ).toThrow('not allowed')
  })
})
