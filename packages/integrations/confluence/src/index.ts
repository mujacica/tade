// Confluence Cloud (design §5.5, phase 7): the pages one Atlassian account may
// read on one site, as a `DocumentSource` for the knowledge layer. It has no
// deliveries a self-hosted server can receive, so the reconcile is what finds
// an edit; the fake Confluence is `@tade/integrations-confluence/fake`.
export {
  CONFLUENCE_PER_SECOND,
  ConfluenceApi,
  type ConfluenceApiOptions,
  confluenceSite,
} from './api.ts'
export { markdownToStorage, partialOf, storageToMarkdown } from './markdown.ts'
export {
  ConfluenceDocuments,
  type ConfluenceDocumentsOptions,
  confluencePageId,
} from './source.ts'
