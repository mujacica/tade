import type {
  DocRef,
  DocumentSource,
  DocumentSourceCapabilities,
  FetchedDoc,
  SaveRequest,
} from '@tade/integrations-core'
import {
  editedOf,
  type Json,
  NotFound,
  NotionApi,
  type NotionApiOptions,
  obj,
  pageTitle,
  plain,
  trashed,
} from './api.ts'

// Notion as a `DocumentSource` (design §5.5): the pages and data sources
// shared with an internal connection, as documents for the knowledge layer.
//
// **Its ids are Notion's own, with a data source's marked**: a page is its
// Notion id, a data source `ds:<id>`, because the two are fetched from
// different places and a delivery says which it is about. Lowercase, with
// Notion's dashes, however Notion or a link spelt it.
//
// - **What is there** is a search with no query, every page of it, newest
//   edit first: search finds exactly what is shared with the connection. A
//   search Notion stopped answering part-way throws, never answers a part.
// - **A page's words** are `GET /v1/pages/{id}/markdown`; what Notion could not
//   render into it (`unknown_block_ids`) or cut (`truncated`) is said as
//   `partial`, never dropped silently.
// - **A data source's words** are its description and its columns: its rows
//   are pages, and search lists each of them as one.
// - **Saving** is `POST /v1/pages` under a page, its body as Markdown — only
//   because a person asked (`notion_save`). Notion keeps no idempotency key,
//   so once per key is kept here, for as long as this process runs.

const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i

/** A Notion id as Tade keeps it — lowercase, dashed — or null for anything that is not one. */
export function notionId(said: string): string | null {
  const trimmed = said.trim()
  // A link ends in the id, after the page's name: `…/Ledger-write-path-1a2b…`.
  const tail = /([0-9a-f]{32}|[0-9a-f-]{36})(?:[?#].*)?$/i.exec(trimmed)?.[1] ?? trimmed
  if (!UUID.test(tail)) return null
  const hex = tail.replace(/-/g, '').toLowerCase()
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** A data source's document id. */
export const dataSourceDoc = (id: string): string => `ds:${id}`

const CAPABILITIES: DocumentSourceCapabilities = {
  deliveries: true,
  save: true,
  perSecond: 3,
  why: {},
}

export class NotionDocuments implements DocumentSource {
  readonly name = 'notion'
  readonly capabilities: DocumentSourceCapabilities
  private readonly api: NotionApi
  private readonly saves = new Map<string, Promise<{ id: string; url: string }>>()

  constructor(opts: NotionApiOptions) {
    this.api = new NotionApi(opts)
    this.capabilities = { ...CAPABILITIES, perSecond: this.api.perSecond }
  }

  async list(signal?: AbortSignal): Promise<DocRef[]> {
    const found = new Map<string, DocRef>()
    let cursor: string | null = null
    do {
      const page: Json = await this.api.call(
        'POST',
        '/search',
        {
          sort: { direction: 'descending', timestamp: 'last_edited_time' },
          page_size: 100,
          ...(cursor ? { start_cursor: cursor } : {}),
        },
        signal,
      )
      for (const one of Array.isArray(page.results) ? page.results : []) {
        const ref = refOf(obj(one))
        if (ref) found.set(ref.id, ref)
      }
      cursor =
        page.has_more === true && typeof page.next_cursor === 'string' ? page.next_cursor : null
    } while (cursor !== null)
    return [...found.values()]
  }

  async fetch(id: string, signal?: AbortSignal): Promise<FetchedDoc | null> {
    const source = id.startsWith('ds:')
    const raw = notionId(source ? id.slice(3) : id)
    if (raw === null) return null
    try {
      return source ? await this.dataSource(raw, signal) : await this.page(raw, signal)
    } catch (err) {
      if (err instanceof NotFound) return null
      throw err
    }
  }

  save(request: SaveRequest, key: string): Promise<{ id: string; url: string }> {
    const kept = this.saves.get(key)
    if (kept) return kept
    const under = notionId(request.under)
    if (under === null)
      return Promise.reject(new Error(`"${request.under}" is not a Notion page to save under`))
    const saving = this.api
      .call('POST', '/pages', {
        parent: { page_id: under },
        properties: { title: { title: [{ type: 'text', text: { content: request.title } }] } },
        markdown: request.body,
      })
      .then((page) => {
        const id = typeof page.id === 'string' ? (notionId(page.id) ?? page.id) : ''
        return { id, url: typeof page.url === 'string' ? page.url : '' }
      })
    this.saves.set(key, saving)
    // Refused is not saved: the same key may be tried again.
    // The refusal itself reaches the caller through `saving`.
    saving.catch((refused: unknown) => {
      this.saves.delete(key)
      return refused
    })
    return saving
  }

  private async page(id: string, signal?: AbortSignal): Promise<FetchedDoc | null> {
    const page = await this.api.call('GET', `/pages/${id}`, undefined, signal)
    if (trashed(page)) return null
    const ref = refOf(page)
    if (ref === null) return null
    const markdown = await this.api.call('GET', `/pages/${id}/markdown`, undefined, signal)
    const unknown = Array.isArray(markdown.unknown_block_ids)
      ? markdown.unknown_block_ids.length
      : 0
    const partial = [
      markdown.truncated === true ? 'Notion cut it short' : '',
      unknown > 0 ? `${unknown} block${unknown === 1 ? '' : 's'} Notion could not render` : '',
    ].filter((one) => one !== '')
    return {
      ref,
      title: pageTitle(page) || 'Untitled',
      body: typeof markdown.markdown === 'string' ? markdown.markdown : '',
      url:
        typeof page.url === 'string' ? page.url : `https://www.notion.so/${id.replace(/-/g, '')}`,
      ...(partial.length > 0 ? { partial: partial.join('; ') } : {}),
    }
  }

  private async dataSource(id: string, signal?: AbortSignal): Promise<FetchedDoc | null> {
    const source = await this.api.call('GET', `/data_sources/${id}`, undefined, signal)
    if (trashed(source)) return null
    const ref = refOf(source)
    if (ref === null) return null
    const columns = Object.entries(obj(source.properties) ?? {}).map(([name, value]) => {
      const type = obj(value)?.type
      return `| ${name.replace(/\|/g, '\\|')} | ${typeof type === 'string' ? type : ''} |`
    })
    const description = plain(source.description).trim()
    const body = [
      description,
      columns.length > 0 ? ['| Column | Type |', '| --- | --- |', ...columns].join('\n') : '',
      'Its rows are pages of their own.',
    ]
      .filter((one) => one !== '')
      .join('\n\n')
    return {
      ref,
      title: plain(source.title).trim() || 'Untitled table',
      body,
      url:
        typeof source.url === 'string'
          ? source.url
          : `https://www.notion.so/${id.replace(/-/g, '')}`,
    }
  }
}

/** One search result or fetched object as a document's ref, or null for what is not one or is in the trash. */
function refOf(thing: Json | null): DocRef | null {
  if (thing === null || trashed(thing)) return null
  const raw = typeof thing.id === 'string' ? notionId(thing.id) : null
  const edited = editedOf(thing)
  if (raw === null || !Number.isFinite(edited)) return null
  if (thing.object === 'page') return { id: raw, kind: 'page', edited }
  if (thing.object === 'data_source') return { id: dataSourceDoc(raw), kind: 'table', edited }
  return null
}
