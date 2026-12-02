import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { scratchSaid } from '../src/scratch.ts'
import { describeWork, summariseWork } from '../src/summary.ts'

const line = (type: TadeEvent['type'], detail: Record<string, unknown>): TadeEvent => ({
  seq: 1,
  ts: '2026-12-02T12:00:00.000Z',
  type,
  urgency: 'notable',
  task: 'shop/refunds',
  lane: null,
  run: null,
  detail,
})

const FOLDER = '/tmp/claude-501/shop/1'
const SAVED = '/home/.tade/projects/shop/saved/refunds'

describe('what became of a removed task’s temporary folder', () => {
  it('says where what was unfinished is kept', () => {
    expect(scratchSaid(line('scratch_saved', { saved: SAVED, checkouts: 1, bytes: 9 }))).toBe(
      `shop/refunds was removed, and its agent’s temporary folder had unfinished work in a checkout: it is saved as patches in ${SAVED}.`,
    )
    expect(scratchSaid(line('scratch_saved', { saved: SAVED, checkouts: 3 }))).toContain(
      'in 3 checkouts',
    )
  })

  it('says that it was kept, how big it is and why', () => {
    expect(
      scratchSaid(
        line('scratch_kept', { folder: FOLDER, why: 'a process runs', bytes: 2_097_152 }),
      ),
    ).toBe(
      `shop/refunds was removed, and its agent’s temporary folder ${FOLDER} (2.0 MiB) was kept: a process runs.`,
    )
    // A size nobody could read is left out rather than drawn as nothing.
    const partly = scratchSaid(
      line('scratch_kept', {
        folder: FOLDER,
        why: 'it took too long',
        saved: SAVED,
        deleted: true,
      }),
    )
    expect(partly).toBe(
      `shop/refunds was removed, and its agent’s temporary folder ${FOLDER} was only partly deleted: it took too long. What was unfinished in it is saved in ${SAVED}.`,
    )
  })

  it('says nothing about one that simply went, and is part of what the task did', () => {
    expect(scratchSaid(line('scratch_deleted', { folder: FOLDER, bytes: 1 }))).toBeNull()
    const now = Date.parse('2026-12-02T12:01:00.000Z')
    const kept = line('scratch_kept', { folder: FOLDER, why: 'a process runs' })
    const work = summariseWork([kept], 'shop/refunds', now)
    expect(work.scratch).toBe(scratchSaid(kept))
    expect(describeWork(work, now)).toContain('was kept: a process runs.')
  })
})
