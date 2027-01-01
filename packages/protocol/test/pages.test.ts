import { describe, expect, it } from 'vitest'
import { CAPABILITIES, ServerFrame } from '../src/frames.ts'
import { Glance, glanceFor } from '../src/glance.ts'
import {
  answerAsked,
  chatFindAsked,
  chatPageAsked,
  commentsAsked,
  documentDownloadAsked,
  documentShareAsked,
  jobOpenAsked,
  linkAddressAsked,
  listsAsked,
  notesAsked,
  plainAsked,
  ShareAct,
  saidFindAsked,
  shareAskOf,
  skillsAsked,
} from '../src/pages.ts'
import { isPageRead, PAGE_CAPS, PAGE_READS, READS } from '../src/place.ts'

// What `pages.ts`'s reads may ask, before anything reads them: each a closed shape, and anything
// that names a path, a key it does not take or a second of a key refused as no read at all.

const ask = (task: string, query = '', n: number | null = null) => ({ task, query, n })

describe('the rest of what a device reads', () => {
  it('is a read each, behind a capability each, and said in the welcome', () => {
    for (const name of Object.keys(PAGE_READS)) {
      expect(READS).toContain(name)
      expect(isPageRead(name)).toBe(true)
    }
    for (const cap of PAGE_CAPS) expect(CAPABILITIES).toContain(cap)
    expect(CAPABILITIES).toContain('changed')
    expect(isPageRead('work')).toBe(false)
  })

  it('asks for a document’s links and its bytes by name, and for where links go by nothing', () => {
    const plan = { task: 'app/a', name: 'plan.md' }
    expect(documentShareAsked(ask('app/a', 'name=plan.md'))).toEqual(plan)
    for (const query of ['', 'name=', 'name=a&name=b', 'name=a&run=1'])
      expect(documentShareAsked(ask('app/a', query)), query).toBeNull()
    expect(documentShareAsked(ask('here', 'name=plan.md'))).toBeNull()
    // Where a link may be handed on is asked only for a device that reads it, whatever it wrote.
    const share = { ...ask('app/a', 'name=plan.md'), name: 'document share' }
    expect(documentShareAsked(shareAskOf(share, true))).toEqual({ ...plan, picks: true })
    expect(shareAskOf(share, false)).toEqual(share)
    expect(shareAskOf({ ...share, query: 'name=plan.md&picks=1' }, false).query).toBe(
      'name=plan.md',
    )
    expect(documentShareAsked(ask('app/a', 'name=plan.md&picks=0'))).toBeNull()
    expect(documentDownloadAsked(ask('app/a', 'name=plan.md'))).toEqual({
      ...plan,
      from: 0,
      file: null,
    })
    expect(documentDownloadAsked(ask('app/a', 'name=plan.md&from=40960&file=f1'))).toEqual({
      ...plan,
      from: 40_960,
      file: 'f1',
    })
    for (const query of ['', 'name=a&from=-1', 'name=a&from=x', 'name=a&file=', 'name=a&version=1'])
      expect(documentDownloadAsked(ask('app/a', query)), query).toBeNull()
    expect(linkAddressAsked(ask('here'))).toBe(true)
    expect(linkAddressAsked(ask('here', 'of=t'))).toBe(false)
    expect(linkAddressAsked(ask('app/a'))).toBe(false)
  })

  it('takes a share act as a making or a taking back, and nothing that widens one', () => {
    const make = { key: 'k'.repeat(16), press: 'make', task: 'app/a', document: 'plan.md' }
    expect(ShareAct.safeParse(make).success).toBe(true)
    expect(ShareAct.safeParse({ ...make, comments: false }).success).toBe(true)
    for (const more of [{ changes: true }, { document: null }, { press: 'send' }, { key: 'k' }])
      expect(ShareAct.safeParse({ ...make, ...more }).success).toBe(false)
    const on = { key: 'k'.repeat(16), id: '0'.repeat(16) }
    for (const press of [
      { press: 'set', comments: false },
      { press: 'people', to: null },
      { press: 'people', to: 'u_2' },
    ])
      expect(ShareAct.safeParse({ ...on, ...press }).success).toBe(true)
    for (const press of [
      { press: 'set' },
      { press: 'people' },
      { press: 'people', to: 'anybody' },
      { press: 'set', comments: true, days: 90 },
    ])
      expect(ShareAct.safeParse({ ...on, ...press }).success).toBe(false)
  })

  it('takes a plain page by name and the route’s own keys alone', () => {
    expect(plainAsked(ask('settings', 'at=agents'))).toEqual({
      page: 'settings',
      query: 'at=agents',
    })
    expect(plainAsked(ask('usage', 'from=200&find=x'))).not.toBeNull()
    expect(plainAsked(ask('nowhere'))).toBeNull()
    expect(plainAsked(ask('settings', 'path=/etc'))).toBeNull()
    expect(plainAsked(ask('settings', 'at=a&at=b'))).toBeNull()
    expect(plainAsked(ask('settings', '', 1))).toBeNull()
  })

  it('takes the notes, the slash list and a call by what each route takes', () => {
    expect(notesAsked(ask('here', 'about=app&find=x'))).toEqual({ about: 'app', find: 'x' })
    expect(notesAsked(ask('app'))).toBeNull()
    expect(skillsAsked(ask('here'))).toEqual({ of: 'talk' })
    expect(skillsAsked(ask('app/a'))).toEqual({ of: 'agent', task: 'app/a' })
    expect(skillsAsked(ask('here', 'thread=topic:x'))).toEqual({ of: 'thread', thread: 'topic:x' })
    expect(skillsAsked(ask('../x'))).toBeNull()
    expect(answerAsked(ask('here', 'call=toolu_1'))).toBe('toolu_1')
    expect(answerAsked(ask('here'))).toBeNull()
    expect(answerAsked(ask('app/a', 'call=x'))).toBeNull()
  })

  it('finds and pages the conversation and what agents said only with a question asked', () => {
    expect(chatFindAsked(ask('here', 'q=refunds&before=~'))).toBe(true)
    expect(chatFindAsked(ask('here', 'before=~'))).toBe(false)
    expect(chatPageAsked(ask('here', 'page=end&around=x'))).toBe(true)
    expect(chatPageAsked(ask('here', 'page=end&x=1'))).toBe(false)
    expect(saidFindAsked(ask('here', 'q=retry'))).toBe(true)
    expect(saidFindAsked(ask('here', 'q=a&q=b'))).toBe(false)
  })

  it('narrows the sections to a project by its name, and a document by its name inside a task', () => {
    expect(listsAsked(ask('here', 'project=app'))).toEqual({ project: 'app' })
    expect(listsAsked(ask('here'))).toEqual({ project: null })
    expect(listsAsked(ask('here', 'project=../x'))).toBeNull()
    expect(commentsAsked(ask('app/plan', 'name=plan.md'))).toEqual({
      task: 'app/plan',
      name: 'plan.md',
    })
    expect(commentsAsked(ask('app/plan', 'name=../secrets'))).toBeNull()
    expect(commentsAsked(ask('app', 'name=plan.md'))).toBeNull()
  })

  it('opens a background job by its id, and reads what it printed from one place only', () => {
    expect(jobOpenAsked(ask('here', 'id=j-0a1b2c'))).toEqual({ id: 'j-0a1b2c' })
    expect(jobOpenAsked(ask('here', 'id=j-0a1b2c&from=12'))).toEqual({ id: 'j-0a1b2c', from: 12 })
    expect(jobOpenAsked(ask('here', 'id=j-0a1b2c&before=0'))).toEqual({
      id: 'j-0a1b2c',
      before: 0,
    })
    for (const query of ['', 'id=x', 'from=1', 'id=j-0a1b2c&from=-1', 'id=j-0a1b2c&from='])
      expect(jobOpenAsked(ask('here', query)), query).toBeNull()
    for (const query of ['from=1&before=2', 'id=j-0a1b2c', 'from=1&from=2', 'path=/etc'])
      expect(jobOpenAsked(ask('here', `id=j-0a1b2c&${query}`)), query).toBeNull()
    expect(jobOpenAsked(ask('app/a', 'id=j-0a1b2c'))).toBeNull()
  })

  it('nudges with a frame that carries nothing of what moved', () => {
    expect(ServerFrame.parse({ t: 'changed' })).toEqual({ t: 'changed' })
    expect(() => ServerFrame.parse({ t: 'changed', glance: {} })).toThrow()
  })
})

describe('a job’s limit on a glance', () => {
  const glance = Glance.parse({
    projects: [],
    projectsMore: 0,
    tasks: [],
    tasksMore: 0,
    queue: [],
    queueMore: 0,
    jobs: [
      {
        id: 'j-abc123',
        what: 'pnpm test',
        kind: 'command',
        at: '2026-12-30T09:00:00Z',
        last: 'ok',
        limit: 1_800,
      },
    ],
  })
  const reads = { asks: false, documents: false, vitals: false, jobs: true }

  it('goes with its last line to a device that reads `jobsDetail`, and to no other', () => {
    expect(glanceFor(glance, { ...reads, jobsDetail: true }).jobs?.[0]).toMatchObject({
      last: 'ok',
      limit: 1_800,
    })
    const older = glanceFor(glance, reads).jobs?.[0]
    expect(older).not.toHaveProperty('limit')
    expect(older).not.toHaveProperty('last')
  })
})
