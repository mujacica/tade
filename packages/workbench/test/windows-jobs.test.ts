import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseConfig, runProgram, WINDOWS_HELPER } from '@tade/core'
import { alive } from '@tade/harnesses-durable/calls'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { Jobs } from '../src/jobs.ts'

// A background job on Windows, run for real: what is in it is asked of Tade's own program
// (`native/windows`), and a stop ends all of that. `jobs.test.ts` has the rest, by process groups.

const WAIT_MS = 20_000

let jobs: Jobs | null = null
let log: EventLog | null = null
afterEach(async () => {
  await jobs?.close()
  await log?.close()
  jobs = null
  log = null
})

async function until(what: () => boolean, label: string): Promise<void> {
  const by = Date.now() + WAIT_MS
  while (!what()) {
    if (Date.now() > by) throw new Error(`no ${label} within ${WAIT_MS} ms`)
    await new Promise((go) => setTimeout(go, 20))
  }
}

describe.runIf(process.platform === 'win32')('a background job on Windows', () => {
  it('is counted and stopped with what it started and let go of', async () => {
    const home = tmp('tade-windows-jobs-')
    const parsed = parseConfig('')
    if (!parsed.ok) throw new Error('config')
    log = await EventLog.open({ path: join(home, 'events.jsonl') })
    jobs = new Jobs({
      home,
      log,
      config: parsed.config,
      startHelper: async () => 'here/k7f2',
      stopHelper: async () => {},
      helperWords: async () => null,
      helperRunning: () => false,
      tell: () => {},
      warn: () => {},
    })
    await jobs.open()
    const stay = 'setInterval(() => {}, 1000)'
    const script = `const child = require('node:child_process').spawn(process.execPath, ['-e', '${stay}'],
      { detached: true, stdio: 'ignore' }); child.unref();
      require('node:fs').writeFileSync('child', child.pid + '.'); ${stay}`
    const job = await jobs.start({
      kind: 'command',
      what: 'Wait',
      command: `exec '${process.execPath.replaceAll('\\', '/')}' -e "${script}"`,
      cwd: home,
      by: 'orchestrator',
    })
    const marked = join(home, 'child')
    await until(() => existsSync(marked) && readFileSync(marked, 'utf8').endsWith('.'), 'child')
    const child = Number.parseInt(readFileSync(marked, 'utf8'), 10)
    const folder = join(home, 'runs', 'jobs', job.id)
    const { stdout } = await runProgram(WINDOWS_HELPER, ['members', folder])
    expect(stdout).toMatch(new RegExp(`^${child} [1-9]\\d*\\r?$`, 'm'))
    // A look at it leaves it running.
    await jobs.beat()
    expect(jobs.running().map((one) => one.id)).toEqual([job.id])
    await jobs.stop(job.id, 'orchestrator')
    expect(jobs.running()).toEqual([])
    await until(() => !alive(child), 'end of what it started')
  })
})
