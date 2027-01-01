import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  changeLooks,
  type GateLook,
  gateRow,
  lookHead,
  lookHolds,
  looking,
  lookMark,
  lookNow,
  lookShotFile,
  looksFile,
  readLooks,
} from '../src/index.ts'

// What a gate says of the work it looks at, in the words every surface shows,
// and the file it says them in.

const TASK = 'shop/plans-page'
const look = (over: Partial<GateLook> = {}): GateLook => ({
  gate: 'done-gate',
  run: 'r1',
  at: 1_000,
  since: 1_000,
  step: 'pictures',
  asked: 'Put the plans in order',
  shots: [],
  ...over,
})
const ended = (how: 'nothing' | 'found' | 'unable', grade = 'done'): GateLook['ended'] => ({
  at: 9_000,
  how,
  says: how === 'unable' ? 'no account could run it' : `1 ${grade}`,
  points: how === 'unable' ? [] : [{ point: 'in order', grade, evidence: 'seen', shot: '' }],
})
const checking = { kind: 'checking', gate: 'done-gate', at: 1_000 } as never

describe('what a look says', () => {
  it('says each step as it changes, with a count only where there is one', () => {
    const now = 1_000 + 134_000
    expect(lookNow(look({ step: 'waiting' }), now)).toBe('waiting its turn · 2m 14s')
    expect(lookNow(look(), now)).toBe('taking pictures · 2m 14s')
    expect(lookNow(look({ count: 6 }), now)).toBe('taking pictures, 6 so far · 2m 14s')
    const reading = look({ step: 'reading', count: 3, of: 12, shots: ['a.png'] })
    expect(lookNow(reading, now)).toBe('reading pictures, 3 of 12 · 2m 14s')
    expect(lookNow(look({ step: 'verdict' }), now)).toBe('writing its verdict · 2m 14s')
    expect(lookHolds(look())).toBe('This task counts as finished once it answers.')
    expect(lookHolds(look({ settled: 'finished' }))).toBe('')
  })

  it('becomes one line once it ended, and says who decides a red one', () => {
    const red = look({
      ended: { ...ended('found', 'looks wrong'), decides: 'orchestrator' } as never,
    })
    expect(lookHead(red)).toBe('Done-gate found something: 1 looks wrong · Tade decides')
    expect([lookNow(red, 99_000), lookHolds(red), lookMark(red)]).toEqual(['', '', 'found'])
    expect(lookHead({ ...red, settled: 'sent back' })).toContain('sent back to the agent')
    expect(lookHead(look({ ended: ended('nothing') }))).toBe(
      'Done-gate found nothing wrong · 1 done',
    )
    expect(lookHead(look({ ended: ended('unable') }))).toContain('could not look: no account')
  })

  it('ticks only a look whose every point is done: nothing found is no approval', () => {
    expect(lookMark(look({ ended: ended('nothing') }))).toBe('clear')
    expect(lookMark(look({ ended: ended('nothing', "can't tell") }))).toBe('none')
    expect(lookMark(look({ ended: ended('unable') }))).toBe('none')
    expect(lookMark(look())).toBe('going')
  })

  it('has a row’s words longest first, and none where no gate holds the task', () => {
    expect(gateRow(checking, look())).toEqual(['done-gate · taking pictures', 'taking pictures'])
    expect(gateRow(checking, undefined)).toEqual(['done-gate · checking', 'checking'])
    expect(gateRow(checking, look({ lost: true }))).toEqual(['done-gate · stopped', 'stopped'])
    const red = { kind: 'red', gate: 'done-gate', decides: 'person' } as never
    expect(gateRow(red, undefined)).toEqual(['done-gate · you decide', 'you decide'])
    expect(gateRow(undefined, look())).toBeNull()
    expect(gateRow({ kind: 'theirs' } as never, look())).toBeNull()
    expect(gateRow({ kind: 'reopened', gate: 'done-gate' } as never, look())).toBeNull()
  })
})

describe('the file a look is said in', () => {
  it('keeps one look’s changes in order, and a task never looked at has none', async () => {
    const home = tmp('tade-looks-')
    expect(await readLooks(home, TASK)).toEqual([])
    await Promise.all([
      changeLooks(home, TASK, () => [look()]),
      changeLooks(home, TASK, (looks) => looks.map((one) => ({ ...one, count: 2 }))),
      changeLooks(home, TASK, () => null),
    ])
    const [one] = await readLooks(home, TASK)
    expect(one).toMatchObject({ run: 'r1', count: 2 })
    expect(one && looking(one)).toBe(true)
  })

  it('says a look was stopped once the process that looked is gone, and keeps one that ended', async () => {
    const home = tmp('tade-looks-')
    const gone = spawn(process.execPath, ['-e', ''])
    await once(gone, 'exit')
    const path = looksFile(home, TASK)
    mkdirSync(dirname(path), { recursive: true })
    const over = look({ ended: ended('nothing') })
    writeFileSync(
      path,
      JSON.stringify({ looks: [over, { ...look({ at: 20_000 }), pid: gone.pid }] }),
    )
    const [first, last] = await readLooks(home, TASK)
    expect(first && lookHead(first)).toContain('found nothing wrong')
    expect(last?.lost).toBe(true)
    expect(last && [looking(last), lookHead(last), lookNow(last, 30_000)]).toEqual([
      false,
      'Done-gate was stopped when Tade closed, before its verdict',
      '',
    ])
  })

  it('reads a file it does not know as no looks, and names no picture outside a look’s own', async () => {
    const home = tmp('tade-looks-')
    const path = looksFile(home, TASK)
    mkdirSync(dirname(path), { recursive: true })
    for (const raw of ['not json', '[]', '{"looks":[{"gate":"x","at":1,"step":"guessing"}]}']) {
      writeFileSync(path, raw)
      expect(await readLooks(home, TASK), raw).toEqual([])
    }
    expect(lookShotFile(home, TASK, 'r1', 'desk.png')).toContain('desk.png')
    for (const file of ['../desk.png', '/etc/a.png', 'a.html', '.a.png'])
      expect(lookShotFile(home, TASK, 'r1', file), file).toBeNull()
    expect(lookShotFile(home, TASK, '..', 'desk.png')).toBeNull()
  })
})
