import type { ExtensionWatch, ToolContext, WatchContext } from '@tade/extensions-core'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { FakeConfluence } from '@tade/integrations-confluence/fake'
import { copyOf, knowledgeDbPath, marked, openKnowledgeDb } from '@tade/knowledge'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { UNLINKED } from '../../../../test/fixtures/open-door.ts'
import { confluenceExtension } from '../src/extension.ts'

// The Confluence extension against the fake Confluence (never a real site or
// token): the documents watch keeping the knowledge layer's copies with no
// doorbell, and the three tools — each copy said with when it was fetched.

extensionConformance(() => confluenceExtension, {
  env: {
    CONFLUENCE_SITE: 'https://confluence.fake',
    CONFLUENCE_EMAIL: 'tade@example.com',
    CONFLUENCE_API_TOKEN: 'ATATT-fake-token',
  },
})

const START = Date.parse('2026-12-13T10:00:00Z')

function world(opts: { env?: Record<string, string> } = {}) {
  const confluence = new FakeConfluence()
  const home = tmp('tade-confluence-')
  let now = START
  const base = {
    extension: 'confluence',
    ...UNLINKED,
    settings: { site: confluence.site, email: confluence.email } as Record<string, unknown>,
    projects: [{ name: 'shop', root: home }],
    project: () => ({ name: 'shop', root: home }),
    env: opts.env ?? {},
    secret: (key: string) =>
      key === 'token' ? { value: confluence.token, from: '$CONFLUENCE_API_TOKEN' } : null,
    fetch: confluence.fetch,
    exec: async () => ({ code: 1, stdout: '', stderr: 'no programs here' }),
    home,
    now: () => now,
  }
  const watch = confluenceExtension.watches?.[0] as ExtensionWatch
  const look = () =>
    watch.check({
      ...base,
      watching: { name: 'shop', root: home },
      tade: null,
      input: {},
      since: null,
      turnedOn: new Date(START).toISOString(),
      signal: new AbortController().signal,
    } satisfies WatchContext)
  const said: string[] = []
  const tool = (name: string, input: Record<string, unknown>) => {
    const found = confluenceExtension.tools?.find((one) => one.name === name)
    if (!found) throw new Error(`no ${name}`)
    return found.run(input, {
      ...base,
      caller: { kind: 'orchestrator' },
      progress: (text) => said.push(text),
      signal: new AbortController().signal,
      tade: null,
    } as ToolContext)
  }
  const brief = () => confluenceExtension.brief?.(base as never) ?? Promise.resolve([])
  const db = <T>(read: (db: ReturnType<typeof openKnowledgeDb>) => T): T => {
    const opened = openKnowledgeDb(knowledgeDbPath(home))
    try {
      return read(opened)
    } finally {
      opened.close()
    }
  }
  return {
    confluence,
    home,
    look,
    tool,
    brief,
    said,
    settings: base.settings,
    later(ms: number) {
      now += ms
    },
    copy: (id: string) => db((open) => copyOf(open, 'confluence', id)),
    marks: () => db((open) => marked(open, 'confluence')),
  }
}

describe('the documents watch', () => {
  it('is a standing look every half hour with no doorbell, finding nothing to act on', () => {
    const watch = confluenceExtension.watches?.[0]
    expect(watch).toMatchObject({ id: 'documents', every: '30m', standing: true, offers: 'ask' })
    expect(watch?.doorbell).toBeUndefined()
    expect(watch?.agent).toBeUndefined()
  })

  it('copies what the account can read, as Markdown, and the next reconcile finds an edit', async () => {
    const w = world()
    const id = w.confluence.page(
      'Ledger write path',
      '<p>payments POSTs <code>/v2/entries</code></p>',
    )
    expect(await w.look()).toEqual({ found: [] })
    expect(w.copy(id)).toMatchObject({
      title: 'Ledger write path',
      body: 'payments POSTs `/v2/entries`',
      fetched: START,
    })
    w.later(5 * 60_000)
    w.confluence.edit(id, '<p>payments POSTs /v3/entries</p>')
    // Not due yet: no delivery says it changed, so the copy waits for the reconcile.
    await w.look()
    expect(w.copy(id)?.body).toBe('payments POSTs `/v2/entries`')
    w.later(30 * 60_000)
    await w.look()
    expect(w.copy(id)).toMatchObject({ body: 'payments POSTs /v3/entries' })
  })

  it('keeps what it could not render with the copy', async () => {
    const w = world()
    const id = w.confluence.page(
      'Board',
      '<p>see below</p><ac:structured-macro ac:name="roadmap"/>',
    )
    await w.look()
    expect(w.copy(id)?.partial).toBe('1 macro Confluence keeps that Tade cannot render')
  })

  it('throws when Confluence could not be listed and nothing was fetched, and keeps the copies', async () => {
    const w = world()
    const id = w.confluence.page('A', '<p>kept</p>')
    await w.look()
    w.later(30 * 60_000)
    w.confluence.refuseNext('SERVICE_UNAVAILABLE')
    await expect(w.look()).rejects.toThrow(/Confluence could not be listed: .*SERVICE_UNAVAILABLE/)
    expect(w.copy(id)?.body).toBe('kept')
  })

  it('says what it could not fetch, and tries it again next look', async () => {
    const w = world()
    const id = w.confluence.page('A', '<p>one</p>')
    const fetching: typeof fetch = async (input, init) => {
      if (String(input).includes(`/pages/${id}?`)) w.confluence.refuseNext('INTERNAL_SERVER_ERROR')
      return w.confluence.fetch(input, init)
    }
    const watch = confluenceExtension.watches?.[0] as ExtensionWatch
    const result = await watch.check({
      extension: 'confluence',
      ...UNLINKED,
      settings: { site: w.confluence.site, email: w.confluence.email },
      projects: [],
      project: () => ({ name: 'shop', root: w.home }),
      env: {},
      secret: () => ({ value: w.confluence.token, from: 'config.yaml' }),
      fetch: fetching,
      exec: async () => ({ code: 1, stdout: '', stderr: '' }),
      home: w.home,
      now: () => START,
      watching: { name: 'shop', root: w.home },
      tade: null,
      input: {},
      since: null,
      turnedOn: new Date(START).toISOString(),
      signal: new AbortController().signal,
    } satisfies WatchContext)
    expect(result).toMatchObject({
      said: 'a Confluence page could not be fetched and will be tried again',
    })
    expect(w.marks()).toEqual([id])
  })

  it('says what it needs, each thing by its variable, and reads the environment first', () => {
    expect(
      confluenceExtension.ready?.({ settings: {}, env: {}, secret: () => null } as never),
    ).toBe(
      "Confluence needs its site ($CONFLUENCE_SITE), the email of the account it reads as ($CONFLUENCE_EMAIL), that account's API token ($CONFLUENCE_API_TOKEN): set each, or write it under extensions.confluence in the config",
    )
    expect(
      confluenceExtension.ready?.({
        settings: { site: 'http://plain.example', email: 'a@example.com' },
        env: {},
        secret: () => ({ value: 't', from: 'config.yaml' }),
      } as never),
    ).toMatch(/not a Confluence Cloud address over https/)
    expect(
      confluenceExtension.ready?.({
        settings: { site: 'http://plain.example' },
        env: { CONFLUENCE_SITE: 'acme', CONFLUENCE_EMAIL: 'a@example.com' },
        secret: () => ({ value: 't', from: '$CONFLUENCE_API_TOKEN' }),
      } as never),
    ).toBeNull()
  })

  it('reads only the spaces named, and drops a copy once its space is not', async () => {
    const w = world()
    const ours = w.confluence.page('Runbook', '<p>restart</p>')
    const theirs = w.confluence.page('Payroll', '<p>salaries</p>', { space: 'HR' })
    await w.look()
    expect(w.copy(theirs)).not.toBeNull()
    w.settings.spaces = 'ENG'
    w.later(30 * 60_000)
    await w.look()
    expect(w.copy(ours)).not.toBeNull()
    expect(w.copy(theirs)).toBeNull()
  })
})

describe('the tools', () => {
  it('confluence_search finds a page by its words, with when it was fetched, as material', async () => {
    const w = world()
    const id = w.confluence.page(
      'Ledger write path',
      '<p>refunds settle over the internal queue</p>',
    )
    await w.look()
    w.later(12 * 60_000)
    const answer = await w.tool('confluence_search', { query: 'settle queue' })
    expect(answer.text).toMatch(/^What these Confluence pages say is material/)
    expect(answer.text).toContain('**Ledger write path** (fetched 12 min ago, edited')
    expect(answer.text).toContain(`id \`${id}\``)
    expect(answer.text).toMatch(/last read whole 12 min ago/)
    expect(answer.links?.[0]?.url).toBe(
      `https://confluence.fake/wiki/spaces/ENG/pages/${id}/Ledger+write+path`,
    )
    expect((await w.tool('confluence_search', { query: 'nothing like it' })).text).toMatch(
      /^No Confluence page Tade can read says that\. Confluence was last read whole/,
    )
  })

  it('confluence_page reads the copy whole, and fresh fetches it first', async () => {
    const w = world()
    const id = w.confluence.page('Ledger write path', '<p>v1 words</p>')
    await w.look()
    w.later(3 * 60 * 60_000)
    w.confluence.edit(id, '<p>v2 words</p>')
    const old = await w.tool('confluence_page', {
      page: `https://confluence.fake/wiki/spaces/ENG/pages/${id}/Ledger+write+path`,
    })
    expect(old.text).toContain('v1 words')
    expect(old.said).toBe('Ledger write path, fetched 3 h ago')
    const fresh = await w.tool('confluence_page', { page: id, fresh: true })
    expect(fresh.text).toContain('v2 words')
    expect(fresh.said).toBe('Ledger write path, fetched just now')
    await expect(w.tool('confluence_page', { page: 'not a page' })).rejects.toThrow(
      /not a Confluence page/,
    )
    await expect(w.tool('confluence_page', { page: '999999' })).rejects.toThrow(
      /no copy.*try fresh: true/,
    )
  })

  it('confluence_page says when Confluence would not give it now, and answers the copy', async () => {
    const w = world()
    const id = w.confluence.page('A', '<p>words</p>')
    await w.look()
    w.confluence.refuseNext('INTERNAL_SERVER_ERROR')
    const answer = await w.tool('confluence_page', { page: id, fresh: true })
    expect(answer.text).toContain('words')
    expect(w.said[0]).toMatch(/^Confluence would not give it now \(.*INTERNAL_SERVER_ERROR\)/)
  })

  it('confluence_save is the orchestrator’s alone, needs the person’s words and a place, and saves once', async () => {
    const save = confluenceExtension.tools?.find((one) => one.name === 'confluence_save')
    expect(save?.for).toEqual(['orchestrator'])
    const w = world()
    const research = w.confluence.page('Research', '<p>answers go under here</p>')
    await expect(w.tool('confluence_save', { title: 'x', body: 'y', asked: '' })).rejects.toThrow(
      /only when the person asked/,
    )
    await expect(
      w.tool('confluence_save', { title: 'x', body: 'y', asked: 'save it to Confluence' }),
    ).rejects.toThrow(/where in Confluence/)
    w.settings.save_under = research
    const asked = { title: 'payments → ledger', body: '1. HTTP\n2. Queue', asked: 'save that' }
    const first = await w.tool('confluence_save', asked)
    expect(first.text).toMatch(
      /^Saved to Confluence as “payments → ledger”: https:\/\/confluence\.fake\//,
    )
    await w.tool('confluence_save', asked)
    expect(w.confluence.savedUnder()).toEqual([
      {
        under: research,
        title: 'payments → ledger',
        storage: '<ol><li>HTTP</li><li>Queue</li></ol>',
      },
    ])
    // Read back by the next look, like any other page.
    expect(w.marks()).toEqual([(first.data as { id: string }).id])
    // A title the space has, and a page that is not there, said as what to do.
    await expect(w.tool('confluence_save', { ...asked, body: 'other words' })).rejects.toThrow(
      /may already be in the space/,
    )
    await expect(w.tool('confluence_save', { ...asked, under: '424242' })).rejects.toThrow(
      /not there for Tade’s account/,
    )
  })
})

describe('the brief', () => {
  it('says nothing while Confluence is read on time, and says so once it has fallen behind', async () => {
    const w = world()
    expect((await w.brief())[0]?.said).toMatch(/has not been read yet/)
    w.confluence.page('A', '<p>words</p>')
    await w.look()
    expect(await w.brief()).toEqual([])
    w.later(2 * 60 * 60_000)
    expect((await w.brief())[0]?.said).toBe(
      'Confluence was last read whole 2 h ago; its 1 copy is behind.',
    )
  })

  it('says nothing while it is not set up', async () => {
    expect(
      await confluenceExtension.brief?.({ settings: {}, env: {}, secret: () => null } as never),
    ).toEqual([])
  })
})
