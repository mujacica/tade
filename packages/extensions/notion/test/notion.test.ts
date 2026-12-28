import type { ExtensionWatch, ToolContext, WatchContext } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { FakeNotion } from '@tade/integrations-notion/fake'
import { copyOf, knowledgeDbPath, marked, openKnowledgeDb } from '@tade/knowledge'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { UNLINKED } from '../../../../test/fixtures/open-door.ts'
import { notionExtension, RUNG_FRESH_MS } from '../src/extension.ts'

// The Notion extension against the fake Notion (never a real workspace or
// token): the documents watch keeping the knowledge layer's copies, the door's
// rings, and the three tools — each copy said with when it was fetched.

extensionConformance(() => notionExtension, { env: { NOTION_TOKEN: 'ntn_fake_token' } })

const START = Date.parse('2026-12-13T10:00:00Z')

function world() {
  const notion = new FakeNotion()
  const home = tmp('tade-notion-')
  let now = START
  const base = {
    extension: 'notion',
    ...UNLINKED,
    settings: {} as Record<string, unknown>,
    projects: [{ name: 'shop', root: home }],
    project: () => ({ name: 'shop', root: home }),
    env: {},
    secret: (key: string) =>
      key === 'token' ? { value: notion.token, from: '$NOTION_TOKEN' } : null,
    fetch: notion.fetch,
    exec: async () => ({ code: 1, stdout: '', stderr: 'no programs here' }),
    home,
    now: () => now,
  }
  const watch = notionExtension.watches?.[0] as ExtensionWatch
  const look = (rang?: string[]) =>
    watch.check({
      ...base,
      watching: { name: 'shop', root: home },
      tade: null,
      input: {},
      since: null,
      turnedOn: new Date(START).toISOString(),
      ...(rang ? { rang } : {}),
      signal: new AbortController().signal,
    } satisfies WatchContext)
  const said: string[] = []
  const tool = (name: string, input: Record<string, unknown>) => {
    const found = notionExtension.tools?.find((one) => one.name === name)
    if (!found) throw new Error(`no ${name}`)
    return found.run(input, {
      ...base,
      caller: { kind: 'orchestrator' },
      progress: (text) => said.push(text),
      signal: new AbortController().signal,
      tade: null,
    } as ToolContext)
  }
  const brief = () => notionExtension.brief?.(base as never) ?? Promise.resolve([])
  return {
    notion,
    home,
    look,
    tool,
    brief,
    said,
    settings: base.settings,
    later(ms: number) {
      now += ms
    },
    copy: (id: string) => {
      const db = openKnowledgeDb(knowledgeDbPath(home))
      try {
        return copyOf(db, 'notion', id)
      } finally {
        db.close()
      }
    },
    marks: () => {
      const db = openKnowledgeDb(knowledgeDbPath(home))
      try {
        return marked(db, 'notion')
      } finally {
        db.close()
      }
    },
  }
}

describe('the documents watch', () => {
  it('is a standing look every half hour, rung by Notion’s page and data source deliveries, finding nothing to act on', () => {
    const watch = notionExtension.watches?.[0]
    expect(watch).toMatchObject({ id: 'documents', every: '30m', standing: true, offers: 'ask' })
    expect(watch?.doorbell?.source).toBe('notion')
    expect(watch?.doorbell?.events).toContain('page.content_updated')
    expect(watch?.agent).toBeUndefined()
  })

  it('copies what is shared, and a ring fetches the page it names before the next reconcile', async () => {
    const w = world()
    const id = w.notion.page('Ledger write path', 'payments POSTs /v2/entries')
    expect(await w.look()).toEqual({ found: [], read: [] })
    expect(w.copy(id)).toMatchObject({ title: 'Ledger write path', fetched: START })
    w.later(5 * 60_000)
    w.notion.edit(id, 'payments POSTs /v3/entries')
    expect(await w.look([id])).toEqual({ found: [], read: [id] })
    expect(w.copy(id)).toMatchObject({
      body: 'payments POSTs /v3/entries',
      fetched: START + 5 * 60_000,
    })
  })

  it('fetches a rung page once, though the delivery rings the watch in every project', async () => {
    const w = world()
    const id = w.notion.page('A', 'one')
    await w.look()
    w.later(60_000)
    w.notion.edit(id, 'two')
    await w.look([id])
    const asked = w.notion.asked.length
    w.later(RUNG_FRESH_MS - 1_000)
    await w.look([id])
    expect(w.notion.asked.length).toBe(asked)
    expect(w.marks()).toEqual([])
  })

  it('throws when Notion could not be listed and nothing was fetched, and keeps the copies', async () => {
    const w = world()
    const id = w.notion.page('A', 'kept')
    await w.look()
    w.later(30 * 60_000)
    w.notion.refuseNext('service_unavailable')
    await expect(w.look()).rejects.toThrow(/Notion could not be listed: .*service_unavailable/)
    expect(w.copy(id)?.body).toBe('kept')
  })

  it('says what it could not fetch, and tries it again next look', async () => {
    const w = world()
    const id = w.notion.page('A', 'one')
    await w.look()
    w.later(60_000)
    w.notion.refuseNext('internal_server_error')
    expect(await w.look([id])).toMatchObject({
      said: expect.stringMatching(/could not be fetched/),
    })
    expect(w.marks()).toEqual([id])
  })

  it('needs the connection’s token, and says where it goes', async () => {
    expect(
      notionExtension.ready?.({
        secret: () => null,
      } as never),
    ).toMatch(/NOTION_TOKEN/)
  })
})

describe('the tools', () => {
  it('notion_search finds a page by its words, with when it was fetched, as material', async () => {
    const w = world()
    const id = w.notion.page('Ledger write path', 'refunds settle over the internal queue')
    await w.look()
    w.later(12 * 60_000)
    const answer = await w.tool('notion_search', { query: 'settle queue' })
    expect(answer.text).toMatch(/material/)
    expect(answer.text).toContain('**Ledger write path** (fetched 12 min ago, edited')
    expect(answer.text).toContain(id)
    expect(answer.text).toMatch(/last read whole 12 min ago/)
    expect(answer.links?.[0]?.url).toMatch(/^https:\/\/www\.notion\.so\//)
    expect((await w.tool('notion_search', { query: 'nothing like it' })).text).toMatch(
      /No Notion page/,
    )
  })

  it('notion_page reads the copy whole, and fresh fetches it first', async () => {
    const w = world()
    const id = w.notion.page('Ledger write path', 'v1 words')
    await w.look()
    w.later(3 * 60 * 60_000)
    w.notion.edit(id, 'v2 words')
    const old = await w.tool('notion_page', {
      page: `https://www.notion.so/Ledger-${id.replace(/-/g, '')}`,
    })
    expect(old.text).toContain('v1 words')
    expect(old.said).toBe('Ledger write path, fetched 3 h ago')
    const fresh = await w.tool('notion_page', { page: id, fresh: true })
    expect(fresh.text).toContain('v2 words')
    expect(fresh.said).toBe('Ledger write path, fetched just now')
    await expect(w.tool('notion_page', { page: 'not a page' })).rejects.toThrow(/not a Notion page/)
    await expect(
      w.tool('notion_page', { page: '0123456789abcdef0123456789abcdef' }),
    ).rejects.toThrow(/no copy/)
  })

  it('notion_save is the orchestrator’s alone, needs the person’s words and a place, and saves once', async () => {
    const save = notionExtension.tools?.find((one) => one.name === 'notion_save')
    expect(save?.for).toEqual(['orchestrator'])
    const w = world()
    const research = w.notion.page('Research', 'answers go under here')
    await expect(w.tool('notion_save', { title: 'x', body: 'y', asked: '' })).rejects.toThrow(
      /only when the person asked/,
    )
    await expect(
      w.tool('notion_save', { title: 'x', body: 'y', asked: 'save it to Notion' }),
    ).rejects.toThrow(/where in Notion/)
    w.settings.save_under = research
    const asked = {
      title: 'payments → ledger',
      body: '1. HTTP\n2. Queue',
      asked: 'save that to Notion',
    }
    const first = await w.tool('notion_save', asked)
    expect(first.text).toMatch(/^Saved to Notion as “payments → ledger”: https:\/\//)
    await w.tool('notion_save', asked)
    expect(w.notion.savedUnder()).toEqual([
      { under: research, title: 'payments → ledger', body: '1. HTTP\n2. Queue' },
    ])
    // Read back by the next look, like any other page.
    expect(w.marks()).toEqual([(first.data as { id: string }).id])
  })
})

describe('the brief', () => {
  it('says nothing while Notion is read on time, and says so once it has fallen behind', async () => {
    const w = world()
    expect((await w.brief())[0]?.said).toMatch(/has not been read yet/)
    w.notion.page('A', 'words')
    await w.look()
    expect(await w.brief()).toEqual([])
    w.later(2 * 60 * 60_000)
    expect((await w.brief())[0]?.said).toBe(
      'Notion was last read whole 2 h ago; its 1 copy is behind.',
    )
  })
})
