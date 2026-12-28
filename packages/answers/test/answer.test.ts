import type { Door, Leaving } from '@tade/core'
import { ScriptedJudge } from '@tade/judge-scripted'
import { indexCommit, indexNotes, Mirror, openKnowledgeDb, putDoc } from '@tade/knowledge'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { OPEN_DOOR } from '../../../test/fixtures/open-door.ts'
import { answer } from '../src/answer.ts'
import { checkCitations, citationDoubt, citedIn, claimsOf } from '../src/citations.ts'
import { drafterConformance } from '../src/conformance.ts'
import { type DraftRequest, makeDrafter } from '../src/drafter.ts'
import { gather, identifiersOf, termsOf } from '../src/gather.ts'
import { GROUNDING, groundingDoubt } from '../src/grounding.ts'
import { money, replyOf } from '../src/reply.ts'

const open: Array<{ close(): void }> = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

/** Two repositories tied by a package, a route, a variable and a table, indexed. */
async function world() {
  const root = tmp('tade-answers-')
  const ledger = mkrepo()
  ledger.commit('ledger', {
    'package.json': '{"name":"@acme/ledger","version":"1.0.0"}\n',
    'src/server.ts':
      "export function listEntries() {}\napp.get('/ledger/entries/:id', listEntries)\nprocess.env.LEDGER_URL\n",
  })
  const payments = mkrepo()
  payments.commit('payments', {
    'package.json': '{"name":"payments","private":true,"dependencies":{"@acme/ledger":"1"}}\n',
    'src/pay.ts':
      'export class RefundWebhook {}\nconst r = await fetch(`http://ledger/ledger/entries/' +
      '$' +
      '{id}`)\nprocess.env.LEDGER_URL\n',
  })
  const db = openKnowledgeDb(':memory:')
  open.push(db)
  const l = await Mirror.ensure(root, 'acme/ledger', ledger.root)
  const p = await Mirror.ensure(root, 'acme/payments', payments.root)
  await indexCommit(db, l, ledger.head(), { now: 1 })
  await indexCommit(db, p, payments.head(), { now: 2 })
  return { db, ledger, payments }
}

const QUESTION = 'how does payments integrate with ledger?'
const SCOPE = ['acme/payments', 'acme/ledger']

/** A draft citing what it was handed: every excerpt, one claim each. */
const cites = (request: DraftRequest) => {
  const ns = [...request.prompt.matchAll(/^\[(\d+)\]/gm)].map((m) => m[1])
  return ns.map((n) => `- payments reaches ledger through this edge [${n}].`).join('\n')
}

describe('gathering, with no model', () => {
  it('numbers the edges between two repositories, each cited at both commits', async () => {
    const { db, ledger, payments } = await world()
    const g = gather(db, { question: QUESTION, scope: SCOPE })
    expect(g.integration).toBe(true)
    expect(g.edges).toBeGreaterThan(0)
    expect(g.heads).toEqual({ 'acme/payments': payments.head(), 'acme/ledger': ledger.head() })
    const edge = g.excerpts.find((e) => e.kind === 'edge')
    expect(edge?.cites).toHaveLength(2)
    expect(edge?.cites.every((c) => /^acme\/(ledger|payments)@[0-9a-f]{40}:/.test(c))).toBe(true)
    expect(g.excerpts.map((e) => e.n)).toEqual(g.excerpts.map((_, i) => i + 1))
  })

  it('names a repository it has never indexed rather than passing over it', async () => {
    const { db } = await world()
    const g = gather(db, { question: QUESTION, scope: ['acme/payments', 'acme/nowhere'] })
    expect(g.unindexed).toEqual(['acme/nowhere'])
    expect(g.edges).toBe(0)
  })

  it('puts what a person told Tade first, and never cuts it to fit', async () => {
    const { db } = await world()
    indexNotes(
      db,
      [
        {
          at: '2026-12-01T00:00:00Z',
          text: 'payments talks to ledger over the queue, not HTTP',
          by: 'u_1',
          scope: null,
        } as never,
      ],
      1,
    )
    const g = gather(db, { question: QUESTION, scope: SCOPE, chars: 10 })
    expect(g.excerpts[0]?.kind).toBe('note')
    expect(g.excerpts[0]?.text).toBe('payments talks to ledger over the queue, not HTTP')
    // Everything else was over the bound, and is counted rather than dropped in silence.
    expect(Object.values(g.cut).reduce((a, b) => a + (b ?? 0), 0)).toBeGreaterThan(0)
  })

  it('finds a page by its words, a personal note only for its owner, and a symbol the question names', async () => {
    const { db } = await world()
    putDoc(
      db,
      {
        key: 'page:x',
        kind: 'page',
        title: 'Ledger write path',
        body: 'Entries are written by the ledger service.',
        source: 'notion:abc@2026-11-12',
      },
      1,
    )
    putDoc(
      db,
      {
        key: 'note:mine',
        kind: 'note',
        title: 'Mine',
        body: 'ledger entries are signed',
        source: 'note:1',
        owner: 'u_2',
      },
      1,
    )
    const asOther = gather(db, {
      question: 'ledger entries written RefundWebhook',
      scope: SCOPE,
      as: 'u_1',
    })
    expect(
      asOther.excerpts.some((e) => e.kind === 'page' && e.cites[0] === 'notion:abc@2026-11-12'),
    ).toBe(true)
    expect(asOther.excerpts.some((e) => e.kind === 'note')).toBe(false)
    expect(asOther.excerpts.some((e) => e.kind === 'symbol' && e.title === 'RefundWebhook')).toBe(
      true,
    )
    const asOwner = gather(db, { question: 'ledger entries signed', scope: SCOPE, as: 'u_2' })
    expect(asOwner.excerpts.some((e) => e.kind === 'note')).toBe(true)
  })

  it('gathers only what its asker may read, and counts what it left out without naming it', async () => {
    const { db } = await world()
    putDoc(
      db,
      {
        key: 'page:ledger',
        kind: 'page',
        title: 'Ledger entries',
        body: 'ledger entries are written in one transaction',
        source: 'acme/ledger@abc:src/server.ts#1',
      },
      1,
    )
    putDoc(
      db,
      {
        key: 'note:shared:ledger:1:u_1',
        kind: 'note',
        title: 'Note on ledger',
        body: 'ledger entries are audited weekly',
        source: 'note:1',
      },
      1,
    )
    putDoc(
      db,
      {
        key: 'note:shared:*:2:u_1',
        kind: 'note',
        title: 'Note',
        body: 'ledger entries go through review',
        source: 'note:2',
      },
      1,
    )
    putDoc(
      db,
      {
        key: 'repo:acme/ledger:docs/adr/0001.md',
        kind: 'document',
        title: 'acme/ledger: docs/adr/0001.md',
        body: 'ledger entries are immutable',
        source: 'acme/ledger@abc:docs/adr/0001.md',
      },
      1,
    )
    const all = gather(db, { question: 'ledger entries', scope: SCOPE })
    expect(all.withheld).toBe(0)
    expect(all.excerpts.some((e) => e.kind === 'document')).toBe(true)
    const narrowed = gather(db, {
      question: 'ledger entries',
      scope: SCOPE,
      readable: { repo: (repo) => repo !== 'acme/ledger', project: (p) => p !== 'ledger' },
    })
    const cited = narrowed.excerpts.flatMap((e) => e.cites).join(' ')
    expect(cited).not.toMatch(/acme\/ledger/)
    expect(narrowed.edges).toBe(0)
    expect(narrowed.heads).not.toHaveProperty('acme/ledger')
    // The organisation's note is everybody's; the ledger project's is not.
    expect(narrowed.excerpts.some((e) => e.cites[0] === 'note:2')).toBe(true)
    expect(narrowed.excerpts.some((e) => e.cites[0] === 'note:1')).toBe(false)
    // A repository's own doc is the repository's, not everybody's like a Notion copy.
    expect(narrowed.excerpts.some((e) => e.kind === 'document')).toBe(false)
    // One repository in scope, the page, its doc and the project note: counted, never named.
    expect(narrowed.withheld).toBe(4)
    const reply = replyOf(
      {
        kind: 'research',
        question: 'q',
        why: 'nothing here',
        draft: null,
        unindexed: [],
        withheld: narrowed.withheld,
        steps: [],
        usd: 0,
        whole: true,
      },
      'a1',
    )
    expect(reply).toMatch(/4 things you may not read on this server were left out/)
    expect(reply).not.toMatch(/ledger/)
  })

  it('looks for the words that matter, and the ones that read as code', () => {
    expect(termsOf('How does payments integrate with ledger over the queue?')).toEqual([
      'payments',
      'ledger',
      'over',
      'queue',
    ])
    expect(identifiersOf('why does RefundWebhook call ledger_client and handle')).toEqual([
      'RefundWebhook',
      'ledger_client',
    ])
  })
})

describe('citations, read with no model', () => {
  const excerpts = [
    { n: 1, kind: 'edge' as const, cites: ['a/b@abc1234:x.ts#1'], title: 't', text: 'x' },
    { n: 2, kind: 'note' as const, cites: ['note:1'], title: 't', text: 'y' },
  ]

  it('reads the numbers cited, each once, and the claims', () => {
    expect(citedIn('one [1] and two [2, 1] and [3]')).toEqual([1, 2, 3])
    expect(
      claimsOf(
        'Two ways:\n1. HTTP posts entries to ledger [1].\n```\ncode here is not a claim\n```\n# Heading',
      ),
    ).toEqual(['HTTP posts entries to ledger [1].'])
  })

  it('doubts a draft that invents a source, cites nothing, or leaves a claim uncited', () => {
    expect(citationDoubt(checkCitations('Ledger serves the entries route [3].', excerpts))).toMatch(
      /never given/,
    )
    expect(
      citationDoubt(checkCitations('Ledger serves the entries route here.', excerpts)),
    ).toMatch(/cites nothing/)
    expect(
      citationDoubt(
        checkCitations(
          'Ledger serves the entries route [1]. Payments also retries forever on failure.',
          excerpts,
        ),
      ),
    ).toMatch(/1 of its 2 claims/)
    expect(
      citationDoubt(
        checkCitations(
          'Ledger serves the entries route [1]. The queue carries refunds [2].',
          excerpts,
        ),
      ),
    ).toBeNull()
  })
})

describe('the cascade, end to end (design §5.4)', () => {
  it('posts the cheap draft when Jev finds it grounded, for about half a cent', async () => {
    const { db } = await world()
    const drafter = makeDrafter('scripted', { answers: { cheap: cites, dear: cites } }, OPEN_DOOR)
    const judge = new ScriptedJudge({ answers: { supported: 0.95, answers: 0.9, contradict: 0.1 } })
    const got = await answer({
      gathered: gather(db, { question: QUESTION, scope: SCOPE }),
      drafter,
      judge,
      signal: new AbortController().signal,
    })
    expect(got.kind).toBe('answered')
    if (got.kind !== 'answered') return
    expect(got.escalated).toBe(false)
    expect(got.confidence).toBe('high')
    expect(got.model).toBe('claude-haiku-5-5')
    expect(got.sources.every((s) => /^\[\d+\] acme\//.test(s))).toBe(true)
    expect(got.steps.map((s) => s.step)).toEqual(['draft', 'judge'])
    expect(got.usd).toBeLessThan(0.01)
    const reply = replyOf(got, 'a_test')
    expect(reply).toMatch(/Sources \(at acme\/payments@[0-9a-f]{7}, acme\/ledger@[0-9a-f]{7}\)/)
    expect(reply).toMatch(/confidence: high · [\d.]+¢ · claude-haiku-5-5 · answer a_test/)
    expect(reply).toMatch(/\[Go deeper\] \[Correct this\]/)
    // Save to Notion sits between them, and only where there is a Notion to save to.
    expect(reply).not.toContain('Save to Notion')
    expect(replyOf(got, 'a_test', { notion: true })).toMatch(
      /\[Go deeper\] \[Save to Notion\] \[Correct this\]$/,
    )
  })

  it('re-drafts dear on doubt, and checks the dear draft too', async () => {
    const { db } = await world()
    const drafter = makeDrafter(
      'scripted',
      {
        answers: { cheap: 'Payments probably uses some API somewhere.', dear: cites },
      },
      OPEN_DOOR,
    )
    const judge = new ScriptedJudge({ answers: { supported: 0.9, answers: 0.9, contradict: 0.7 } })
    const got = await answer({
      gathered: gather(db, { question: QUESTION, scope: SCOPE }),
      drafter,
      judge,
      signal: new AbortController().signal,
    })
    expect(got.kind).toBe('answered')
    if (got.kind !== 'answered') return
    expect(got.escalated).toBe(true)
    // The cheap draft cited nothing, so it was doubted with no judge paid to agree.
    expect(got.why).toMatch(/doubted the cheaper step at 1\.00/)
    expect(got.model).toBe('claude-sonnet-5-5')
    expect(got.steps.map((s) => `${s.step}${s.tier ? `:${s.tier}` : ''}`)).toEqual([
      'draft:cheap',
      'judge',
      'draft:dear',
      'judge',
    ])
    expect(replyOf(got, 'a_1')).toMatch(/sources disagree/)
  })

  it('hands it to research when even the dear draft is doubted', async () => {
    const { db } = await world()
    const drafter = makeDrafter('scripted', { answers: { cheap: cites, dear: cites } }, OPEN_DOOR)
    const judge = new ScriptedJudge({ answers: { supported: 0.2, answers: 0.9, contradict: 0 } })
    const got = await answer({
      gathered: gather(db, { question: QUESTION, scope: SCOPE }),
      drafter,
      judge,
      signal: new AbortController().signal,
    })
    expect(got.kind).toBe('research')
    if (got.kind !== 'research') return
    expect(got.why).toMatch(/even the dearer draft was doubted/)
    expect(got.draft).not.toBeNull()
    expect(replyOf(got, 'a_2')).toMatch(/wants research/)
  })

  it('sends a question about two repositories with no edges between them to research, spending nothing', async () => {
    const { db } = await world()
    const drafter = makeDrafter('scripted', { answers: { cheap: cites, dear: cites } }, OPEN_DOOR)
    const got = await answer({
      gathered: { ...gather(db, { question: QUESTION, scope: SCOPE }), edges: 0 },
      drafter,
      judge: null,
      signal: new AbortController().signal,
    })
    expect(got).toMatchObject({ kind: 'research', usd: 0, steps: [] })
    expect(got.kind === 'research' && got.why).toMatch(/no edges between/)
  })

  it('with no judge takes the dear step and says the answer was not checked', async () => {
    const { db } = await world()
    const drafter = makeDrafter('scripted', { answers: { cheap: cites, dear: cites } }, OPEN_DOOR)
    const got = await answer({
      gathered: gather(db, { question: QUESTION, scope: SCOPE }),
      drafter,
      judge: null,
      signal: new AbortController().signal,
    })
    expect(got.kind).toBe('answered')
    if (got.kind !== 'answered') return
    expect(got.confidence).toBe('unchecked')
    expect(got.steps.map((s) => s.tier)).toEqual(['dear'])
    expect(replyOf(got, 'a_3')).toMatch(/not checked — no judge to read the cheaper step/)
  })

  it('asks before spending past what an answer may without asking', async () => {
    const { db } = await world()
    const drafter = makeDrafter(
      'scripted',
      {
        answers: { cheap: 'no citations at all here', dear: cites },
      },
      OPEN_DOOR,
    )
    const judge = new ScriptedJudge({ otherwise: 0.9 })
    const got = await answer({
      gathered: gather(db, { question: QUESTION, scope: SCOPE }),
      drafter,
      judge,
      budgetUsd: 0,
      signal: new AbortController().signal,
    })
    expect(got.kind).toBe('ask')
  })

  it('says a cost it could not price is a floor, and never nought', () => {
    expect(money(0.006, true)).toBe('0.6¢')
    expect(money(0.54, true)).toBe('$0.54')
    expect(money(0.006, false)).toBe('≥ 0.6¢')
    expect(money(0, false)).toBe('cost unknown')
  })

  it('reads a judge that cannot answer as doubt, and grounding asks the three questions', async () => {
    const { db } = await world()
    const g = gather(db, { question: QUESTION, scope: SCOPE })
    const body = cites({ prompt: g.excerpts.map((e) => `[${e.n}] x`).join('\n') } as DraftRequest)
    const grounded = await groundingDoubt(
      new ScriptedJudge({ answers: { supported: 0.7, answers: 0.95, contradict: 0.2 } }),
      QUESTION,
      body,
      g.excerpts,
      new AbortController().signal,
    )
    expect(grounded.p).toBeCloseTo(0.3)
    expect(grounded.contradict).toBe(0.2)
    expect(GROUNDING.map((q) => q.id)).toEqual(['supported', 'answers', 'contradict'])
    const refused = await answer({
      gathered: g,
      drafter: makeDrafter('scripted', { answers: { cheap: cites, dear: cites } }, OPEN_DOOR),
      judge: new ScriptedJudge({ refuse: { message: 'overloaded' } }),
      signal: new AbortController().signal,
    })
    // Neither draft could be checked: the dear one was taken, and said to be unchecked.
    expect(refused.kind === 'answered' && refused.confidence).toBe('unchecked')
  })
})

/** Something that answers like the Messages API, on a fake `fetch`. */
function messagesFetch(status = 200): typeof fetch {
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { model: string }
    if (status !== 200)
      return new Response(JSON.stringify({ type: 'error', error: { message: 'overloaded' } }), {
        status,
      })
    return new Response(
      JSON.stringify({
        model: body.model,
        content: [{ type: 'text', text: 'It posts entries [1].' }],
        usage: { input_tokens: 30_000, output_tokens: 1_000 },
      }),
      { status: 200 },
    )
  }) as typeof fetch
}

drafterConformance(
  'messages',
  () =>
    makeDrafter(
      'messages',
      { base: 'http://proxy', key: 'lent', fetch: messagesFetch() },
      OPEN_DOOR,
    ),
  {
    refused: () =>
      makeDrafter(
        'messages',
        { base: 'http://proxy', key: 'lent', fetch: messagesFetch(529) },
        OPEN_DOOR,
      ),
    unset: () => makeDrafter('messages', {}, OPEN_DOOR),
  },
)

drafterConformance(
  'scripted',
  () => makeDrafter('scripted', { answers: { cheap: 'a [1]', dear: 'b [1]' } }, OPEN_DOOR),
  { refused: () => makeDrafter('scripted', {}, OPEN_DOOR) },
)

describe('the Messages drafter', () => {
  it('sends the lend its key, and prices Haiku at the dated list price', async () => {
    const seen: Record<string, string>[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      seen.push({ url, ...(init.headers as Record<string, string>) })
      return messagesFetch()(url, init)
    }) as typeof fetch
    const drafter = makeDrafter(
      'messages',
      { base: 'http://proxy/', key: 'lent', fetch: fetcher },
      OPEN_DOOR,
    )
    const draft = await drafter.draft({
      tier: 'cheap',
      system: 's',
      prompt: 'p',
      maxTokens: 10,
      signal: new AbortController().signal,
    })
    expect(seen[0]).toMatchObject({ url: 'http://proxy/v1/messages', 'x-api-key': 'lent' })
    // 0.03 M in × $0.10 + 0.001 M out × $0.50 (design §5.4's worked cost).
    expect(draft.usd).toBeCloseTo(0.0035, 6)
    const bearer = makeDrafter(
      'messages',
      { base: 'http://proxy', bearer: 'or', fetch: fetcher },
      OPEN_DOOR,
    )
    await bearer.draft({
      tier: 'dear',
      system: 's',
      prompt: 'p',
      maxTokens: 10,
      signal: new AbortController().signal,
    })
    expect(seen[1]?.authorization).toBe('Bearer or')
  })
})

describe('a draft and the door', () => {
  it('says which projects are in it, and is not sent where the door says no', async () => {
    const asked: Leaving[] = []
    const sent: string[] = []
    const door = (no: string | null): Door => ({
      inUse: () => true,
      why: async (leaving) => {
        asked.push(leaving)
        return no
      },
      pass: async () => {},
    })
    const fetcher = (async (url: string, init: RequestInit) => {
      sent.push(url)
      return messagesFetch()(url, init)
    }) as typeof fetch
    const made = (no: string | null) =>
      makeDrafter(
        'messages',
        { base: 'http://proxy', key: 'k', fetch: fetcher, called: 'the key' },
        door(no),
      )
    const request = {
      tier: 'cheap' as const,
      system: 's',
      prompt: 'p',
      maxTokens: 10,
      signal: new AbortController().signal,
    }
    await expect(
      made('no.').draft({ ...request, about: { projects: ['ledger'] } }),
    ).rejects.toThrow('Not sent. no.')
    await expect(made('no.').draft(request)).rejects.toThrow('Not sent. no.')
    expect(sent).toEqual([])
    expect(asked).toEqual([
      { projects: ['ledger'], to: { service: 'the key' } },
      { projects: [], to: { service: 'the key' } },
    ])
    await made(null).draft(request)
    expect(sent).toHaveLength(1)
  })
})
