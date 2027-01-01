import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { inJob, located, stopGroup } from '@tade/core'

// Claude Code, started on an account and asked about its claude.ai connectors
// over its own control protocol: which are connected, and one call to one tool.
//
// **No model answers, so nothing is spent.** `initialize`, `mcp_status` and
// `mcp_call` are control requests: they go down the process's own input and come
// back on its output, and no message is ever sent. Reaching a connector with
// `claude -p "…"` instead is a whole conversation of its own, on the plan, with
// every connector's tools in it, and in none of Tade's figures.
//
// **The sign-in stays Claude Code's.** The process holds it and reaches
// claude.ai with it; what comes back here is a tool's answer.
//
// It loads no settings, no project's servers and no tools, in a folder of
// Tade's own, so what it offers is the account's connectors and nothing else.

/** How a connector's name begins as Claude Code says it. */
const FROM = 'claude.ai '

/** Long enough for a cold start and every connector to answer; two to four seconds measured. */
export const OPEN_MS = 30_000
/** How long one question that no connector answers may take. */
const ASK_MS = 15_000
/** How often it is asked whether the connectors have all answered yet. */
const LOOK_MS = 200

export const ARGS = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--tools',
  '',
  '--setting-sources',
  '',
  '--disable-slash-commands',
  '--permission-mode',
  'dontAsk',
  '--no-session-persistence',
]

export const INSTALL =
  'Claude Code is not installed, and claude.ai connectors are reached through it: install it, then ask again'
const TOO_OLD =
  'this Claude Code cannot call a connector without a conversation: update it (`claude update`), then ask again'

export type Env = Readonly<Record<string, string | undefined>>

export interface ConnectorTool {
  /** As the connector calls it: `getJiraIssue`. */
  name: string
  /** Whether the connector says it only reads. What it does not say is a no. */
  reads: boolean
}

export interface Connector {
  /** As claude.ai shows it: `Atlassian MCP`. */
  name: string
  /** `connected`, or why not, in Claude Code's own word: `needs-auth`, `failed`, `pending`. */
  status: string
  tools: ConnectorTool[]
}

/** What Claude Code calls a connector's tool: `Asana (2)` is `Asana_2` to it. */
export function fullName(connector: string, tool: string): string {
  const name = connector.replace(/[^A-Za-z0-9_-]/g, '_').replace(/_+/g, '_')
  return `mcp__claude_ai_${name.replace(/^_|_$/g, '')}__${tool}`
}

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {}
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** The connectors in an `mcp_status` answer: claude.ai's alone, whatever else is configured. */
export function connectorsIn(answer: unknown): Connector[] {
  return list(fields(answer).mcpServers).flatMap((one) => {
    const { name, scope, status, tools } = fields(one)
    if (scope !== 'claudeai' || typeof name !== 'string') return []
    return [
      {
        name: name.startsWith(FROM) ? name.slice(FROM.length) : name,
        status: typeof status === 'string' ? status : 'unknown',
        tools: list(tools).flatMap((tool) => {
          const said = fields(tool)
          return typeof said.name === 'string'
            ? [{ name: said.name, reads: fields(said.annotations).readOnly === true }]
            : []
        }),
      },
    ]
  })
}

interface Waiting {
  done(answer: unknown): void
  failed(why: Error): void
}

/** One Claude Code process on one account, open until it is closed or ends. */
export class Session {
  private readonly waiting = new Map<string, Waiting>()
  private readonly child: ChildProcess
  private asked = 0
  private trouble = ''
  /** Why it can answer nothing more, or null while it can. */
  gone: string | null = null

  private constructor(cwd: string, env: Env) {
    mkdirSync(cwd, { recursive: true, mode: 0o700 })
    const held = inJob(located('claude', env), ARGS)
    this.child = spawn(held.file, held.args, {
      cwd,
      env: env as NodeJS.ProcessEnv,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    // Waiting for the next question is no reason for Tade to stay open. Its
    // input closes with Tade, which ends it.
    this.child.unref()
    this.child.on('error', (err: NodeJS.ErrnoException) =>
      this.end(err.code === 'ENOENT' ? INSTALL : `Claude Code did not start: ${err.message}`),
    )
    this.child.on('close', () =>
      this.end(`Claude Code ended${this.trouble ? `: ${this.trouble.trim()}` : ' without a word'}`),
    )
    this.child.stdin?.on('error', () => this.end('Claude Code stopped listening'))
    this.child.stderr?.setEncoding('utf8')
    this.child.stderr?.on('data', (said: string) => {
      this.trouble = (this.trouble + said).slice(-400)
    })
    if (this.child.stdout)
      createInterface({ input: this.child.stdout }).on('line', (line) => this.heard(line))
  }

  /** Start one and wait until its connectors have answered, or `OPEN_MS` has gone. */
  static async open(cwd: string, env: Env, openMs = OPEN_MS): Promise<Session> {
    const session = new Session(cwd, env)
    try {
      const { capabilities } = fields(await session.ask({ subtype: 'initialize' }))
      if (!list(capabilities).some((one) => String(one).startsWith('mcp_call')))
        throw new Error(TOO_OLD)
      const by = Date.now() + openMs
      while (!(await session.settled()) && Date.now() < by)
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
      return session
    } catch (err) {
      session.close()
      throw err
    }
  }

  private async settled(): Promise<boolean> {
    const answer = fields(await this.ask({ subtype: 'mcp_status' }))
    return (
      !answer.connectorsPending && connectorsIn(answer).every((one) => one.status !== 'pending')
    )
  }

  async connectors(): Promise<Connector[]> {
    return connectorsIn(await this.ask({ subtype: 'mcp_status' }))
  }

  /** What a tool answered, as the connector gave it. */
  call(
    connector: string,
    tool: string,
    input: Fields,
    options: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<unknown> {
    return this.ask(
      { subtype: 'mcp_call', tool: fullName(connector, tool), arguments: input },
      options,
    )
  }

  /** Send a line that is not a question: the one message `schemas.ts` sends to a server of Tade's own. */
  say(line: unknown): void {
    this.child.stdin?.write(`${JSON.stringify(line)}\n`)
  }

  private ask(
    request: Fields,
    { timeoutMs = ASK_MS, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    if (this.gone) return Promise.reject(new Error(this.gone))
    if (signal?.aborted) return Promise.reject(new Error('it was stopped'))
    const id = `tade-${++this.asked}`
    return new Promise((resolve, reject) => {
      const stop = () => failed(new Error('it was stopped'))
      const settle = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
        this.waiting.delete(id)
      }
      const failed = (why: Error) => {
        settle()
        reject(why)
      }
      const timer = setTimeout(
        () =>
          failed(new Error(`Claude Code did not answer within ${Math.round(timeoutMs / 1000)}s`)),
        timeoutMs,
      )
      signal?.addEventListener('abort', stop, { once: true })
      this.waiting.set(id, {
        done: (answer) => {
          settle()
          resolve(answer)
        },
        failed,
      })
      this.say({ type: 'control_request', request_id: id, request })
    })
  }

  private heard(line: string): void {
    let said: Fields
    try {
      said = fields(JSON.parse(line))
    } catch (err) {
      // Not the protocol's: words for a person, which are why it ended if it does.
      if (!(err instanceof SyntaxError)) throw err
      this.trouble = (this.trouble + line).slice(-400)
      return
    }
    if (said.type !== 'control_response') return
    const { request_id, subtype, response, error } = fields(said.response)
    const waiting = this.waiting.get(String(request_id))
    if (subtype === 'success') waiting?.done(response)
    else
      waiting?.failed(new Error(typeof error === 'string' && error ? error : 'it gave no reason'))
  }

  private end(why: string): void {
    this.gone ??= why
    for (const one of [...this.waiting.values()]) one.failed(new Error(this.gone))
  }

  close(): void {
    this.end('it was closed')
    if (this.child.pid !== undefined && this.child.exitCode === null) stopGroup(this.child.pid)
  }
}

/** How long one is kept for the next question: agents ask a connector several things in a row. */
const IDLE_MS = 120_000

/** One session an account, kept a little while after each question. */
export class Sessions {
  private readonly open = new Map<
    string,
    { session: Promise<Session>; asking: number; idle?: NodeJS.Timeout }
  >()
  private readonly idleMs: number

  constructor(idleMs = IDLE_MS) {
    this.idleMs = idleMs
  }

  async with<T>(key: string, cwd: string, env: Env, ask: (one: Session) => Promise<T>): Promise<T> {
    const kept = this.open.get(key)
    if (kept && (await kept.session).gone !== null && this.open.get(key) === kept)
      this.open.delete(key)
    const mine = this.open.get(key) ?? { session: Session.open(cwd, env), asking: 0 }
    this.open.set(key, mine)
    let session: Session
    try {
      session = await mine.session
    } catch (err) {
      if (this.open.get(key) === mine) this.open.delete(key)
      throw err
    }
    clearTimeout(mine.idle)
    mine.asking++
    try {
      return await ask(session)
    } finally {
      if (--mine.asking === 0) {
        mine.idle = setTimeout(() => {
          if (this.open.get(key) === mine) this.open.delete(key)
          session.close()
        }, this.idleMs)
        mine.idle.unref()
      }
    }
  }
}
