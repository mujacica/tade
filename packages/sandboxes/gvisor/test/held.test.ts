import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// **The hang-up gap of `hangup.test.ts` as a terminal showing a lane meets it:
// a tmux client that outlives its closed terminal.**
//
// A terminal closing closes its end of the pty, the master, and gVisor hangs up
// what runs in it — as long as nothing else holds that master. Where something
// does, closing it hangs up nothing, and what is left is the shell ending. Linux
// then hangs up the foreground job, the tmux client, which lets go; gVisor
// (release-20261130.0) does not, so tmux lists the client attached for good.
//
// Something else holding the master is the everyday case, not a contrived one:
// node-pty opens it without close-on-exec, so every program a process starts
// after opening a terminal inherits it. A Tade started again behind an attached
// terminal starts the tmux client it keeps for its looks, which held the master
// of the conformance suite's terminal, and the lane kept the closed terminal's
// size inside gVisor three runs in three. The tmux driver now hangs up a client
// whose session has lost its leader, as Linux would have (`tmux/src/hangup.ts`).
//
// `HELD` is the whole report for gVisor's tracker: Python's standard library,
// `sleep` and tmux, nothing of Tade's. The master is held by a `sleep` it is
// passed to. Unheld, gVisor lets the client go, which is the case beside it. If
// the held case starts printing `detached` inside gVisor, the gap has closed:
// flip it, and the driver's hang-up has nothing left to do.
export const HELD = `
import os, pty, sys, time, signal, subprocess
held = sys.argv[1] == 'held'
tmux = ['tmux', '-L', f'held-{os.getpid()}']
clients = lambda: subprocess.run(tmux + ['list-clients', '-F', '#{client_pid}'], capture_output=True, text=True).stdout.split()
subprocess.run(tmux + ['new-session', '-d', 'sleep 60'], check=True)
pid, fd = pty.fork()
if pid == 0:
    os.environ['TERM'] = 'xterm'
    os.execvp('sh', ['sh', '-c', ' '.join(tmux) + ' attach; true'])
time.sleep(1.0)
if not clients(): sys.exit('the client never attached')
holder = subprocess.Popen(['sleep', '30'], pass_fds=(fd,)) if held else None
os.close(fd)
os.kill(pid, signal.SIGHUP)
os.waitpid(pid, 0)
time.sleep(1.5)
left = clients()
print('STILL ATTACHED' if left else 'detached')
for one in left: os.kill(int(one), signal.SIGKILL)
if holder: holder.kill()
subprocess.run(tmux + ['kill-server'])
`

const root = mkdtempSync(join(tmpdir(), 'tade-gv-held-'))
const provider = new GvisorProvider({ root })
let here = ''
let boxed = ''

beforeAll(async () => {
  for (const [program, flag] of [
    ['python3', '--version'],
    ['tmux', '-V'],
  ] as const) {
    if (spawnSync(program, [flag], { stdio: 'ignore' }).status !== 0)
      here = `${program} is not here`
  }
  const said = await provider.probe()
  boxed = here || (said.ok ? '' : `runsc cannot make a box here: ${said.reason}`)
  // Linux's case is Linux's: on macOS the shell's exit itself waits, about 30 s,
  // on a terminal whose master another process holds and nobody reads, so
  // `HELD` outlives its 20 s and says nothing about the client at all.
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

describe('a tmux client whose terminal closed while its master was held elsewhere', () => {
  it('lets go on Linux, which hangs up the foreground job as the shell ends', (ctx) => {
    if (here) ctx.skip(here)
    const ran = spawnSync('python3', ['-c', HELD, 'held'], { encoding: 'utf8', timeout: 20_000 })
    expect(ran.stdout.trim()).toBe('detached')
  })

  it('stays attached under gVisor (the known gap)', async (ctx) => {
    if (boxed) ctx.skip(boxed)
    expect(await inBox('held')).toBe('STILL ATTACHED')
  })

  it('lets go under gVisor where nothing else held the master', async (ctx) => {
    if (boxed) ctx.skip(boxed)
    expect(await inBox('free')).toBe('detached')
  })
})
