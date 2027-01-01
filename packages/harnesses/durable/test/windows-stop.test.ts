import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { commandShell, runProgram, shellRun } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { alive, keeperAlive, readExit, readPid, startKept, stopKept } from '../src/calls.ts'

// What a stop comes to on Windows, which has no process groups and no signals: Tade's own program
// (`native/windows`) holds a command and all it starts in a job object. Run for real, so only on
// Windows; `.github/workflows/windows.yml` builds the program first. Every wait is for the thing
// itself, with a deadline only a broken stop reaches.

const WAIT_MS = 20_000
const CALLS = new URL('../src/calls.ts', import.meta.url).href
const STAY = 'setInterval(() => {}, 1000)'
const ENV = { ...process.env } as Record<string, string>

/** What these tests started themselves, and the folders whose commands they did. */
const mine: ChildProcess[] = []
const folders: string[] = []
afterEach(async () => {
  for (const child of mine.splice(0)) child.kill('SIGKILL')
  for (const folder of folders.splice(0)) await stopKept(folder)
})

async function until(what: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const by = Date.now() + WAIT_MS
  while (!(await what())) {
    if (Date.now() > by) throw new Error(`no ${label} within ${WAIT_MS} ms`)
    await new Promise((go) => setTimeout(go, 20))
  }
}

function folderFor(name: string): string {
  const folder = join(tmp('tade-windows-stop-'), name)
  mkdirSync(folder)
  folders.push(folder)
  return folder
}

const specOf = (folder: string, script: string, deadline: number | null = null) => ({
  shell: process.execPath,
  args: ['-e', script],
  cwd: join(folder, '..'),
  deadline,
})

/** A number a command wrote down, once the whole of it is there. */
async function numberIn(path: string): Promise<number> {
  let found = Number.NaN
  await until(() => {
    if (existsSync(path))
      found = Number.parseInt(/^(\d+)\n/.exec(readFileSync(path, 'utf8'))?.[1] ?? '', 10)
    return Number.isInteger(found)
  }, path)
  return found
}

/** A script that starts one of its own, lets go of it entirely, and then does `then`. */
const letsGo = (marked: string, then: string) => `
  const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(STAY)}],
    { detached: true, stdio: 'ignore' })
  child.unref()
  require('node:fs').writeFileSync(${JSON.stringify(marked)}, child.pid + '\\n')
  ${then}`

function bystander(): number {
  const child = spawn(process.execPath, ['-e', STAY], { stdio: 'ignore' })
  mine.push(child)
  return child.pid as number
}

const ended = (folder: string) => until(async () => (await readExit(folder)) !== null, 'end')

describe.runIf(process.platform === 'win32')('a stop on Windows', () => {
  it('ends what a command started and let go of, and nothing else', async () => {
    const other = bystander()
    const folder = folderFor('lets-go')
    const marked = join(folder, '..', 'child')
    await startKept(folder, specOf(folder, letsGo(marked, STAY)), ENV)
    const child = await numberIn(marked)
    expect(alive(child)).toBe(true)
    await stopKept(folder)
    await ended(folder)
    expect(await readExit(folder)).toMatchObject({ stopped: true, timedOut: false })
    await until(() => !alive(child), 'end of what it started')
    expect(alive(other)).toBe(true)
  })

  it('reaches what is left of a command that ended by itself', async () => {
    const folder = folderFor('left')
    const marked = join(folder, '..', 'child')
    await startKept(folder, specOf(folder, letsGo(marked, 'process.exit(3)')), ENV)
    const child = await numberIn(marked)
    await ended(folder)
    // It ended as it ended, and what it left runs on, as on a Mac.
    expect(await readExit(folder)).toMatchObject({ code: 3, signal: null, stopped: false })
    expect(alive(child)).toBe(true)
    await stopKept(folder)
    await until(() => !alive(child), 'end of what it left')
  })

  it('ends a command that ignores being asked', async () => {
    const folder = folderFor('ignores')
    const marked = join(folder, '..', 'pid')
    const deaf = `
      for (const one of ['SIGTERM', 'SIGINT', 'SIGBREAK', 'SIGHUP']) process.on(one, () => {})
      require('node:fs').writeFileSync(${JSON.stringify(marked)}, process.pid + '\\n')
      ${STAY}`
    await startKept(folder, specOf(folder, deaf), ENV)
    const command = await numberIn(marked)
    await stopKept(folder)
    await ended(folder)
    expect(alive(command)).toBe(false)
  })

  it('reaches a command whose host went while it ran', async () => {
    const folder = folderFor('restart')
    const marked = join(folder, '..', 'child')
    const spec = JSON.stringify(specOf(folder, letsGo(marked, STAY)))
    const host = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { startKept } = await import(${JSON.stringify(CALLS)})
         await startKept(${JSON.stringify(folder)}, ${spec}, process.env)
         ${STAY}`,
      ],
      { stdio: 'ignore' },
    )
    mine.push(host)
    const gone = new Promise<void>((done) => host.once('exit', () => done()))
    const child = await numberIn(marked)
    host.kill('SIGKILL')
    await gone
    // The next host finds it by its folder alone.
    const keeper = await readPid(folder)
    expect(keeper).not.toBeNull()
    expect(await keeperAlive(folder, keeper as number)).toBe(true)
    expect(alive(child)).toBe(true)
    await stopKept(folder)
    await ended(folder)
    await until(() => !alive(child), 'end of what it started')
    await until(async () => !(await keeperAlive(folder, keeper as number)), 'end of its keeper')
  })

  it('is not lost when it is asked before the command has begun', async () => {
    const folder = folderFor('early')
    const marked = join(folder, '..', 'pid')
    await stopKept(folder)
    const begins = `require('node:fs').writeFileSync(${JSON.stringify(marked)}, '1\\n')`
    await startKept(folder, specOf(folder, begins), ENV)
    await ended(folder)
    expect(await readExit(folder)).toMatchObject({ code: null, stopped: true })
    expect(existsSync(marked)).toBe(false)
  })

  it('leaves alone a process that was handed the number of a keeper long gone', async () => {
    const other = bystander()
    const folder = folderFor('reused')
    writeFileSync(join(folder, 'pid'), String(other))
    expect(await keeperAlive(folder, other)).toBe(false)
    await stopKept(folder)
    expect(alive(other)).toBe(true)
  })

  it('comes by itself at the deadline, and says so', async () => {
    const folder = folderFor('deadline')
    await startKept(folder, specOf(folder, STAY, Date.now() + 500), ENV)
    await ended(folder)
    expect(await readExit(folder)).toMatchObject({ timedOut: true, stopped: false })
  })

  it('ends what a program Tade waits for started, when it takes too long', async () => {
    const marked = join(tmp('tade-windows-run-'), 'child')
    const ran = await runProgram(process.execPath, ['-e', letsGo(marked, STAY)], {
      timeoutMs: 5_000,
    })
    expect(ran.timedOut).toBe(true)
    const child = await numberIn(marked)
    await until(() => !alive(child), 'end of what it started')
  })

  it('hands on what such a program read, printed and ended with', async () => {
    const script = 'process.stdin.pipe(process.stdout); process.exitCode = 7'
    const ran = await runProgram(process.execPath, ['-e', script], { input: 'a "b" \\ c' })
    expect(ran).toMatchObject({ code: 7, stdout: 'a "b" \\ c', timedOut: false })
  })
})

// Git Bash looks at what it may do with its output before it uses it, which Node does not: so the
// shell agents have, held by a host with no console, as `tade serve` starts one.
describe.runIf(process.platform === 'win32')('what a command prints in Git Bash on Windows', () => {
  it.each([
    ['to stdout', 'echo plain', 'plain\n'],
    ['to stdout, with $(...)', 'echo "it is: $(head -n 1 said.txt)"', 'it is: a line\n'],
    ['to stderr', 'echo plain >&2', 'plain\n'],
    ['to stderr, with $(...)', 'echo "it is: $(head -n 1 said.txt)" >&2', 'it is: a line\n'],
    ['to both, in order', 'echo one; echo two >&2; /usr/bin/echo three', 'one\ntwo\nthree\n'],
  ])('reaches its file %s', async (_where, line, printed) => {
    const folder = folderFor('prints')
    const cwd = join(folder, '..')
    writeFileSync(join(cwd, 'said.txt'), 'a line\n')
    const run = shellRun(line, commandShell())
    const spec = JSON.stringify({ shell: run.shell, args: run.args, cwd, deadline: null })
    const host = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { startKept } = await import(${JSON.stringify(CALLS)})
         await startKept(${JSON.stringify(folder)}, ${spec}, process.env)`,
      ],
      { stdio: 'ignore', detached: true, env: { ...ENV, ...run.env } },
    )
    mine.push(host)
    expect(await new Promise((done) => host.once('exit', done))).toBe(0)
    await ended(folder)
    // Together, so a failure says what was printed and how it ended.
    const out = readFileSync(join(folder, 'out'), 'utf8')
    expect({ out, code: (await readExit(folder))?.code }).toEqual({ out: printed, code: 0 })
  })
})
