import { DocumentSourceRefused } from '@tade/integrations-core'
import { describe, expect, it } from 'vitest'
import { NotionApi } from '../src/api.ts'
import { FAKE_NOTION, FakeNotion } from '../src/fake.ts'
import { NotionDocuments, notionId } from '../src/source.ts'

// What the suite does not ask of every source, asked of Notion: its pacing,
// a rate limit that does not clear, its ids however they are spelt, and a
// table read as a document. Against the fake Notion, never a real one.

function counted(notion: FakeNotion, start = 0) {
  let now = start
  const waits: number[] = []
  return {
    waits,
    opts: {
      token: notion.token,
      base: FAKE_NOTION,
      fetch: notion.fetch,
      clock: () => now,
      sleep: async (ms: number) => {
        waits.push(ms)
        now += ms
      },
    },
  }
}

describe('Notion’s API', () => {
  it('waits its turn: three requests a second, each behind the one before', async () => {
    const notion = new FakeNotion()
    const { waits, opts } = counted(notion)
    const api = new NotionApi(opts)
    for (let n = 0; n < 4; n++) await api.call('POST', '/search', {})
    expect(waits.map(Math.round)).toEqual([333, 333, 333])
  })

  it('waits out a rate limit by its Retry-After, and refuses one that does not clear', async () => {
    const notion = new FakeNotion()
    const { waits, opts } = counted(notion)
    const api = new NotionApi({ ...opts, perSecond: 1000 })
    notion.limitNext(2)
    await api.call('POST', '/search', {})
    expect(waits.filter((ms) => ms === 1000)).toHaveLength(2)
    notion.limitNext(10)
    const refused = await api.call('POST', '/search', {}).then(
      () => null,
      (cause: unknown) => cause,
    )
    expect(refused).toBeInstanceOf(DocumentSourceRefused)
    expect((refused as DocumentSourceRefused).said).toBe('rate_limited')
  })

  it('says a token Notion does not know in Notion’s own word', async () => {
    const notion = new FakeNotion()
    const api = new NotionApi({ ...counted(notion).opts, token: 'ntn_wrong' })
    await expect(api.call('POST', '/search', {})).rejects.toMatchObject({ said: 'unauthorized' })
  })

  it('says a Notion that cannot be reached as that, never as nothing there', async () => {
    const api = new NotionApi({
      token: 'ntn_x',
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
      sleep: async () => {},
    })
    await expect(api.call('POST', '/search', {})).rejects.toMatchObject({ said: 'unreachable' })
  })
})

describe('Notion as documents', () => {
  it('keeps ids lowercase and dashed, from a link, bare hex or a dashed id', () => {
    const id = '153104cd-477e-809d-8dc4-ff2d96ae3090'
    expect(
      notionId('https://www.notion.so/acme/Ledger-write-path-153104CD477E809D8DC4FF2D96AE3090'),
    ).toBe(id)
    expect(notionId('153104cd477e809d8dc4ff2d96ae3090?pvs=4')).toBe(id)
    expect(notionId(id.toUpperCase())).toBe(id)
    expect(notionId('Ledger write path')).toBeNull()
  })

  it('reads a table as its description and its columns, its rows being pages', async () => {
    const notion = new FakeNotion()
    const table = notion.table('Services', { Name: 'title', 'On call': 'people' }, 'Who owns what')
    const source = new NotionDocuments(counted(notion).opts)
    const listed = await source.list()
    expect(listed).toEqual([{ id: `ds:${table}`, kind: 'table', edited: expect.any(Number) }])
    const doc = await source.fetch(`ds:${table}`)
    expect(doc?.title).toBe('Services')
    expect(doc?.body).toContain('Who owns what')
    expect(doc?.body).toContain('| On call | people |')
    notion.trash(table)
    expect(await source.fetch(`ds:${table}`)).toBeNull()
    expect(await source.fetch('not an id')).toBeNull()
  })

  it('lists every page of a long search, and only once each', async () => {
    const notion = new FakeNotion()
    for (let n = 0; n < 230; n++) notion.page(`P${n}`, `words ${n}`)
    const source = new NotionDocuments(counted(notion).opts)
    const listed = await source.list()
    expect(new Set(listed.map((one) => one.id)).size).toBe(230)
    expect(notion.asked.filter((one) => one === 'POST /search')).toHaveLength(3)
  })

  it('refuses to save anywhere but under a page', async () => {
    const source = new NotionDocuments(counted(new FakeNotion()).opts)
    await expect(source.save({ under: 'nowhere', title: 't', body: 'b' }, 'k')).rejects.toThrow(
      /not a Notion page/,
    )
  })
})
