import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// A line's arguments are anybody's to read in `ps` on the machine a box runs
// on, so the box's environment — a subscription's token, on that route — is
// never in one: `runsc exec` starts a process with its spec's environment
// already, and is told only what the call adds. Against a runsc that writes
// down what it was asked and answers yes, so it runs anywhere; that a real one
// hands the spec's environment on is the conformance suite's to show.

const dir = mkdtempSync(join(tmpdir(), 'tade-gv-argv-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const asked = join(dir, 'asked')
const runsc = join(dir, 'runsc')
writeFileSync(
  runsc,
  `#!/bin/sh\nprintf '%s\\n' "$*" >> '${asked}'\ncase " $* " in *" list "*) echo '[]' ;; esac\nexit 0\n`,
)
chmodSync(runsc, 0o755)
mkdirSync(join(dir, 'image'))

const TOKEN = 'sk-ant-oat01-FAKE-never-on-a-line'
const provider = new GvisorProvider({
  root: join(dir, 'gv'),
  runsc,
  cgroup: 'off',
  platform: 'systrap',
  image: { root: join(dir, 'image'), binds: [] },
})

describe('a gVisor box’s environment', () => {
  it('is never on a runsc line, and what a call adds still is', async () => {
    const box = await provider.create({
      id: 'argv-1',
      task: 'suite/argv',
      env: { CLAUDE_CODE_OAUTH_TOKEN: TOKEN },
      egress: null,
    })
    await box.exec(['true'], { env: { ADDED: 'by-the-call' } })
    const program = box.program(['claude'], { env: { ALSO: 'by-the-program' } })
    const lines = readFileSync(asked, 'utf8').trim().split('\n')
    const execs = lines.filter((line) => line.includes(' exec '))
    // `ready`, and the call.
    expect(execs).toHaveLength(2)
    expect(lines.join('\n')).not.toContain(TOKEN)
    expect(execs.at(-1)).toContain('--env ADDED=by-the-call')
    expect(program.args.join(' ')).not.toContain(TOKEN)
    expect(program.args.join(' ')).toContain('--env ALSO=by-the-program')
    // runsc writes its logs 0644 whatever it is told, so their folder is the node's alone.
    expect(statSync(join(dir, 'gv', 'boxes', 'argv-1', 'runsc')).mode & 0o777).toBe(0o700)
  })
})
