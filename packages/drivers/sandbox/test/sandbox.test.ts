import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LaneId } from '@tade/core'
import { until } from '@tade/drivers-core/conformance'
import { NoneProvider } from '@tade/sandboxes-none'
import { afterAll, describe, expect, it } from 'vitest'
import { SandboxDriver, SOCKET_PATH_MAX } from '../src/index.ts'

// What the sandbox driver says of itself beyond the suite: where its server
// is, what of this machine reaches a lane (nothing), and a box it cannot run
// tmux in said as such rather than failing later.

// Short, so the box's own home has room for its socket under the suite's own folder.
const root = mkdtempSync(join(tmpdir(), 'tade-sbx-'))
const provider = new NoneProvider({ root: join(root, 'boxes') })
afterAll(() => rmSync(root, { recursive: true, force: true }))

let made = 0
async function driverIn() {
  const box = await provider.create({
    id: `own-${process.pid}-${++made}`,
    task: 'suite/own',
    env: { GIVEN: 'by the box' },
    egress: null,
  })
  const folder = join(root, 'lanes', box.info.id)
  mkdirSync(folder, { recursive: true })
  return { box, driver: new SandboxDriver({ box, folder, sharesProcesses: true }) }
}

describe('lanes in a box', () => {
  it('keeps its server in the box’s own home, and gives a lane the box’s environment and nothing of this machine’s', async () => {
    const { box, driver } = await driverIn()
    try {
      // vitest marks its own environment; a lane in the box must not see it.
      expect(process.env.VITEST).toBeDefined()
      const id = 'own/env' as LaneId
      await driver.open({
        id,
        cwd: box.info.workdir,
        command: 'sh',
        args: ['-c', 'echo "home=$HOME given=$GIVEN vitest=[$VITEST]"; sleep 30'],
        // Wide enough for the box's whole home on one row.
        cols: 400,
      })
      await until(async () => (await driver.capture(id, { lines: 20 })).includes('home='))
      expect(await driver.capture(id, { lines: 20 })).toContain(
        `home=${box.info.user.home} given=by the box vitest=[]`,
      )
      expect(existsSync(join(box.info.user.home, '.tade-tmux', 'lanes'))).toBe(true)
      // The line a person runs to see it carries the box's environment, not this one's.
      expect(driver.attachCommand(id)).not.toContain('VITEST')
      expect(driver.attachCommand(id)).toContain("'env' '-i'")
    } finally {
      await driver.shutdown()
      await box.destroy()
    }
  })

  it('refuses a box whose home is too deep for its socket, naming the path and the limit, and runs in a short folder it is given', async () => {
    // Deliberately long: a node's home a long way down, and a long task's box.
    const deep = join(root, 'a-node-home-a-long-way-down'.repeat(3))
    const box = await new NoneProvider({ root: join(deep, 'boxes') }).create({
      id: `a-long-task-name-for-its-box-${process.pid}`,
      task: 'suite/deep',
      env: {},
      egress: null,
    })
    const folder = join(root, 'lanes', box.info.id)
    mkdirSync(folder, { recursive: true })
    const socket = `${box.info.user.home}/.tade-tmux/lanes`
    const refused = new SandboxDriver({ box, folder, sharesProcesses: true })
    const said = await refused.available()
    expect(said.ok).toBe(false)
    if (!said.ok) {
      expect(said.reason).toContain(socket)
      expect(said.reason).toContain(`${Buffer.byteLength(socket)} bytes`)
      expect(said.reason).toContain(`${SOCKET_PATH_MAX}`)
    }
    await expect(
      refused.open({ id: 'deep/x' as LaneId, cwd: box.info.workdir, command: 'sh', args: [] }),
    ).rejects.toThrow(socket)
    // Given a short folder of its own, the same box runs its lanes.
    const serverDir = join(root, 't', `${process.pid}`)
    const driver = new SandboxDriver({ box, folder, sharesProcesses: true, serverDir })
    try {
      const id = 'deep/ok' as LaneId
      await driver.open({
        id,
        cwd: box.info.workdir,
        command: 'sh',
        args: ['-c', 'echo up; sleep 30'],
      })
      await until(async () => (await driver.capture(id, { lines: 5 })).includes('up'))
      expect(existsSync(join(serverDir, 'lanes'))).toBe(true)
    } finally {
      await driver.shutdown()
      await box.destroy()
    }
  })

  it('says a box it cannot make tmux’s folder in is not one it can run lanes in, and asks again later', async () => {
    const { box, driver } = await driverIn()
    // Gone from under it: nothing can be made in it.
    await box.destroy()
    const said = await driver.available()
    expect(said.ok).toBe(false)
    if (!said.ok) expect(said.reason).toContain(box.info.id)
    await expect(
      driver.open({ id: 'own/gone' as LaneId, cwd: '/', command: 'sh', args: [] }),
    ).rejects.toThrow(box.info.id)
  })
})
