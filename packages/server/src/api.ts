import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TaskFile } from '@tade/core'
import type { ConversationId } from '@tade/protocol/frames'
import type { Device } from '@tade/protocol/serve'
import { KEY } from '@tade/web'
import type { Acted } from './acting.ts'
import type { Review } from './surfaces.ts'

// The server's API and its MCP server (design §6.1, §14.2): other programs and
// other agents use Tade — make work, ask how it stands, say something to its
// agent — over HTTPS, as a device of the person whose Tade it is.
//
// **Nothing here is a second way of doing anything.** Making work is the away
// view's own `add` verb, run by the user's own Tade (`ServerActs.act`), kept
// once per key in the same receipts, so `Idempotency-Key` is the verb's own key
// and the same press sent twice makes the work once. Saying something to a
// task's agent is a say into its conversation (`Conversations.say`), which the
// user's Tade hands to the agent as a steer, exactly as one from the desk. How
// a task stands is what the user's Tade derived (`deriveState`), read while it
// holds the server (`hold`), beside its task file and its review off the forge;
// with no Tade of theirs running, the state is `unknown`, never a guess.
// **A person reads only their own tasks** (`TaskFile.for`, absent the
// owner's): another's is answered as one that is not there. Making work needs
// a role that starts it (`Team.may`), so a viewer, or somebody taken off,
// makes none.
//
// **Who asks is a device with a session** — `Authorization: Bearer <token>`,
// the very session `tade/1` mints by a signature of the device's own key, an
// hour long — and it acts as that device's person, `device <id>` in every line
// it causes. A node is not a person and is refused. There is no long-lived
// token: a program on a linked machine runs `tade server mcp`, which mints a
// session with that machine's key whenever it needs one. **Nothing reads a
// cookie**, so another site's page cannot make a browser call it, and `/mcp`
// refuses a browser `Origin` that is not the desk's, as MCP's transport asks.
//
// The MCP server is MCP's Streamable HTTP transport answered with plain JSON:
// one JSON-RPC message a POST, no stream of its own and no session of its own
// (the device's session is the session). Its tools are the API's routes, so
// the two cannot drift. `knowledge_ask` (§6.1) is the person's own Tade's
// `knowledge_ask`, the one their orchestrator calls (`@tade/extension-knowledge`):
// the same cascade, the same notes, what they may read and nothing else, and
// the answer kept among theirs — answered by their Tade while it holds the
// server, and refused in words while it does not.

/** The path of every API route: `/api/v1/…`. */
export const API_PREFIX = '/api/v1/'

/** Where the MCP server listens. */
export const MCP_PATH = '/mcp'

/** The MCP revisions answered, newest first: a client asking another is answered the newest. */
export const MCP_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const

/** The most a request body may be: a brief of `BOUNDS.words` with room for JSON's escapes. */
const BODY_MOST = 64 * 1024

/** The surface a say through the API is marked with, in the conversation and the journal. */
export const API_SURFACE = 'api'

/** How a task stands, as its user's own Tade derived it; null where it has no row for it. */
export interface TaskStanding {
  state: string
  reason: string
  finished: boolean
}

/** What a user's own Tade answers here while it holds the server (`Api.hold`). */
export interface HeldTasks {
  /** The projects it has, by name. */
  projects(): readonly string[]
  /** Where a task stands now; null where it has no row for it. */
  standing(task: string): TaskStanding | null
  /**
   * A question answered from the knowledge layer (design §5.4), as the
   * person's own `knowledge_ask` answers it; absent where their Tade has no
   * knowledge layer (`--safe`, or the extension turned off). Throws, in words,
   * where it could not be asked.
   */
  ask?(question: { question: string; repos: readonly string[]; project?: string }): Promise<{
    text: string
    data: unknown
  }>
}

/** A repository as `knowledge_ask` names one: `owner/name`. */
const REPO = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/

/** What the API needs of the server; each part is the server's own. */
export interface ApiDeps {
  /** Who a session token is, still (`LinkServer.sessionOf`); null where it is not one. */
  sessionOf(token: string): { device: Device } | null
  /** One act of the away view's, as a device's (`ServerActs.act`). */
  act(asker: { user: string; device: string }, verb: string, body: unknown): Promise<Acted>
  /** A project's revision as the user's own Tade has it, the `was` an `add` compares. */
  projectRev(user: string, project: string): string | null
  /** A say into a conversation, once per key (`Conversations.say`). */
  say(
    conversation: ConversationId,
    text: string,
    from: { user: string; surface: string; key: string; device: string },
  ): Promise<{ seq: number; again: boolean } | string>
  /**
   * Why this user may not steer this task's agent now, in words; null where
   * they may (`grants.ts`'s `steerRefusal`): read from `people.yaml` at the
   * call, so a role taken down or a user taken off stops at once.
   */
  steerRefused(user: string, task: { id: string; for?: string | undefined }): string | null
  /** A task's file in the server's home; null where there is none. */
  taskFile(task: string): Promise<TaskFile | null>
  /** The task the work put in under this key by this device made, out of the journal; null for none. */
  made(key: string, by: string): Promise<string | null>
  /** A task's pull request, off the forge, where the user's Tade reads one. */
  reviewOf(task: string): Promise<Review | null>
  /** The origins the desk is served from: the only ones a browser may call `/mcp` from. */
  origins(): readonly string[]
  /**
   * Whether a user using the server now may do this (`Team.may`): false for
   * somebody taken off, anybody but the owner in personal mode, and a role
   * that does not reach it — a viewer reads and starts nothing.
   */
  may(user: string, act: 'read' | 'start'): boolean
  /** The server's owner: whose a task with no `for` is. */
  owner(): string
}

/** An answer: its HTTP status and its JSON body. */
interface Answer {
  status: number
  body: Record<string, unknown>
}

/** Who is asking: the device's person, and the device. */
interface Asker {
  user: string
  device: string
}

/** A task's id as a route names one: `<project>/<slug>`, both as Tade spells them. */
const TASK = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/

/** What is said where the person's Tade is not running on the server. */
export const NOT_RUNNING =
  'your Tade on the server is not running, so nothing can be put in its queue until it is'

/** What a refusal of the act says, as the status it is answered with. */
function refusedStatus(refused: string): number {
  if (refused === 'malformed') return 400
  if (refused.startsWith('that key') || refused.startsWith('that act began')) return 409
  return 422
}

/** What is said of a task that is not there, or not the asker's: the same words, so neither tells which. */
const noTask = (task: string): Answer =>
  fail(404, `there is no task ${task} of yours on the server`)

/** Whose a task is (`TaskFile.for`): absent is the owner's, as a server's own Tade files it (`settling.ts`). */
const whose = (file: TaskFile, owner: string): string => file.for ?? owner

const fail = (status: number, why: string, more: Record<string, unknown> = {}): Answer => ({
  status,
  body: { why, ...more },
})

export class Api {
  private readonly deps: ApiDeps
  private readonly held = new Map<string, HeldTasks>()

  constructor(deps: ApiDeps) {
    this.deps = deps
  }

  /**
   * A user's own Tade is up: how its tasks stand and which projects it has are
   * read from it until the way back is called (it closed).
   */
  hold(user: string, tasks: HeldTasks): () => void {
    this.held.set(user, tasks)
    return () => {
      if (this.held.get(user) === tasks) this.held.delete(user)
    }
  }

  /** Answer a request if it is the API's or the MCP server's; false where it is neither. */
  async route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname
    if (path === MCP_PATH) {
      await this.mcp(req, res)
      return true
    }
    if (!path.startsWith(API_PREFIX)) return false
    const asker = this.askerOf(req)
    if (typeof asker === 'string') {
      reply(res, fail(401, asker))
      return true
    }
    const rest = path.slice(API_PREFIX.length)
    const method = req.method ?? 'GET'
    let answer: Answer
    try {
      answer = await this.rest(method, rest, req, asker)
    } catch (cause) {
      answer = fail(500, cause instanceof Error ? cause.message : String(cause))
    }
    reply(res, answer)
    return true
  }

  // --- the routes ---

  private async rest(
    method: string,
    rest: string,
    req: IncomingMessage,
    asker: Asker,
  ): Promise<Answer> {
    if (rest === 'projects') {
      if (method !== 'GET') return fail(405, 'GET only')
      return this.projects(asker)
    }
    if (rest === 'tasks') {
      if (method !== 'POST') return fail(405, 'POST only')
      const body = await jsonOf(req)
      if (typeof body === 'string') return fail(400, body)
      return this.create(asker, {
        project: body.project,
        prompt: body.prompt,
        key: headerOf(req, 'idempotency-key'),
      })
    }
    if (rest === 'knowledge/ask') {
      if (method !== 'POST') return fail(405, 'POST only')
      const body = await jsonOf(req)
      if (typeof body === 'string') return fail(400, body)
      return this.ask(asker, body)
    }
    if (rest.startsWith('tasks/')) {
      const named = rest.slice('tasks/'.length)
      if (named.endsWith('/say')) {
        if (method !== 'POST') return fail(405, 'POST only')
        const body = await jsonOf(req)
        if (typeof body === 'string') return fail(400, body)
        return this.say(asker, {
          task: named.slice(0, -'/say'.length),
          text: body.text,
          key: headerOf(req, 'idempotency-key'),
        })
      }
      if (method !== 'GET') return fail(405, 'GET only')
      return this.status(asker, named)
    }
    return fail(404, 'no such route')
  }

  /** The projects the person's Tade has. */
  private projects(asker: Asker): Answer {
    const held = this.held.get(asker.user)
    if (!held) return fail(503, NOT_RUNNING)
    return { status: 200, body: { projects: [...held.projects()] } }
  }

  /**
   * Put work in a project's queue, in the caller's words: the away view's `add`,
   * once per key. Answered with the task it made — or made already, for the
   * same key again.
   */
  private async create(
    asker: Asker,
    ask: { project: unknown; prompt: unknown; key: string | null },
  ): Promise<Answer> {
    if (ask.key === null)
      return fail(400, 'say Idempotency-Key, so asking again never makes the work twice')
    if (!KEY.test(ask.key)) return fail(400, 'Idempotency-Key is 8 to 64 of A-Z, a-z, 0-9, _ and -')
    if (typeof ask.project !== 'string' || ask.project === '')
      return fail(400, 'say which project: project')
    if (typeof ask.prompt !== 'string' || ask.prompt.trim() === '')
      return fail(400, 'say what to do: prompt')
    if (!this.deps.may(asker.user, 'start'))
      return fail(403, 'you may not start work on this server: ask an admin to make you a member')
    const held = this.held.get(asker.user)
    if (!held) return fail(503, NOT_RUNNING)
    const was = this.deps.projectRev(asker.user, ask.project)
    if (was === null) return fail(404, `there is no project called ${ask.project} in your Tade`)
    const acted = await this.deps.act(asker, 'add', {
      project: ask.project,
      was,
      key: ask.key,
      rev: 0,
      words: ask.prompt,
    })
    if (acted.refused !== null) return fail(refusedStatus(acted.refused), acted.refused)
    const outcome = acted.outcome
    const task = await this.deps.made(ask.key, `device ${asker.device}`)
    if (task !== null)
      return {
        status: acted.again || outcome?.did === false ? 200 : 201,
        body: { task, said: outcome?.said ?? null, again: acted.again },
      }
    // Not made, and nothing this key made before: the act said why, and that is kept by its key.
    return fail(409, outcome?.said ?? 'nothing was put in the queue', {
      again: acted.again,
      retry: 'with a new Idempotency-Key, since this one keeps its answer',
    })
  }

  /** How a task stands: its file, its derived state, and its review. */
  private async status(asker: Asker, task: string): Promise<Answer> {
    if (!TASK.test(task)) return fail(400, 'a task is <project>/<name>')
    if (!this.deps.may(asker.user, 'read'))
      return fail(403, 'you do not use this server now, so it reads you nothing')
    // Only the asker's own (design §7.1): another person's task is answered as
    // one that is not there, so its existence is not told either.
    const file = await this.deps.taskFile(task)
    if (file === null || whose(file, this.deps.owner()) !== asker.user) return noTask(task)
    const held = this.held.get(asker.user)
    const standing = held?.standing(task) ?? null
    // A forge that could not be read is not a task with no review: said, beside a null.
    let review: Review | null = null
    let reviewSaid: string | null = null
    try {
      review = await this.deps.reviewOf(task)
    } catch (cause) {
      reviewSaid = `its review could not be read: ${cause instanceof Error ? cause.message : String(cause)}`
    }
    return {
      status: 200,
      body: {
        task,
        project: file.project,
        title: file.title ?? null,
        asked: file.intent_spoken,
        created: file.created.toISOString(),
        parked: file.parked,
        // Unknown is an answer, never nought: no Tade of theirs running, or no row for it yet.
        state: standing?.state ?? 'unknown',
        reason:
          standing?.reason ??
          (held ? 'your Tade on the server has no row for it yet' : NOT_RUNNING),
        finished: standing ? standing.finished : null,
        review: review ? { url: review.url, title: review.title } : null,
        ...(reviewSaid ? { reviewSaid } : {}),
      },
    }
  }

  /** Say something to a task's agent: a steer, written into its conversation once per key. */
  private async say(
    asker: Asker,
    ask: { task: string; text: unknown; key: string | null },
  ): Promise<Answer> {
    if (!TASK.test(ask.task)) return fail(400, 'a task is <project>/<name>')
    if (ask.key === null)
      return fail(400, 'say Idempotency-Key, so asking again never says it twice')
    if (!KEY.test(ask.key)) return fail(400, 'Idempotency-Key is 8 to 64 of A-Z, a-z, 0-9, _ and -')
    if (typeof ask.text !== 'string' || ask.text.trim() === '')
      return fail(400, 'say what to tell its agent: text')
    if (ask.text.length > 20_000) return fail(400, 'text is at most 20,000 characters')
    const file = await this.deps.taskFile(ask.task)
    if (file === null) return fail(404, `there is no task ${ask.task} on the server`)
    const refused = this.deps.steerRefused(asker.user, { id: ask.task, for: file.for })
    if (refused !== null) return fail(403, refused)
    const said = await this.deps.say(`agent:${ask.task}` as ConversationId, ask.text, {
      user: asker.user,
      surface: API_SURFACE,
      key: ask.key,
      device: asker.device,
    })
    if (typeof said === 'string') return fail(409, said)
    return { status: 202, body: { task: ask.task, seq: said.seq, again: said.again } }
  }

  /** A question answered from the knowledge layer, by the asker's own Tade. */
  private async ask(asker: Asker, input: Record<string, unknown>): Promise<Answer> {
    const question = input.question
    if (typeof question !== 'string' || question.trim() === '')
      return fail(400, 'say what to answer: question')
    if (question.length > 4_000) return fail(400, 'question is at most 4,000 characters')
    const repos = input.repos ?? []
    if (!Array.isArray(repos) || repos.some((one) => typeof one !== 'string' || !REPO.test(one)))
      return fail(400, 'repos are owner/name, like ["acme/payments", "acme/ledger"]')
    if (repos.length > 10) return fail(400, 'at most 10 repos')
    const project = input.project
    if (project !== undefined && (typeof project !== 'string' || project === ''))
      return fail(400, 'project is a project’s name')
    if (!this.deps.may(asker.user, 'read'))
      return fail(403, 'you do not use this server now, so it reads you nothing')
    const held = this.held.get(asker.user)
    if (!held) return fail(503, NOT_RUNNING)
    if (!held.ask)
      return fail(
        503,
        'your Tade on the server has no knowledge layer: the knowledge extension is off',
      )
    const answered = await held.ask({
      question,
      repos: repos as string[],
      ...(typeof project === 'string' ? { project } : {}),
    })
    return { status: 200, body: { answer: answered.text, ...asObject(answered.data) } }
  }

  // --- who asks ---

  private askerOf(req: IncomingMessage): Asker | string {
    const header = headerOf(req, 'authorization')
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : null
    if (!token)
      return 'say Authorization: Bearer <session>, a session of a device linked to this server'
    const session = this.deps.sessionOf(token)
    if (session === null) return 'that session is not one this server holds, or it has ended'
    if (session.device.kind === 'node') return 'a node is not a person, and acts for nobody'
    return { user: session.device.user, device: session.device.id }
  }

  // --- MCP ---

  private async mcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = headerOf(req, 'origin')
    if (origin !== null && !this.deps.origins().includes(origin))
      return reply(res, fail(403, 'not from this origin'))
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST')
      return reply(res, fail(405, 'POST one JSON-RPC message; this server opens no stream'))
    }
    const asker = this.askerOf(req)
    if (typeof asker === 'string') {
      res.setHeader('www-authenticate', 'Bearer')
      return reply(res, fail(401, asker))
    }
    const message = await jsonOf(req)
    if (typeof message === 'string') return rpc(res, null, { code: -32700, message })
    const id = message.id
    const hasId = typeof id === 'string' || typeof id === 'number'
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string')
      return rpc(res, hasId ? id : null, { code: -32600, message: 'not a JSON-RPC 2.0 request' })
    // A notification or a response: taken, and nothing said back.
    if (!hasId) {
      res.writeHead(202, { 'cache-control': 'no-store' })
      return void res.end()
    }
    const params =
      typeof message.params === 'object' && message.params !== null
        ? (message.params as Record<string, unknown>)
        : {}
    switch (message.method) {
      case 'initialize': {
        const asked = params.protocolVersion
        const version = (MCP_VERSIONS as readonly unknown[]).includes(asked)
          ? (asked as string)
          : MCP_VERSIONS[0]
        return rpc(res, id, null, {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'tade', title: 'Tade Server', version: '1' },
          instructions: INSTRUCTIONS,
        })
      }
      case 'ping':
        return rpc(res, id, null, {})
      case 'tools/list':
        return rpc(res, id, null, { tools: this.tools(asker) })
      case 'tools/call': {
        const name = params.name
        const input =
          typeof params.arguments === 'object' && params.arguments !== null
            ? (params.arguments as Record<string, unknown>)
            : {}
        const answer = await this.call(asker, name, input).catch(
          (cause: unknown): Answer =>
            fail(500, cause instanceof Error ? cause.message : String(cause)),
        )
        if (answer === null)
          return rpc(res, id, { code: -32602, message: `there is no tool ${String(name)}` })
        return rpc(res, id, null, {
          content: [{ type: 'text', text: JSON.stringify(answer.body) }],
          structuredContent: answer.body,
          isError: answer.status >= 400,
        })
      }
      default:
        return rpc(res, id, { code: -32601, message: `there is no method ${message.method}` })
    }
  }

  /** The tools, each a route of the API's; the projects are said as the person's Tade has them now. */
  private tools(asker: Asker): readonly Record<string, unknown>[] {
    const projects = this.held.get(asker.user)?.projects() ?? []
    const key = {
      type: 'string',
      pattern: KEY.source,
      description:
        'Any 8–64 letters, digits, _ or -, new for each request. Send the same key again to retry safely: the request is carried out once.',
    }
    return [
      {
        name: 'task_create',
        title: 'Put work in a project’s queue',
        description:
          'Put work in one of the projects in your Tade on the server, in your own words. Its agent starts by the queue’s rule — in a sandbox, coming back with a pull request — and is told exactly the prompt. Answers the task’s id.',
        inputSchema: {
          type: 'object',
          properties: {
            project: {
              type: 'string',
              description: 'The project, by name.',
              ...(projects.length > 0 ? { enum: [...projects] } : {}),
            },
            prompt: {
              type: 'string',
              maxLength: 8_000,
              description: 'What to do, as you would tell an engineer.',
            },
            key,
          },
          required: ['project', 'prompt'],
          additionalProperties: false,
        },
      },
      {
        name: 'task_status',
        title: 'How a task stands',
        description:
          'How a task stands: its state (queued, working, blocked, review, merged, failed, parked, or unknown where it cannot be told), why, whether it is finished, and its pull request where it has one.',
        inputSchema: {
          type: 'object',
          properties: { task: { type: 'string', description: 'The task, as <project>/<name>.' } },
          required: ['task'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true },
      },
      {
        name: 'knowledge_ask',
        title: 'Ask how the code works',
        description:
          'Answer a question about your repositories from what the server knows — the graph of edges between them at their current commits, its pages, documents and your notes — with every claim cited where it was read (owner/repo@commit:path#line). Name the repositories it is about. Answers the answer as it is to be shown, its id, its kind (answered, research, or over what an answer may spend), its confidence and what it cost. It spends a few cents a question.',
        inputSchema: {
          type: 'object',
          properties: {
            question: { type: 'string', maxLength: 4_000, description: 'The question, as asked.' },
            repos: {
              type: 'array',
              maxItems: 10,
              items: { type: 'string', pattern: REPO.source },
              description: 'The repositories it is about, owner/name.',
            },
            project: {
              type: 'string',
              description: 'The project it was asked about, where there is one.',
              ...(projects.length > 0 ? { enum: [...projects] } : {}),
            },
          },
          required: ['question'],
          additionalProperties: false,
        },
      },
      {
        name: 'task_say',
        title: 'Tell a task’s agent something',
        description:
          'Say something to a task’s agent, as a steer: it is written into the agent’s conversation, as yours, and reaches the agent the way its harness takes one.',
        inputSchema: {
          type: 'object',
          properties: {
            task: { type: 'string', description: 'The task, as <project>/<name>.' },
            text: { type: 'string', maxLength: 20_000 },
            key,
          },
          required: ['task', 'text'],
          additionalProperties: false,
        },
      },
    ]
  }

  /** One tool, as its route answers it; null for a tool there is none of. */
  private call(
    asker: Asker,
    name: unknown,
    input: Record<string, unknown>,
  ): Promise<Answer | null> {
    const key = typeof input.key === 'string' ? input.key : newKey()
    if (name === 'task_create')
      return this.create(asker, { project: input.project, prompt: input.prompt, key })
    if (name === 'task_status')
      return this.status(asker, typeof input.task === 'string' ? input.task : '')
    if (name === 'knowledge_ask') return this.ask(asker, input)
    if (name === 'task_say')
      return this.say(asker, {
        task: typeof input.task === 'string' ? input.task : '',
        text: input.text,
        key,
      })
    return Promise.resolve(null)
  }
}

/** What the MCP server tells a client about itself. */
const INSTRUCTIONS =
  'Tade runs coding agents for you on your own server. task_create puts work in a project’s queue and answers its task; task_status says how it stands; task_say tells its agent something; knowledge_ask answers how the code works, cited, from what the server knows. Work is started by the queue, never by the caller, and merging stays a person’s.'

/**
 * A key for a tool call that did not say one: a fresh one, so the call is
 * carried out — and a retry of it is a second request, which the tool's
 * description says.
 */
const newKey = (): string => randomBytes(18).toString('base64url')

/** What a tool's data is, as fields beside the answer: an object's own, and nothing else. */
function asObject(data: unknown): Record<string, unknown> {
  return typeof data === 'object' && data !== null && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : {}
}

function headerOf(req: IncomingMessage, name: string): string | null {
  const value = req.headers[name]
  return typeof value === 'string' ? value : null
}

/** A request's JSON object, read to `BODY_MOST` at most; why not, in words. */
async function jsonOf(req: IncomingMessage): Promise<Record<string, unknown> | string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > BODY_MOST) return `the body is more than ${BODY_MOST} bytes`
    chunks.push(chunk as Buffer)
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return 'the body is one JSON object'
    return parsed as Record<string, unknown>
  } catch (cause) {
    // Answered to the caller as the reason, with the parser's own words.
    return `the body is not JSON: ${cause instanceof Error ? cause.message : String(cause)}`
  }
}

function reply(res: ServerResponse, answer: Answer): void {
  res.writeHead(answer.status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(answer.body))
}

function rpc(
  res: ServerResponse,
  id: string | number | null,
  error: { code: number; message: string } | null,
  result?: unknown,
): void {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result }))
}
