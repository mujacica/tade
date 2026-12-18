import { realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TaskId } from '@tade/core'
import { WORK_CAN } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  piSessionDirFor as sessionDirFor,
  piSessionIdFor as sessionIdFor,
} from '../../../test/fixtures/old-harnesses.ts'
import { transcript, worked } from '../../../test/fixtures/worked.ts'
import { adapterOf, workCan, workOptions } from '../src/agent-work.ts'
import { HARNESS_ADAPTERS } from '../src/harnesses.ts'
import { Workbench } from '../src/workbench.ts'

// Where an agent's own words and work are read from, as data a thread can be
// handed: the same record its own window would read.

let client: Workbench | null = null
afterEach(async () => {
  await client?.close().catch(() => {})
  client = null
})

describe('where an agent’s work is read from', () => {
  it('is plain data that makes the adapter again, and nothing for a task no agent ran', async () => {
    const repo = mkrepo()
    const home = tmp('tade-agent-work-home-')
    const sessionsRoot = tmp('tade-agent-work-sessions-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home, version: '9.9.9', sessionsRoot })
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: 'fix it' })
    expect(await client.agentWork(task.id)).toBeNull()

    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    const source = await client.agentWork(task.id)
    expect(source).toMatchObject({
      harness: 'pi',
      task: task.id,
      cwd: task.worktree,
      options: { runDir: join(home, 'runs'), sessionsRoot },
      everyMs: 500,
    })
    // It crosses to a thread, and the adapter made from it there reads the same record.
    expect(structuredClone(source)).toEqual(source)
    if (source === null) throw new Error('there is one')
    const file = join(
      sessionDirFor(realpathSync(task.worktree), sessionsRoot),
      `2026-11-30T08-00-00-000Z_${sessionIdFor(task.id as TaskId)}.jsonl`,
    )
    worked(file, transcript('pi/1.7/work.jsonl'), 0)
    const page = await adapterOf(source).work(task.id as TaskId, source.cwd, { limit: 100 })
    expect(page.events[0]).toMatchObject({ kind: 'sent', text: 'make refunds work' })
    // What it can give is said, and what it cannot is said with why.
    expect(source.can.messages).toBeNull()
    expect(source.can.helpers).toMatch(/^pi /)
  }, 60_000)

  it('carries the account an agent runs as, and nothing that cannot cross to a thread', () => {
    const opts = { runDir: 'r', socketDir: 's', approvals: 'bypass' as const, type: async () => {} }
    const account = { name: 'work', dir: '/a', kind: 'subscription' as const }
    expect(workOptions(opts, null)).toEqual({ runDir: 'r', socketDir: 's', approvals: 'bypass' })
    expect(workOptions({ ...opts, home: '/h', sessionsRoot: '/x' }, account)).toEqual({
      runDir: 'r',
      socketDir: 's',
      approvals: 'bypass',
      home: '/h',
      sessionsRoot: '/x',
      account,
    })
  })

  it('says why not, in words, for everything a harness cannot give', async () => {
    for (const id of Object.keys(HARNESS_ADAPTERS)) {
      const adapter = adapterOf({
        harness: id,
        options: {
          runDir: tmp('tade-agent-work-runs-'),
          socketDir: tmp('tade-agent-work-sockets-'),
          approvals: 'bypass',
        },
      })
      expect(adapter.id).toBe(id)
      const can = workCan(adapter)
      for (const one of WORK_CAN) {
        if (adapter.capabilities.work[one]) expect(can[one]).toBeNull()
        else expect(can[one], `${id} ${one}`).toMatch(new RegExp(`^${id} \\w+`))
      }
    }
    expect(() =>
      adapterOf({ harness: 'nobody', options: { runDir: '', socketDir: '', approvals: 'bypass' } }),
    ).toThrow('no harness called nobody')
  })
})
