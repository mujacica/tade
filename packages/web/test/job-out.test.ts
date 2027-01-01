import { describe, expect, it } from 'vitest'
import { type JobOpenedIn, jobAsked, jobOut } from '../src/job-out.ts'

// One background job opened, as anything but this machine's own process is shown it.

const KEY = 'sk-abcdefghijklmnopqrstuvwx'
const out = (over: Partial<NonNullable<JobOpenedIn['out']>> = {}) => ({
  before: '',
  text: 'hello\n',
  open: '',
  after: '',
  from: 0,
  next: 6,
  size: 6,
  more: false,
  ...over,
})
const read = (over: Partial<JobOpenedIn> = {}): JobOpenedIn => ({
  job: {
    id: 'j-aaaaaa',
    kind: 'command',
    what: 'pnpm test',
    asked: null,
    cwd: '/srv/shop',
    at: 0,
    limit: 1_800,
  },
  ended: null,
  thread: null,
  command: 'pnpm test\n  --reporter=dot',
  out: out(),
  ...over,
})
const said = (one: JobOpenedIn, known: readonly string[] = []) => jobOut(one, known, (text) => text)

describe('a job as it is shown opened', () => {
  it('is its whole command, its folder, when it began, its limit and what it printed', () => {
    expect(said(read())).toEqual({
      id: 'j-aaaaaa',
      kind: 'command',
      what: 'pnpm test',
      command: 'pnpm test\n  --reporter=dot',
      asked: null,
      cwd: '/srv/shop',
      thread: null,
      at: '1970-01-01T00:00:00.000Z',
      limit: 1_800,
      ended: null,
      out: { says: 'words', text: 'hello\n', open: '', from: 0, next: 6, more: false },
    })
  })

  it('has no key in its command, its output or how it ended', () => {
    const one = said(
      read({
        command: `curl -H "Authorization: Bearer ${KEY}" x`,
        out: out({ text: `token ${KEY}\n`, open: `${KEY} half` }),
        ended: { at: 1, how: 'stopped', said: `stopped: ${KEY}` },
      }),
    )
    expect(JSON.stringify(one)).not.toContain(KEY)
    expect(one.command).toContain('curl')
  })

  it('finds a key cut in two by the edge of a part, and one with a colour inside it', () => {
    const first = said(read({ out: out({ text: `a ${KEY.slice(0, 12)}`, after: KEY.slice(12) }) }))
    const second = said(read({ out: out({ before: KEY.slice(0, 12), text: KEY.slice(12) }) }))
    expect(first.out?.text).not.toContain(KEY.slice(0, 12))
    expect(second.out?.text).not.toContain(KEY.slice(12))
    const coloured = `${KEY.slice(0, 9)}\u001b[31m${KEY.slice(9)}`
    expect(said(read({ out: out({ text: coloured }) })).out?.text).not.toContain(KEY.slice(9))
    expect(
      said(read({ out: out({ text: 'mine: quiet-harbour-77' }) }), ['quiet-harbour-77']).out?.text,
    ).not.toContain('quiet-harbour-77')
  })

  it('says it printed nothing apart from what it printed being gone', () => {
    expect(said(read({ out: out({ text: '', size: 0, next: 0 }) })).out?.says).toBe('nothing')
    expect(said(read({ out: null })).out?.says).toBe('gone')
  })

  it('is, for a helper, what it was asked and its thread, with no command and no output', () => {
    const base = read()
    const one = said(
      read({
        job: { ...base.job, kind: 'helper', asked: 'Find what fills the disk.', limit: null },
        thread: 'topic:k7f2',
        command: null,
        out: null,
      }),
    )
    expect(one).toMatchObject({
      asked: 'Find what fills the disk.',
      thread: 'topic:k7f2',
      command: null,
      cwd: null,
      out: null,
    })
  })
})

describe('what a read asks for', () => {
  it('is a job, and at most one place in what it printed', () => {
    const ask = (query: string) => jobAsked(new URLSearchParams(query))
    expect(ask('id=j-aaaaaa')).toEqual({ id: 'j-aaaaaa' })
    expect(ask('id=j-aaaaaa&from=0')).toEqual({ id: 'j-aaaaaa', from: 0 })
    expect(ask('id=j-aaaaaa&before=9')).toEqual({ id: 'j-aaaaaa', before: 9 })
    for (const bad of [
      '',
      'id=../x',
      'id=j-aaaaaa&from=-1',
      'id=j-aaaaaa&from=1&before=2',
      'id=j-aaaaaa&from=1&from=2',
      'id=j-aaaaaa&id=j-bbbbbb',
      'id=j-aaaaaa&x=1',
    ])
      expect(ask(bad), bad).toBeNull()
  })
})
