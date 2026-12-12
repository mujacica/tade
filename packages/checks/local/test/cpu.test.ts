import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { cpuOfGroup, groupCpu, secondsOf } from '../src/cpu.ts'

describe('a ps time', () => {
  it('is read as macOS prints it and as procps does', () => {
    expect(secondsOf('0:00.43')).toBeCloseTo(0.43)
    expect(secondsOf('240:50.39')).toBeCloseTo(240 * 60 + 50.39)
    expect(secondsOf('01:02:03')).toBe(3723)
    expect(secondsOf('2-01:00:00')).toBe(2 * 86_400 + 3_600)
  })

  it('is no answer for anything else', () => {
    expect(secondsOf('')).toBeNull()
    expect(secondsOf('TIME')).toBeNull()
    expect(secondsOf('1.5')).toBeNull()
  })
})

describe('the CPU a process group used', () => {
  const table = ['  101   0:01.50', '  202   1:00.00', '  101   0:00.50', ''].join('\n')

  it('adds up every process of the group and none of any other', () => {
    expect(cpuOfGroup(table, 101)).toBeCloseTo(2)
    expect(cpuOfGroup(table, 202)).toBe(60)
  })

  it('is no answer for a group that is gone, or a time that will not read', () => {
    expect(cpuOfGroup(table, 303)).toBeNull()
    expect(cpuOfGroup('  101   soon\n', 101)).toBeNull()
  })

  it('is this machine’s own answer for a group that is there, and none once it is gone', async () => {
    const child = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
    const pid = child.pid
    if (!pid) throw new Error('sleep did not start')
    const gone = new Promise((done) => child.once('exit', done))
    try {
      const used = await groupCpu(pid)
      expect(typeof used).toBe('number')
      expect(used).toBeGreaterThanOrEqual(0)
    } finally {
      process.kill(-pid, 'SIGKILL')
    }
    await gone
    expect(await groupCpu(pid)).toBeNull()
  })
})
