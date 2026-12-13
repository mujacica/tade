// Notion (design §5.5): the pages and data sources shared with an internal
// connection, as a `DocumentSource` for the knowledge layer. What a delivery
// to the server's door names is read by the door (`@tade/core`'s `hooks.ts`),
// never here; the fake Notion is `@tade/integrations-notion/fake`.
export {
  NOTION_API,
  NOTION_PER_SECOND,
  NOTION_VERSION,
  NotionApi,
  type NotionApiOptions,
} from './api.ts'
export { dataSourceDoc, NotionDocuments, notionId } from './source.ts'
