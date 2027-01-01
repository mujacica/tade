import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { endingTold, inJob, type LaneId, type SetupTold, scriptShell, setupLine } from '@tade/core'
import { PtyDriver } from '@tade/drivers-pty'
import { alive } from '@tade/harnesses-durable/calls'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// A worktree's setup on Windows, in a lane of its own as an agent's is: past its time or skipped,
// it ends with everything it started, and the agent starts told so. `prepare.test.ts` has the rest.

const WAIT_MS = 30_000
const LANE = 'app/setup/agent' as LaneId

let driver: PtyDriver | null = null
afterEach(async () => {
  await driver?.shutdown()
  driver = null
})

async function until(what: () => boolean, label: string): Promise<void> {
  const by = Date.now() + WAIT_MS
  while (!what()) {
    if (Date.now() > by) throw new Error(`no ${label} within ${WAIT_MS} ms`)
    await new Promise((go) => setTimeout(go, 20))
  }
}

describe.runIf(process.platform === 'win32')('a setup on Windows', () => {
  it.each([
    ['deadline', 10],
    ['skipped', 600],
  ] as const)('ends whole when it is over by %s, and then the agent starts', async (how, secs) => {
    const dir = tmp('tade-windows-setup-')
    const at = (name: string) => join(dir, name)
    // What it starts lets go of it entirely, as an install's own helpers may.
    writeFileSync(
      at('setup.cjs'),
      `const stay = 'setInterval(() => {}, 1000)'
const child = require('node:child_process').spawn(process.execPath, ['-e', stay], { detached: true, stdio: 'ignore' })
child.unref()
require('node:fs').writeFileSync('pids', process.pid + ' ' + child.pid + '.')
setInterval(() => {}, 1000)
`,
    )
    writeFileSync(
      at('agent.cjs'),
      `const fs = require('node:fs')
fs.writeFileSync('told.part', process.argv[2])
fs.renameSync('told.part', 'told')
`,
    )
    const setup = {
      command: `'${process.execPath.replaceAll('\\', '/')}' setup.cjs`,
      from: 'a test',
      deadline_s: secs,
    }
    const line = setupLine({
      setup,
      log: at('setup.log'),
      ended: at('ended.json'),
      root: dir,
      node: process.execPath,
      held: inJob(scriptShell(), ['-c']),
      line: { command: process.execPath, args: [at('agent.cjs'), 'do the work'] },
      opening: true,
    })
    driver = new PtyDriver()
    const lane = await driver.open({ id: LANE, cwd: dir, ...line })
    expect(lane.pid).toBeGreaterThan(0)
    await until(
      () => existsSync(at('pids')) && readFileSync(at('pids'), 'utf8').endsWith('.'),
      'setup',
    )
    const pids = readFileSync(at('pids'), 'utf8').split(' ').map(Number.parseFloat)
    expect(pids.every(alive)).toBe(true)
    if (how === 'skipped') await driver.write(LANE, Buffer.from('\x03'))

    await until(() => existsSync(at('told')), 'agent')
    await until(() => !pids.some(alive), 'end of what the setup started')
    const told = endingTold(how satisfies SetupTold, setup, at('setup.log'))
    expect(readFileSync(at('told'), 'utf8')).toBe(`${told}\n\ndo the work`)
    expect(JSON.parse(readFileSync(at('ended.json'), 'utf8'))).toMatchObject({ how })
  })
})
