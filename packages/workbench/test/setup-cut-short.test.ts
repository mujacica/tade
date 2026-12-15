import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setupLine, taskDir } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { setupEndedPath, setupLogPath } from '../src/prepare.ts'
import { Workbench } from '../src/workbench.ts'

// A worktree's setup stopped at its deadline is written down.
//
// On 15 Dec 2026 a zahlenzauber agent's `npm ci` ran into its ten minutes, was
// stopped, and the agent started on a `node_modules` with 3,190 of one
// package's 5,060 files: nothing anywhere said so. The lane is the only thing
// there when a setup ends, and only the window may append to the journal, so
// the lane writes how it ended beside its log and the window reads it into a
// `setup_cut_short` line — once, however often it looks.

/** The setup line run as a lane runs it, to its end: a command that will not finish in a second. */
function cutShort(home: string, task: string): Promise<void> {
  const dir = taskDir(home, task)
  mkdirSync(dir, { recursive: true })
  const line = setupLine({
    setup: { command: 'echo half of it; sleep 60', from: 'a test', deadline_s: 1 },
    log: setupLogPath(home, task),
    ended: setupEndedPath(home, task),
    root: dir,
    node: process.execPath,
    line: { command: '/bin/sh', args: ['-c', 'exit 0', 'agent', 'do the work'] },
    opening: true,
  })
  return new Promise((done, fail) => {
    const child = spawn(line.command, line.args, { cwd: dir, stdio: 'ignore' })
    child.on('error', fail)
    child.on('exit', () => done())
  })
}

describe('a setup stopped at its deadline', () => {
  let tade: Workbench | null = null

  afterEach(async () => {
    await tade?.close().catch(() => {})
    tade = null
  })

  it('is written down once by the window, from what its lane wrote, however often it looks', async () => {
    const home = tmp('tade-cut-')
    writeFileSync(join(home, 'config.yaml'), 'projects:\n  shop:\n    root: /not/here\n', 'utf8')
    // The agent it was for, as the registry keeps it once it has gone: an
    // agent that finished while the window was closed still began on half a tree.
    writeFileSync(
      join(home, 'lanes.json'),
      JSON.stringify({
        version: 1,
        driver: 'pty',
        lanes: [
          {
            id: 'shop/refunds/agent',
            task: 'shop/refunds',
            kind: 'agent',
            spec: { id: 'shop/refunds/agent', cwd: '/not/here', command: 'pi', args: [] },
            pid: null,
            startedAt: 1_000,
            title: 'shop/refunds',
            alive: false,
            exitCode: 0,
            lastOutputAt: null,
          },
        ],
      }),
    )
    await cutShort(home, 'shop/refunds')

    tade = await Workbench.open({ home })
    // Opening looks once; the window's minute looks again, sometimes over itself.
    await Promise.all([tade.lookAtSetups(), tade.lookAtSetups()])
    await tade.lookAtSetups()

    const cut = await tade.events({ types: ['setup_cut_short'] })
    expect(cut).toHaveLength(1)
    expect(cut[0]?.task).toBe('shop/refunds')
    expect(cut[0]?.urgency).toBe('notable')
    expect(cut[0]?.detail).toMatchObject({
      command: 'echo half of it; sleep 60',
      deadline_s: 1,
      log: setupLogPath(home, 'shop/refunds'),
    })
    expect(cut[0]?.detail.ran_s).toBeGreaterThanOrEqual(1)
  })
})
