import { describe, expect, it } from 'vitest'
import { decide, failedIn, type Row } from '../bench/decide.ts'

// The bench's verdict, against the rule written before the run: the suite at
// most 1.5× runc, measured the same day, and the six gVisor-only failures
// passing. Made-up readings, so each way the rule can go is seen to.

const suite = (runtime: string, seconds: number, rep = 1, rc = 0): Row => ({
  runtime,
  rep,
  step: 'suite',
  seconds,
  rc,
})

const PRIORITY = 'packages/workbench/test/priority.test.ts > priority under tmux sets best-effort 7'
const OWN_HOME = 'packages/core/test/own-home.test.ts > loads'

describe('the Firecracker bench’s verdict', () => {
  it('makes Firecracker the default only within 1.5× runc and with the six passing', () => {
    const rows = [
      suite('runc-4cpu', 300),
      suite('runc-4cpu', 310, 2),
      suite('firecracker', 420),
      suite('firecracker', 440, 2),
    ]
    const clean = {
      firecracker: [new Set([OWN_HOME]), new Set([OWN_HOME])],
      'runc-4cpu': [new Set([OWN_HOME])],
    }
    const verdict = decide(rows, clean)
    expect(verdict.ratio).toBeCloseTo(430 / 305)
    expect(verdict.six).toEqual([])
    expect(verdict.default).toBe('firecracker')
  })

  it('times a suite that finished with tests failing, as every one in a container does', () => {
    const verdict = decide([suite('runc-4cpu', 300, 1, 1), suite('firecracker', 330, 1, 1)], {
      firecracker: [new Set([OWN_HOME])],
      'runc-4cpu': [new Set([OWN_HOME])],
    })
    expect(verdict.suite).toEqual({ 'runc-4cpu': 300, firecracker: 330 })
    expect(verdict.default).toBe('firecracker')
  })

  it('keeps gVisor where the suite is past 1.5×, or one of the six fails', () => {
    const slow = decide([suite('runc-4cpu', 300), suite('firecracker', 460)], {
      firecracker: [new Set()],
      'runc-4cpu': [new Set()],
    })
    expect(slow.default).toBe('gvisor')
    expect(slow.why[0]).toContain('past 1.5×')
    const failing = decide([suite('runc-4cpu', 300), suite('firecracker', 310)], {
      firecracker: [new Set([PRIORITY])],
      'runc-4cpu': [new Set()],
    })
    expect(failing.six).toEqual([PRIORITY])
    expect(failing.default).toBe('gvisor')
  })

  it('cannot tell from a run with no report, nor from a suite that did not finish', () => {
    expect(
      decide([suite('runc-4cpu', 300), suite('firecracker', 310)], {
        firecracker: [null],
        'runc-4cpu': [new Set()],
      }).default,
    ).toBe('cannot tell')
    expect(
      decide([suite('runc-4cpu', 300), suite('firecracker', 310, 1, 124)], {
        firecracker: [new Set()],
        'runc-4cpu': [new Set()],
      }).default,
    ).toBe('cannot tell')
  })

  it('reads a run’s failures out of vitest’s report, by the file as the repository names it', () => {
    expect(
      failedIn({
        testResults: [
          {
            name: '/work/tade/packages/workbench/test/priority.test.ts',
            assertionResults: [
              { fullName: 'priority under tmux sets best-effort 7', status: 'failed' },
              { fullName: 'something else', status: 'passed' },
            ],
          },
        ],
      }),
    ).toEqual(new Set([PRIORITY]))
  })
})
