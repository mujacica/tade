import { describe, expect, it } from 'vitest'
import { WORK_INLINE, type WorkIn } from '../src/work.ts'
import { noFound, workFindWanted, workFound, workSaid } from '../src/work-find.ts'

// Finding something in one agent's whole work: what may be asked, what is
// matched, and that nothing cleaning takes out is ever found.

const KEY = 'zz-secret-value-4411'
const cleaning = { known: [KEY], places: { work: '/work/shop', tade: null, home: null } }
const of = (kind: string, over: object): WorkIn =>
  ({ n: 7, at: 1_795_000_000_000, kind, ...over }) as unknown as WorkIn
const found = (one: WorkIn, ...words: string[]) => workFound(one, words, cleaning)

/** One of every kind that shows words, with `lighthouse` in each. */
const EVERY: WorkIn[] = [
  of('sent', { text: 'the Lighthouse', images: [] }),
  of('sent', { text: '', images: ['/work/shop/lighthouse.png'] }),
  of('thought', { message: null, text: 'a lighthouse', part: null }),
  of('call', { call: 'c', tool: 'Bash', input: { command: 'ls lighthouse' } }),
  of('result', { call: 'c', ok: null, text: 'lighthouse' }),
  of('progress', { call: null, text: 'lighthouse', done: null, of: null }),
  of('helper', {
    thread: null,
    call: null,
    name: 'lighthouse',
    about: null,
    state: 'done',
    text: null,
  }),
  of('todo', { whole: true, items: [{ id: '1', text: 'lighthouse', state: null }] }),
  of('question', {
    call: 'q',
    plan: null,
    asks: [{ ask: 'x', short: null, many: false, options: [{ label: 'lighthouse', about: null }] }],
  }),
  of('answered', { call: 'q', ok: true, answers: [{ ask: 'x', answer: 'lighthouse' }], text: '' }),
  of('turn', { state: 'failed', text: 'lighthouse' }),
  of('note', { about: 'trouble', text: 'lighthouse' }),
]

describe('looking for something in an agent’s work', () => {
  it('finds it in every kind that shows words, whatever the case', () => {
    for (const one of EVERY) {
      const got = found(one, 'lighthouse')
      expect(got?.said.toLowerCase(), one.kind).toContain('lighthouse')
      expect(got).toMatchObject({ n: 7, kind: one.kind, at: '2026-11-18T11:06:40.000Z' })
    }
    expect(found(EVERY[3] as WorkIn, 'lighthouse')?.tool).toBe('Bash')
    expect(found(EVERY[2] as WorkIn, 'lighthouse', 'harbour')).toBeNull()
  })

  it('never finds what cleaning takes out, nor by a part of it', () => {
    const one = of('thought', { message: null, text: `it printed ${KEY} here`, part: null })
    expect(found(one, KEY)).toBeNull()
    expect(found(one, 'secret-value')).toBeNull()
    expect(found(one, 'printed')?.said).not.toContain('secret')
  })

  it('finds what is far into a text too long to be sent whole, and shows the words around it', () => {
    const long = `${'filler words here '.repeat(WORK_INLINE)} the lighthouse ${'more after it '.repeat(900)}`
    const got = found(of('result', { call: null, ok: true, text: long }), 'lighthouse')
    expect(got?.said).toContain('lighthouse')
    expect(got?.said.length).toBeLessThan(400)
    expect(got?.said.startsWith('iller')).toBe(false)
  })

  it('shows the part that has the first word, where they are in two', () => {
    const one = of('sent', { text: 'the harbour', images: ['lighthouse.png'] })
    expect(found(one, 'lighthouse', 'harbour')?.said).toContain('lighthouse')
  })

  it('reads an ask, and takes nothing that is not one', () => {
    const asked = (query: string) => workFindWanted(new URLSearchParams(query))
    expect(asked('q=Two  Words two&before=9&record=r&thread=a1')).toEqual({
      words: ['two', 'words'],
      before: 9,
      record: 'r',
      thread: 'a1',
    })
    expect(asked('q=one')).toEqual({ words: ['one'], before: null, record: null, thread: null })
    for (const bad of ['', 'q=', 'q=%20', 'q=a&after=3', 'q=a&before=x', `q=${'a'.repeat(201)}`]) {
      expect(asked(bad), bad).toBeNull()
    }
    expect(noFound('busy')).toMatchObject({ found: [], next: null, why: 'busy' })
  })

  it('says what an event said, cleaned and whole, and nothing of a call or what it printed', () => {
    const said = (one: WorkIn) => workSaid(one, cleaning)
    const kinds = EVERY.filter((one) => said(one) !== null).map((one) => one.kind)
    expect(kinds).toEqual(['sent', 'sent', 'thought', 'question', 'answered'])
    expect(said(of('reply', { message: null, text: `it is ${KEY} there`, part: null }))).toBe(
      'it is … there',
    )
    const long = `${'filler words here '.repeat(WORK_INLINE)} the end`
    expect(said(of('reply', { message: null, text: long, part: null }))?.endsWith('the end')).toBe(
      true,
    )
  })
})
