import { type Door, type Holds, NotSent } from '@tade/core'
import { estimateUsd, priceFor } from '@tade/core/prices'
import { jsonLines } from './lines.ts'

// The Drafter port: one bounded model call that writes an answer from what it
// was handed (design §5.4 step 3, §12.2's `answer` role). It is not a harness:
// no tools, no conversation, no files — a system prompt, the excerpts and the
// question in, Markdown out. Two tiers, because the cascade is the whole point:
// `cheap` (Haiku 5.5 by default) goes first and `dear` (Sonnet 5.5) only on
// doubt.
//
// R1: implementations are registered by name in `DRAFTERS`, and call sites
// never `new` one. R2: nothing here names a provider's vocabulary — it is
// `draft`, never `messages.create`. R3: what one can do is declared in
// `capabilities`. R4: every implementation passes `drafterConformance`.
//
// **Where the key is.** On a server the master's calls go through the node's
// egress proxy, lent the way the orchestrator's are (`server/src/lending.ts`):
// the proxy attaches the credential, enforces the budget and writes the
// `usage` line every spend fold reads, so this holds no key of its own and
// what an answer cost is in the same record as everything else.

export type DraftTier = 'cheap' | 'dear'

export interface DraftRequest {
  tier: DraftTier
  /** What the model is told it is doing: the rules of the answer. */
  system: string
  /** The excerpts and the question. */
  prompt: string
  /** The most it may write. */
  maxTokens: number
  /** The projects anything in it is from. One that says none is not sent once projects are linked. */
  about?: Holds
  signal: AbortSignal
}

export interface Draft {
  text: string
  /** The model that wrote it, as whatever answered named it. */
  model: string
  /** Dollars at list price for what it read and wrote; null where the price or the usage is unknown. */
  usd: number | null
  inputTokens: number | null
  outputTokens: number | null
}

export interface DrafterCapabilities {
  /** It reports the tokens each draft used, so a cost can be put on it. */
  usage: boolean
  /** It asks something over the network. */
  remote: boolean
  /** Why it lacks what it lacks, a sentence each. */
  why: Partial<Record<'usage' | 'remote', string>>
}

/** Why a draft did not happen, in words the caller can act on. */
export class DraftError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'DraftError'
    this.status = status
  }
}

export interface Drafter {
  readonly id: string
  readonly capabilities: DrafterCapabilities
  /** Whether it can draft here, and what to do if not. Never the network. */
  ready(): string | null
  /** The model each tier drafts on, as it was chosen. */
  models(): Readonly<Record<DraftTier, string>>
  draft(request: DraftRequest): Promise<Draft>
}

/** What any drafter is made from: where the model is, which ones, and how to reach it. */
export interface DrafterOptions {
  /** The route's base URL (`ANTHROPIC_BASE_URL` as a lend hands it). */
  base?: string
  /** Whose model it is, as a refusal calls it. */
  called?: string
  /** A key sent as `x-api-key`: the lend's own, which the proxy strips. */
  key?: string
  /** A token sent as a bearer instead (OpenRouter's Anthropic route). */
  bearer?: string
  models?: Partial<Record<DraftTier, string>>
  fetch?: typeof fetch
  /** For the scripted drafter: what each tier answers. */
  answers?: Partial<Record<DraftTier, string | ((request: DraftRequest) => string)>>
}

export type MakeDrafter = (options: DrafterOptions) => Drafter

/** The defaults of §12.2: Haiku drafts, Sonnet re-drafts. */
export const DRAFT_MODELS: Readonly<Record<DraftTier, string>> = {
  cheap: 'claude-haiku-5-5',
  dear: 'claude-sonnet-5-5',
}

/** Dollars for a draft's tokens at the dated list price (`core/src/prices.ts`), or null. */
export function draftUsd(
  model: string,
  input: number | null,
  output: number | null,
): number | null {
  if (input === null || output === null) return null
  const price = priceFor(model)
  if (!price) return null
  return estimateUsd({ input, output, cacheRead: 0, cacheWrite: 0 }, price)
}

// ---- the Anthropic Messages shape ----------------------------------------------

/**
 * A drafter that speaks the Messages API at a base URL: Anthropic's own, or
 * OpenRouter's Anthropic route — both are what a lend hands the orchestrator,
 * through the node's proxy.
 */
class MessagesDrafter implements Drafter {
  readonly id = 'messages'
  readonly capabilities: DrafterCapabilities = { usage: true, remote: true, why: {} }
  private readonly opts: DrafterOptions

  constructor(opts: DrafterOptions) {
    this.opts = opts
  }

  ready(): string | null {
    if (!this.opts.base)
      return 'no route to a model is lent for answers: choose one in Setup › Models'
    if (!this.opts.key && !this.opts.bearer) return 'the route lent for answers carries no key'
    return null
  }

  models(): Readonly<Record<DraftTier, string>> {
    return { ...DRAFT_MODELS, ...this.opts.models }
  }

  async draft(request: DraftRequest): Promise<Draft> {
    const problem = this.ready()
    if (problem) throw new DraftError(problem)
    request.signal.throwIfAborted()
    const model = this.models()[request.tier]
    const url = `${(this.opts.base as string).replace(/\/+$/, '')}/v1/messages`
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
    }
    if (this.opts.bearer) headers.authorization = `Bearer ${this.opts.bearer}`
    else headers['x-api-key'] = this.opts.key as string
    let res: Response
    try {
      res = await (this.opts.fetch ?? fetch)(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          max_tokens: request.maxTokens,
          system: request.system,
          messages: [{ role: 'user', content: request.prompt }],
        }),
        signal: request.signal,
      })
    } catch (err) {
      if (request.signal.aborted) throw err
      throw new DraftError(`the model could not be reached: ${(err as Error).message}`)
    }
    // An answer that is not JSON — a proxy's HTML error page — has no body to read.
    const body = jsonLines((await res.text()).replace(/\n/g, ' ')).values[0] as
      | {
          model?: unknown
          content?: unknown
          usage?: { input_tokens?: unknown; output_tokens?: unknown }
          error?: { message?: unknown }
        }
      | undefined
    if (!res.ok) {
      const said = typeof body?.error?.message === 'string' ? body.error.message : res.statusText
      throw new DraftError(`the model refused the draft (${res.status}): ${said}`, res.status)
    }
    const parts = Array.isArray(body?.content)
      ? (body.content as { type?: unknown; text?: unknown }[])
      : []
    const text = parts
      .filter((p) => p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('')
      .trim()
    if (text === '') throw new DraftError('the model answered with no text')
    const named = typeof body?.model === 'string' ? body.model : model
    const input = typeof body?.usage?.input_tokens === 'number' ? body.usage.input_tokens : null
    const output = typeof body?.usage?.output_tokens === 'number' ? body.usage.output_tokens : null
    return {
      text,
      model: named,
      usd: draftUsd(named, input, output),
      inputTokens: input,
      outputTokens: output,
    }
  }
}

// ---- scripted ---------------------------------------------------------------

/** A drafter that answers from a table: every test, and a server with no model at all. */
class ScriptedDrafter implements Drafter {
  readonly id = 'scripted'
  readonly capabilities: DrafterCapabilities = {
    usage: true,
    remote: false,
    why: { remote: 'it answers from a table and asks nobody' },
  }
  private readonly opts: DrafterOptions
  /** What it was asked, in order: for tests to read. */
  readonly asked: DraftRequest[] = []

  constructor(opts: DrafterOptions) {
    this.opts = opts
  }

  ready(): string | null {
    return null
  }

  models(): Readonly<Record<DraftTier, string>> {
    return { ...DRAFT_MODELS, ...this.opts.models }
  }

  async draft(request: DraftRequest): Promise<Draft> {
    if (request.signal.aborted) throw request.signal.reason ?? new Error('aborted')
    this.asked.push(request)
    const said = this.opts.answers?.[request.tier]
    if (said === undefined)
      throw new DraftError(`nothing is scripted for the ${request.tier} draft`)
    const text = typeof said === 'function' ? said(request) : said
    const model = this.models()[request.tier]
    const input = Math.ceil((request.system.length + request.prompt.length) / 4)
    const output = Math.ceil(text.length / 4)
    return {
      text,
      model,
      usd: draftUsd(model, input, output),
      inputTokens: input,
      outputTokens: output,
    }
  }
}

/** Every drafter, by name: `makeDrafter` is the one place one is made. */
const DRAFTERS: Readonly<Record<string, MakeDrafter>> = {
  messages: (options) => new MessagesDrafter(options),
  scripted: (options) => new ScriptedDrafter(options),
}

/** A drafter by name. One that asks somebody else asks `door` before each draft. */
export function makeDrafter(name: string, options: DrafterOptions, door: Door): Drafter {
  const make = DRAFTERS[name]
  if (!make)
    throw new Error(
      `there is no drafter called ${name} (there is ${Object.keys(DRAFTERS).join(', ')})`,
    )
  const drafter = make(options)
  if (!drafter.capabilities.remote) return drafter
  const to = { service: options.called ?? 'the model answers are drafted on' }
  return {
    id: drafter.id,
    capabilities: drafter.capabilities,
    ready: () => drafter.ready(),
    models: () => drafter.models(),
    async draft(request) {
      const why = await door.why({ ...(request.about ?? { projects: [] }), to })
      if (why) throw new NotSent(why)
      return drafter.draft(request)
    },
  }
}

/**
 * The drafter a lend's environment points at (`Lent.env`): the Messages API
 * at its base URL, with its key or its bearer. Null, with why, where the lend
 * is to something that does not speak it — OpenAI's route.
 */
export function drafterFromLend(
  env: Readonly<Record<string, string>>,
  door: Door,
  opts: Pick<DrafterOptions, 'models' | 'fetch' | 'called'> = {},
): Drafter | string {
  const base = env.ANTHROPIC_BASE_URL
  if (!base)
    return 'the model route lent here is not one answers can draft on: answers draft on an Anthropic or OpenRouter route'
  return makeDrafter(
    'messages',
    {
      base,
      ...(env.ANTHROPIC_AUTH_TOKEN ? { bearer: env.ANTHROPIC_AUTH_TOKEN } : {}),
      ...(env.ANTHROPIC_API_KEY ? { key: env.ANTHROPIC_API_KEY } : {}),
      ...opts,
    },
    door,
  )
}
