import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Orchestrator, type OrchestratorDeps } from '../../src/wire/orchestrator.ts'

// A line typed in a thread, in the main conversation (THREADS.md §3.4): a question the
// orchestrator is asked is put there as its turn begins, with the thread it was asked in; a line
// that asks it nothing is not; and what went elsewhere, or went wrong, is said in words.

function talking() {
  let state = initialState()
  const wire = {
    opts: { config: { surfaces: { web: {} }, orchestrator: {} } },
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => 1_000_000,
    draw: () => {},
  } as unknown as Wiring
  const one = new Orchestrator(wire, {
    anchored: (next: typeof state) => next,
  } as unknown as OrchestratorDeps)
  const settled = () => new Promise((resolve) => setImmediate(resolve))
  const lines = () =>
    state.transcript.entries.map((entry) => [entry.kind, 'text' in entry ? entry.text : ''])
  return { one, settled, lines, entries: () => state.transcript.entries }
}

describe('a line typed in a thread, in the main conversation', () => {
  it('puts a question there once, with its thread, only as its turn begins', async () => {
    const t = talking()
    let begins = () => {}
    let answers = (_said: string) => {}
    t.one.attach({
      askAlone: (_text: unknown, _images: unknown, opts: { began: () => void }) => {
        begins = opts.began
        return new Promise<string>((resolve) => {
          answers = resolve
        })
      },
      busy: () => false,
      onEvent: () => () => {},
    } as never)
    const thread = { key: 'topic:t1', channel: '#releases', title: null, fresh: true }
    t.one.sayInThread('topic:t1', 'is it time?', async () => ({
      to: 'tade',
      answer: await t.one.askAlone(
        'is it time?',
        () => '',
        [],
        undefined,
        undefined,
        () => ({
          text: 'is it time?',
          from: 'you',
          in: thread,
        }),
      ),
    }))
    await t.settled()
    // Only that it is there to ask: the question waits for its turn.
    expect(t.lines()).toEqual([['tade', 'orchestrator ready']])
    begins()
    answers('Yes.')
    await t.settled()
    expect(t.entries()).toEqual([
      expect.objectContaining({ kind: 'tade', text: 'orchestrator ready' }),
      expect.objectContaining({ kind: 'you', text: 'is it time?', from: 'you', thread }),
    ])
  })

  it('says nothing of a line that asked nobody: a note is the thread’s alone', async () => {
    const t = talking()
    t.one.sayInThread('topic:t1', 'remember the tag', async () => ({ to: 'nobody' }))
    await t.settled()
    expect(t.lines()).toEqual([])
  })

  it('says which agent it told, and that nothing was answered where nothing was', async () => {
    const t = talking()
    t.one.sayInThread('topic:t1', '@apns ship', async () => ({ to: 'tade/apns' }))
    await t.settled()
    expect(t.lines().at(-1)).toEqual(['tade', '↳ told tade/apns, from topic:t1'])
    t.one.sayInThread('general:tade', 'hm', async () => ({ to: 'tade', answer: '' }))
    await t.settled()
    expect(t.lines().at(-1)).toEqual(['tade', '↳ nothing was answered in general:tade'])
  })

  it('says what went wrong rather than going quiet', async () => {
    const t = talking()
    t.one.sayInThread('task:tade/x', 'go on', async () => {
      throw new Error('tade/x was not told: it was never started')
    })
    await t.settled()
    expect(t.lines().at(-1)).toEqual(['problem', 'tade/x was not told: it was never started'])
  })
})
