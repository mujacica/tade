import { DocumentSourceRefused } from '@tade/integrations-core'
import { describe, expect, it } from 'vitest'
import { ConfluenceApi, confluenceSite } from '../src/api.ts'
import { FAKE_CONFLUENCE, FakeConfluence } from '../src/fake.ts'
import { markdownToStorage, partialOf, storageToMarkdown } from '../src/markdown.ts'
import { ConfluenceDocuments, confluencePageId } from '../src/source.ts'

// What the suite does not ask of every source, asked of Confluence: its pacing,
// a rate limit that does not clear, its paging, its ids and sites however they
// are spelt, the spaces it is limited to, a token that never reaches an error,
// and the two converters. Against the fake Confluence, never a real one.

function counted(confluence: FakeConfluence, start = 0) {
  let now = start
  const waits: number[] = []
  return {
    waits,
    opts: {
      site: confluence.site,
      email: confluence.email,
      token: confluence.token,
      fetch: confluence.fetch,
      clock: () => now,
      sleep: async (ms: number) => {
        waits.push(ms)
        now += ms
      },
    },
  }
}

const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (cause: unknown) => cause,
  )

describe('Confluence’s API', () => {
  it('waits its turn: ten requests a second, each behind the one before', async () => {
    const confluence = new FakeConfluence()
    const { waits, opts } = counted(confluence)
    const api = new ConfluenceApi(opts)
    for (let n = 0; n < 4; n++) await api.call('GET', '/pages')
    expect(waits).toEqual([100, 100, 100])
  })

  it('waits out a rate limit by its Retry-After, and refuses one that does not clear', async () => {
    const confluence = new FakeConfluence()
    const { waits, opts } = counted(confluence)
    const api = new ConfluenceApi({ ...opts, perSecond: 1000 })
    confluence.limitNext(2)
    await api.call('GET', '/pages')
    expect(waits.filter((ms) => ms === 1000)).toHaveLength(2)
    confluence.limitNext(10)
    const refused = await refusal(api.call('GET', '/pages'))
    expect(refused).toBeInstanceOf(DocumentSourceRefused)
    expect((refused as DocumentSourceRefused).said).toBe('rate_limited')
  })

  it('says a wrong token in Confluence’s own word, and never says the token', async () => {
    const confluence = new FakeConfluence()
    const token = 'ATATT-not-the-one-it-knows'
    const api = new ConfluenceApi({ ...counted(confluence).opts, token })
    const refused = (await refusal(api.call('GET', '/pages?limit=5'))) as DocumentSourceRefused
    expect(refused).toBeInstanceOf(DocumentSourceRefused)
    expect(refused.said).toBe('UNAUTHORIZED')
    expect(refused.message).toBe('confluence refused GET /pages: UNAUTHORIZED')
    const said = `${refused.message} ${refused.stack} ${JSON.stringify(refused)}`
    expect(said).not.toContain(token)
    expect(said).not.toContain(Buffer.from(`${confluence.email}:${token}`).toString('base64'))
  })

  it('says a body with no word as its status, and a site that cannot be reached as that', async () => {
    const plain = new ConfluenceApi({
      site: 'acme',
      email: 'a@example.com',
      token: 't',
      fetch: async () => new Response('<html>Bad gateway</html>', { status: 502 }),
      sleep: async () => {},
    })
    await expect(plain.call('GET', '/pages')).rejects.toMatchObject({ said: 'http_502' })
    const away = new ConfluenceApi({
      site: 'acme',
      email: 'a@example.com',
      token: 't',
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
      sleep: async () => {},
    })
    await expect(away.call('GET', '/pages')).rejects.toMatchObject({ said: 'unreachable' })
  })

  it('follows a next link only inside its own API', () => {
    const api = new ConfluenceApi({ site: 'https://confluence.fake', email: 'e', token: 't' })
    expect(api.nextPath('/wiki/api/v2/pages?cursor=abc&limit=250')).toBe(
      '/pages?cursor=abc&limit=250',
    )
    expect(api.nextPath(undefined)).toBeNull()
    expect(() => api.nextPath('https://elsewhere.example/wiki/api/v2/pages')).toThrow(
      DocumentSourceRefused,
    )
    expect(() => api.nextPath('/wiki/rest/api/content')).toThrow(/unreadable_next/)
  })

  it('reads a site however it was said, and never one over plain http', () => {
    expect(confluenceSite('acme')).toBe('https://acme.atlassian.net')
    expect(confluenceSite('acme.atlassian.net')).toBe('https://acme.atlassian.net')
    expect(confluenceSite('https://acme.atlassian.net/wiki/spaces/ENG/')).toBe(
      'https://acme.atlassian.net',
    )
    expect(confluenceSite('http://acme.atlassian.net')).toBeNull()
    expect(confluenceSite('')).toBeNull()
    expect(confluenceSite('not a site')).toBeNull()
    expect(() => new ConfluenceApi({ site: 'http://x.example', email: 'e', token: 't' })).toThrow(
      /not a Confluence Cloud site/,
    )
  })
})

describe('Confluence as documents', () => {
  it('reads a page id from the bare id or a link, and nothing else', () => {
    expect(confluencePageId('12345')).toBe('12345')
    expect(
      confluencePageId('https://acme.atlassian.net/wiki/spaces/ENG/pages/98765/Ledger+write+path'),
    ).toBe('98765')
    expect(confluencePageId('https://acme.atlassian.net/wiki/spaces/ENG/pages/98765')).toBe('98765')
    expect(
      confluencePageId('https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=4242&x=1'),
    ).toBe('4242')
    expect(confluencePageId('Ledger write path')).toBeNull()
    expect(confluencePageId('https://acme.atlassian.net/wiki/spaces/ENG/overview')).toBeNull()
  })

  it('follows the cursor to the end of the listing, and throws for a page of it refused', async () => {
    const confluence = new FakeConfluence({ most: 2 })
    const ids = ['A', 'B', 'C', 'D', 'E'].map((title) => confluence.page(title, `<p>${title}</p>`))
    const source = new ConfluenceDocuments({ ...counted(confluence).opts, base: FAKE_CONFLUENCE })
    expect((await source.list()).map((one) => one.id)).toEqual(ids)
    expect(confluence.asked.filter((one) => one === 'GET /pages')).toHaveLength(3)
    // The second page of the listing refused: no part of it is handed back.
    const refusing: typeof fetch = async (input, init) => {
      if (String(input).includes('cursor=')) confluence.refuseNext('SERVICE_UNAVAILABLE')
      return confluence.fetch(input, init)
    }
    const partway = new ConfluenceDocuments({ ...counted(confluence).opts, fetch: refusing })
    await expect(partway.list()).rejects.toMatchObject({ said: 'SERVICE_UNAVAILABLE' })
  })

  it('reads only the spaces named, and a page elsewhere is not there for it', async () => {
    const confluence = new FakeConfluence()
    const ours = confluence.page('Runbook', '<p>restart the ledger</p>')
    const theirs = confluence.page('Payroll', '<p>salaries</p>', { space: 'HR' })
    const all = new ConfluenceDocuments(counted(confluence).opts)
    expect((await all.list()).map((one) => one.id).sort()).toEqual([ours, theirs].sort())
    const eng = new ConfluenceDocuments({ ...counted(confluence).opts, spaces: ['ENG', ' '] })
    expect((await eng.list()).map((one) => one.id)).toEqual([ours])
    expect(await eng.fetch(theirs)).toBeNull()
    expect((await eng.fetch(ours))?.title).toBe('Runbook')
    // The spaces' ids are asked once, not at every fetch.
    expect(confluence.asked.filter((one) => one === 'GET /spaces')).toHaveLength(1)
    const misspelt = new ConfluenceDocuments({ ...counted(confluence).opts, spaces: ['ENGG'] })
    await expect(misspelt.list()).rejects.toThrow(/no space ENGG/)
  })

  it('fetches a page as Markdown, with its link and what it could not render', async () => {
    const confluence = new FakeConfluence()
    const id = confluence.page(
      'Ledger write path',
      '<p>See <ac:structured-macro ac:name="jira"><ac:parameter ac:name="key">PAY-1</ac:parameter></ac:structured-macro></p><ac:image><ri:attachment ri:filename="flow.png"/></ac:image><h2>How</h2><p>payments POSTs</p>',
    )
    const source = new ConfluenceDocuments(counted(confluence).opts)
    const doc = await source.fetch(`https://confluence.fake/wiki/spaces/ENG/pages/${id}/Ledger`)
    expect(doc).toMatchObject({
      ref: { id, kind: 'page' },
      title: 'Ledger write path',
      body: 'See\n\n## How\n\npayments POSTs',
      url: `https://confluence.fake/wiki/spaces/ENG/pages/${id}/Ledger+write+path`,
      partial: '1 macro and 1 image or attachment Confluence keeps that Tade cannot render',
    })
    expect(await source.fetch('not a page')).toBeNull()
  })

  it('takes a page the account can no longer read as gone', async () => {
    const confluence = new FakeConfluence()
    const id = confluence.page('Secret', '<p>x</p>')
    const source = new ConfluenceDocuments(counted(confluence).opts)
    confluence.restrict(id)
    expect(await source.fetch(id)).toBeNull()
    expect(await source.list()).toEqual([])
  })

  it('saves in the parent’s space, and a refused save may be tried again under the same key', async () => {
    const confluence = new FakeConfluence()
    const under = confluence.page('Research', '<p>answers go here</p>', { space: 'OPS' })
    const source = new ConfluenceDocuments(counted(confluence).opts)
    const request = { under, title: 'Payments → ledger', body: '**HTTP** & <queue>' }
    confluence.refuseNext('INTERNAL_SERVER_ERROR')
    await expect(source.save(request, 'k')).rejects.toMatchObject({
      said: 'INTERNAL_SERVER_ERROR',
    })
    const saved = await source.save(request, 'k')
    expect(await source.save(request, 'k')).toEqual(saved)
    expect(saved.url).toBe(
      `https://confluence.fake/wiki/spaces/OPS/pages/${saved.id}/Payments+%E2%86%92+ledger`,
    )
    expect(confluence.savedUnder()).toEqual([
      {
        under,
        title: 'Payments → ledger',
        storage: '<p><strong>HTTP</strong> &amp; &lt;queue&gt;</p>',
      },
    ])
    await expect(source.save({ ...request, under: 'Research' }, 'other')).rejects.toThrow(
      /not a Confluence page/,
    )
    // Confluence keeps a title once per space, and says so in its word.
    await expect(source.save(request, 'again')).rejects.toMatchObject({ said: 'BAD_REQUEST' })
  })

  it('refuses to save into a space it is not set to read', async () => {
    const confluence = new FakeConfluence()
    const under = confluence.page('Research', '<p>x</p>', { space: 'HR' })
    const source = new ConfluenceDocuments({ ...counted(confluence).opts, spaces: ['ENG'] })
    await expect(source.save({ under, title: 't', body: 'b' }, 'k')).rejects.toThrow(
      /not set to read/,
    )
  })

  it('declares that it has no deliveries, and why', () => {
    const source = new ConfluenceDocuments(counted(new FakeConfluence()).opts)
    expect(source.capabilities).toMatchObject({ deliveries: false, save: true, perSecond: 10 })
    expect(source.capabilities.why.deliveries).toMatch(/Connect and Forge apps/)
  })
})

describe('storage to Markdown', () => {
  const md = (xhtml: string) => storageToMarkdown(xhtml).markdown

  it('reads headings, paragraphs, emphasis, code, links and line breaks', () => {
    expect(
      md(
        '<h1>Ledger</h1><p>It <strong>must</strong> be <em>idempotent</em>, see <code>POST /v2</code> and <a href="https://x.example/a b">the spec</a>.<br/>Next line &amp; more&nbsp;words &#8212; &#x2192;</p><hr/>',
      ),
    ).toBe(
      '# Ledger\n\nIt **must** be _idempotent_, see `POST /v2` and [the spec](https://x.example/a%20b).\nNext line & more words — →\n\n---',
    )
  })

  it('reads nested lists, task lists and tables', () => {
    expect(
      md(
        '<ul><li><p>one</p><ul><li>one a</li></ul></li><li>two</li></ul><ol><li>first</li><li>second</li></ol>',
      ),
    ).toBe('- one\n  - one a\n- two\n\n1. first\n2. second')
    expect(
      md(
        '<ac:task-list><ac:task><ac:task-status>complete</ac:task-status><ac:task-body>ship</ac:task-body></ac:task><ac:task><ac:task-status>incomplete</ac:task-status><ac:task-body>tell</ac:task-body></ac:task></ac:task-list>',
      ),
    ).toBe('- [x] ship\n- [ ] tell')
    expect(
      md(
        '<table><tbody><tr><th>Name</th><th>Type</th></tr><tr><td>a|b</td><td><p>text</p></td></tr><tr><td>only</td></tr></tbody></table>',
      ),
    ).toBe('| Name | Type |\n| --- | --- |\n| a\\|b | text |\n| only |  |')
  })

  it('reads a code macro from its CDATA, with its language, and panels as quotes', () => {
    expect(
      md(
        '<ac:structured-macro ac:name="code" ac:schema-version="1"><ac:parameter ac:name="language">ts</ac:parameter><ac:plain-text-body><![CDATA[const a = 1 < 2 && "x"]]></ac:plain-text-body></ac:structured-macro>',
      ),
    ).toBe('```ts\nconst a = 1 < 2 && "x"\n```')
    expect(
      md(
        '<ac:structured-macro ac:name="info"><ac:parameter ac:name="title">Heads up</ac:parameter><ac:rich-text-body><p>it moved</p></ac:rich-text-body></ac:structured-macro>',
      ),
    ).toBe('> **Heads up**\n>\n> it moved')
    expect(storageToMarkdown('<pre>a\n  b</pre>').markdown).toBe('```\na\n  b\n```')
  })

  it('counts what it cannot render, and draws links to other pages as their words', () => {
    const read = storageToMarkdown(
      '<p>Owner: <ac:link><ri:user ri:account-id="x"/></ac:link><ac:link><ri:page ri:content-title="Runbook"/></ac:link></p><ac:structured-macro ac:name="toc"/><ac:structured-macro ac:name="children"/><p><ac:image><ri:url ri:value="https://x.example/i.png"/></ac:image><img src="y"/> <ac:emoticon ac:name="smile" ac:emoji-fallback="🙂"/></p>',
    )
    expect(read.markdown).toBe('Owner: Runbook\n\n🙂')
    expect(read.dropped).toEqual({ macros: 2, images: 2 })
    expect(partialOf(read.dropped)).toBe(
      '2 macros and 2 images or attachments Confluence keeps that Tade cannot render',
    )
    expect(partialOf({ macros: 0, images: 0 })).toBeNull()
  })

  it('never throws on odd input, and keeps the words it can', () => {
    expect(md('<p>unclosed <strong>bold')).toBe('unclosed **bold**')
    expect(md('</div>stray close<p>a < b</p>')).toBe('stray close\n\na < b')
    expect(md('<p>&bogus; &#0; <!-- note --> x</p>')).toBe('&bogus; &#0; x')
    expect(md('')).toBe('')
    expect(md(undefined as unknown as string)).toBe('')
    expect(md('<![CDATA[never closed')).toBe('never closed')
  })
})

describe('Markdown to storage', () => {
  it('writes blocks: headings, paragraphs, quotes, rules and fenced code', () => {
    expect(
      markdownToStorage(
        '# Title\n\nOne line\nsame paragraph\n\n> quoted\n\n---\n\n```ts\nif (a < b) x = "]]>"\n```',
      ),
    ).toBe(
      '<h1>Title</h1><p>One line same paragraph</p><blockquote><p>quoted</p></blockquote><hr/>' +
        '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">ts</ac:parameter><ac:plain-text-body><![CDATA[if (a < b) x = "]]]]><![CDATA[>"]]></ac:plain-text-body></ac:structured-macro>',
    )
  })

  it('writes nested lists and tables', () => {
    expect(markdownToStorage('- a\n  - b\n- c\n\n1. x\n2. y')).toBe(
      '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul><ol><li>x</li><li>y</li></ol>',
    )
    expect(markdownToStorage('| A | B |\n|---|:---:|\n| 1 | a \\| b |')).toBe(
      '<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>a | b</td></tr></tbody></table>',
    )
  })

  it('escapes what a body says, so nothing in it is markup', () => {
    expect(
      markdownToStorage(
        'a <script>x</script> & "q" with `<b>` and **bold**, _it_, ~~gone~~ and [a link](https://x.example/?a=1&b="2")',
      ),
    ).toBe(
      '<p>a &lt;script&gt;x&lt;/script&gt; &amp; &quot;q&quot; with <code>&lt;b&gt;</code> and <strong>bold</strong>, <em>it</em>, <del>gone</del> and <a href="https://x.example/?a=1&amp;b=&quot;2&quot;">a link</a></p>',
    )
    expect(markdownToStorage('snake_case_name stays')).toBe('<p>snake_case_name stays</p>')
  })

  it('goes there and back with the words intact', () => {
    const body =
      '## Plan\n\n1. HTTP\n2. Queue\n\n- **fast**\n  - _later_\n\n```\ncode & <tags>\n```'
    expect(storageToMarkdown(markdownToStorage(body)).markdown).toBe(body)
  })
})
