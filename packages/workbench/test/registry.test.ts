import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type LaneId, taskDir } from '@tade/core'
import type { ResizeOptions } from '@tade/drivers-core'
import { ECHO_CHILD, isRunning, until } from '@tade/drivers-core/conformance'
import { PtyDriver } from '@tade/drivers-pty'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { HELD_ON, LaneRegistry } from '../src/registry.ts'

// Closing Tade and opening it again, which is the ordinary thing that happens
// to it. Whether the agents are still there afterwards is the difference
// between a control room and a terminal multiplexer with opinions.

describe('the lane registry, across a restart', () => {
  let home: string
  let path: string
  let log: EventLog
  const open: LaneRegistry[] = []

  /** A Tade session: the registry a window would hold while it is open. */
  async function session(driver: PtyDriver): Promise<LaneRegistry> {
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

  describe('somebody using a lane in the window here', () => {
    /** Every size the driver was told, and whether somebody using the lane was why. */
    const told = (driver: PtyDriver) => {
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

    it('reads a retired harness as durable through closing and putting the lane back', async () => {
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
      expect(second.get('app/claude/agent' as LaneId)?.harness).toBe('durable')
      const back = await second.relaunch('app/claude/agent' as LaneId)
      expect(back.harness).toBe('durable')
    })

    it('says why it is gone, in terms of what the driver can do', async () => {
      const first = await session(new PtyDriver({ scrollback: 200 }))
      await lane(first, 'app/refunds/agent')
      await first.detach()
      await session(new PtyDriver({ scrollback: 200 }))

      const exits = (await log.read({ limit: 100 })).filter((e) => e.type === 'lane_exited')
      expect(String(exits.at(-1)?.detail?.reason)).toContain('do not outlive Tade')
    })

    it('says an agent works on when only its view went with the window, and its host still holds it', async () => {
      // 22 December: a reload wrote "lanes do not outlive Tade" for twenty agents while every one
      // of them was working in its agent host, a lane being only a view of one.
      const first = await session(new PtyDriver({ scrollback: 200 }))
      await lane(first, 'app/refunds/agent')
      await lane(first, 'app/search/agent')
      await first.detach()
      let asked = 0
      const second = await LaneRegistry.open({
        driver: new PtyDriver({ scrollback: 200 }),
        log,
        home,
        path,
        held: async () => {
          asked++
          return new Set(['app/refunds/agent'])
        },
      })
      open.push(second)

      const exits = (await log.read({ limit: 100 })).filter((e) => e.type === 'lane_exited')
      const reason = (lane: string) => String(exits.find((e) => e.lane === lane)?.detail?.reason)
      expect(reason('app/refunds/agent')).toBe(HELD_ON)
      // One its host does not hold is gone as the driver says, and the host is asked once.
      expect(reason('app/search/agent')).toContain('do not outlive Tade')
      expect(asked).toBe(1)
      // Still marked lost, so the window opens a view on it again (`reopenLost`).
      expect(second.get('app/refunds/agent' as LaneId)?.lost).toBe(true)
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
