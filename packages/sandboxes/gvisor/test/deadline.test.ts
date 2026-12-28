import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// A line's deadline is kept inside the box by the machine's own `timeout`,
// which is GNU's or uutils'. Against a runsc that runs a line with a deadline
// here, on this machine's `timeout`, as the real one runs it in the box — and
// answers yes to everything else, a box's making ready included — so what a
// deadline leaves behind, and how the line ends, are this provider's own to
// show where gVisor cannot run. That a real box does the same is the
// conformance suite's to show.

const dir = mkdtempSync(join(tmpdir(), 'tade-gv-deadline-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const runsc = join(dir, 'runsc')
writeFileSync(
  runsc,
  [
    `#!${process.execPath}`,
    "const { readFileSync } = require('node:fs')",
    "const { spawn } = require('node:child_process')",
    "const { constants } = require('node:os')",
    'const argv = process.argv.slice(2)',
    "if (argv.includes('list')) { process.stdout.write('[]'); process.exit(0) }",
    "const at = argv.indexOf('--process')",
    "const spec = argv.includes('exec') && at >= 0 ? JSON.parse(readFileSync(argv[at + 1], 'utf8')) : null",
    "if (!spec || spec.args[0] !== 'timeout') process.exit(0)",
    "const env = Object.fromEntries(spec.env.map((one) => [one.slice(0, one.indexOf('=')), one.slice(one.indexOf('=') + 1)]))",
    "const child = spawn(spec.args[0], spec.args.slice(1), { env, cwd: spec.cwd, stdio: 'inherit' })",
    // As runsc ends: a program killed by a signal is 128 and its number.
    "child.on('exit', (code, signal) => process.exit(signal ? 128 + constants.signals[signal] : code))",
    '',
  ].join('\n'),
)
chmodSync(runsc, 0o755)
mkdirSync(join(dir, 'image'))

const provider = new GvisorProvider({
  root: join(dir, 'gv'),
  runsc,
  cgroup: 'off',
  platform: 'systrap',
  image: { root: join(dir, 'image'), binds: [] },
})

/** Why a line cannot be run here as a box would run it, or null. */
function cannot(): string | null {
  if (!existsSync('/proc/self/environ')) return 'there is no /proc here to find what is left'
  const tried = spawnSync('timeout', ['1', 'true'], { stdio: 'ignore' })
  if (tried.error || tried.status !== 0) return 'there is no timeout here'
  return null
}

let made = 0
const box = () =>
  provider.create({ id: `deadline-${++made}`, task: 'suite/deadline', env: {}, egress: null })

describe('a gVisor line past its deadline', () => {
  it('is stopped with everything it started, whichever `timeout` the box has', async (ctx) => {
    const missing = cannot()
    if (missing) ctx.skip(missing)
    const b = await box()
    const left = `TADE_DEADLINE_LEFT=${dir}`
    // uutils' `timeout` ends the `sh` alone; the background sleep holds the
    // output open, and the exec would not answer until its outer limit.
    const ran = await b.exec(['sh', '-c', 'sleep 30 & sleep 30'], {
      cwd: dir,
      timeoutMs: 1_000,
      env: { TADE_DEADLINE_LEFT: dir },
    })
    expect(ran).toMatchObject({ code: null, timedOut: true })
    const found = spawnSync(
      'sh',
      ['-c', 'grep -lzxF -e "$1" /proc/[0-9]*/environ 2>/dev/null; true', 'left', left],
      { encoding: 'utf8' },
    )
    expect(found.stdout).toBe('')
  }, 15_000)

  it('is said to have run out of time where `timeout` is GNU’s, which ends 128+9', async (ctx) => {
    const missing = cannot()
    if (missing) ctx.skip(missing)
    const b = await box()
    // Killed with its process group by `-s KILL`, GNU's `timeout` ends 137:
    // this one, first on the line's PATH, ends the same way at the deadline.
    const gnu = join(dir, 'gnu')
    mkdirSync(gnu, { recursive: true })
    writeFileSync(join(gnu, 'timeout'), '#!/bin/sh\nsleep "$3"\nkill -KILL $$\n', { mode: 0o755 })
    const ran = await b.exec(['sleep', '30'], {
      cwd: dir,
      timeoutMs: 1_000,
      env: { PATH: `${gnu}:${process.env.PATH ?? '/usr/bin:/bin'}` },
    })
    expect(ran).toMatchObject({ code: null, timedOut: true })
  })
})
