import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// What work leaves running is a box's first process's once its parent ends.
// When that was `sleep infinity`, which waits on nothing, each one that ended
// stayed a zombie for the box's life, holding its pid (`ociSpec`). Real gVisor,
// rootless; skipped with the provider's own reason where it cannot make a box.

const root = mkdtempSync(join(tmpdir(), 'tade-gv-reap-'))
const provider = new GvisorProvider({ root })
let ready = ''

beforeAll(async () => {
  const said = await provider.probe()
  if (!said.ok) ready = `runsc cannot make a box here: ${said.reason}`
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

it('reaps what the work left behind once it ends, and outlives the work killing everything', async (ctx) => {
  if (ready) ctx.skip(ready)
  const box = await provider.create({
    id: `reap-${process.pid}`,
    task: 'suite/reaps',
    env: {},
    egress: null,
  })
  try {
    // Three sleeps whose parent ends at once, each handed to pid 1.
    const left = await box.exec([
      'sh',
      '-c',
      'for i in 1 2 3; do (sleep 0.2 >/dev/null 2>&1 & echo $!); done',
    ])
    const pids = left.stdout.trim().split(/\s+/)
    expect(pids).toHaveLength(3)
    // Paced by what is counted: asked until none is left, with a ceiling. A
    // zombie is still in /proc, so one that is never reaped fails here.
    const still = `for p in ${pids.join(' ')}; do [ -e /proc/$p ] && cut -d' ' -f1-3 /proc/$p/stat; done; true`
    let there = ''
    for (const until = Date.now() + 15_000; Date.now() < until; await wait(100)) {
      there = (await box.exec(['sh', '-c', still])).stdout.trim()
      if (!there) break
    }
    expect(there).toBe('')
    // Work that kills every process it may does not end the box.
    await box.exec(['sh', '-c', 'kill -9 -1; true'])
    expect((await box.exec(['echo', 'still here'])).stdout).toBe('still here\n')
  } finally {
    await box.destroy()
  }
})
