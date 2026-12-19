import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hostPaths } from '../packages/harnesses/durable/src/host-wire.ts'
import { reachHost } from '../packages/harnesses/durable/src/lane-view.ts'
import { tmp } from './fixtures/mkrepo.ts'
import { endHostsIn, runningHosts } from './own-hosts.ts'
import { madeByThisProcess } from './own-tmp.ts'

// `own-hosts.ts`, held to its word: the agent host a test's lane started — detached, and alive
// for ten minutes after it holds nothing — ends with the test file that started it, and a host
// under somebody else's folder is not touched.

/** Start a real agent host for `home`, as a durable lane does, and answer its pid. */
async function hostFor(home: string): Promise<number> {
  const paths = hostPaths(join(home, 'runs', 'durable'))
  mkdirSync(paths.dir, { recursive: true })
  const socket = await reachHost(paths, { within: 30_000 })
  if (!socket) throw new Error(`no agent host came up for ${home}`)
  socket.destroy()
  const host = (await runningHosts()).find((one) => one.dir === paths.dir)
  if (!host) throw new Error(`the agent host for ${home} is not in ps`)
  return host.pid
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('the agent hosts a test file started', () => {
  it('are ended when they hold stores under a folder this process made, and no others', async () => {
    const ours = tmp('tade-hosts-')
    const theirs = tmp('tade-hosts-other-')
    expect(madeByThisProcess().has(ours)).toBe(true)
    const mine = await hostFor(ours)
    const other = await hostFor(theirs)
    try {
      const ended = await endHostsIn(new Set([ours]))
      expect(ended).toEqual([mine])
      expect(alive(mine)).toBe(false)
      expect(alive(other)).toBe(true)
    } finally {
      await endHostsIn(new Set([theirs]))
    }
    expect(alive(other)).toBe(false)
  }, 60_000)
})
