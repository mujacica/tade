import { afterEach, describe, expect, it } from 'vitest'
import {
  SAID_TEXT_MOST,
  type SaidBatch,
  SaidClosedError,
  type SaidEntry,
  type SaidHit,
  type SaidIndex,
} from './said.ts'

// The shared suite every SaidIndex must pass, written before either
// implementation. It holds what a search across conversations reads through:
// every word found by the start of a word in any case, newest first a page at a
// time with no gap and no repeat, how far each conversation was read, a record
// written again read again, a person finding only what they may see, nothing a
// tool printed ever held, and a closed index that says so.

export interface SaidIndexConformanceOptions {
  /** The same index opened again, for one that says it is `durable`. */
  reopen?: (index: SaidIndex) => Promise<SaidIndex>
}

/** An entry with every column, for a test to override. */
export function said(n: number, text: string, over: Partial<SaidEntry> = {}): SaidEntry {
  return {
    conversation: 'agent:pay/fix',
    n,
    at: Date.UTC(2027, 0, 1) + n * 1000,
    kind: 'reply',
    author: null,
    for: null,
    project: 'pay',
    task: 'pay/fix',
    text,
    ...over,
  }
}

/** A batch of one conversation's entries, read through the last of them. */
export function batchOf(entries: SaidEntry[], over: Partial<SaidBatch> = {}): SaidBatch {
  const conversation = over.conversation ?? entries[0]?.conversation ?? 'agent:pay/fix'
  return {
    conversation,
    record: 'r1',
    through: Math.max(0, ...entries.map((one) => one.n)),
    entries,
    ...over,
  }
}

const ns = (hits: readonly SaidHit[]) => hits.map((one) => one.n)

export function saidIndexConformance(
  name: string,
  make: () => Promise<SaidIndex>,
  opts: SaidIndexConformanceOptions = {},
): void {
  describe(`SaidIndex conformance: ${name}`, () => {
    const open: SaidIndex[] = []
    const fresh = async () => {
      const index = await make()
      open.push(index)
      return index
    }
    afterEach(async () => {
      for (const index of open.splice(0)) await index.close()
    })

    it('declares its name and capabilities, with a reason for each it lacks', async () => {
      const index = await fresh()
      expect(index.name).toBe(name)
      for (const capability of ['durable', 'shared'] as const) {
        if (!index.capabilities[capability]) {
          expect(index.capabilities.why[capability], capability).toMatch(/\w+ \w+/)
        }
      }
    })

    it('holds nothing at first: no conversation read, nothing found', async () => {
      const index = await fresh()
      expect(await index.read('agent:pay/fix')).toBeNull()
      expect(await index.search({ words: ['token'], limit: 10 })).toEqual([])
    })

    it('finds a word by its start in any case, with every column and the words around it', async () => {
      const index = await fresh()
      await index.put(
        batchOf([
          said(3, 'The Refresh token expired overnight', {
            kind: 'sent',
            author: 'u_1',
            for: 'u_1',
          }),
          said(4, 'nothing to see here'),
        ]),
      )
      const hits = await index.search({ words: ['REFR'], limit: 10 })
      expect(hits).toEqual([
        {
          conversation: 'agent:pay/fix',
          n: 3,
          at: Date.UTC(2027, 0, 1) + 3000,
          kind: 'sent',
          author: 'u_1',
          for: 'u_1',
          project: 'pay',
          task: 'pay/fix',
          passage: 'The Refresh token expired overnight',
        },
      ])
      expect(hits[0]).not.toHaveProperty('text')
      // A word found inside another word is not a word found.
      expect(await index.search({ words: ['fresh'], limit: 10 })).toEqual([])
    })

    it('finds only what has every word, a word of several words in their order', async () => {
      const index = await fresh()
      await index.put(
        batchOf([
          said(1, 'the refresh-token is read in src/auth/said.ts'),
          said(2, 'a token refresh is due'),
          said(3, 'refresh only'),
          said(4, 'Zürich is where the café is'),
        ]),
      )
      expect(ns(await index.search({ words: ['refresh', 'token'], limit: 10 }))).toEqual([2, 1])
      expect(ns(await index.search({ words: ['refresh-tok'], limit: 10 }))).toEqual([1])
      expect(ns(await index.search({ words: ['auth/said.ts'], limit: 10 }))).toEqual([1])
      expect(ns(await index.search({ words: ['token refresh'], limit: 10 }))).toEqual([2])
      expect(ns(await index.search({ words: ['zür', 'CAFÉ'], limit: 10 }))).toEqual([4])
      // Nothing to look for finds nothing, rather than everything.
      expect(await index.search({ words: ['', '—', '?!'], limit: 10 })).toEqual([])
      expect(await index.search({ words: [], limit: 10 })).toEqual([])
    })

    it('answers newest first, a page at a time before a cursor, with no gap and no repeat', async () => {
      const index = await fresh()
      const at = Date.UTC(2027, 0, 2)
      await index.put(
        batchOf(Array.from({ length: 30 }, (_, i) => said(i + 1, `deploy number ${i + 1}`))),
      )
      // Two conversations said something at the same moment: both are found, in a fixed order.
      await index.put(batchOf([said(1, 'deploy at once', { conversation: 'agent:pay/b', at })]))
      await index.put(batchOf([said(9, 'deploy at once', { conversation: 'agent:pay/a', at })]))
      const seen: string[] = []
      let before: SaidHit | undefined
      for (;;) {
        const page = await index.search({
          words: ['deploy'],
          limit: 7,
          ...(before ? { before } : {}),
        })
        if (page.length === 0) break
        expect(page.length).toBeLessThanOrEqual(7)
        seen.push(...page.map((one) => `${one.conversation}#${one.n}`))
        before = page.at(-1)
      }
      expect(seen).toEqual([
        'agent:pay/b#1',
        'agent:pay/a#9',
        ...Array.from({ length: 30 }, (_, i) => `agent:pay/fix#${30 - i}`),
      ])
    })

    it('says how far each conversation was read, moved by a look that found nothing said', async () => {
      const index = await fresh()
      await index.put(batchOf([said(2, 'first words')], { through: 5 }))
      expect(await index.read('agent:pay/fix')).toEqual({ record: 'r1', through: 5 })
      await index.put({ conversation: 'agent:pay/fix', record: 'r1', through: 40, entries: [] })
      expect(await index.read('agent:pay/fix')).toEqual({ record: 'r1', through: 40 })
      expect(await index.read('agent:pay/other')).toBeNull()
      expect(ns(await index.search({ words: ['first'], limit: 5 }))).toEqual([2])
    })

    it('an entry handed twice is held once, as it was handed the second time', async () => {
      const index = await fresh()
      await index.put(batchOf([said(1, 'old words'), said(2, 'kept words')]))
      await index.put(batchOf([said(1, 'new words')]))
      expect(await index.search({ words: ['old'], limit: 5 })).toEqual([])
      expect(ns(await index.search({ words: ['words'], limit: 5 }))).toEqual([2, 1])
      expect((await index.search({ words: ['new'], limit: 5 }))[0]?.passage).toBe('new words')
    })

    it('a record written again forgets everything of that conversation it held', async () => {
      const index = await fresh()
      await index.put(batchOf([said(1, 'before the rewrite'), said(2, 'also before')]))
      await index.put(batchOf([said(9, 'before, elsewhere', { conversation: 'agent:pay/b' })]))
      await index.put(batchOf([said(1, 'after the rewrite')], { record: 'r2' }))
      expect(await index.read('agent:pay/fix')).toEqual({ record: 'r2', through: 1 })
      expect(ns(await index.search({ words: ['before'], limit: 5 }))).toEqual([9])
      expect(ns(await index.search({ words: ['after'], limit: 5 }))).toEqual([1])
    })

    it('refuses what a tool printed, and holds nothing of a batch it refused', async () => {
      const index = await fresh()
      const printed = { ...said(1, 'AKIA secret output'), kind: 'result' } as unknown as SaidEntry
      await expect(index.put(batchOf([said(2, 'fine words'), printed]))).rejects.toThrow(
        /never what a tool printed/,
      )
      const ran = { ...said(3, 'rm -rf build'), kind: 'call' } as unknown as SaidEntry
      await expect(index.put(batchOf([ran]))).rejects.toThrow(/not something said/)
      await expect(
        index.put(
          batchOf([said(4, 'words', { conversation: 'agent:pay/b' })], {
            conversation: 'agent:pay/fix',
          }),
        ),
      ).rejects.toThrow(/cannot be held as part of/)
      expect(await index.search({ words: ['fine'], limit: 5 })).toEqual([])
      expect(await index.read('agent:pay/fix')).toBeNull()
    })

    it('keeps the first of a long text, and finds nothing past it', async () => {
      const index = await fresh()
      const long = `start ${'x'.repeat(SAID_TEXT_MOST)} needle`
      await index.put(batchOf([said(1, long)]))
      expect(ns(await index.search({ words: ['start'], limit: 5 }))).toEqual([1])
      expect(await index.search({ words: ['needle'], limit: 5 })).toEqual([])
    })

    it('shows a person what is in the projects they may read and what is theirs, and nothing else', async () => {
      const index = await fresh()
      await index.put(batchOf([said(1, 'budget in pay', { for: 'u_2' })]))
      await index.put(
        batchOf([
          said(2, 'budget in ops', { conversation: 'agent:ops/x', project: 'ops', task: 'ops/x' }),
        ]),
      )
      const mine = { conversation: 'orchestrator:u_1', project: null, task: null, for: 'u_1' }
      await index.put(batchOf([said(3, 'budget, privately', mine)]))
      const theirs = { conversation: 'orchestrator:u_2', project: null, task: null, for: 'u_2' }
      await index.put(batchOf([said(4, 'budget, their own', theirs)]))
      const found = (person: string, projects: string[]) =>
        index
          .search({ words: ['budget'], limit: 10, seen: { person, projects } })
          .then((hits) => hits.map((one) => one.n))
      expect(await found('u_1', ['pay'])).toEqual([3, 1])
      expect(await found('u_2', ['ops'])).toEqual([4, 2])
      expect(await found('u_3', [])).toEqual([])
      expect(ns(await index.search({ words: ['budget'], limit: 10 }))).toEqual([4, 3, 2, 1])
    })

    it('names every project something held was said in, once each, in name order', async () => {
      const index = await fresh()
      expect(await index.projects()).toEqual([])
      await index.put(batchOf([said(1, 'one'), said(2, 'two')]))
      await index.put(batchOf([said(1, 'x', { conversation: 'agent:ops/x', project: 'ops' })]))
      await index.put(
        batchOf([said(1, 'mine', { conversation: 'orchestrator:u_1', project: null })]),
      )
      expect(await index.projects()).toEqual(['ops', 'pay'])
      await index.forget({ conversation: 'agent:ops/x' })
      expect(await index.projects()).toEqual(['pay'])
    })

    it('narrows to some conversations or some projects', async () => {
      const index = await fresh()
      await index.put(batchOf([said(1, 'retry the build')]))
      await index.put(
        batchOf([
          said(2, 'retry the build', {
            conversation: 'agent:ops/x',
            project: 'ops',
            task: 'ops/x',
          }),
        ]),
      )
      const mine = { conversation: 'orchestrator:u_1', project: null, task: null }
      await index.put(batchOf([said(3, 'retry the build', mine)]))
      const words = ['retry']
      expect(ns(await index.search({ words, limit: 9, conversations: ['agent:ops/x'] }))).toEqual([
        2,
      ])
      expect(ns(await index.search({ words, limit: 9, projects: ['pay', 'ops'] }))).toEqual([2, 1])
      expect(ns(await index.search({ words, limit: 9, projects: [] }))).toEqual([])
    })

    it('forgets one conversation, what one person said, or everything', async () => {
      const index = await fresh()
      await index.put(batchOf([said(1, 'hello from u_7', { kind: 'sent', author: 'u_7' })]))
      await index.put(batchOf([said(2, 'hello back', { author: 'tade' })]))
      await index.put(batchOf([said(3, 'hello there', { conversation: 'agent:pay/b' })]))
      await index.forget({ author: 'u_7' })
      expect(ns(await index.search({ words: ['hello'], limit: 9 }))).toEqual([3, 2])
      await index.forget({ conversation: 'agent:pay/b' })
      expect(await index.read('agent:pay/b')).toBeNull()
      expect(await index.read('agent:pay/fix')).not.toBeNull()
      expect(ns(await index.search({ words: ['hello'], limit: 9 }))).toEqual([2])
      await index.forget('everything')
      expect(await index.read('agent:pay/fix')).toBeNull()
      expect(await index.search({ words: ['hello'], limit: 9 })).toEqual([])
    })

    it('refuses a page with no bound', async () => {
      const index = await fresh()
      await expect(index.search({ words: ['x'], limit: 0 })).rejects.toThrow(/whole number/)
      await expect(index.search({ words: ['x'], limit: Number.POSITIVE_INFINITY })).rejects.toThrow(
        /whole number/,
      )
    })

    it('says it is closed, rather than answering that nothing was said', async () => {
      const index = await make()
      await index.put(batchOf([said(1, 'words')]))
      await index.close()
      await expect(index.search({ words: ['words'], limit: 1 })).rejects.toBeInstanceOf(
        SaidClosedError,
      )
      await expect(index.put(batchOf([said(2, 'more')]))).rejects.toBeInstanceOf(SaidClosedError)
      await expect(index.read('agent:pay/fix')).rejects.toBeInstanceOf(SaidClosedError)
      await expect(index.forget('everything')).rejects.toBeInstanceOf(SaidClosedError)
      await expect(index.projects()).rejects.toBeInstanceOf(SaidClosedError)
      await index.close()
    })

    if (opts.reopen) {
      const reopen = opts.reopen
      it('a durable index still holds what it was given once opened again', async () => {
        const index = await make()
        expect(index.capabilities.durable).toBe(true)
        await index.put(batchOf([said(1, 'kept across a restart')], { through: 8 }))
        const again = await reopen(index)
        open.push(again)
        expect(await again.read('agent:pay/fix')).toEqual({ record: 'r1', through: 8 })
        expect(ns(await again.search({ words: ['restart'], limit: 5 }))).toEqual([1])
      })
    }
  })
}
