import type { Conflict, Task } from '@tade/core'
import { GlanceTask } from '@tade/protocol/glance'
import type { Snapshot } from '@tade/web/protocol'
import { describe, expect, it } from 'vitest'
import { clashOf } from '../../../web/src/assets/next/clash.js'
import { nothingKnown, taskIn } from '../../src/away.ts'
import { conflictsOf } from '../../src/wire/away-glance.ts'

// The window's ⇄ (`view/rows.ts`'s `CLASH`) on away's Agents and SMART QUEUE rows, and on
// tade/1's glance: the forecast's collisions carried from the world to the page and to a device,
// each side naming the other and the files, as the window's plan box says them.

const task = (id: string): Task =>
  ({
    id,
    project: 'shop',
    state: 'working',
    reason: 'agent running',
    stalled: false,
    workspace: 'checkout',
    branch: null,
    git: null,
    agents: [],
    lanes: [],
    created: '2026-12-30T09:00:00.000Z',
    intent_spoken: '',
  }) as unknown as Task

const forecast: Conflict[] = [
  { kind: 'hunks', tasks: ['shop/charge', 'shop/mailer'], files: ['src/charge.ts'] },
]

describe('the ⇄ where work would collide', () => {
  it('goes on both tasks of a collision, each naming the other, and on no other task', () => {
    const charge = taskIn(task('shop/charge'), nothingKnown(), 0, forecast)
    const mailer = taskIn(task('shop/mailer'), nothingKnown(), 0, forecast)
    const quiet = taskIn(task('shop/docs'), nothingKnown(), 0, forecast)
    expect(charge.conflicts).toEqual([
      { kind: 'hunks', with: 'shop/mailer', files: ['src/charge.ts'] },
    ])
    expect(mailer.conflicts?.[0]?.with).toBe('shop/charge')
    // Nothing to say is no field at all, never an empty list.
    expect(quiet).not.toHaveProperty('conflicts')
    expect(taskIn(task('shop/charge'), nothingKnown(), 0)).not.toHaveProperty('conflicts')
  })

  it('says which agent and which files in the window’s words: `⇄ mailer · src/charge.ts`', () => {
    expect(clashOf({ conflicts: [{ with: 'shop/mailer', files: ['src/charge.ts'] }] })).toBe(
      '⇄ mailer · src/charge.ts',
    )
    expect(
      clashOf({
        conflicts: [
          { with: 'shop/mailer', files: ['src/a.ts', 'src/b.ts'] },
          { with: 'main', files: ['src/a.ts'] },
        ],
      }),
    ).toBe('⇄ mailer, main · src/a.ts, src/b.ts')
    expect(clashOf({ conflicts: [] })).toBe('')
    expect(clashOf(null)).toBe('')
  })

  it('reaches a device on the glance as the schema bounds it', () => {
    const many = Array.from({ length: 40 }, (_, at) => ({
      kind: 'branches' as const,
      with: `shop/t${at}`,
      files: Array.from({ length: 40 }, (__, n) => `src/${n}.ts`),
    }))
    const said = conflictsOf(many as NonNullable<Snapshot['tasks'][number]['conflicts']>)
    expect(said.length).toBe(16)
    expect(said[0]?.files.length).toBe(24)
    const row = {
      task: 'shop/charge',
      project: 'shop',
      title: null,
      mark: 'working',
      reason: 'agent running',
      wantsYou: false,
      question: false,
      stalled: false,
      parked: false,
      checks: 'unknown',
      approval: null,
      movedAt: null,
      rev: 'r1',
      conflicts: said,
    }
    expect(GlanceTask.safeParse(row).success).toBe(true)
  })
})
