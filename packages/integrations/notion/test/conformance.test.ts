import { testDocumentSource } from '@tade/integrations-core/documents-conformance'
import { FAKE_NOTION, FakeNotion } from '../src/fake.ts'
import { NotionDocuments } from '../src/source.ts'

// Notion against the suite every DocumentSource passes, over the fake Notion.
testDocumentSource('notion', async () => {
  const notion = new FakeNotion()
  const source = new NotionDocuments({
    token: notion.token,
    base: FAKE_NOTION,
    fetch: notion.fetch,
    // The suite counts what was said, never the pacing: no real waits.
    sleep: async () => {},
  })
  return {
    source,
    write: async (title, body) => notion.page(title, body),
    edit: async (id, body) => notion.edit(id, body),
    remove: async (id) => notion.unshare(id),
    refuseNext: (word) => notion.refuseNext(word),
    limitNext: () => notion.limitNext(),
    saved: async () => notion.savedUnder(),
    close: async () => {},
  }
})
