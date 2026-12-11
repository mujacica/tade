import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// A box whose `runsc run -detach` never answers is stopped at its deadline and
// said not to have started, rather than holding whatever asked for it for
// ever. A fake runsc stands in, on any machine: its `run` writes its pid and
// sleeps, and everything else — the cleanup's `delete --force` — succeeds.

const dir = mkdtempSync(join(tmpdir(), 'tade-gv-start-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const pidFile = join(dir, 'run.pid')
const runsc = join(dir, 'runsc')
writeFileSync(
  runsc,
  `#!/bin/sh\nfor a in "$@"; do\n  if [ "$a" = run ]; then echo $$ > '${pidFile}'; exec sleep 600; fi\ndone\nexit 0\n`,
)
chmodSync(runsc, 0o755)

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('a gVisor box whose start never answers', () => {
  it('is stopped at its deadline, said not to have started, and leaves nothing behind', async () => {
    const image = join(dir, 'image')
    mkdirSync(image, { recursive: true })
    const provider = new GvisorProvider({
      root: join(dir, 'gv'),
      runsc,
      cgroup: 'off',
      image: { root: image, binds: [] },
      startMs: 1000,
    })
    const id = `hung-${process.pid}`
    await expect(
      provider.create({ id, task: 'suite/start-deadline', env: {}, egress: null }),
    ).rejects.toThrow(
      `gVisor could not start ${id}: runsc had not started it after 1s, so it was stopped`,
    )
    // Killed, where it got as far as saying who it was: a loaded machine can
    // reach the deadline before the fake has run a line, which is a start
    // stopped all the same.
    if (existsSync(pidFile)) {
      const pid = Number(readFileSync(pidFile, 'utf8').trim())
      await expect.poll(() => alive(pid)).toBe(false)
    }
    expect(existsSync(join(dir, 'gv', 'boxes', id))).toBe(false)
  }, 20_000)
})
