import { commandShell, runProgram, shellRun } from '@tade/core'
import { WORKER_ENV } from '@tade/harnesses-core'
import { describe, expect, it } from 'vitest'
import { fencedLine } from '../src/calls.ts'

// The fence goes in front of a command only where the shell is bash, and on
// Windows bash is `bash.exe`: read by its bare name, the fence was gone without a word.
const env = { [WORKER_ENV.fence]: JSON.stringify([['/', 'the whole disk']]) }

describe('the fence in front of an agent’s command', () => {
  it('is put there for bash by every name it has', () => {
    for (const bash of ['/bin/bash', 'C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Git\\BASH.EXE'])
      expect(fencedLine('ls', env, bash), bash).toContain('__tade_fence')
    expect(fencedLine('ls', env, 'sh')).toBe('ls')
  })

  it('refuses a search of the whole disk in the shell this machine has', async () => {
    const shell = commandShell()
    const run = shellRun(fencedLine('cd /; find -name nothing-here', env, shell), shell)
    const ran = await runProgram(run.shell, run.args, { env: { ...process.env, ...run.env } })
    expect(ran.stderr).toContain('Tade refused a recursive find from /: it is the whole disk')
  })
})
