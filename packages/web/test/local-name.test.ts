import { describe, expect, it } from 'vitest'
import { LOCAL_NAME_MS, type LocalNameDeps, localNameHere } from '../src/local-name.ts'

type Said = Partial<Awaited<ReturnType<LocalNameDeps['run']>>>

/** A machine whose host name is DHCP's and whose `scutil` says `said`, and what it was asked. */
function machine(platform: NodeJS.Platform, said: Said | null) {
  const asked: { command: string; args: readonly string[]; timeoutMs: number }[] = []
  const deps: LocalNameDeps = {
    platform,
    hostname: () => 'MK7PQ3XVFW.fritz.box',
    run: async (command, args, options) => {
      asked.push({ command, args, timeoutMs: options.timeoutMs })
      if (said === null) throw new Error('nothing should run here')
      return { code: 0, stdout: '', stderr: '', timedOut: false, missing: false, ...said }
    },
  }
  return { deps, asked }
}

describe('localNameHere', () => {
  it('is Bonjour’s own name on a Mac whose Sharing name is not its host name', async () => {
    const mac = machine('darwin', { stdout: 'Amirs-Studio\n' })
    expect(await localNameHere(mac.deps)).toBe('amirs-studio.local')
    expect(mac.asked).toEqual([
      { command: 'scutil', args: ['--get', 'LocalHostName'], timeoutMs: LOCAL_NAME_MS },
    ])
  })

  it('is the host name’s first label where scutil cannot say', async () => {
    const failed = machine('darwin', { code: 1, stderr: 'LocalHostName: not set' })
    expect(await localNameHere(failed.deps)).toBe('mk7pq3xvfw.local')
    const late = machine('darwin', { code: 137, timedOut: true, stdout: 'half' })
    expect(await localNameHere(late.deps)).toBe('mk7pq3xvfw.local')
    const missing = machine('darwin', { code: 127, missing: true })
    expect(await localNameHere(missing.deps)).toBe('mk7pq3xvfw.local')
    const unusable = machine('darwin', { stdout: 'bad_name\n' })
    expect(await localNameHere(unusable.deps)).toBe('mk7pq3xvfw.local')
  })

  it('is the host name’s first label off a Mac, where Avahi answers it, and runs nothing', async () => {
    const linux = machine('linux', null)
    expect(await localNameHere(linux.deps)).toBe('mk7pq3xvfw.local')
    expect(linux.asked).toEqual([])
  })
})
