import type { TadeEvent } from '@tade/core'
import { ProjectStanding } from '@tade/protocol/standing'
import { queueRev } from '@tade/web/desk'
import { describe, expect, it } from 'vitest'
import type { ScheduleView } from '../../src/model.ts'
import { standingOf, threadOf } from '../../src/wire/standing-said.ts'
import type { StandingDoors } from '../../src/wire/web.ts'
import { schedulesRev } from '../../src/wire/web-presses.ts'

// What a look says of a project's schedules over `tade/1`: a watch says how
// loud it is, so another machine can offer Make loud or Make quiet on it; a
// schedule that is not a watch says nothing about it.

const view = (id: string, watch?: ScheduleView['watch']): ScheduleView => ({
  id,
  name: id,
  project: 'shop',
  said: '',
  kind: watch ? 'watch' : 'agent',
  does: '',
  prompt: '',
  when: 'every night',
  once: false,
  next: [],
  paused: false,
  by: 'you',
  missed: 'once',
  runs: [],
  ...(watch ? { watch } : {}),
})

const watch = (loud?: boolean): NonNullable<ScheduleView['watch']> => ({
  id: 'github.reviews',
  turnedOnBy: 'you',
  found: 'ask',
  ...(loud ? { loud } : {}),
  most: 0,
  looks: [],
  findings: [],
})

function doors(views: ScheduleView[], events: TadeEvent[] = []): StandingDoors {
  return {
    projects: () => ['shop'],
    queued: () => [],
    queueStates: () => new Map(),
    schedules: () =>
      views.map(
        (one) =>
          ({ id: one.id, name: one.name, project: 'shop', paused: false }) as ReturnType<
            StandingDoors['schedules']
          >[number],
      ),
    views: () => views,
    checks: () => Promise.reject(new Error('not read here')),
    queueEvents: () => events,
  }
}

describe('a project’s whole queue and its new automation in a look (`queuePresses`)', () => {
  const changed = (seq: number, change: 'pause' | 'resume', project?: string): TadeEvent =>
    ({
      seq,
      ts: 1_000 + seq,
      type: 'queue_changed',
      actor: 'person',
      detail: { all: true, change, by: 'you', ...(project ? { project } : {}) },
    }) as unknown as TadeEvent

  it('says the queue running, at the revision `queues` and `schedule` compare there', async () => {
    const views = [view('nightly')]
    const said = await standingOf(doors(views), 'shop')
    if (typeof said === 'string') throw new Error(said)
    expect(ProjectStanding.parse(said)).toBeTruthy()
    expect(said.queue).toEqual({ paused: false, rev: queueRev({ paused: false, changes: 0 }) })
    expect(said.schedulesRev).toBe(schedulesRev(views, 'shop'))
  })

  it('says it paused where its own or every queue was paused last, and counts each change', async () => {
    const events = [changed(1, 'pause', 'shop'), changed(2, 'resume', 'mail'), changed(3, 'pause')]
    const said = await standingOf(doors([], events), 'shop')
    if (typeof said === 'string') throw new Error(said)
    expect(said.queue).toEqual({ paused: true, rev: queueRev({ paused: true, changes: 2 }) })
  })
})

describe('a schedule in a look this Tade answers', () => {
  it('says how loud a watch is, and nothing of it for a schedule that is not one', async () => {
    const said = await standingOf(
      doors([view('nightly'), view('quiet', watch()), view('loud', watch(true))]),
      'shop',
    )
    if (typeof said === 'string') throw new Error(said)
    expect(ProjectStanding.parse(said)).toBeTruthy()
    expect(said.schedules.map((one) => [one.id, one.loud])).toEqual([
      ['nightly', undefined],
      ['quiet', false],
      ['loud', true],
    ])
  })
})

describe('where a schedule last posted, which its Open goes to (`sides`)', () => {
  const finding = (key: string) => ({
    at: 1,
    key,
    title: key,
    task: null,
    told: 'orchestrator',
    problem: null,
  })
  const ran = (task: string | null, due = Date.parse('2026-12-29T03:00:00Z')) => ({
    due,
    ran: true,
    missed: 0,
    task,
  })

  it('is a watch’s newest finding’s thread, or where its schedule says it posts', () => {
    const found = { ...watch(), findings: [finding('SHOP-1A'), finding('SHOP-0Z')] }
    expect(threadOf({ id: 'errors', project: 'shop' }, { runs: [], watch: found })).toEqual({
      thread: 'finding:errors:SHOP-1A',
    })
    const into = { id: 'errors', project: 'shop', posts: { thread: 'topic:triage' } }
    expect(threadOf(into, { runs: [], watch: found })).toEqual({ thread: 'topic:triage' })
  })

  it('is a run’s own thread where it posts one each run, else its agent’s, and nothing before it ran', () => {
    const each = {
      id: 'notes',
      project: 'shop',
      posts: { place: 'channel:general', thread: 'new' },
    }
    expect(threadOf(each, { runs: [ran(null)] }).thread).toBe('run:notes:2026-12-29T03:00:00Z')
    expect(threadOf({ id: 'fix', project: 'shop' }, { runs: [ran('shop/fix-1')] })).toEqual({
      thread: 'task:shop/fix-1',
    })
    const skipped = { ...ran('shop/fix-1'), ran: false }
    expect(threadOf({ id: 'fix', project: 'shop' }, { runs: [skipped] })).toEqual({})
    expect(threadOf({ id: 'fix', project: 'shop' }, undefined)).toEqual({})
  })
})
