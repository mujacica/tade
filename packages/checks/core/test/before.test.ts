import { describe, expect, it } from 'vitest'
import { holds, interpolate, readEnvFile, readPathFile, type StepContext } from '../src/before.ts'

// What a step before a check is guarded and keyed by, answered here — and,
// the half that matters, what is left unanswered: anything only CI knows
// makes the whole expression null, so the step is said and not run.

const ctx: StepContext = {
  os: 'macOS',
  arch: 'ARM64',
  temp: '/tmp/r',
  event: 'push',
  workspace: '/w',
  steps: { pins: { outputs: { blood: 'a7c-v0.0.21' }, outcome: 'success' } },
  env: { HOME: '/h' },
  hashFiles: (patterns) => (patterns[0] === 'tools/vendor.sh' ? 'abc' : ''),
}

describe('a condition on a step before a check', () => {
  it('answers what is known here', () => {
    expect(holds("runner.os == 'Windows'", ctx)).toBe(false)
    expect(holds("runner.os == 'macos'", ctx)).toBe(true)
    expect(holds("steps.blood-cache.outputs.cache-hit != 'true'", ctx)).toBe(true)
    expect(holds(`\${{ github.event_name == 'push' && runner.arch == 'ARM64' }}`, ctx)).toBe(true)
    expect(holds("always() && !contains(runner.os, 'win')", ctx)).toBe(true)
  })

  it('leaves what only CI knows unanswered, whole', () => {
    expect(holds("secrets.KEY != ''", ctx)).toBeNull()
    expect(holds("runner.os == 'macOS' && matrix.os == 'x'", ctx)).toBeNull()
    expect(holds('fromJSON(x)', ctx)).toBeNull()
    expect(holds("github.ref == 'refs/heads/main'", ctx)).toBeNull()
  })
})

describe('an expression in a key or a folder', () => {
  it('is filled in, or is null where any part cannot be', () => {
    expect(interpolate(`blood-\${{ runner.os }}-\${{ steps.pins.outputs.blood }}-v2`, ctx)).toBe(
      'blood-macOS-a7c-v0.0.21-v2',
    )
    expect(interpolate(`n-\${{ hashFiles('tools/vendor.sh') }}`, ctx)).toBe('n-abc')
    expect(interpolate(`\${{ runner.temp }}/blood`, ctx)).toBe('/tmp/r/blood')
    expect(interpolate(`\${{ secrets.TOKEN }}`, ctx)).toBeNull()
  })
})

describe('what a step writes', () => {
  it('reads $GITHUB_ENV lines and heredocs, and passes over the rest', () => {
    expect(readEnvFile('\uFEFFA=1\nB=x=y\nnot a line\nC<<EOF\none\ntwo\nEOF\nD=\n')).toEqual({
      A: '1',
      B: 'x=y',
      C: 'one\ntwo',
      D: '',
    })
  })

  it('reads $GITHUB_PATH a folder a line', () => {
    expect(readPathFile('/a\r\n\n /b \n')).toEqual(['/a', '/b'])
  })
})
