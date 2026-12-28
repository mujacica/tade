import { ProjectStanding } from '@tade/protocol/standing'
import { describe, expect, it } from 'vitest'
import type { ScheduleView } from '../../src/model.ts'
import { standingOf } from '../../src/wire/standing-said.ts'
import type { StandingDoors } from '../../src/wire/web.ts'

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

function doors(views: ScheduleView[]): StandingDoors {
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
  }
}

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
