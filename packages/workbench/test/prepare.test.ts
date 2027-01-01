import { spawn } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { type Config, ConfigSchema, cutShortTold, endingTold, setupLine, taskDir } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  checkedOutBytes,
  prepareWorktree,
  REFRESH_FROM_BYTES,
  setupBefore,
  setupEndedOf,
  setupEndedPath,
  setupLogPath,
  setupTold,
} from '../src/prepare.ts'
import { createTask } from '../src/tasks.ts'

// What a new worktree is given, against real repositories: the ignored files a
// project lists, brought across from its checkout, and its setup command kept
// with the task and run in the agent's lane before the agent.

/** A repository that ignores its secrets, lists them, and installs with npm. */
function project() {
  const repo = mkrepo()
  repo.commit('a project', {
    '.gitignore': '.env\n.env.local\ncerts/\n',
    '.worktreeinclude': '.env\n.env.local\ncerts/*.pem\nnotes.txt\n',
    'package.json': '{"name": "app"}',
    'package-lock.json': '{}',
  })
  repo.write({
    '.env': 'SECRET=1\n',
    'certs/local.pem': 'PEM\n',
    // Untracked but not ignored: somebody's work in progress, not the project's to hand out.
    'notes.txt': 'mine\n',
  })
  return repo
}

const task = (repo: ReturnType<typeof project>, slug: string, extra = {}) =>
  createTask({
    home: repo.home,
    project: 'app',
    root: repo.root,
    slug,
    intent: 'make it work',
    worktreeRoot: tmp('tade-worktrees-'),
    ...extra,
  })

describe('preparing a new worktree', () => {
  it('brings the ignored files the project lists, and only those', async () => {
    const repo = project()
    const made = await task(repo, 'refunds')
    expect(made.prepared?.files).toEqual(['.env', 'certs/local.pem'])
    expect(readFileSync(join(made.worktree, '.env'), 'utf8')).toBe('SECRET=1\n')
    expect(readFileSync(join(made.worktree, 'certs/local.pem'), 'utf8')).toBe('PEM\n')
    expect(existsSync(join(made.worktree, 'notes.txt'))).toBe(false)
    // A copy: changing it in the worktree leaves the checkout's alone.
    writeFileSync(join(made.worktree, '.env'), 'SECRET=2\n')
    expect(readFileSync(join(repo.root, '.env'), 'utf8')).toBe('SECRET=1\n')
    // Still ignored where it landed, so nothing brought can be committed by accident.
    expect(repo.git('-C', made.worktree, 'status', '--porcelain').trim()).toBe('')
  })

  it('keeps the setup it read in the task file, so the task keeps what it was made with', async () => {
    const repo = project()
    const made = await task(repo, 'setup')
    expect(made.prepared?.setup).toEqual({
      command: 'npm ci',
      from: 'package-lock.json',
      deadline_s: 600,
    })
    const file = parse(readFileSync(join(taskDir(repo.home, made.id), 'task.yaml'), 'utf8'))
    expect(file.setup).toEqual({ command: 'npm ci', from: 'package-lock.json', deadline_s: 600 })
  })

  it('links instead of copying, and never over a file the worktree has', async () => {
    const repo = project()
    // Tracked although ignored: added by force, the way somebody does.
    repo.write({ '.env.local': 'TRACKED\n' })
    repo.git('add', '-f', '.env.local')
    repo.git('commit', '-q', '-m', 'a tracked env.local')
    const made = await task(repo, 'links', {
      prepare: { files: ['.env', '.env.local'], link: true },
    })
    expect(made.prepared?.files).toEqual(['.env'])
    expect(lstatSync(join(made.worktree, '.env')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(made.worktree, '.env'))).toBe(join(repo.root, '.env'))
    // Tracked, so the worktree already has it; never listed, never touched.
    expect(readFileSync(join(made.worktree, '.env.local'), 'utf8')).toBe('TRACKED\n')
  })

  it('says what it could not read, and still makes the worktree', async () => {
    const repo = project()
    repo.commit('a container', {
      '.devcontainer/devcontainer.json': '{"postCreateCommand": "sudo apt-get install -y jq"}',
      'yarn.lock': '',
    })
    const made = await task(repo, 'unread')
    expect(made.prepared?.setup).toBeNull()
    expect(made.prepared?.said).toEqual([
      '.devcontainer/devcontainer.json: postCreateCommand installs a program on the machine, which a container may do and this machine is not asked to',
      'lockfiles for npm and yarn and no packageManager to say which',
    ])
    expect(existsSync(made.worktree)).toBe(true)
  })

  it('never writes through a link the worktree has into somewhere else', async () => {
    const outside = tmp('tade-outside-')
    const repo = mkrepo()
    repo.commit('ignore', { '.gitignore': 'certs/\n', '.worktreeinclude': 'certs/*.pem\n' })
    // The base commit tracks `certs` as a link out of the repository; the
    // checkout is on a branch where it is a real, ignored folder of secrets.
    repo.git('branch', 'dev')
    symlinkSync(outside, join(repo.root, 'certs'))
    repo.git('add', '-f', 'certs')
    repo.git('commit', '-q', '-m', 'a link')
    repo.git('checkout', '-q', '-f', 'dev')
    rmSync(join(repo.root, 'certs'), { force: true })
    repo.write({ 'certs/local.pem': 'PEM\n' })
    const made = await task(repo, 'escape', { base: 'main' })
    expect(made.prepared?.files).toEqual([])
    expect(made.prepared?.said).toEqual([
      'certs/local.pem would land outside the worktree through a link in it, so it was not brought',
    ])
    expect(readdirSync(outside)).toEqual([])
  })

  it('refuses more files than a worktree is given, rather than bringing some of them', async () => {
    const repo = mkrepo()
    repo.commit('ignore', { '.gitignore': 'cache/\n' })
    repo.write(Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`cache/${i}.bin`, 'x'])))
    const worktree = join(tmp('tade-wt-'), 'w')
    repo.git('worktree', 'add', '-q', '--detach', worktree, 'main')
    const prepared = await prepareWorktree({
      root: repo.root,
      worktree,
      configured: { files: ['cache/'] },
    })
    expect(prepared.files).toEqual([])
    expect(prepared.said[0]).toContain('more than 200 files')
  })

  it('prepares nothing for a task in the checkout itself', async () => {
    const repo = project()
    const made = await task(repo, 'shared', { workspace: 'checkout' })
    expect(made.prepared).toBeUndefined()
  })
})

describe('the setup before a new agent', () => {
  const configOf = (root: string): Config => ConfigSchema.parse({ projects: { app: { root } } })

  it('is for a new agent only, and tells it where the output went', async () => {
    const repo = project()
    const made = await task(repo, 'first')
    const config = configOf(repo.root)
    expect(await setupBefore(repo.home, config, made.id, true)).toEqual({
      before: {
        setup: { command: 'npm ci', from: 'package-lock.json', deadline_s: 600 },
        log: setupLogPath(repo.home, made.id),
        ended: setupEndedPath(repo.home, made.id),
        root: repo.root,
      },
    })
    // Coming back to a conversation never prepares the worktree again.
    expect(await setupBefore(repo.home, config, made.id, false)).toEqual({})
    expect(await setupTold(repo.home, made.id)).toEqual({
      setup: { command: 'npm ci', log: setupLogPath(repo.home, made.id) },
    })
    expect(await setupBefore(repo.home, config, 'app/nobody', true)).toEqual({})
  })

  it('names what a linked project’s setup may have, never a value, and runs it with no more', async () => {
    const repo = project()
    const made = await task(repo, 'held')
    const linked = ConfigSchema.parse({
      accounts: { northwind: { harness: 'durable' } },
      projects: { app: { root: repo.root, links: [{ account: 'northwind' }] } },
    })
    const { before } = await setupBefore(repo.home, linked, made.id, true)
    expect(before?.given?.names).toContain('PATH')
    expect(before?.given?.names).not.toContain('OTHER_KEY')
    const dir = tmp('tade-setup-given-')
    const line = setupLine({
      setup: {
        command: 'echo "key=[$OTHER_KEY] home=[$HOME] path=[$PATH]"',
        from: 'x',
        deadline_s: 60,
      },
      log: join(dir, 'setup.log'),
      ended: join(dir, 'ended.json'),
      root: dir,
      node: process.execPath,
      given: { names: ['HOME'], path: '/usr/bin:/bin' },
      line: { command: '/bin/sh', args: ['-c', 'echo "agent=[$OTHER_KEY]"'] },
    })
    const env = { ...process.env, HOME: '/home/me', OTHER_KEY: 'sesame' }
    expect(line.args.join(' ')).not.toContain('sesame')
    const out = await new Promise<string>((done) => {
      const child = spawn(line.command, line.args, { cwd: dir, env })
      let said = ''
      child.stdout.on('data', (b: Buffer) => (said += b.toString()))
      child.on('close', () => done(said))
    })
    expect(out).toContain('key=[] home=[/home/me] path=[/usr/bin:/bin]')
    // The agent's own program is started with the lane's, and holds its commands to the list itself.
    expect(out).toContain('agent=[sesame]')
  })
})

describe('the setup line, run', () => {
  /**
   * The setup line, run as a lane runs it. `opening` is handed to the agent as
   * its last argument, as a harness's opening instruction is, and `agent`
   * sees it as `$2`, after a first argument of its own line.
   */
  const run = (
    command: string,
    deadline_s: number,
    agent: string,
    opening?: string,
    dir = tmp('tade-setup-'),
    ended = join(dir, 'setup-ended.json'),
  ) => {
    const log = join(dir, 'setup.log')
    const line = setupLine({
      setup: { command, from: 'a test', deadline_s },
      log,
      ended,
      root: dir,
      node: process.execPath,
      line: {
        command: '/bin/sh',
        args: ['-c', agent, 'agent', 'its own', ...(opening === undefined ? [] : [opening])],
      },
      opening: opening !== undefined,
    })
    return new Promise<{
      ran: { exitCode: number | null; stdout: string }
      log: string
      ended: unknown
    }>((done) => {
      const child = spawn(line.command, line.args, { cwd: dir })
      let stdout = ''
      child.stdout.on('data', (b: Buffer) => {
        stdout += b.toString()
      })
      child.on('exit', (exitCode) =>
        done({
          ran: { exitCode, stdout },
          log: readFileSync(log, 'utf8'),
          ended: existsSync(ended) ? JSON.parse(readFileSync(ended, 'utf8')) : null,
        }),
      )
    })
  }

  /** What the agent was handed, each argument between brackets. */
  const ARGS = 'printf "[%s]" "$@"'

  it('shows the command, runs it, writes what it printed, then starts the agent', async () => {
    const { ran, log } = await run(
      'echo installing from $ROOT_WORKTREE_PATH; exit 3',
      60,
      'echo agent ran; exit 7',
    )
    // The agent is the lane's process at the end: its exit is the lane's.
    expect(ran.exitCode).toBe(7)
    const out = String(ran.stdout)
    expect(out).toContain('$ echo installing from $ROOT_WORKTREE_PATH; exit 3')
    expect(out.indexOf('installing from')).toBeLessThan(out.indexOf('agent ran'))
    expect(log).toContain('installing from /')
    expect(log).toContain('failed: exit 3; the agent starts now.')
    expect(log).not.toContain('agent ran')
  })

  it('hands the agent its opening as it was where the setup finished, and writes how it ended', async () => {
    const fine = await run('echo installed', 60, ARGS, 'do the work')
    expect(fine.ran.stdout).toContain('[its own][do the work]')
    expect(fine.ended).toMatchObject({ how: 'done', command: 'echo installed', deadline_s: 60 })
  })

  it('says a setup that failed before the agent’s opening, as it says one cut short', async () => {
    const dir = tmp('tade-setup-failed-')
    const failed = await run('exit 3', 60, ARGS, 'do the work', dir)
    const told = endingTold('failed', { command: 'exit 3', deadline_s: 60 }, join(dir, 'setup.log'))
    expect(failed.ran.stdout).toContain(`[its own][${told}\n\ndo the work]`)
    expect(failed.ended).toMatchObject({ how: 'failed', said: 'failed: exit 3' })
  })

  it.each([
    ['exit 3', 'failed', 7],
    ['echo installed', null, 7],
  ] as const)(
    'starts the agent itself after `%s` where no shell can become it, as on Windows',
    async (command, how, code) => {
      const dir = tmp('tade-setup-held-')
      const log = join(dir, 'setup.log')
      const line = setupLine({
        setup: { command, from: 'a test', deadline_s: 60 },
        log,
        ended: join(dir, 'setup-ended.json'),
        root: dir,
        node: process.execPath,
        held: { file: '/bin/sh', args: ['-c'] },
        line: { command: '/bin/sh', args: ['-c', `${ARGS}; exit 7`, 'agent', 'do the work'] },
        opening: true,
      })
      const child = spawn(line.command, line.args, { cwd: dir })
      let stdout = ''
      child.stdout.on('data', (b: Buffer) => {
        stdout += b.toString()
      })
      expect(await new Promise((done) => child.on('close', done))).toBe(code)
      const told = how ? `${endingTold(how, { command, deadline_s: 60 }, log)}\n\n` : ''
      expect(stdout).toContain(`[${told}do the work]`)
      expect(readFileSync(log, 'utf8')).toContain('the agent starts now.')
    },
  )

  it('says a setup skipped with ctrl+c before the agent’s opening', async () => {
    const dir = tmp('tade-setup-skipped-')
    const log = join(dir, 'setup.log')
    const command = 'echo installing; sleep 60'
    const line = setupLine({
      setup: { command, from: 'a test', deadline_s: 120 },
      log,
      ended: join(dir, 'setup-ended.json'),
      root: dir,
      node: process.execPath,
      line: { command: '/bin/sh', args: ['-c', ARGS, 'agent', 'its own', 'do the work'] },
      opening: true,
    })
    // Its own group, so ctrl+c reaches the lane's shell and the setup as a
    // terminal sends it; paced by the setup having begun, never by a sleep.
    const child = spawn(line.command, line.args, { cwd: dir, detached: true })
    let stdout = ''
    const exited = new Promise<void>((done) => child.on('exit', () => done()))
    await new Promise<void>((begun) =>
      child.stdout.on('data', (b: Buffer) => {
        stdout += b.toString()
        if (stdout.includes('installing\n')) begun()
      }),
    )
    process.kill(-child.pid!, 'SIGINT')
    await exited
    const told = endingTold('skipped', { command, deadline_s: 120 }, log)
    expect(stdout).toContain(`[its own][${told}\n\ndo the work]`)
    expect(JSON.parse(readFileSync(join(dir, 'setup-ended.json'), 'utf8'))).toMatchObject({
      how: 'skipped',
    })
  })

  it('says a setup stopped at its deadline before the agent’s opening, with the command and where its log is', async () => {
    // A real install-shaped command that will not finish in time: the wait is
    // the setup's own deadline, and the test waits on the lane, not a clock.
    const dir = tmp('tade-setup-cut-')
    const { ran, ended } = await run(
      'echo half of it; sleep 60; echo the rest',
      1,
      ARGS,
      'do the work\nin two lines',
      dir,
    )
    const told = cutShortTold(
      { command: 'echo half of it; sleep 60; echo the rest', deadline_s: 1 },
      join(dir, 'setup.log'),
    )
    // One argument, the same one, with the sentence before it: nothing else moved.
    expect(ran.stdout).toContain(`[its own][${told}\n\ndo the work\nin two lines]`)
    // Its command line is shown with `the rest` in it; the line it would print never came.
    expect(ran.stdout).not.toMatch(/^the rest$/m)
    expect(ended).toMatchObject({ how: 'deadline', deadline_s: 1 })
    expect((ended as { ran_s: number }).ran_s).toBeGreaterThanOrEqual(1)
  })

  it('leaves the line alone where it carries no opening, though the setup was cut short', async () => {
    const { ran, ended } = await run('sleep 60', 1, ARGS)
    expect(ran.stdout).toContain('[its own]')
    expect(ran.stdout).not.toContain('Before anything else')
    expect(ended).toMatchObject({ how: 'deadline' })
  })

  it('is read back by the task it was written for, and an old ending goes when a setup begins again', async () => {
    const repo = project()
    const made = await task(repo, 'reread')
    expect(await setupEndedOf(repo.home, made.id)).toBeNull()
    const dir = taskDir(repo.home, made.id)
    await run('exit 0', 60, ARGS, 'go', dir, setupEndedPath(repo.home, made.id))
    expect((await setupEndedOf(repo.home, made.id))?.how).toBe('done')
    // While a second one runs there is no ending yet, rather than the first one's.
    writeFileSync(join(dir, 'gate'), '')
    const second = run(
      `while [ -e ${join(dir, 'gate')} ]; do sleep 0.05; done`,
      60,
      ARGS,
      'go',
      dir,
      setupEndedPath(repo.home, made.id),
    )
    for (let i = 0; i < 200 && existsSync(setupEndedPath(repo.home, made.id)); i++)
      await new Promise((r) => setTimeout(r, 25))
    expect(await setupEndedOf(repo.home, made.id)).toBeNull()
    rmSync(join(dir, 'gate'))
    await second
    expect((await setupEndedOf(repo.home, made.id))?.how).toBe('done')
  })

  it('stops the whole of a setup that runs past its deadline, and the agent starts anyway', async () => {
    const dir = tmp('tade-setup-pid-')
    const pidFile = join(dir, 'pid')
    // A child of the command, which only a group kill reaches.
    const { ran, log } = await run(`sleep 60 & echo $! > ${pidFile}; wait`, 1, 'echo agent ran')
    expect(String(ran.stdout)).toContain('agent ran')
    expect(log).toContain('stopped: it ran past 1s; the agent starts now.')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    let gone = false
    for (let i = 0; i < 50 && !gone; i++) {
      try {
        process.kill(pid, 0)
        await new Promise((r) => setTimeout(r, 100))
      } catch {
        gone = true
      }
    }
    expect(gone).toBe(true)
  })
})

describe("a new worktree's index", () => {
  /**
   * The tracked files git compares by content at every look: changed in or
   * after the second its index was written (git's racy rule), which a look
   * with optional locks off never writes back.
   */
  const racy = (worktree: string) => {
    const index = runGit(worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'index')
    const written = Math.floor(statSync(index.trim()).mtimeMs / 1000)
    return runGit(worktree, 'ls-files', '-z')
      .split('\0')
      .filter((file) => file !== '')
      .filter((file) => Math.floor(statSync(join(worktree, file)).mtimeMs / 1000) >= written)
  }

  it('is refreshed once its checkout is past the second, so a look reads the index and not the files', async () => {
    const repo = mkrepo()
    const files: Record<string, string> = {}
    // Over the size a refresh is worth waiting for, in files git hashes one by one.
    for (let n = 0; n < 40; n++) files[`src/${n}.txt`] = `${n}`.padEnd(REFRESH_FROM_BYTES / 32, 'x')
    repo.commit('big enough', files)
    const worktree = join(tmp(), 'wt')
    repo.git('worktree', 'add', '-q', '--detach', worktree, 'HEAD')
    const waited: number[] = []
    // A clock that stands still until the wait moves it: on a loaded machine
    // the second could pass between the checkout and the look at the clock,
    // and no wait was then due. The wait itself is real, so the refresh still
    // comes after the second the files were written in.
    let clock = Date.now()
    const prepared = await prepareWorktree({
      root: repo.root,
      worktree,
      now: () => clock,
      sleep: async (ms) => {
        waited.push(ms)
        clock += ms
        await new Promise((done) => setTimeout(done, ms))
      },
    })
    expect(prepared.said).toEqual([])
    expect(waited).toHaveLength(1)
    expect(waited[0]).toBeLessThanOrEqual(1_020)
    expect(racy(worktree)).toEqual([])
  })

  it('is left as it is, with no wait, where the tree is too small to cost anything', async () => {
    const repo = mkrepo()
    const worktree = join(tmp(), 'wt')
    repo.git('worktree', 'add', '-q', '--detach', worktree, 'HEAD')
    const waited: number[] = []
    await prepareWorktree({ root: repo.root, worktree, sleep: async (ms) => void waited.push(ms) })
    expect(waited).toEqual([])
  })

  it('adds up what the files of a listing hold, and passes over a submodule', () => {
    const listing = [
      `100644 blob ${'a'.repeat(40)}     120\tone.txt`,
      `160000 commit ${'b'.repeat(40)}       -\tvendor`,
      `100755 blob ${'c'.repeat(40)}       3\tbin/run`,
      '',
    ].join('\0')
    expect(checkedOutBytes(listing)).toBe(123)
  })
})
