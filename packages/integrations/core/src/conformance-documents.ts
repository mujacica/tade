import { afterEach, describe, expect, it } from 'vitest'
import { type DocumentSource, DocumentSourceRefused } from './documents.ts'

// The suite every DocumentSource must pass, written before the first of them
// (R4). It holds what one is for: **the knowledge layer's copy of somebody
// else's documents stays right** — what is listed is everything, with when it
// was edited; an edit moves that forward; a document fetched is its words as
// Markdown; one deleted or no longer shared is gone, never an empty copy; and a source that could not
// look throws rather than answer a partial list.
//
// It runs against a **far end** the implementation brings: a fake that follows
// the source's documented shapes. Never a real workspace or a real token
// (Amir's rule, 2026-12-09).

/** The source, as the suite plays the people writing in it. */
export interface DocumentsFarEnd {
  source: DocumentSource
  /** Somebody writes a document there and shares it with the server; answers its id. */
  write(title: string, body: string): Promise<string>
  /** Somebody edits one. */
  edit(id: string, body: string): Promise<void>
  /** Somebody stops sharing one with the server, or deletes it. */
  remove(id: string): Promise<void>
  /** The next request is refused with this word. */
  refuseNext(word: string): void
  /** The next request is told to slow down, as the source's rate limit does. */
  limitNext(): void
  /** What was saved there, in order, where it saves. */
  saved?(): Promise<{ under: string; title: string; body: string }[]>
  close(): Promise<void>
}

export function testDocumentSource(name: string, make: () => Promise<DocumentsFarEnd>): void {
  describe(`DocumentSource: ${name}`, () => {
    const open: DocumentsFarEnd[] = []
    afterEach(async () => {
      for (const far of open.splice(0)) await far.close()
    })
    async function begin(): Promise<DocumentsFarEnd> {
      const far = await make()
      open.push(far)
      return far
    }

    it('declares why, for each thing it cannot do', async () => {
      const { source } = await begin()
      expect(source.name).toMatch(/^[a-z][a-z0-9-]*$/)
      expect(source.capabilities.perSecond).toBeGreaterThan(0)
      for (const [what, has] of Object.entries({
        deliveries: source.capabilities.deliveries,
        save: source.capabilities.save,
      })) {
        if (!has) expect(source.capabilities.why[what], `why it has no ${what}`).toMatch(/\S/)
      }
    })

    it('lists everything shared with it, each with when it was edited', async () => {
      const far = await begin()
      const a = await far.write('Ledger write path', 'payments POSTs /v2/entries')
      const b = await far.write('Refunds', 'refund.settled goes over the queue')
      const listed = await far.source.list()
      expect(listed.map((one) => one.id).sort()).toEqual([a, b].sort())
      for (const one of listed) {
        expect(one.kind).toMatch(/^[a-z][a-z_-]*$/)
        expect(Number.isFinite(one.edited)).toBe(true)
      }
    })

    it('fetches a document as Markdown, and an edit moves when it was edited forward', async () => {
      const far = await begin()
      const id = await far.write('Ledger write path', 'payments POSTs /v2/entries')
      const first = await far.source.fetch(id)
      expect(first).toMatchObject({ title: 'Ledger write path', ref: { id } })
      expect(first?.body).toContain('payments POSTs /v2/entries')
      expect(first?.url).toMatch(/^https:\/\//)
      await far.edit(id, 'payments POSTs /v3/entries now')
      const again = await far.source.fetch(id)
      expect(again?.body).toContain('/v3/entries')
      expect(again?.ref.edited).toBeGreaterThan(first?.ref.edited ?? Number.POSITIVE_INFINITY)
      const listed = (await far.source.list()).find((one) => one.id === id)
      expect(listed?.edited).toBe(again?.ref.edited)
    })

    it('answers nothing for a document that is gone, and stops listing it', async () => {
      const far = await begin()
      const id = await far.write('Old plan', 'we will use HTTP')
      await far.remove(id)
      expect(await far.source.fetch(id)).toBeNull()
      expect((await far.source.list()).map((one) => one.id)).not.toContain(id)
    })

    it('throws when it could not list, rather than hand back a part as the whole', async () => {
      const far = await begin()
      await far.write('One', 'x')
      far.refuseNext('a_word_nobody_listed')
      const refused = await far.source.list().then(
        () => null,
        (cause: unknown) => cause,
      )
      expect(refused).toBeInstanceOf(DocumentSourceRefused)
      expect((refused as DocumentSourceRefused).said).toBe('a_word_nobody_listed')
      expect(await far.source.list()).toHaveLength(1)
    })

    it('waits out being told to slow down', async () => {
      const far = await begin()
      const id = await far.write('One', 'x')
      far.limitNext()
      expect((await far.source.fetch(id))?.title).toBe('One')
    })

    it('saves only through save, once per key', async () => {
      const far = await begin()
      const under = await far.write('Research', 'where answers go')
      if (!far.source.capabilities.save) {
        await expect(far.source.save({ under, title: 'x', body: 'y' }, 'save-0')).rejects.toThrow()
        return
      }
      if (!far.saved) throw new Error('a far end that saves says what was saved')
      const request = { under, title: 'How payments talks to ledger', body: '1. HTTP\n2. Queue' }
      const first = await far.source.save(request, 'save-1')
      expect(await far.source.save(request, 'save-1')).toEqual(first)
      expect(first.url).toMatch(/^https:\/\//)
      expect(await far.saved()).toEqual([request])
    })
  })
}
