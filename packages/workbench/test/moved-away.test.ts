import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { MayBeElsewhere, WARNED_FOR_MS, WARNED_MS } from '../src/moved-away.ts'
import { readTaskFile } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'

// Queued work that was sent to another machine and never answered for: before
// it starts here that machine is asked, by the id it was sent under, and where
// nobody can say, it starts only on a person's press made after they were told.

const TASK = 'app/landing'

describe('starting work whose move got no answer', () => {
  let home: string
  let worktree: string
  let client: Workbench

  beforeEach(async () => {
    const repo = mkrepo()
    home = tmp('tade-moved-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home })
    const made = await client.createTask({
      project: 'app',
      slug: 'landing',
      intent: 'make the landing page',
      by: 'you',
      start: { after: [], prompt: 'Build it.', touches: [] },
    })
    worktree = made.worktree
    await client.parkTask(TASK, true)
    await sent()
  })

  afterEach(async () => {
    vi.useRealTimers()
    await client.close().catch(() => {})
  })

  const sent = () =>
    client.log.append({
      type: 'task_handing',
      task: TASK,
      detail: { to: 'vps', ended: 'no answer came', unsure: 'id-1' },
    })
  const parked = async () => (await readTaskFile(home, TASK))?.parked
  const starts = async (): Promise<readonly TadeEvent[]> =>
    (await client.events({ types: ['queue_changed'], task: TASK })).filter(
      (one) => one.detail.change === 'start',
    )
  const start = (by: 'you' | 'orchestrator' | `device ${string}` = 'you', said?: string) =>
    client.changeQueued({ task: TASK, change: 'start', by, ...(said ? { said } : {}) })
  const says = (text: string) => client.log.append({ type: 'said', task: null, detail: { text } })
  /** Moves the clock on, the journal's own stamps with it. */
  const later = (ms: number) => {
    vi.setSystemTime(Date.now() + ms)
  }
  const frozen = () => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })

  it('is told first that the other machine may have it, and picked up by nobody', async () => {
    for (const press of [() => client.parkTask(TASK, false), () => start()]) {
      const refused = press()
      await expect(refused).rejects.toBeInstanceOf(MayBeElsewhere)
      await expect(refused).rejects.toThrow('vps may have it')
      await expect(refused).rejects.toThrow('may run on both')
    }
    expect(await parked()).toBe(true)
    expect(await starts()).toEqual([])
  })

  it('starts on a press made after that, and not on the second half of a double press', async () => {
    frozen()
    await expect(start()).rejects.toBeInstanceOf(MayBeElsewhere)
    later(WARNED_MS - 1)
    await expect(start()).rejects.toBeInstanceOf(MayBeElsewhere)
    later(1)
    await start()
    expect(await parked()).toBe(false)
    expect(await starts()).toHaveLength(1)
  })

  it('counts no press made while that machine was still being asked', async () => {
    frozen()
    const unknown = { kind: 'unknown' as const, said: 'it cannot be asked now' }
    let answer: (() => void) | null = null
    let asked = 0
    client.movedAsk = async () => {
      asked++
      if (asked > 1) return unknown
      await new Promise<void>((done) => {
        answer = done
      })
      return unknown
    }
    const both = [start(), start()]
    for (const one of both) one.catch(() => {})
    await vi.waitFor(() => expect(answer).not.toBeNull())
    later(WARNED_MS * 2)
    const answers = answer as unknown as () => void
    answers()
    for (const one of both) await expect(one).rejects.toBeInstanceOf(MayBeElsewhere)
    expect(await parked()).toBe(true)
  })

  it('is a press of whoever was told, and an old warning is said again', async () => {
    frozen()
    await expect(start()).rejects.toBeInstanceOf(MayBeElsewhere)
    later(WARNED_MS)
    await expect(start('device 00112233445566aa')).rejects.toBeInstanceOf(MayBeElsewhere)
    later(WARNED_FOR_MS)
    await expect(start()).rejects.toBeInstanceOf(MayBeElsewhere)
    later(WARNED_MS)
    await start()
    expect(await parked()).toBe(false)
  })

  it('is never the orchestrator’s without a line of theirs said after the warning', async () => {
    frozen()
    await says('start the landing page')
    later(1)
    await expect(start('orchestrator')).rejects.toBeInstanceOf(MayBeElsewhere)
    later(WARNED_MS)
    await expect(start('orchestrator')).rejects.toThrow('their own words')
    // Said before anybody was told.
    await expect(start('orchestrator', 'start the landing page')).rejects.toThrow(
      'nothing the person has said',
    )
    await expect(client.parkTask(TASK, false, { by: 'orchestrator' })).rejects.toBeInstanceOf(
      MayBeElsewhere,
    )
    expect(await parked()).toBe(true)
    await says('start the landing page here anyway')
    await start('orchestrator', 'start the landing page here anyway')
    expect(await parked()).toBe(false)
  })

  it('is nobody else’s: no schedule, no extension and no agent', async () => {
    frozen()
    for (const by of ['schedule:nightly', 'extension:deps', 'agent:app/one']) {
      await expect(client.parkTask(TASK, false, { by })).rejects.toBeInstanceOf(MayBeElsewhere)
      later(WARNED_MS)
      await expect(client.parkTask(TASK, false, { by })).rejects.toBeInstanceOf(MayBeElsewhere)
    }
    expect(await parked()).toBe(true)
  })

  it('asks that machine every time it can be asked, and starts nothing it has', async () => {
    frozen()
    const asked: string[] = []
    client.movedAsk = async (task, last) => {
      asked.push(`${task} ${last.machine} ${last.id}`)
      return { kind: 'there', said: 'app/landing had gone to vps already' }
    }
    for (let i = 0; i < 2; i++) {
      await expect(start()).rejects.toThrow('had gone to vps already')
      later(WARNED_MS)
    }
    expect(asked).toEqual([`${TASK} vps id-1`, `${TASK} vps id-1`])
    expect(await parked()).toBe(true)
  })

  it('is picked up at once where that machine says it never came', async () => {
    client.movedAsk = async () => ({ kind: 'absent', said: '' })
    await client.parkTask(TASK, false)
    expect(await parked()).toBe(false)
  })

  it('is never started by the queue itself, however it came to be picked up', async () => {
    frozen()
    // Picked up by hand, in its file: no door was asked.
    const { setParked } = await import('../src/tasks.ts')
    await setParked(home, TASK, false)
    const queue = () => client.startQueued({ task: TASK, worktree, why: 'it is ready' })
    await expect(queue()).rejects.toThrow('vps may have it')
    later(WARNED_MS)
    await expect(queue()).rejects.toThrow('vps may have it')
    expect(await client.events({ types: ['run_started', 'queue_started'] })).toEqual([])
    // A start asked for is still told first, though nothing is parked.
    await expect(start()).rejects.toBeInstanceOf(MayBeElsewhere)
    later(WARNED_MS)
    await start()
    const asked: string[] = []
    client.movedAsk = async () => {
      asked.push('asked')
      return { kind: 'there', said: 'app/landing had gone to vps already' }
    }
    // And it is asked once more at the moment it would start.
    await expect(queue()).rejects.toThrow('had gone to vps already')
    expect(asked).toEqual(['asked'])
  })

  it('asks nothing of work that never moved, or whose move was answered', async () => {
    client.movedAsk = async () => {
      throw new Error('asked')
    }
    await client.log.append({
      type: 'task_handing',
      task: TASK,
      detail: { to: 'vps', ended: 'vps did not take it' },
    })
    await start()
    expect(await parked()).toBe(false)
    // Sent again later with no answer: the press made about the last time is not one about this.
    await client.parkTask(TASK, true)
    client.movedAsk = null
    await sent()
    await expect(start()).rejects.toBeInstanceOf(MayBeElsewhere)
  })
})
