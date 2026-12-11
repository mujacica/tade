import { describe, expect, it } from 'vitest'
import {
  fitStanding,
  ProjectStanding,
  SCHEDULE_TOLD_MOST,
  type ScheduleNow,
} from '../src/standing.ts'

// Where a project stands past its tasks, as `look` answers it: a schedule says
// what it runs where the server is new enough to (`prompt`), absent from an
// older one, and a standing too big for a frame cuts the words before a row.

const schedule = (id: string, over: Partial<ScheduleNow> = {}): ScheduleNow => ({
  id,
  name: id,
  kind: 'agent',
  when: 'every day at 03:00',
  paused: false,
  next: null,
  clock: 'c1',
  timer: 't1',
  ...over,
})

const standing = (schedules: ScheduleNow[]): ProjectStanding => ({
  project: 'tade',
  queued: [],
  queuedMore: 0,
  schedules,
  schedulesMore: 0,
  checks: null,
  checksSaid: null,
})

describe('a schedule in a look', () => {
  it('says what it runs, or nothing where an older server did not', () => {
    expect(
      ProjectStanding.parse(standing([schedule('a', { prompt: 'Read the logs.' })])),
    ).toBeTruthy()
    expect(ProjectStanding.parse(standing([schedule('b')])).schedules[0]?.prompt).toBeUndefined()
    expect(() =>
      ProjectStanding.parse(
        standing([schedule('c', { prompt: 'x'.repeat(SCHEDULE_TOLD_MOST + 1) })]),
      ),
    ).toThrow()
  })

  it('is cut to fit by its words before any schedule is left out', () => {
    const many = Array.from({ length: 20 }, (_, n) =>
      schedule(`s${n}`, { prompt: 'y'.repeat(SCHEDULE_TOLD_MOST) }),
    )
    const whole = new TextEncoder().encode(JSON.stringify(standing(many))).length
    const fitted = fitStanding(standing(many), whole - 1000)
    expect(fitted.schedules).toHaveLength(20)
    expect(fitted.schedulesMore).toBe(0)
    expect(
      fitted.schedules.every((one) => (one.prompt?.length ?? 0) <= SCHEDULE_TOLD_MOST / 5),
    ).toBe(true)
  })
})
