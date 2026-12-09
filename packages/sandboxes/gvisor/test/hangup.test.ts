import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// **A reproducer of a gVisor gap, kept as a test so it is noticed when it closes.**
//
// On Linux, when a session leader with a controlling terminal ends, the kernel
// hangs up that terminal and sends SIGHUP to its foreground process group
// (`disassociate_ctty`). gVisor (release-20261130.0) does not: the foreground
// job outlives its shell. A terminal emulator closing its window closes the
// pty's master, which gVisor *does* turn into a hang-up — so the gap shows only
// where something signals the shell and leaves the master open.
//
// That is what node-pty's `kill()` does, and what Tade's tmux attach tests used
// to do: under gVisor the tmux client stayed attached after its terminal was
// "closed", and three conformance cases and the kitty keyboard test timed out
// (server p0 gVisor spike). The tests now close a terminal the way a window does
// (`conformance-attaching.ts`, `terminal().close`), which is the more faithful
// model anyway, and they pass inside gVisor. The one that went on failing there
// met the same gap through a master held open elsewhere (`held.test.ts`).
//
// `REPRODUCER` is the whole report for gVisor's tracker: Python's standard
// library and `sleep`, nothing of Tade's. If the case below starts failing
// because the job *did* end, gVisor has closed the gap: flip it and say so.
export const REPRODUCER = `
import os, pty, time, signal, subprocess
pid, fd = pty.fork()
if pid == 0:
    os.execvp('sh', ['sh', '-c', 'sleep 30; echo after'])
time.sleep(0.5)
kids = subprocess.run(['pgrep', '-P', str(pid), 'sleep'], capture_output=True, text=True).stdout.split()
os.kill(pid, signal.SIGHUP)
time.sleep(1.0)
alive = [k for k in kids if os.path.exists(f'/proc/{k}') and 'Z' not in open(f'/proc/{k}/stat').read().split()[2]]
print('STILL RUNNING' if alive else 'ended')
for k in alive: os.kill(int(k), signal.SIGKILL)
`

const root = mkdtempSync(join(tmpdir(), 'tade-gv-hup-'))
const provider = new GvisorProvider({ root })
let ready = ''

beforeAll(async () => {
  const said = await provider.probe()
  if (!said.ok) ready = `runsc cannot make a box here: ${said.reason}`
  else if (spawnSync('python3', ['--version'], { stdio: 'ignore' }).status !== 0)
    ready = 'python3 is not here'
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('a terminal’s hang-up when its shell is signalled', () => {
  it('ends the foreground job on Linux', (ctx) => {
    if (ready === 'python3 is not here') ctx.skip(ready)
    const ran = spawnSync('python3', ['-c', REPRODUCER], { encoding: 'utf8', timeout: 20_000 })
    expect(ran.stdout.trim()).toBe('ended')
  })

  it('leaves it running under gVisor (the known gap)', async (ctx) => {
    if (ready) ctx.skip(ready)
    const box = await provider.create({
      id: `hup-${process.pid}`,
      task: 'suite/hangup',
      env: {},
      egress: null,
    })
    try {
      const ran = await box.exec(['python3', '-c', REPRODUCER], { timeoutMs: 30_000 })
      expect(ran.stdout.trim()).toBe('STILL RUNNING')
    } finally {
      await box.destroy()
    }
  })
})
