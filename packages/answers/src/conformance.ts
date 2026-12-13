import { describe, expect, it } from 'vitest'
import { DraftError, type Drafter, type DraftRequest } from './drafter.ts'

// The shared suite every Drafter must pass (R4). Like the judges' suite it
// asserts nothing about whether a draft is any good — that is a model's
// property — only the contract around it: each tier answers on the model it
// says it uses, a draft has text, a cost is a number or an honest null and
// never a made-up nought, an aborted draft stops, and a refusal is a
// `DraftError` with a sentence rather than an empty answer that reads as one.
//
// Nothing here reaches the network: a drafter that talks to somebody is given
// something that answers like them.

export interface DrafterConformanceOptions {
  /** A drafter whose model will refuse every draft. */
  refused: () => Drafter
  /** A drafter with nothing set up, for the sentence `ready()` gives. */
  unset?: () => Drafter
}

function request(over: Partial<DraftRequest> = {}): DraftRequest {
  return {
    tier: 'cheap',
    system: 'Answer from the excerpts.',
    prompt: '[1] (edge) a ↔ b — o/a@abc1234:x.ts#1\nhttp `/x`\n\nQuestion: how?',
    maxTokens: 200,
    signal: new AbortController().signal,
    ...over,
  }
}

export function drafterConformance(
  name: string,
  make: () => Drafter,
  opts: DrafterConformanceOptions,
): void {
  describe(`${name} keeps the Drafter contract`, () => {
    it('is ready, and names the model each tier drafts on', () => {
      const drafter = make()
      expect(drafter.ready()).toBeNull()
      const models = drafter.models()
      expect(models.cheap).toMatch(/\S/)
      expect(models.dear).toMatch(/\S/)
    })

    it('answers each tier with text, the model that wrote it and what it cost or null', async () => {
      const drafter = make()
      for (const tier of ['cheap', 'dear'] as const) {
        const draft = await drafter.draft(request({ tier }))
        expect(draft.text.trim()).not.toBe('')
        expect(draft.model).toMatch(/\S/)
        if (drafter.capabilities.usage) {
          expect(draft.inputTokens).toBeGreaterThan(0)
          expect(draft.outputTokens).toBeGreaterThan(0)
        }
        // A cost is a number where it is known, and null — never 0 — where it is not.
        if (draft.usd !== null) expect(draft.usd).toBeGreaterThan(0)
      }
    })

    it('stops when the draft is aborted', async () => {
      const controller = new AbortController()
      controller.abort(new Error('stopped'))
      await expect(make().draft(request({ signal: controller.signal }))).rejects.toThrow()
    })

    it('says why in a DraftError when the model refuses', async () => {
      const err = await opts
        .refused()
        .draft(request())
        .catch((e: unknown) => e)
      expect(err).toBeInstanceOf(DraftError)
      expect((err as Error).message).toMatch(/\S/)
    })

    it('declares a why for every capability it lacks', () => {
      const { capabilities } = make()
      for (const key of ['usage', 'remote'] as const)
        if (!capabilities[key]) expect(capabilities.why[key]).toMatch(/\S/)
    })

    if (opts.unset) {
      it('says what to do when nothing is set up, and refuses to draft', async () => {
        const unset = (opts.unset as () => Drafter)()
        expect(unset.ready()).toMatch(/\S/)
        await expect(unset.draft(request())).rejects.toBeInstanceOf(DraftError)
      })
    }
  })
}
