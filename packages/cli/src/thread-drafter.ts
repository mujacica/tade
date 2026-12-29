import { makeDrafter } from '@tade/answers'
import type { Door } from '@tade/core'
import { openRouterBearer } from '@tade/harnesses-durable/api-key-spend'
import type { DraftModel, ThreadDrafter, ThreadDrafters } from '@tade/workbench/thread-titles'

// How a window reaches the model a thread's title or summary is asked of (`thread-titles.ts`):
// the Drafter port's Messages drafter (`@tade/answers`), behind the links door like every call
// out, on a key this machine already has — never a subscription's token.
//
// - **OpenRouter** (the `small` size here, `openrouter/mistralai/mistral-5-flash`): its Messages
//   route at `https://openrouter.ai/api`, with the key pi keeps for it (`openRouterBearer`).
// - **Anthropic** (Haiku, the fallback): its own API where `ANTHROPIC_API_KEY` is set, else the
//   same model through OpenRouter, which spells its versions with a dot (`claude-haiku-5.5`).
//
// Anything else — a Claude Code subscription's model, a provider with no Messages route — answers
// why it cannot be drafted on, and the next model is asked.

const OPENROUTER = 'https://openrouter.ai/api'
const ANTHROPIC = 'https://api.anthropic.com'

/** A model as a provider and its id there: `openrouter/mistralai/x` is OpenRouter's `mistralai/x`. */
export function providerOf(model: DraftModel): { provider: string; id: string } {
  if (model.provider) return { provider: model.provider, id: model.id }
  const [first = '', ...rest] = model.id.split('/')
  if (rest.length > 0 && ['openrouter', 'anthropic', 'claude-code'].includes(first))
    return { provider: first, id: rest.join('/') }
  return { provider: model.id.startsWith('claude-') ? 'anthropic' : '', id: model.id }
}

/** An Anthropic model as OpenRouter names it: `claude-haiku-5-5` is `anthropic/claude-haiku-5.5`. */
export function onOpenRouter(id: string): string {
  return `anthropic/${id.replace(/-(\d+)-(\d+)$/, '-$1.$2')}`
}

/** The drafters a window names and summarises threads with, through `door`. */
export function threadDrafters(
  door: Door,
  opts: { home?: string; env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ThreadDrafters {
  const env = opts.env ?? process.env
  const on = (
    base: string,
    model: string,
    called: string,
    key: { bearer?: string; key?: string },
  ) =>
    makeDrafter(
      'messages',
      {
        base,
        ...key,
        called,
        models: { cheap: model },
        ...(opts.fetch ? { fetch: opts.fetch } : {}),
      },
      door,
    ) as ThreadDrafter
  return async (model) => {
    const { provider, id } = providerOf(model)
    if (provider === 'anthropic') {
      const key = env.ANTHROPIC_API_KEY
      if (key) return on(ANTHROPIC, id, 'Anthropic’s API, for a thread’s title', { key })
      const routed = await openRouterBearer(opts.home, env)
      if (routed)
        return on(OPENROUTER, onOpenRouter(id), 'OpenRouter, for a thread’s title', {
          bearer: routed.key,
        })
      return 'no Anthropic API key and no OpenRouter key here'
    }
    if (provider === 'openrouter') {
      const routed = await openRouterBearer(opts.home, env)
      if (!routed) return 'no OpenRouter key here: sign in to OpenRouter in Setup › Models'
      return on(OPENROUTER, id, 'OpenRouter, for a thread’s title', { bearer: routed.key })
    }
    return `${model.id} is reached through ${provider || 'a harness'}, which a one-off call outside it cannot use`
  }
}
