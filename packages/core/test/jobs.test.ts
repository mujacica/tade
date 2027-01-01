import { describe, expect, it } from 'vitest'
import {
  type Job,
  jobLine,
  jobOutcome,
  jobRunSaid,
  jobsFrom,
  jobsShown,
  jobsWithTade,
  lastLineOf,
} from '../src/jobs.ts'

// What a list of background jobs shows — the window's modal, the page's sheet,
// a phone's: what runs, then what ended in the last hour with how, each with
// its limit and the last line it printed.

const NOW = Date.parse('2026-12-30T12:00:00Z')
const job = (id: string, over: Partial<Job> = {}): Job => ({
  id,
  kind: 'command',
  what: id,
  command: 'pnpm test',
  agent: null,
  task: null,
  asked: null,
  cwd: '/work',
  at: NOW - 6 * 60_000,
  limit: 1_800,
  ended: null,
  ...over,
})

describe('a job of a task’s own', () => {
  it('is read with its task, said as its, and is not one that ends with Tade', () => {
    const started = (id: string, more: Record<string, unknown> = {}) => ({
      type: 'job_started' as const,
      ts: new Date(NOW - 60_000).toISOString(),
      detail: { job: id, kind: 'command', what: 'Rendering', command: 'x', cwd: '/w', ...more },
    })
    const jobs = jobsFrom([started('j-tade00'), started('j-film00', { task: 'app/film' })])
    expect(jobs.map((one) => one.task)).toEqual([null, 'app/film'])
    expect(jobsWithTade(jobs).map((one) => one.id)).toEqual(['j-tade00'])
    expect(jobLine(jobs[1] as Job, NOW)).toBe(
      'j-film00 · Rendering · command of app/film · running · 1m',
    )
  })
})

describe('the jobs a list shows', () => {
  it('shows what runs first, then what ended in the last hour newest first, and how each ended', () => {
    const ended = (id: string, minutes: number, end: Job['ended']) =>
      job(id, {
        at: NOW - (minutes + 3) * 60_000,
        ended: end && { ...end, at: NOW - minutes * 60_000 },
      })
    const shown = jobsShown(
      [
        ended('j-old000', 90, { at: 0, how: 'finished', code: 0, why: null }),
        ended('j-ok0000', 20, { at: 0, how: 'finished', code: 0, why: null }),
        job('j-run000'),
        ended('j-bad000', 5, { at: 0, how: 'finished', code: 2, why: null }),
        ended('j-stop00', 10, {
          at: 0,
          how: 'stopped',
          code: null,
          why: 'past its time limit of 30m',
        }),
      ],
      NOW,
      (id) => (id === 'j-run000' ? '✓ 41 passed' : ''),
    )
    expect(shown.map((one) => [one.id, one.outcome])).toEqual([
      ['j-run000', 'running'],
      ['j-bad000', 'failed'],
      ['j-stop00', 'stopped'],
      ['j-ok0000', 'ok'],
    ])
    expect(shown[0]?.last).toBe('✓ 41 passed')
    expect(shown[1]?.ended?.said).toBe('exit 2')
    expect(shown[2]?.ended).toMatchObject({
      how: 'stopped',
      said: 'stopped: past its time limit of 30m',
    })
  })

  it('says a run against its limit, and how long one ran once it ended', () => {
    expect(jobRunSaid({ at: NOW - 6 * 60_000, limit: 1_800, ended: null }, NOW)).toBe('6m of 30m')
    expect(jobRunSaid({ at: NOW - 95_000, limit: null, ended: null }, NOW)).toBe('1m')
    expect(
      jobRunSaid(
        { at: NOW - 180_000, limit: 1_800, ended: { at: NOW, how: 'finished', said: '' } },
        NOW,
      ),
    ).toBe('ran 3m')
  })

  it('takes the last line with anything on it, cut to a list’s width', () => {
    expect(lastLineOf('a\nb\n\n  \n')).toBe('b')
    expect(lastLineOf('')).toBe('')
    expect(lastLineOf('x'.repeat(400)).length).toBe(200)
    expect(jobOutcome({ ended: { at: 0, how: 'lost', code: null, why: null } })).toBe('lost')
  })
})
