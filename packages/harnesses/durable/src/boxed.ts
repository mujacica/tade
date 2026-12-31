import http from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { Context } from '@earendil-works/chord/context'
import type { Models, Provider } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic'
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai'
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex'
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter'
import { defineExtension, type ToolRegistration } from '@earendil-works/pi-durable'
import type { ExecutionEnv } from '@earendil-works/pi-durable/env'
import {
  createBashTool,
  createEditTool,
  createReadTool,
  createWriteTool,
  type ImageProcessor,
} from '@earendil-works/pi-durable/tools'
import type { BoxLine } from './box-env.ts'
import { BASH_OUTPUT, describedArguments } from './calls.ts'
import type { ModelRef } from './models.ts'
import { type PromptParts, type Skill, skillOf, skillsIn } from './prompt.ts'

// A durable agent whose work is in a Tade Server's box: its Harness on the node, outside the box,
// and everything its tools do inside, through the box's environment (`box-env.ts`).
//
// **Nothing it runs is on the node.** Its tools are Pi Durable's own, every one through the box's
// `ExecutionEnv`: `bash` included, so a boxed agent's commands do not outlive the process holding
// it, as the keeper's do (`calls.ts`). A keeper runs on the machine it is started on, and a
// command that outlived its box's server would be one nobody could stop; losing a command when
// the host restarts is the price, and the model is told it was interrupted. Nothing reads the
// node's own files for it either: its project's guide and skills are read through the box, and
// healing a picture (`heal.ts`) — which reads a path on the node — is not installed.
//
// **Its model is reached through the box's own way out**, the egress socket the node opened for
// it (`@tade/egress`), the same proxy and routes the server's orchestrator is lent: the proxy
// strips the placeholder this is handed and attaches the credential outside anything the agent can
// read — a key the node keeps, or its person's Claude or ChatGPT subscription — writes what each
// call spent under its task, and holds it to its budget. No model credential is in the box, in
// this process, or in what this is told.

/** The variable a boxed agent is told its box in: JSON, held in memory and never written down. */
export const BOX_ENV = 'TADE_DURABLE_BOX'

/**
 * The proxy routes a boxed agent's model can take: a key the node keeps, or its person's
 * subscription — `claude` for a Claude plan, `chatgpt` for a ChatGPT one (`@tade/egress`'s
 * `SUBSCRIPTIONS`).
 */
export const BOXED_ROUTES = ['anthropic', 'openrouter', 'openai', 'claude', 'chatgpt'] as const
export type BoxedRoute = (typeof BOXED_ROUTES)[number]

/** What a boxed agent is told of its box: how to reach its environment, and its way out. */
export interface Boxed {
  line: BoxLine
  /** The egress socket the node opened for the box, on the node. */
  egress: string
  route: BoxedRoute
  /** Where it works, as the box names it; the lane's folder unless said, which is the node's. */
  cwd?: string
}

/** What the proxy is handed where a provider insists on a key: it strips it (`@tade/egress`). */
const PLACEHOLDER = 'tade-egress-placeholder'

/**
 * What a subscription route's provider is handed in place of its token: shaped as the token's
 * kind is, because that is how pi-ai's provider knows which way to speak — Claude Code's bearer and
 * headers for a Claude plan's `sk-ant-oat…`, and a ChatGPT account read out of an access token's
 * claims. Neither is a credential: the proxy strips it and attaches the person's own.
 */
const SHAPED: Readonly<Partial<Record<BoxedRoute, string>>> = {
  claude: `sk-ant-oat01-${PLACEHOLDER}`,
  chatgpt: [
    'eyJhbGciOiJub25lIn0',
    Buffer.from(
      JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: PLACEHOLDER } }),
    ).toString('base64url'),
    PLACEHOLDER,
  ].join('.'),
}

/** The box a lane's environment names, or null for an agent that is not boxed; thrown for one that names it badly. */
export function boxedOf(env: Readonly<Record<string, string | undefined>>): Boxed | null {
  const said = env[BOX_ENV]
  if (!said) return null
  const boxed = JSON.parse(said) as Partial<Boxed>
  const line = boxed.line as Partial<BoxLine> | undefined
  if (
    typeof line?.id !== 'string' ||
    typeof line.workdir !== 'string' ||
    typeof line.command !== 'string' ||
    !Array.isArray(line.args) ||
    typeof line.cwd !== 'string' ||
    typeof line.env !== 'object' ||
    typeof boxed.egress !== 'string' ||
    (boxed.cwd !== undefined && typeof boxed.cwd !== 'string') ||
    !BOXED_ROUTES.includes(boxed.route as BoxedRoute)
  )
    throw new Error(`${BOX_ENV} does not say a box: it names a line, an egress socket and a route`)
  return boxed as Boxed
}

/**
 * Pi Durable's coding tools, as a boxed agent has them: `read`, `write`, `edit` and Pi Durable's
 * own `bash`, each working only through the environment the Harness hands it — the box's — and
 * `bash` asking what its command does, as the keeper's does, to be drawn by.
 */
export function boxedTools(images: ImageProcessor) {
  const bash = createBashTool(BASH_OUTPUT)
  return defineExtension({
    name: 'coding-tools',
    tools: [
      createReadTool({ images }),
      createWriteTool(),
      createEditTool(),
      { ...bash, parameters: describedArguments(bash) } as unknown as ToolRegistration,
    ],
  })
}

/**
 * `fetch` over a Unix socket: every request, whatever host its URL names, goes to `socket` with
 * its path. What a provider's SDK is handed so its calls reach the box's way out and nothing else.
 */
export function socketFetch(socket: string): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const headers: Record<string, string> = {}
    request.headers.forEach((value, name) => {
      headers[name] = value
    })
    // Read as it comes, so the proxy can read what it used: never compressed.
    headers['accept-encoding'] = 'identity'
    headers.host = url.host
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined
    if (body) headers['content-length'] = String(body.length)
    return new Promise<Response>((resolve, reject) => {
      const out = http.request(
        { socketPath: socket, method: request.method, path: url.pathname + url.search, headers },
        (res) => {
          const said = new Headers()
          for (const [name, value] of Object.entries(res.headers)) {
            if (value === undefined) continue
            for (const one of [value].flat()) said.append(name, one)
          }
          const status = res.statusCode ?? 502
          const empty = status === 204 || status === 304 || request.method === 'HEAD'
          resolve(
            new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
              status,
              statusText: res.statusMessage ?? '',
              headers: said,
            }),
          )
        },
      )
      out.on('error', reject)
      request.signal.addEventListener('abort', () => out.destroy(request.signal.reason), {
        once: true,
      })
      out.end(body)
    })
  }) as typeof fetch
}

/** Where a model at `baseUrl` is reached on the way out: the route's name, then its path there. */
export function throughEgress(baseUrl: string, route: BoxedRoute): string {
  const at = new URL(baseUrl)
  return `http://egress.tade/${route}${at.pathname.replace(/\/$/, '')}`
}

const PROVIDERS: Readonly<Record<BoxedRoute, () => Provider>> = {
  anthropic: () => anthropicProvider() as unknown as Provider,
  openrouter: () => openrouterProvider() as unknown as Provider,
  openai: () => openaiProvider() as unknown as Provider,
  // A Claude plan: Anthropic's own provider, which speaks as Claude Code does on a plan's token.
  claude: () => anthropicProvider() as unknown as Provider,
  // A ChatGPT plan: Codex's backend, over SSE — the proxy carries HTTP, not a WebSocket.
  chatgpt: () => openaiCodexProvider() as unknown as Provider,
}

/**
 * The one provider a boxed agent's route reaches, as pi-ai has it, moved onto the box's way out:
 * every call to the egress socket, with the placeholder for a key. Nothing else is signed in —
 * no Claude Code, no `auth.json` of the node's — so nothing falls back onto the node's own.
 */
export function lentModels(boxed: Pick<Boxed, 'egress' | 'route'>): Models {
  const inner = PROVIDERS[boxed.route]()
  const fetch = socketFetch(boxed.egress)
  const moved = <M extends { baseUrl: string }>(model: M): M => ({
    ...model,
    baseUrl: throughEgress(model.baseUrl, boxed.route),
  })
  const provider = {
    ...inner,
    auth: {
      apiKey: {
        name: 'Tade egress',
        resolve: async () => ({
          auth: { apiKey: SHAPED[boxed.route] ?? PLACEHOLDER },
          source: 'the box’s way out',
        }),
      },
    },
    stream: (model, context, options) =>
      inner.stream(moved(model), context, { ...options, ...TRANSPORT, fetch } as never),
    streamSimple: (model, context, options) =>
      inner.streamSimple(moved(model), context, { ...options, ...TRANSPORT, fetch } as never),
  } as Provider
  delete (provider as { fetchDeferred?: unknown }).fetchDeferred
  delete (provider as { cancelDeferred?: unknown }).cancelDeferred
  const models = createModels()
  models.setProvider(provider)
  return models
}

/** Every call over plain HTTP, which is all the box's way out carries: never a WebSocket. */
const TRANSPORT = { transport: 'sse' } as const

/** pi-ai's provider id for a route: a key route's own name, and a subscription's vendor's provider. */
export const providerOf = (route: BoxedRoute): string =>
  route === 'claude' ? 'anthropic' : route === 'chatgpt' ? 'openai-codex' : route

/**
 * The model a boxed agent asked for, on the one provider its route reaches: the same model there,
 * by its id or as OpenRouter names Anthropic's (`anthropic/claude-opus-5.5`); null where the route
 * has nothing like it, which is said rather than moved onto something else.
 */
export function boxedModel(asked: ModelRef, route: BoxedRoute, models: Models): ModelRef | null {
  const provider = providerOf(route)
  const has = (id: string) => models.getModel(provider, id) !== undefined
  if (asked.provider === provider && has(asked.modelId)) return asked
  const tail = asked.modelId.includes('/') ? asked.modelId.split('/').at(-1) : asked.modelId
  const candidates = [
    asked.modelId,
    tail,
    `anthropic/${tail}`,
    `anthropic/${tail?.replace(/-(\d+)-(\d+)$/, '-$1.$2')}`,
  ].filter((one): one is string => typeof one === 'string' && one.length > 0)
  const found = candidates.find(has)
  return found ? { provider, modelId: found } : null
}

/**
 * The route's fallback model where this agent can move to it: as written off its box, and on a
 * box mapped onto its route's one provider as its starting model is (`boxedModel`), so a refusal
 * never configures a provider the box was not lent, and one on the fallback itself is seen as
 * one. Null where the route names none; throws, to be said, where the box's route has nothing
 * like it.
 */
export function boxedFallback(
  fallback: ModelRef | null,
  route: BoxedRoute | null,
  models: Models,
): ModelRef | null {
  if (!fallback || !route) return fallback
  const there = boxedModel(fallback, route, models)
  if (!there) throw new Error(`it is not reached on the ${route} route this box was lent`)
  return there
}

/** Whatever a file in the box says, or null where it says nothing readable. */
async function readIn(env: ExecutionEnv, path: string, context: Context): Promise<string | null> {
  const read = await env.readTextFile(path, context)
  return read.ok ? read.value : null
}

/**
 * What a boxed agent is told before anything else, read through its box: the project's guide and
 * skills as the box has them, and the skills Tade carried (`extra`), which are the node's own.
 */
export async function boxedPromptParts(
  env: ExecutionEnv,
  cwd: string,
  extra: readonly string[],
  context: Context,
): Promise<PromptParts> {
  let guide: PromptParts['guide'] = null
  for (const file of ['AGENTS.md', 'CLAUDE.md']) {
    const text = await readIn(env, join(cwd, file), context)
    if (text === null) continue
    guide = { file, text: text.trim() }
    break
  }
  const skills: Skill[] = skillsIn([], extra)
  for (const root of [join(cwd, '.claude', 'skills'), join(cwd, '.agents', 'skills')]) {
    const listed = await env.listDir(root, context)
    if (!listed.ok) continue
    for (const one of [...listed.value].sort((a, b) => a.name.localeCompare(b.name))) {
      // A link may be to a folder: what is read through it says.
      if (one.kind === 'file') continue
      const path = join(root, one.name, 'SKILL.md')
      const text = await readIn(env, path, context)
      const skill = text === null ? null : skillOf(text, path, one.name)
      if (skill && !skills.some((had) => had.name === skill.name)) skills.push(skill)
    }
  }
  return { cwd, guide, skills }
}
