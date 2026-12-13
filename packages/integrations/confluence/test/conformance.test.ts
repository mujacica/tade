import { testDocumentSource } from '@tade/integrations-core/conformance'
import { FakeConfluence } from '../src/fake.ts'
import { markdownToStorage, storageToMarkdown } from '../src/markdown.ts'
import { ConfluenceDocuments } from '../src/source.ts'

// Confluence against the suite every DocumentSource passes, over the fake
// Confluence. What is written there goes in as storage and what was saved
// comes back out as Markdown, so the suite's words cross both converters.
testDocumentSource('confluence', async () => {
  const confluence = new FakeConfluence()
  const source = new ConfluenceDocuments({
    site: confluence.site,
    email: confluence.email,
    token: confluence.token,
    fetch: confluence.fetch,
    // The suite counts what was said, never the pacing: no real waits.
    sleep: async () => {},
  })
  return {
    source,
    write: async (title, body) => confluence.page(title, markdownToStorage(body)),
    edit: async (id, body) => confluence.edit(id, markdownToStorage(body)),
    remove: async (id) => confluence.trash(id),
    refuseNext: (word) => confluence.refuseNext(word),
    limitNext: () => confluence.limitNext(),
    saved: async () =>
      confluence.savedUnder().map(({ under, title, storage }) => ({
        under,
        title,
        body: storageToMarkdown(storage).markdown,
      })),
    close: async () => {},
  }
})
