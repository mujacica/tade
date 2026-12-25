import type { Patch, ReviewDetail } from '@tade/status'
import { TREE_PAGES, TREE_PIECE } from '@tade/web'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  type Account,
  KEPT_MS,
  mergesIn,
  ReviewReads,
  revOf,
  sayRevOf,
  unmergedWhy,
} from '../../src/wire/web-reviews.ts'

// A project's reviews as a page reads them: the list, one with its whole
// conversations, and what one changes — other people's words, with keys out.

const KEY = 's3cret-key-value-1234'
let now: number
let asked: string[]
let fails: string | null
let problem: string | null
let detail: ReviewDetail & { account?: Account }
let patch: Patch
let settings: Record<string, unknown>

const thread = (n: number, resolved = false) => ({
  id: `t${n}`,
  path: n % 2 ? `src/${n}.ts` : null,
  line: n % 2 ? n : null,
  resolved,
  outdated: false,
  comments: [
    { id: `c${n}`, by: 'mona', bot: false, at: '2026-12-01T10:00:00Z', body: `why ${n}? ${KEY}` },
  ],
})

beforeEach(() => {
  now = 0
  asked = []
  fails = null
  problem = null
  settings = { review: { merge: 'when green and approved' } }
  detail = {
    ref: { repo: 'acme/app', number: 412, host: 'github.com' },
    title: `Retry refunds ${KEY}`,
    url: 'https://github.com/acme/app/pull/412',
    state: 'open',
    author: 'mona',
    mine: false,
    waitingOnYou: true,
    head: { branch: 'retry', sha: 'a'.repeat(40) },
    base: { branch: 'main', sha: null },
    updatedAt: '2026-12-02T10:00:00Z',
    openedAt: null,
    checks: 'passed',
    decision: 'approved',
    conflicts: false,
    blocked: null,
    task: 'app/retry',
    checksRan: [
      {
        id: 'x',
        check: 'ci',
        commit: 'a'.repeat(40),
        state: 'failed',
        where: { kind: 'forge', forge: 'github', job: 'ci', url: 'javascript:alert(1)' },
        required: true,
        startedAt: null,
        finishedAt: null,
        code: null,
        summary: '2 failed',
        by: null,
      },
    ],
    verdicts: [{ by: 'mona', bot: false, kind: 'approved', at: null }],
    threads: Array.from({ length: TREE_PAGES.threads + 4 }, (_, n) => thread(n, n < 2)),
    remarks: {
      newest: [
        { id: 'r1', by: 'kim', bot: false, at: '2026-12-01T09:00:00Z', body: `merge it ${KEY}` },
        { id: 'r2', by: '', bot: true, at: '2026-12-01T11:00:00Z', body: '<b>no</b>' },
      ],
      older: true,
    },
    files: [{ path: 'src/a.ts', added: 3, removed: 1 }],
  }
  patch = {
    head: 'a'.repeat(40),
    base: null,
    more: false,
    files: [
      {
        path: 'src/a.ts',
        from: null,
        added: 3,
        removed: 1,
        what: 'changed',
        patch: '@@ -1 +1 @@\n-a\n+b\n',
      },
      { path: 'pic.png', from: null, added: 0, removed: 0, what: 'added', patch: null },
    ],
  }
})

const reads = () =>
  new ReviewReads({
    config: () => ({ extensions: settings }),
    async call(tool, input) {
      asked.push(`${tool} ${JSON.stringify(input)}`)
      if (fails !== null) throw new Error(fails)
      if (tool === 'review_list') {
        return {
          ...(problem === null ? {} : { problem }),
          data: [
            { ...detail, project: 'app' },
            { ...detail, project: null, title: 'elsewhere' },
          ],
        }
      }
      return { data: tool === 'review_patch' ? patch : detail }
    },
    known: () => [KEY],
    now: () => now,
  })

describe('the list', () => {
  it('is the project’s own, with keys out and only an https address', async () => {
    detail.url = 'javascript:alert(1)'
    const got = await reads().reviews({ project: 'app' })
    expect(got.why).toBeNull()
    expect(got.reviews).toHaveLength(1)
    expect(got.reviews[0]).toMatchObject({
      number: 412,
      said: '#412',
      url: '',
      opened: '',
      task: 'app/retry',
      waitingOnYou: true,
    })
    expect(JSON.stringify(got)).not.toContain(KEY)
  })

  it('says why there is none, in the words of whoever could not say', async () => {
    fails = `gh is not signed in ${KEY}`
    const got = await reads().reviews({ project: 'app' })
    expect(got.why).toContain('gh is not signed in')
    expect(got.why).not.toContain(KEY)
  })

  it('turns a problem beside data into why, never an empty good list', async () => {
    problem = `gh is not signed in ${KEY}`
    const got = await reads().reviews({ project: 'app' })
    expect(got.why).toContain('gh is not signed in')
    expect(got.why).not.toContain(KEY)
    expect(got.reviews).toEqual([])
    expect(JSON.stringify(got)).not.toContain(KEY)
  })
})

describe('one', () => {
  it('has its conversations whole, the unanswered first, in pages', async () => {
    const one = reads()
    const first = await one.review({ project: 'app', number: 412, from: 0 })
    expect(first).toMatchObject({ all: TREE_PAGES.threads + 4, open: TREE_PAGES.threads + 2 })
    expect(first.threads).toHaveLength(TREE_PAGES.threads)
    expect(first.threads.every((each) => !each.resolved)).toBe(true)
    expect(first.threads[0]).toMatchObject({ path: '', line: null })
    expect(first.threads[0]?.comments[0]?.body).toMatch(/^why 2\?/)
    const rest = await one.review({ project: 'app', number: 412, from: TREE_PAGES.threads })
    expect(rest.threads.map((each) => each.resolved)).toEqual([false, false, true, true])
    expect(JSON.stringify([first, rest])).not.toContain(KEY)
    expect(first.verdicts).toEqual([{ by: 'mona', bot: false, kind: 'approved', at: '' }])
    expect(first.checks).toEqual([{ name: 'ci', state: 'failed', summary: '2 failed', url: '' }])
    expect(first.files[0]).toMatchObject({ path: 'src/a.ts', added: 3 })
    expect(first.unmerged).toBe('')
    expect(first.rev).toBe(revOf(detail))
    expect(asked[0]).toContain('"account":true')
    // Two pages of one are one ask of the forge.
    expect(asked).toHaveLength(1)
  })

  it('has what was said on all of it, in the same read, with keys out and nothing of it lost', async () => {
    const one = reads()
    const ask = () => one.review({ project: 'app', number: 412, from: 0 })
    const got = await ask()
    expect(got.older).toBe(true)
    expect(got.remarks?.[0]).toMatchObject({ id: 'r1', by: 'kim', at: '2026-12-01T09:00:00Z' })
    expect(got.remarks?.[0]?.body).toMatch(/^merge it /)
    expect(got.remarks?.[1]).toEqual({
      id: 'r2',
      by: '',
      bot: true,
      at: '2026-12-01T11:00:00Z',
      body: '<b>no</b>',
    })
    expect(JSON.stringify(got)).not.toContain(KEY)
    expect(asked).toHaveLength(1)
    // One just written is there once an act on it was made.
    const made = { id: 'r3', by: 'mona', bot: false, at: '2026-12-02T10:00:00Z', body: 'Mine.' }
    detail.remarks = { newest: [...(detail.remarks?.newest ?? []), made], older: true }
    one.forget('app', 412)
    expect((await ask()).remarks?.at(-1)).toMatchObject({ by: 'mona', body: 'Mine.' })
    // Nobody could look: that is not that there are none.
    detail.remarks = null
    one.forget('app', 412)
    expect(await ask()).toMatchObject({ remarks: null, older: false })
  })

  it('says who a comment goes out as and where, or why none does', async () => {
    const ask = async () => (await reads().review({ project: 'app', number: 412, from: 0 })).saying
    expect(await ask()).toMatchObject({ as: '', why: expect.stringContaining('does not know') })
    detail.account = { problem: `gh is not signed in ${KEY}` }
    expect((await ask()).as).toBe('')
    expect((await ask()).why).toMatch(/^gh is not signed in/)
    expect((await ask()).why).not.toContain(KEY)
    detail.account = { login: 'mona', can: 'read' }
    expect(await ask()).toMatchObject({ as: '', why: 'mona may only read there.' })
    detail.account = { login: 'mona', can: 'write' }
    expect(await ask()).toEqual({
      as: 'mona',
      where: 'acme/app on github.com',
      rev: sayRevOf(detail, ''),
      why: '',
    })
    const page = await reads().review({ project: 'app', number: 412, from: 0 })
    const revs = page.threads.map((each) => each.rev)
    expect(revs[0]).toBe(sayRevOf(detail, page.threads[0]?.id ?? ''))
    expect(new Set([...revs, page.saying.rev]).size).toBe(revs.length + 1)
    for (const each of revs) expect(each.length).toBeLessThanOrEqual(64)
  })

  it('is asked for again once its answer is old, or an act on it was made', async () => {
    const one = reads()
    const ask = () => one.review({ project: 'app', number: 412, from: 0 })
    await ask()
    now += KEPT_MS - 1
    await ask()
    expect(asked).toHaveLength(1)
    now += 1
    await ask()
    expect(asked).toHaveLength(2)
    one.forget('app', 412)
    await ask()
    expect(asked).toHaveLength(3)
    for (let n = 0; n < 20; n += 1) await one.review({ project: 'app', number: n, from: 0 })
    await ask()
    expect(asked).toHaveLength(24)
  })

  it('says why it could not be read, and asks again for the next reader', async () => {
    const one = reads()
    fails = 'no such review'
    expect((await one.review({ project: 'app', number: 1, from: 0 })).why).toBe('no such review')
    fails = null
    expect((await one.review({ project: 'app', number: 1, from: 0 })).why).toBeNull()
  })
})

describe('what one changes', () => {
  const ask = (path: string, over = {}) =>
    reads().patch({ project: 'app', number: 412, path, from: 0, mark: '', ...over })

  it('is the forge’s own patch, in pieces', async () => {
    expect(await ask('src/a.ts')).toMatchObject({
      words: '@@ -1 +1 @@\n-a\n+b\n',
      next: null,
      why: null,
    })
    const long = Array.from({ length: 9_000 }, (_, n) => `+line ${n} ${n === 9 ? KEY : ''}`).join(
      '\n',
    )
    patch = { ...patch, files: [{ ...patch.files[0]!, patch: long }] }
    const first = await ask('src/a.ts')
    expect(first.next).toBeLessThanOrEqual(TREE_PIECE)
    expect(first.words).not.toContain(KEY)
    expect(first.before).toBeNull()
    const second = await ask('src/a.ts', { from: first.next, mark: first.mark })
    expect(second.before).toBe(first.next)
    expect(second.words.startsWith('+line ')).toBe(true)
  })

  it('says what the forge did not hand over, and never that nothing changed', async () => {
    expect((await ask('pic.png')).why).toContain('hands no change over')
    expect((await ask('nowhere.ts')).why).toBe('none')
    patch = { ...patch, more: true }
    expect((await ask('nowhere.ts')).why).toContain('more files changed')
    expect((await ask('src/a.ts', { mark: 'f'.repeat(12) })).why).toBe('moved')
    fails = 'rate limited'
    expect((await ask('src/a.ts')).why).toBe('rate limited')
  })
})

describe('whether it may be merged', () => {
  it('is only where the person’s setting says so', () => {
    expect(mergesIn({ extensions: {} })).toBe(false)
    expect(mergesIn({ extensions: { review: 'yes' } })).toBe(false)
    expect(mergesIn({ extensions: { review: { merge: 'never' } } })).toBe(false)
    expect(mergesIn({ extensions: settings })).toBe(true)
  })

  it('is only what is open, green, approved and whole, and says which it is not', () => {
    const why = (over: object, merges = true) => unmergedWhy({ ...detail, ...over }, merges)
    expect(why({})).toBe('')
    expect(why({}, false)).toContain('off')
    expect(why({ state: 'draft' })).toBe('It is a draft.')
    expect(why({ state: 'merged' })).toBe('It is merged.')
    expect(why({ conflicts: true })).toContain('conflicts')
    expect(why({ checks: 'failed' })).toContain('red')
    expect(why({ checks: 'running' })).toContain('running')
    // Not run is not green.
    expect(why({ checks: 'none' })).toContain('does not know')
    expect(why({ decision: 'changes requested' })).toContain('changes')
    expect(why({ decision: 'none' })).toContain('Nobody has approved')
  })

  it('moves with the head, the state and the verdict', () => {
    const revs = [
      detail,
      { ...detail, head: { ...detail.head, sha: 'b'.repeat(40) } },
      { ...detail, decision: 'none' as const },
      { ...detail, state: 'merged' as const },
    ].map(revOf)
    expect(new Set(revs).size).toBe(4)
    for (const rev of revs) expect(rev.length).toBeLessThanOrEqual(64)
  })
})
