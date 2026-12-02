import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type LaneId, taskDir } from '@tade/core'
import type { ResizeOptions } from '@tade/drivers-core'
import { ECHO_CHILD, isRunning, until } from '@tade/drivers-core/conformance'
import { PtyDriver } from '@tade/drivers-pty'
import { TmuxDriver } from '@tade/drivers-tmux'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { LaneRegistry } from '../src/registry.ts'

// Closing Tade and opening it again, which is the ordinary thing that happens
// to it. Whether the agents are still there afterwards is the difference
// between a control room and a terminal multiplexer with opinions.

describe('the lane registry, across a restart', () => {
  let home: string
  let path: string
  let log: EventLog
  const open: LaneRegistry[] = []

  /** A Tade session: the registry a window would hold while it is open. */
  async function session(driver: PtyDriver | TmuxDriver): Promise<LaneRegistry> {
    const registry = await LaneRegistry.open({ driver, log, home, path })
    open.push(registry)
    return registry
  }

  /**
   * The task file a real task has in Tade's home. The registry keeps a
   * dead lane's spec so the work can be put back, and reads this to find out
   * whether there is still work to put it back into — so a fixture without
   * one is a fixture of a task that has been removed, which is not what any
   * of these tests are about.
   */
  function taskFile(task: string): void {
    const dir = taskDir(home, task)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'task.yaml'), `id: ${task}\n`)
  }

  const lane = (registry: LaneRegistry, id: string) => {
    const task = id.split('/').slice(0, 2).join('/')
    taskFile(task)
    return registry.spawn({
      id: id as LaneId,
      task,
      kind: 'agent',
      cwd: home,
      command: process.execPath,
      args: [ECHO_CHILD],
      cols: 80,
      rows: 24,
    })
  }

  beforeEach(async () => {
    home = tmp('tade-registry-')
    path = join(home, 'lanes.json')
    log = await EventLog.open({ path: join(home, 'events.jsonl') })
  })

  afterEach(async () => {
    // Whatever a test left behind, stop it: these are real processes.
    for (const registry of open.splice(0)) await registry.shutdown().catch(() => {})
    await log.close().catch(() => {})
  })

  describe('with a driver whose lanes outlive it', () => {
    // Its own tmux server and session, so a run never touches yours.
    const socket = `tade-test-${process.pid}`
    let space: string
    const tmux = () => new TmuxDriver({ socket, session: space })

    beforeEach(() => {
      space = `reg-${Math.random().toString(36).slice(2, 10)}`
    })
    // A registry that was detached and never opened again lets go of its
    // session without ending it, so one a failed test left kept the server
    // running. The whole server goes when these are done.
    afterAll(() => {
      spawnSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore', timeout: 10_000 })
    })

    it('walks back into a lane that kept running, and can drive it', async () => {
      const first = await session(tmux())
      const before = await lane(first, 'app/refunds/agent')
      await until(async () => (await first.capture('app/refunds/agent' as LaneId, 50)).length > 0)
      // The window closes. Nothing is stopped.
      await first.detach()

      const second = await session(tmux())
      const after = second.get('app/refunds/agent' as LaneId)
      expect(after).toMatchObject({ id: 'app/refunds/agent', alive: true })
      expect(after?.pid).toBe(before.pid)

      // The bug this exists to catch: the registry used to call a lane alive
      // on the strength of its pid while the fresh driver had never heard of
      // it, so the first thing you did with it threw.
      await second.write('app/refunds/agent' as LaneId, new TextEncoder().encode('hello\n'))
      await until(async () =>
        (await second.capture('app/refunds/agent' as LaneId, 50)).includes('got:hello'),
      )
    })

    it('adopts a lane it has no record of, and knows whose it is', async () => {
      const first = await session(tmux())
      await lane(first, 'app/search/agent')
      await first.detach()

      // The registry file is gone; the lane is not. This is a lost file, or a
      // lane another window opened.
      const second = await LaneRegistry.open({
        driver: tmux(),
        log,
        home,
        path: join(home, 'other-lanes.json'),
      })
      open.push(second)
      const found = second.get('app/search/agent' as LaneId)
      // The id carries the task, so nothing has to be guessed.
      expect(found).toMatchObject({ id: 'app/search/agent', task: 'app/search', alive: true })
      expect(found?.kind).toBe('agent')
      expect(second.list('app/search')).toHaveLength(1)
    })

    it('records the adoption, so the journal says where the lane came from', async () => {
      const first = await session(tmux())
      await lane(first, 'app/notes/agent')
      await first.detach()
      await session(tmux())

      const events = await log.read({ limit: 100 })
      const adopted = events.filter((e) => e.type === 'lane_adopted')
      expect(adopted.map((e) => e.lane)).toContain('app/notes/agent')
      expect(adopted.map((e) => e.task)).toContain('app/notes')
    })

    it('keeps when the tab of a lane run again in another’s place was opened, through a restart', async () => {
      const first = await session(tmux())
      taskFile('remotes/vps')
      const again = await first.spawn({
        id: 'remotes/vps/1' as LaneId,
        task: 'remotes/vps',
        kind: 'terminal',
        cwd: home,
        command: process.execPath,
        args: [ECHO_CHILD],
        openedAt: 1,
      })
      expect(again.openedAt).toBe(1)
      expect(again.startedAt).toBeGreaterThan(1)
      await first.detach()

      const second = await session(tmux())
      expect(second.get('remotes/vps/1' as LaneId)).toMatchObject({ alive: true, openedAt: 1 })
    })
  })

  describe('somebody using a lane in the window here', () => {
    const socket = `tade-used-${process.pid}`
    afterAll(() => {
      spawnSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore', timeout: 10_000 })
    })

    /** Every size the driver was told, and whether somebody using the lane was why. */
    const told = (driver: PtyDriver | TmuxDriver) => {
      const sizes: string[] = []
      driver.resize = async (
        _lane: LaneId,
        cols: number,
        rows: number,
        options: ResizeOptions = {},
      ) => {
        sizes.push(`${cols}x${rows}${options.used ? ' used' : ''}`)
      }
      return sizes
    }

    it('makes the lane the size it is drawn at here, once for a burst of keys', async () => {
      const driver = new TmuxDriver({ socket, session: 'used' })
      const registry = await session(driver)
      await lane(registry, 'app/used/agent')
      const sizes = told(driver)
      const id = 'app/used/agent' as LaneId
      await registry.resize(id, 100, 30)
      for (let key = 0; key < 20; key++) await registry.used(id)
      expect(sizes).toEqual(['100x30', '100x30 used'])
    })

    it('says nothing to a driver no other terminal can show a lane of', async () => {
      const driver = new PtyDriver({ scrollback: 200 })
      const registry = await session(driver)
      await lane(registry, 'app/alone/agent')
      const sizes = told(driver)
      await registry.used('app/alone/agent' as LaneId)
      expect(sizes).toEqual([])
    })
  })

  describe('with a driver whose lanes do not', () => {
    it('reports the lane as gone rather than pretending, and keeps its spec', async () => {
      const first = await session(new PtyDriver({ scrollback: 200 }))
      await lane(first, 'app/refunds/agent')
      await first.detach()

      const second = await session(new PtyDriver({ scrollback: 200 }))
      const after = second.get('app/refunds/agent' as LaneId)
      expect(after).toMatchObject({ id: 'app/refunds/agent', alive: false })
      // Kept so the work can be put back.
      expect(after?.spec.command).toBe(process.execPath)

      const relaunched = await second.relaunch('app/refunds/agent' as LaneId)
      expect(relaunched.alive).toBe(true)
    })

    it('marks what the window closed on as lost, and never what was stopped or ended by itself', async () => {
      const first = await session(new PtyDriver({ scrollback: 200 }))
      await lane(first, 'app/refunds/agent')
      await lane(first, 'app/search/agent')
      await lane(first, 'app/stopped/agent')
      await first.close('app/stopped/agent' as LaneId)
      await first.detach()

      const second = await session(new PtyDriver({ scrollback: 200 }))
      expect(second.get('app/refunds/agent' as LaneId)).toMatchObject({ alive: false, lost: true })
      expect(second.get('app/stopped/agent' as LaneId)?.lost).toBeUndefined()
      // Still lost to a window after that one, until something is done about it.
      await second.detach()
      const third = await session(new PtyDriver({ scrollback: 200 }))
      expect(third.get('app/search/agent' as LaneId)?.lost).toBe(true)
      // Started again, it is just running.
      const back = await third.relaunch('app/refunds/agent' as LaneId)
      expect(back.lost).toBeUndefined()
    })

    it('keeps the harness an agent was started in, through closing and putting it back', async () => {
      const first = await session(new PtyDriver({ scrollback: 200 }))
      taskFile('app/claude')
      await first.spawn({
        id: 'app/claude/agent' as LaneId,
        task: 'app/claude',
        kind: 'agent',
        cwd: home,
        command: process.execPath,
        args: [ECHO_CHILD],
        harness: 'claude-code',
      })
      await first.detach()

      const second = await session(new PtyDriver({ scrollback: 200 }))
      expect(second.get('app/claude/agent' as LaneId)?.harness).toBe('claude-code')
      const back = await second.relaunch('app/claude/agent' as LaneId)
      expect(back.harness).toBe('claude-code')
    })

    it('says why it is gone, in terms of what the driver can do', async () => {
      const first = await session(new PtyDriver({ scrollback: 200 }))
      await lane(first, 'app/refunds/agent')
      await first.detach()
      await session(new PtyDriver({ scrollback: 200 }))

      const exits = (await log.read({ limit: 100 })).filter((e) => e.type === 'lane_exited')
      expect(String(exits.at(-1)?.detail?.reason)).toContain('do not outlive Tade')
    })

    it('forgets a dead lane once its task is gone, and keeps one whose task is still there', async () => {
      // 117 of the 136 lanes on the machine this was measured on were dead
      // agents of tasks removed weeks earlier, each carrying a 3 KB relaunch
      // spec: 377 KB of file, rewritten on every lane event, of which 51 KB
      // was about a lane anybody could still do anything with. A spec is kept
      // so the work can be put back, and there was no work to put back.
      const first = await session(new PtyDriver({ scrollback: 200 }))
      await lane(first, 'app/removed/agent')
      await lane(first, 'app/kept/agent')
      await first.close('app/removed/agent' as LaneId)
      await first.close('app/kept/agent' as LaneId)
      await first.detach()

      // What `removeTask` leaves behind: the task's own folder, gone.
      rmSync(taskDir(home, 'app/removed'), { recursive: true, force: true })

      const second = await session(new PtyDriver({ scrollback: 200 }))
      expect(second.get('app/removed/agent' as LaneId)).toBeNull()
      // The other one is still a task, so its spec is still how to put it back.
      expect(second.get('app/kept/agent' as LaneId)).toMatchObject({ alive: false })
      expect(JSON.parse(readFileSync(path, 'utf8')).lanes.map((l: { id: string }) => l.id)).toEqual(
        ['app/kept/agent'],
      )
    })

    it('never forgets a lane it lost, however gone the task looks', async () => {
      // `lost` is the mark the next window opens the agent again from, so a
      // lane carrying it is the one lane that must survive every sweep. Its
      // task file is deliberately not there: the work being unfindable is not
      // evidence about an agent that was running when the window closed.
      const first = await session(new PtyDriver({ scrollback: 200 }))
      await lane(first, 'app/lost/agent')
      await first.detach()
      rmSync(taskDir(home, 'app/lost'), { recursive: true, force: true })

      const second = await session(new PtyDriver({ scrollback: 200 }))
      expect(second.get('app/lost/agent' as LaneId)).toMatchObject({ alive: false, lost: true })
      await second.detach()
      // And again, by a window after that one: `lost` is not a one-open grace.
      const third = await session(new PtyDriver({ scrollback: 200 }))
      expect(third.get('app/lost/agent' as LaneId)?.lost).toBe(true)
    })

    it('writes down a lane opened after a save that failed, rather than failing for ever', async () => {
      const registry = await session(new PtyDriver({ scrollback: 200 }))
      await lane(registry, 'app/first/agent')
      // Nothing can be made in the folder: a full disk, as far as the save knows.
      const folder = dirname(path)
      chmodSync(folder, 0o500)
      try {
        await expect(lane(registry, 'app/refused/agent')).rejects.toThrow(/EACCES/)
      } finally {
        chmodSync(folder, 0o700)
      }
      await lane(registry, 'app/after/agent')
      const saved = JSON.parse(readFileSync(path, 'utf8'))
      expect(saved.lanes.map((l: { id: string }) => l.id)).toEqual([
        'app/after/agent',
        'app/first/agent',
      ])
    })

    describe('a lane it could not write down', () => {
      /** Saves fail while this runs: nothing can be renamed over a folder with something in it. */
      const unsaved = async (act: () => Promise<unknown>): Promise<unknown> => {
        rmSync(path)
        mkdirSync(join(path, 'in-the-way'), { recursive: true })
        try {
          return await act().then(
            () => null,
            (err) => err,
          )
        } finally {
          rmSync(path, { recursive: true })
        }
      }
      const opened = async (id: string): Promise<number> => {
        const events = await log.read({ types: ['lane_opened'] })
        return events.filter((e) => e.lane === id).at(-1)?.detail.pid as number
      }

      it('is closed again, so a start that was refused has nothing running', async () => {
        const registry = await session(new PtyDriver({ scrollback: 200 }))
        const err = await unsaved(() => lane(registry, 'app/refused/agent'))
        expect(String(err)).toMatch(/lanes\.json.*closed, which could not be written down/)
        expect(registry.get('app/refused/agent' as LaneId)).toBeNull()
        const pid = await opened('app/refused/agent')
        await until(() => !isRunning(pid), { timeout: 10_000 })
        const closed = await log.read({ types: ['lane_closed'] })
        expect(closed.map((e) => e.lane)).toEqual(['app/refused/agent'])
        // And the name is free to start again once the disk has room.
        expect((await lane(registry, 'app/refused/agent')).alive).toBe(true)
      })

      it('leaves what was known under its id, so a lost lane is still there to reopen', async () => {
        const first = await session(new PtyDriver({ scrollback: 200 }))
        await lane(first, 'app/lost/agent')
        await first.shutdown()
        const registry = await session(new PtyDriver({ scrollback: 200 }))
        const lost = registry.get('app/lost/agent' as LaneId)
        expect(lost).toMatchObject({ alive: false, lost: true })
        expect(String(await unsaved(() => lane(registry, 'app/lost/agent')))).toMatch(/lanes\.json/)
        expect(registry.get('app/lost/agent' as LaneId)).toEqual(lost)
      })

      it('keeps the record of a lane run again from it, for the same reason', async () => {
        const first = await session(new PtyDriver({ scrollback: 200 }))
        await lane(first, 'app/dead/agent')
        await first.shutdown()
        const registry = await session(new PtyDriver({ scrollback: 200 }))
        const err = await unsaved(() => registry.relaunch('app/dead/agent' as LaneId))
        expect(String(err)).toMatch(/lanes\.json/)
        expect(registry.get('app/dead/agent' as LaneId)?.alive).toBe(false)
      })

      it('says when it would not close, and goes on saying it is alive', async () => {
        class WontClose extends PtyDriver {
          refuse = true
          override async close(id: LaneId): Promise<void> {
            if (this.refuse) throw new Error('it would not close')
            await super.close(id)
          }
        }
        const driver = new WontClose({ scrollback: 200 })
        const registry = await session(driver)
        const err = await unsaved(() => lane(registry, 'app/stuck/agent'))
        expect(String(err)).toMatch(/lanes\.json.*still running: it would not close/)
        expect(registry.get('app/stuck/agent' as LaneId)?.alive).toBe(true)
        driver.refuse = false
      })
    })

    it('leaves the registry file readable by anything of yours that wants to look', async () => {
      const registry = await session(new PtyDriver({ scrollback: 200 }))
      await lane(registry, 'app/refunds/agent')
      const saved = JSON.parse(readFileSync(path, 'utf8'))
      expect(saved.driver).toBe('pty')
      expect(saved.lanes.map((l: { id: string }) => l.id)).toEqual(['app/refunds/agent'])
    })
  })

  describe('what it writes down', () => {
    it('says an opening instruction once, and never again when the lane is put back', async () => {
      const registry = await session(new PtyDriver({ scrollback: 200 }))
      // A stand-in for an agent: it prints what it was told and stays up.
      const script =
        'console.log("told:" + process.argv.slice(1).join(" ")); setInterval(() => {}, 1000)'
      await registry.spawn({
        id: 'app/refunds/agent' as LaneId,
        task: 'app/refunds',
        kind: 'agent',
        cwd: home,
        command: process.execPath,
        args: ['-e', script],
        opening: ['fix the double charge'],
        cols: 120,
        rows: 24,
      })
      await until(async () =>
        (await registry.capture('app/refunds/agent' as LaneId, 50)).includes(
          'told:fix the double charge',
        ),
      )

      // The spec is how to come back, so what was said once is not in it.
      expect(registry.get('app/refunds/agent' as LaneId)?.spec.args).toEqual(['-e', script])
      expect(readFileSync(path, 'utf8')).not.toContain('fix the double charge')

      // The window closed on it, and it is opened again where it left off.
      await registry.close('app/refunds/agent' as LaneId)
      await registry.relaunch('app/refunds/agent' as LaneId)
      await until(async () =>
        (await registry.capture('app/refunds/agent' as LaneId, 50)).includes('told:'),
      )
      expect(await registry.capture('app/refunds/agent' as LaneId, 50)).not.toContain(
        'fix the double charge',
      )
    })

    it('keeps the environment Tade set, never what the lane inherited, and only for you to read', async () => {
      process.env.TADE_TEST_SECRET = 'sk-not-for-disk'
      try {
        const registry = await session(new PtyDriver({ scrollback: 200 }))
        await registry.spawn({
          id: 'app/refunds/agent' as LaneId,
          task: 'app/refunds',
          kind: 'agent',
          cwd: home,
          command: process.execPath,
          args: [ECHO_CHILD],
          env: { ...process.env, TADE_TASK_ID: 'app/refunds' } as Record<string, string>,
        })
        const text = readFileSync(path, 'utf8')
        expect(text).not.toContain('sk-not-for-disk')
        expect(JSON.parse(text).lanes[0].spec.env).toEqual({ TADE_TASK_ID: 'app/refunds' })
        expect(statSync(path).mode & 0o777).toBe(0o600)
      } finally {
        delete process.env.TADE_TEST_SECRET
      }
    })
  })

  describe('when the ground moves under a lane', () => {
    it('survives its working directory being deleted', async () => {
      const registry = await session(new PtyDriver({ scrollback: 200 }))
      const worktree = tmp('tade-vanishing-')
      await registry.spawn({
        id: 'app/vanishes/agent' as LaneId,
        task: 'app/vanishes',
        kind: 'agent',
        cwd: worktree,
        command: process.execPath,
        args: [ECHO_CHILD],
      })
      await until(
        async () => (await registry.capture('app/vanishes/agent' as LaneId, 20)).length > 0,
      )

      // Somebody ran `git worktree remove` while an agent was working in it.
      rmSync(worktree, { recursive: true, force: true })

      // Tade is not what breaks: the lane is the driver's, the process has
      // its own idea of where it is, and status is derived from git, which
      // will simply stop finding the task.
      expect(registry.get('app/vanishes/agent' as LaneId)?.alive).toBe(true)
      await expect(registry.capture('app/vanishes/agent' as LaneId, 20)).resolves.toBeTypeOf(
        'string',
      )
      await expect(
        registry.write('app/vanishes/agent' as LaneId, new TextEncoder().encode('hello\n')),
      ).resolves.toBeUndefined()
    })

    it('reports a lane whose command does not exist instead of inventing one', async () => {
      const registry = await session(new PtyDriver({ scrollback: 200 }))
      await expect(
        registry.spawn({
          id: 'app/ghost/agent' as LaneId,
          task: 'app/ghost',
          kind: 'agent',
          cwd: home,
          command: 'definitely-not-a-real-command',
        }),
      ).rejects.toThrow()
      // A phantom lane is worse than a failed spawn: it would be reported as
      // an agent working on something forever.
      expect(registry.get('app/ghost/agent' as LaneId)).toBeNull()
    })
  })
})
