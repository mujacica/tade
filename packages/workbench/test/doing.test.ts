import { describe, expect, it } from 'vitest'
import { Doings } from '../src/doing.ts'

const call = (callId: string, writes?: string[]) => ({
  type: 'tool_call' as const,
  run: 'app/a/agent',
  at: 10,
  callId,
  tool: 'Edit',
  input: {},
  ...(writes ? { writes } : {}),
})
const result = (callId: string, ok: boolean, at = 20) => ({
  type: 'tool_result' as const,
  run: 'app/a/agent',
  at,
  callId,
  ok,
  summary: '',
})

describe('what an agent wrote', () => {
  it('is a file its harness said a call wrote, once the call worked, by task', () => {
    const doings = new Doings()
    doings.called('app/a/agent', 'app/a', call('1', ['src/x.ts']), 'src/x.ts')
    doings.called('app/a/agent', 'app/a', call('2', ['src/y.ts']), 'src/y.ts')
    doings.called('app/a/agent', 'app/a', call('3'), 'ls')
    expect(doings.wroteBy()).toEqual(new Map())
    doings.answered('app/a/agent', result('1', true))
    doings.answered('app/a/agent', result('2', false))
    doings.answered('app/a/agent', result('3', true))
    expect(doings.wroteBy()).toEqual(new Map([['app/a', [{ path: 'src/x.ts', at: 20 }]]]))
    expect(doings.of('app/a/agent').did.map((did) => did.ok)).toEqual([true, false, true])
  })

  it('keeps the newest time a file was written, and outlives the run', () => {
    const doings = new Doings()
    doings.called('app/a/agent', 'app/a', call('1', ['src/x.ts']), '')
    doings.answered('app/a/agent', result('1', true, 20))
    doings.called('app/a/agent', 'app/a', call('2', ['src/x.ts']), '')
    doings.answered('app/a/agent', result('2', true, 30))
    doings.forget('app/a/agent')
    expect(doings.has('app/a/agent')).toBe(false)
    expect(doings.wroteBy()).toEqual(new Map([['app/a', [{ path: 'src/x.ts', at: 30 }]]]))
  })
  it('is read back from the harness’s record after a restart, the newer time kept', () => {
    const doings = new Doings()
    doings.called('app/a/agent', 'app/a', call('1', ['src/x.ts']), '')
    doings.answered('app/a/agent', result('1', true, 50))
    doings.recalled('app/a', [
      { path: 'src/old.ts', at: 5 },
      { path: 'src/x.ts', at: 40 },
    ])
    doings.recalled('app/b', [{ path: 'src/y.ts', at: 7 }])
    expect(doings.wroteBy()).toEqual(
      new Map([
        [
          'app/a',
          [
            { path: 'src/old.ts', at: 5 },
            { path: 'src/x.ts', at: 50 },
          ],
        ],
        ['app/b', [{ path: 'src/y.ts', at: 7 }]],
      ]),
    )
  })
})

describe('whether a turn got anywhere', () => {
  const run = 'app/a/agent'
  const ran = (doings: Doings, id: string, ok: boolean, about = 'pnpm test', writes?: string[]) => {
    doings.called(run, 'app/a', { ...call(id, writes), tool: 'bash' }, about)
    doings.answered(run, result(id, ok))
  }
  const end = (doings: Doings) => doings.ended(run, { at: 30, status: 'ok' })

  it('says nothing of a turn the window did not see begin', () => {
    const doings = new Doings()
    ran(doings, '1', true, 'edit', ['src/x.ts'])
    end(doings)
    expect(doings.of(run).ends[0]).toEqual({ at: 30, status: 'ok' })
  })

  it('moved where a call wrote a file, or a call that had failed now works', () => {
    const doings = new Doings()
    doings.started(run)
    ran(doings, '1', true, 'cat src/x.ts')
    ran(doings, '2', false)
    end(doings)
    // The next turn begins where that one ended.
    ran(doings, '3', true)
    end(doings)
    ran(doings, '4', true, 'edit', ['src/x.ts'])
    end(doings)
    ran(doings, '5', true, 'ls')
    // Passing again is not newly passing.
    ran(doings, '6', true)
    end(doings)
    expect(doings.of(run).ends.map((one) => one.moved)).toEqual([false, true, true, false])
  })

  it('does not count a write that failed', () => {
    const doings = new Doings()
    doings.started(run)
    ran(doings, '1', false, 'edit', ['src/x.ts'])
    end(doings)
    expect(doings.of(run).ends[0]?.moved).toBe(false)
  })

  it('holds the call a run is writing until it is made, or the turn ends', () => {
    const doings = new Doings()
    doings.started(run)
    doings.writing(run, { at: 5, tool: 'edit' })
    expect(doings.nextOf(run)).toEqual({ at: 5, tool: 'edit' })
    // Nothing ran: what it did says nothing of it.
    expect(doings.of(run).did).toEqual([])
    ran(doings, '1', true, 'edit', ['src/x.ts'])
    expect(doings.nextOf(run)).toBeNull()
    doings.writing(run, { at: 6, tool: 'bash' })
    end(doings)
    expect(doings.nextOf(run)).toBeNull()
    doings.writing(run, { at: 7, tool: 'bash' })
    doings.writing(run, null)
    expect(doings.nextOf(run)).toBeNull()
  })
})
