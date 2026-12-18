import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// **The hang-up gap of `hangup.test.ts` where the terminal's master is held
// open elsewhere: a foreground job that outlives its closed terminal.**
//
// A terminal closing closes its end of the pty, the master, and gVisor hangs up
// what runs in it — as long as nothing else holds that master. Where something
// does, closing it hangs up nothing, and what is left is the shell ending. Linux
// then hangs up the foreground job, which ends; gVisor (release-20261130.0) does
// not, so the job runs on.
//
// Something else holding the master is the everyday case, not a contrived one:
// node-pty opens it without close-on-exec, so every program a process starts
// after opening a terminal inherits it. It was met as a tmux client that kept a
// closed terminal's size inside gVisor, when Tade still drove lanes with tmux;
// the client was only ever the foreground job, so the job here is a `sleep`.
//
// `HELD` is the whole report for gVisor's tracker: Python's standard library,
// `sh`, `sleep` and `ps`, nothing of Tade's. The master is held by another
// `sleep` it is passed to. Unheld, gVisor ends the job, which is the case beside
// it. If the held case starts printing `ended` inside gVisor, the gap has
// closed: flip it and say so.
export const HELD = `
import os, pty, sys, time, signal, subprocess
held = sys.argv[1] == 'held'
pid, fd = pty.fork()
if pid == 0:
    os.execvp('sh', ['sh', '-c', 'sleep 30; true'])
time.sleep(1.0)
listed = subprocess.run(['ps', '-A', '-o', 'pid=,ppid=,comm='], capture_output=True, text=True).stdout
kids = [p for p, pp, c in (l.split() for l in listed.splitlines()) if pp == str(pid) and c == 'sleep']
if not kids: sys.exit('the job never started')
holder = subprocess.Popen(['sleep', '30'], pass_fds=(fd,)) if held else None
os.close(fd)
os.kill(pid, signal.SIGHUP)
os.waitpid(pid, 0)
time.sleep(1.0)
alive = [k for k in kids if os.path.exists(f'/proc/{k}') and 'Z' not in open(f'/proc/{k}/stat').read().split()[2]]
print('STILL RUNNING' if alive else 'ended')
for k in alive: os.kill(int(k), signal.SIGKILL)
if holder: holder.kill()
`

const root = mkdtempSync(join(tmpdir(), 'tade-gv-held-'))
const provider = new GvisorProvider({ root })
let here = ''
let boxed = ''

beforeAll(async () => {
  if (spawnSync('python3', ['--version'], { stdio: 'ignore' }).status !== 0)
    here = 'python3 is not here'
  const said = await provider.probe()
  boxed = here || (said.ok ? '' : `runsc cannot make a box here: ${said.reason}`)
  // Linux's case is Linux's: on macOS the shell's exit itself waits, about 30 s,
  // on a terminal whose master another process holds and nobody reads, so
  // `HELD` outlives its 20 s and says nothing about the job at all.
  if (!here && process.platform !== 'linux')
    here = `the hang-up as the shell ends is Linux's, and ${process.platform} waits on the held master instead`
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** `HELD` run inside a fresh box, held or not. */
async function inBox(how: 'held' | 'free'): Promise<string> {
  const box = await provider.create({
    id: `held-${how}-${process.pid}`,
    task: 'suite/held',
    env: {},
    egress: null,
  })
  try {
    const ran = await box.exec(['python3', '-c', HELD, how], { timeoutMs: 30_000 })
    expect(ran.stderr).toBe('')
    return ran.stdout.trim()
  } finally {
    await box.destroy()
  }
}

describe('a foreground job whose terminal closed while its master was held elsewhere', () => {
  it('ends on Linux, which hangs up the foreground job as the shell ends', (ctx) => {
    if (here) ctx.skip(here)
    const ran = spawnSync('python3', ['-c', HELD, 'held'], { encoding: 'utf8', timeout: 20_000 })
    expect(ran.stdout.trim()).toBe('ended')
  })

  it('runs on under gVisor (the known gap)', async (ctx) => {
    if (boxed) ctx.skip(boxed)
    expect(await inBox('held')).toBe('STILL RUNNING')
  })

  it('ends under gVisor where nothing else held the master', async (ctx) => {
    if (boxed) ctx.skip(boxed)
    expect(await inBox('free')).toBe('ended')
  })
})
