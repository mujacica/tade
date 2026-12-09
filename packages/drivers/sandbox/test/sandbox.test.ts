import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LaneId } from '@tade/core'
import { until } from '@tade/drivers-core/conformance'
import { NoneProvider } from '@tade/sandboxes-none'
import { afterAll, describe, expect, it } from 'vitest'
import { SandboxDriver } from '../src/index.ts'

// What the sandbox driver says of itself beyond the suite: where its server
// is, what of this machine reaches a lane (nothing), and a box it cannot run
// tmux in said as such rather than failing later.

const root = mkdtempSync(join(tmpdir(), 'tade-drivers-sandbox-own-'))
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
