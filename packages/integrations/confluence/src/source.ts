import type {
  DocRef,
  DocumentSource,
  DocumentSourceCapabilities,
  FetchedDoc,
  SaveRequest,
} from '@tade/integrations-core'
import {
  ConfluenceApi,
  type ConfluenceApiOptions,
  editedOf,
  type Json,
  NotFound,
  obj,
} from './api.ts'
import { markdownToStorage, partialOf, storageToMarkdown } from './markdown.ts'

// Confluence Cloud as a `DocumentSource` (design §5.5, phase 7): the pages one
// Atlassian account may read on one site — or in the spaces named — as
// documents for the knowledge layer.
//
// **Its ids are Confluence's own page ids**, numeric, however a link spelt
// them (`confluencePageId`). Only pages: a blog post, a whiteboard or a
// database is a different object in v2 and is not read yet.
//
// - **What is there** is `GET /pages?status=current`, every page of it by the
//   cursor in `_links.next` — or, with spaces named, the same per space. A
//   listing Confluence stopped answering part-way throws, never answers a part.
// - **A page's words** are its storage format (`body-format=storage`) turned
//   into Markdown here (`storageToMarkdown`); what that cannot render — a macro,
//   an image — is said as `partial`, never dropped silently.
// - **Gone** is a `404` (deleted for good, or not readable by the account), a
//   status other than `current` (trashed, archived, a draft), or a space the
//   settings no longer name.
// - **Saving** is `POST /pages` under a page, in that page's space, its body
//   written as storage — only because a person asked (`confluence_save`).
//   Confluence keeps no idempotency key, so once per key is kept here, for as
//   long as this process runs.

/**
 * A Confluence page id from however it was said: the bare id, a page link
 * (`…/wiki/spaces/ENG/pages/12345/Title`), or an old `viewpage.action?pageId=`
 * one. Null for anything else.
 */
export function confluencePageId(said: string): string | null {
  const trimmed = said.trim()
  if (/^\d{1,20}$/.test(trimmed)) return trimmed
  const link =
    /\/pages\/(?:edit-v2\/)?(\d{1,20})(?:[/?#]|$)/.exec(trimmed) ??
    /[?&]pageId=(\d{1,20})(?:[&#]|$)/.exec(trimmed)
  return link?.[1] ?? null
}

const CAPABILITIES: Omit<DocumentSourceCapabilities, 'perSecond'> = {
  deliveries: false,
  save: true,
  why: {
    deliveries:
      'Confluence Cloud sends webhooks only to Connect and Forge apps installed on the site, which a self-hosted server is not, so the half-hourly reconcile is what finds an edit.',
  },
}

/** The most a listing asks for at once: v2's ceiling (ASSUMED from its reference, `limit` up to 250). */
const PAGE = 250

export interface ConfluenceDocumentsOptions extends ConfluenceApiOptions {
  /** The space keys to read; every space the account may read when empty or unsaid. */
  spaces?: readonly string[]
}

export class ConfluenceDocuments implements DocumentSource {
  readonly name = 'confluence'
  readonly capabilities: DocumentSourceCapabilities
  private readonly api: ConfluenceApi
  private readonly spaces: readonly string[]
  /** The ids of the spaces named, read once: a space's key and id never part. */
  private spaceIds: Promise<Set<string>> | null = null
  private readonly saves = new Map<string, Promise<{ id: string; url: string }>>()

  constructor(opts: ConfluenceDocumentsOptions) {
    this.api = new ConfluenceApi(opts)
    this.spaces = [...new Set((opts.spaces ?? []).map((key) => key.trim()).filter(Boolean))]
    this.capabilities = { ...CAPABILITIES, perSecond: this.api.perSecond }
  }

  async list(signal?: AbortSignal): Promise<DocRef[]> {
    const firsts =
      this.spaces.length === 0
        ? [`/pages?limit=${PAGE}&status=current`]
        : [...(await this.named(signal))].map(
            (id) => `/spaces/${encodeURIComponent(id)}/pages?limit=${PAGE}&status=current`,
          )
    const found = new Map<string, DocRef>()
    for (const first of firsts) {
      for await (const one of this.every(first, signal)) {
        const ref = refOf(one)
        if (ref) found.set(ref.id, ref)
      }
    }
    return [...found.values()]
  }

  async fetch(id: string, signal?: AbortSignal): Promise<FetchedDoc | null> {
    const raw = confluencePageId(id)
    if (raw === null) return null
    let page: Json
    try {
      page = await this.api.call('GET', `/pages/${raw}?body-format=storage`, undefined, signal)
    } catch (err) {
      if (err instanceof NotFound) return null
      throw err
    }
    const ref = refOf(page)
    if (ref === null) return null
    if (this.spaces.length > 0 && !(await this.named(signal)).has(String(page.spaceId))) return null
    const storage = obj(obj(page.body)?.storage)
    const { markdown, dropped } = storageToMarkdown(
      typeof storage?.value === 'string' ? storage.value : '',
    )
    const partial = partialOf(dropped)
    return {
      ref,
      title: typeof page.title === 'string' && page.title.trim() ? page.title.trim() : 'Untitled',
      body: markdown,
      url: this.urlOf(page, raw),
      ...(partial ? { partial } : {}),
    }
  }

  save(request: SaveRequest, key: string): Promise<{ id: string; url: string }> {
    const kept = this.saves.get(key)
    if (kept) return kept
    const under = confluencePageId(request.under)
    if (under === null)
      return Promise.reject(new Error(`"${request.under}" is not a Confluence page to save under`))
    const saving = (async () => {
      // A page goes in its parent's space, which only the parent can say.
      const parent = await this.api.call('GET', `/pages/${under}`)
      const spaceId = typeof parent.spaceId === 'string' ? parent.spaceId : String(parent.spaceId)
      if (this.spaces.length > 0 && !(await this.named()).has(spaceId))
        throw new Error(
          `Confluence page ${under} is in a space Tade is not set to read (${this.spaces.join(', ')}), so what is saved there would never be read back`,
        )
      const page = await this.api.call('POST', '/pages', {
        spaceId,
        status: 'current',
        title: request.title,
        parentId: under,
        body: { representation: 'storage', value: markdownToStorage(request.body) },
      })
      const id = String(page.id ?? '')
      return { id, url: this.urlOf(page, id) }
    })()
    this.saves.set(key, saving)
    // Refused is not saved: the same key may be tried again.
    // The refusal itself reaches the caller through `saving`.
    saving.catch((refused: unknown) => {
      this.saves.delete(key)
      return refused
    })
    return saving
  }

  /** Every result of a listing, following `_links.next` to its end; throws for any page of it refused. */
  private async *every(first: string, signal?: AbortSignal): AsyncGenerator<Json | null> {
    let path: string | null = first
    while (path !== null) {
      const page: Json = await this.api.call('GET', path, undefined, signal)
      for (const one of Array.isArray(page.results) ? page.results : []) yield obj(one)
      path = this.api.nextPath(obj(page._links)?.next)
    }
  }

  /** The ids of the spaces named, asked once; a key that names no space it can read is refused, not skipped. */
  private named(signal?: AbortSignal): Promise<Set<string>> {
    if (this.spaceIds === null) {
      const asking = (async () => {
        const ids = new Set<string>()
        const keys = new Set<string>()
        const first = `/spaces?keys=${this.spaces.map(encodeURIComponent).join(',')}&limit=${PAGE}`
        for await (const space of this.every(first, signal)) {
          if (space === null) continue
          if (space.id !== undefined) ids.add(String(space.id))
          if (typeof space.key === 'string') keys.add(space.key)
        }
        // A space missing from the answer is one this account cannot read, or
        // a key misspelt: listing without it would take its pages as gone.
        const missing = this.spaces.filter((key) => !keys.has(key))
        if (missing.length > 0)
          throw new Error(
            `Confluence has no space ${missing.join(', ')} this account may read: check the spaces setting`,
          )
        return ids
      })()
      this.spaceIds = asking
      // Asked again next time rather than remembered as refused. The refusal
      // itself reaches whoever asked, through `asking`.
      asking.catch((refused: unknown) => {
        if (this.spaceIds === asking) this.spaceIds = null
        return refused
      })
    }
    return this.spaceIds
  }

  private urlOf(page: Json, id: string): string {
    const webui = obj(page._links)?.webui
    return typeof webui === 'string' && webui.startsWith('/')
      ? `${this.api.site}/wiki${webui}`
      : `${this.api.site}/wiki/pages/viewpage.action?pageId=${id}`
  }
}

/** One listed or fetched page as a document's ref, or null for one that is not current or says no edit time. */
function refOf(page: Json | null): DocRef | null {
  if (page === null || page.status !== 'current') return null
  const id = page.id === undefined ? null : confluencePageId(String(page.id))
  const edited = editedOf(page)
  if (id === null || !Number.isFinite(edited)) return null
  return { id, kind: 'page', edited }
}
