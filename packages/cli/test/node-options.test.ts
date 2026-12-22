import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { stopProfilingLeaking, withoutProfiling } from '../src/node-options.ts'

describe('profiling the window', () => {
  it('takes inspector and profile flags out of NODE_OPTIONS, values written apart too', () => {
    expect(withoutProfiling('--inspect=127.0.0.1:9339')).toBeNull()
    expect(
      withoutProfiling('--inspect-brk --cpu-prof --cpu-prof-dir /tmp/p --heap-prof'),
    ).toBeNull()
    expect(withoutProfiling('--inspect-port 9339 --max-old-space-size=4096')).toBe(
      '--max-old-space-size=4096',
    )
    expect(withoutProfiling('--enable-source-maps  --cpu-prof-dir=/tmp/p --no-warnings')).toBe(
      '--enable-source-maps --no-warnings',
    )
    expect(withoutProfiling('--enable-source-maps')).toBe('--enable-source-maps')
  })

  it('leaves the rest of the environment, and drops NODE_OPTIONS when nothing is left', () => {
    const env: NodeJS.ProcessEnv = { NODE_OPTIONS: '--inspect=127.0.0.1:9339', PATH: '/bin' }
    stopProfilingLeaking(env)
    expect(env).toEqual({ PATH: '/bin' })
    const kept: NodeJS.ProcessEnv = { NODE_OPTIONS: '--cpu-prof --no-warnings' }
    stopProfilingLeaking(kept)
    expect(kept.NODE_OPTIONS).toBe('--no-warnings')
  })

  it('is never handed to a child started after it', () => {
    const env = { ...process.env, NODE_OPTIONS: '--no-warnings --cpu-prof-dir=/nowhere' }
    stopProfilingLeaking(env)
    const said = execFileSync(process.execPath, ['-p', 'process.env.NODE_OPTIONS ?? ""'], {
      env,
      encoding: 'utf8',
    })
    expect(said.trim()).toBe('--no-warnings')
  })
})
