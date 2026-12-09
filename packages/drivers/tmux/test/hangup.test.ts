import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { leaderGone, statOf } from '../src/hangup.ts'

// Telling a client whose session has lost its leader, with real processes: the
// look the driver makes before hanging one up (`hangup.ts`). On Linux the
// kernel hangs such a client up itself, so the hang-up is held where it is
// needed, inside gVisor, by the conformance suite run there; what is held here
// is that the look finds a session without its leader, and never one with.

const proc = existsSync('/proc/self/stat')
const started: number[] = []

afterEach(() => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Ended already.
    }
  }
})

/** A `sleep` in a session of its own whose leader, a shell, either waits for it or ends at once. */
async function inSession(leader: 'stays' | 'ends') {
  const shell = spawn('sh', ['-c', `sleep 30 & echo $!${leader === 'stays' ? '; wait' : ''}`], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  started.push(shell.pid as number)
  const exited = once(shell, 'exit')
  const [said] = await once(shell.stdout, 'data')
  const sleep = Number(String(said).trim())
  started.push(sleep)
  if (leader === 'ends') await exited
  return sleep
}

describe('a client whose session has lost its leader', () => {
  it('reads a process’s state and session past a name with spaces and brackets in it', () => {
    expect(statOf('42 (tmux: client) (x) S 1 40 41 0 -1')).toEqual({ state: 'S', session: 41 })
    expect(statOf('nonsense')).toBeNull()
  })

  it.skipIf(!proc)('is found where the shell that led its session has ended', async () => {
    expect(await leaderGone(await inSession('ends'))).toBe(true)
  })

  it.skipIf(!proc)('is never one whose leader is still there, or who leads its own', async () => {
    expect(await leaderGone(await inSession('stays'))).toBe(false)
    const leader = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
    started.push(leader.pid as number)
    expect(await leaderGone(leader.pid as number)).toBe(false)
  })

  it('is never a process that is not there to read', async () => {
    expect(await leaderGone(2 ** 22 + 1)).toBe(false)
  })
})
