import type { TadeEvent } from '@tade/core'
import { READ_MOST } from '@tade/protocol/place'
import { ReviewsSaid, TreePieceSaid } from '@tade/protocol/trees'
import { UsageSaid } from '@tade/protocol/usage'
import { NOTHING, noTreePiece, type TreePiece, type WebTrees } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { spendView } from '../../src/spend.ts'
import { pieceSaid, treeReads } from '../../src/wire/tree-reads.ts'
import { usageReads, usageSaid } from '../../src/wire/usage-reads.ts'

// The `tree` and `usage` reads as a device is sent them: the trees half's and
// the Spend panel's own answers, fitted to one frame without being made wrong.

/** How many bytes an answer is once it rides in a frame, as `readHere` measures it. */
const bytes = (body: string) => new TextEncoder().encode(JSON.stringify(body)).length

const piece = (words: string, over: Partial<TreePiece> = {}): TreePiece => ({
  ...noTreePiece(null),
  words,
  from: 0,
  next: null,
  mark: 'm1',
  bytes: words.length,
  ...over,
})

describe('a piece of a log or a patch, as a device is sent it', () => {
  it('is the whole piece where it fits, and the machine’s next where there is more', () => {
    const said = pieceSaid(piece('a\nb\n', { next: 4 }), 0, READ_MOST)
    expect(said).toMatchObject({ words: 'a\nb\n', skip: 0, next: { from: 4, skip: 0 }, cut: 0 })
    expect(TreePieceSaid.parse(said)).toEqual(said)
  })

  it('cuts at a line’s end to fit a frame, and carries on from the lines already sent', () => {
    // Quotes escape twice in a frame: a piece that fits the machine’s bytes need not fit one frame.
    const line = `${'"'.repeat(99)}\n`
    const whole = line.repeat(400)
    const first = pieceSaid(piece(whole, { next: 40_000 }), 0, READ_MOST)
    expect(first.words.endsWith('\n')).toBe(true)
    expect(first.next).not.toBeNull()
    expect(first.next?.from).toBe(0)
    const sent = first.next?.skip ?? 0
    expect(sent).toBeGreaterThan(0)
    expect(bytes(JSON.stringify(first))).toBeLessThanOrEqual(READ_MOST)
    // Asked again from there, the rest of the machine’s piece, then its own next.
    let words = first.words
    let at = first.next
    while (at !== null && at.from === 0) {
      const more = pieceSaid(piece(whole, { next: 40_000 }), at.skip, READ_MOST)
      words += more.words
      at = more.next
    }
    expect(words).toBe(whole)
    expect(at).toEqual({ from: 40_000, skip: 0 })
  })

  it('cuts one line too long for a frame, and counts what was not sent', () => {
    const long = 'x'.repeat(200_000)
    const said = pieceSaid(piece(long), 0, READ_MOST)
    expect(said.cut).toBe(long.length - said.words.length)
    expect(said.cut).toBeGreaterThan(0)
    expect(bytes(JSON.stringify(said))).toBeLessThanOrEqual(READ_MOST)
  })

  it('says why there is none in the page’s own words', () => {
    expect(pieceSaid(noTreePiece('not kept'), 0, READ_MOST).why).toBe('only its end was kept')
  })
})

describe('the tree read over the trees half', () => {
  const asked: { kind: string; wanted: unknown }[] = []
  const many = Array.from({ length: 300 }, (_, n) => ({
    number: n + 1,
    said: `#${n + 1}`,
    title: 'x'.repeat(900),
    url: 'https://github.com/acme/app/pull/1',
    author: 'amir',
    mine: true,
    waitingOnYou: false,
    state: 'open',
    checks: 'pass',
    decision: '',
    conflicts: false,
    blocked: '',
    branch: 'b',
    base: 'main',
    task: '',
    opened: '2026-12-01',
    updated: '2026-12-02',
  }))
  const trees: WebTrees = {
    async read(kind, wanted) {
      asked.push({ kind, wanted })
      if (kind === 'reviews') return { ...NOTHING.reviews(null), reviews: many } as never
      return NOTHING[kind]('none') as never
    },
  }
  const reads = treeReads(() => trees)

  it('asks the half by the route’s own query, the tree named by the task', async () => {
    asked.length = 0
    await reads.read('app/a', 'kind=log&check=tests&log=r1', READ_MOST)
    expect(asked[0]).toMatchObject({
      kind: 'log',
      wanted: { project: 'app', task: 'app/a', check: 'tests', log: 'r1', from: 0, end: null },
    })
  })

  it('keeps the first rows that fit a frame, and counts the rest', async () => {
    const body = (await reads.read('app', 'kind=reviews', READ_MOST)) ?? ''
    expect(bytes(body)).toBeLessThanOrEqual(READ_MOST)
    const said = ReviewsSaid.parse(JSON.parse(body))
    expect(said.reviews[0]?.number).toBe(1)
    expect(said.reviews.length + said.more).toBe(many.length)
  })

  it('refuses what the route would, and a tree named in the query', async () => {
    for (const [task, query] of [
      ['app', 'kind=folder&path=a'],
      ['app', 'kind=source&path=a&from=x'],
      ['app', 'kind=source&path=a&was=nope'],
      ['app', 'kind=checks&project=app'],
      ['app/a', 'kind=reviews'],
      ['app/a', 'kind=checks&skip=2'],
      ['app/a', 'kind=log&check=t&log=../x'],
    ])
      expect(await reads.read(task as string, query as string, READ_MOST), query).toBeNull()
  })

  it('says why where the window reads no trees', async () => {
    const body = (await treeReads(() => undefined).read('app/a', 'kind=checks', READ_MOST)) ?? ''
    expect(JSON.parse(body).why).toBe('this Tade does not read it')
  })
})

describe('the usage read over the Spend panel’s fold', () => {
  const NOW = Date.parse('2026-12-30T12:00:00.000Z')
  const usage = (n: number, task: string, model: string, usd: number | null): TadeEvent =>
    ({
      seq: n,
      ts: new Date(NOW - n * 3_600_000).toISOString(),
      type: 'usage',
      urgency: 'routine',
      task,
      lane: null,
      run: `r${n}`,
      detail: {
        model,
        harness: 'pi',
        tokens: 1000 * n,
        ...(usd === null ? {} : { usd, priced: 'exact' }),
      },
    }) as TadeEvent
  const events = [
    usage(1, 'app/a', 'opus', 2),
    usage(2, 'app/b', 'sonnet', 1),
    usage(3, 'web/c', 'opus', null),
  ]
  const fold = (
    window: Parameters<typeof spendView>[1]['window'],
    by: Parameters<typeof spendView>[1]['by'],
  ) =>
    spendView(events, {
      window,
      by,
      now: NOW,
      openedAt: NOW - 3_600_000,
      projects: ['app', 'web'],
      budgets: {},
    })

  it('is the panel’s own figures, under the protocol’s names for its tabs', async () => {
    const seen: string[] = []
    const reads = usageReads((window, by) => {
      seen.push(`${window}/${by}`)
      return fold(window, by)
    })
    const said = UsageSaid.parse(
      JSON.parse((await reads.read('window=7d&by=project', READ_MOST)) ?? '{}'),
    )
    expect(seen).toEqual(['week/project'])
    const panel = fold('week', 'project')
    expect(said.tokens).toBe(panel.tokens)
    expect(said.usd).toBe(panel.usd)
    expect(said.rows.map((one) => [one.label, one.tokens])).toEqual(
      panel.rows.map((one) => [one.label, one.tokens]),
    )
    expect(said.windows.find((one) => one.id === '7d')?.label).toBe('7 days')
    expect(said.over).toBe('in 7 days')
  })

  it('asks the first tab where nothing is said, and refuses a tab the panel has not', async () => {
    const seen: string[] = []
    const reads = usageReads((window, by) => {
      seen.push(`${window}/${by}`)
      return fold(window, by)
    })
    await reads.read('', READ_MOST)
    expect(seen).toEqual(['week/agent'])
    expect(await reads.read('window=year', READ_MOST)).toBeNull()
    expect(await reads.read('by=harness', READ_MOST)).toBeNull()
  })

  it('says why before the journal is read, with no cost to draw as nought', () => {
    const said = usageSaid('30d', 'model', null)
    expect(said.why).toBeTruthy()
    expect(said.hasCost).toBe(false)
    expect(said.priced).toBe('none')
  })
})
