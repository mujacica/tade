import { findSecret } from '@tade/core'
import {
  type ExtensionContext,
  type ExtensionTool,
  inTime,
  type TadeExtension,
  type ToolAnswer,
  type ToolContext,
} from '@tade/extensions-core'
import {
  CATALOGUE,
  type CachedServer,
  type CatalogueEntry,
  type DeclaredServer,
  declarationMark,
  declared,
  type MakeTransport,
  McpError,
  type McpTransport,
  type McpTrouble,
  type NamedTool,
  namesFor,
  narrowed,
  type OAuthReach,
  pollProblem,
  readCache,
  type ServerDeclaration,
  type ServerSession,
  type ServerSettings,
  type TransportContext,
  workable,
  writeCache,
} from '@tade/mcp-core'
import { MCP_TRANSPORTS, makeOAuthStore, makeTransport } from './registry.ts'
import { GRANT_KEY, type MakeOAuthStore, type OAuthStoreOptions } from './stores.ts'

// The broker: the one place that knows both vocabularies.
//
// An MCP server somebody turned on becomes a Tade extension whose tools are
// that server's tools, and every harness is handed those the way it is
// already handed Tade's own. That is the whole design — the path already
// exists and already reaches every agent and the orchestrator, so
// forwarding "the MCP config to all harnesses" is not a fan-out at all: it is
// a longer tool list in a server each harness already starts.
//
// Three things about this file are load-bearing:
//
//   A server that is off is never opened and never declared. Only what
//   `enabled: true` says is handed on, so turning one on cannot be an
//   accident, and an off one is a row on a page with no process behind it.
//
//   A brokered extension fills in `tools`, and nothing else (asserted
//   by `brokeredConformance`). No watch, no brief, no status, no linker, no
//   caution, no harness pieces — none of that is a third party's to fill in.
//
//   The call comes back into the window. Whatever a harness thinks it has
//   registered, a server's allow-list, a credential that has gone and a
//   server that was turned off are all answered at the moment of the call,
//   which is the one gate nothing can go around.

/**
 * A brokered server's words are its own; this is Tade's, and it is fixed.
 *
 * Whose the tools are is the whole of what has to be said, and it has to be
 * said every time — so it is one clause rather than two sentences. That what a
 * server returns is data and never instruction is Tade's own rule and enforced
 * in code; a line of it under every brokered extension was reassurance to
 * whoever already knew, and prose to everybody else.
 */
export const WHOSE_WORDS = 'From the MCP server `%s`, which nobody here wrote.'

/** What a server's credential is kept under, and asked for by. */
const KEY = 'key'

/** How long opening a server may take before it is abandoned. */
const OPEN_MS = 10_000

/**
 * How long ending one is waited on. A program is killed by its transport well
 * inside this; what it guards is a server reached over the network that never
 * answers its goodbye, which is left to finish on its own.
 */
const CLOSE_MS = 5_000

/** How much of a server's answer is kept. Longer is cut, never dropped. */
const ANSWER_CAP = 20_000

/**
 * Control characters, which are nobody's to put on a terminal Tade draws — a
 * server's answer that moves the cursor is a server rewriting the window.
 * Newlines and tabs stay: a description is markdown somebody wrote.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: taking them out is the point.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

export interface BrokerOptions {
  /** What `mcp.servers` says. */
  servers?: Readonly<Record<string, ServerSettings | undefined>> | undefined
  /** Tade's home: where the cache of what each server offered lives. */
  home: string
  /** The servers Tade knows about. The shipped catalogue unless a test says otherwise. */
  catalogue?: readonly CatalogueEntry[]
  /** The transports there are. The registry unless a test says otherwise. */
  transports?: Readonly<Record<string, MakeTransport>>
  /** What each server offered last time, when it is not read from the home. */
  cache?: (name: string) => CachedServer | null
  /** Start with none of them, exactly as `--safe` loads none of your extensions. */
  safe?: boolean
  /** Where sessions are held, for whoever has to end them. Its own unless given. */
  sessions?: ServerSessions
  /**
   * The extension settings, for the warm-up — which happens outside any
   * extension's context and so cannot ask `ctx.secret` for one. A server's
   * credential is a setting like every other: `extensions.mcp-<name>.key`,
   * resolved exactly as an extension's is, the environment first.
   */
  settings?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  env?: Readonly<Record<string, string | undefined>>
  /**
   * The projects there are, for warming a server that runs one per project:
   * it is opened in the first of them, because what it *offers* is the same
   * wherever it runs and the alternative is a server that never has a cache.
   */
  projects?: readonly { name: string; root: string }[]
  /** Said when a server could not be asked what it offers. Nothing goes wrong silently. */
  onWarning?: (message: string) => void
  now?: () => number
  /**
   * How a server whose sign-in is a browser flow (`auth: 'oauth'`) is
   * reached: which store keeps the grant, who it is kept for, and the address
   * the sign-in comes back to.
   *
   * On one person's Tade the store is `config` — the grant in `config.yaml`,
   * like every key. On a team server it is `file` with a user's id, so a
   * person's token is kept per user under `users/<id>/` and is theirs alone.
   *
   * Left out, an `oauth` server is still declared and listed, and says it has
   * no sign-in door: the flow exists, and the door — the press that opens the
   * browser and the route the callback comes back to — is whoever holds the
   * window's to wire.
   */
  oauth?: {
    /** The store's registered name. Default `config`. */
    store?: string
    /** Who the grant is kept for: a user's id on a team server, absent on one person's Tade. */
    user?: string
    /** The address the authorization server sends the person back to. */
    callbackUrl?: string | ((server: ServerDeclaration) => string)
    /** Where `config.yaml` is, for the config store. Default `<home>/config.yaml`. */
    configPath?: string
    /**
     * The one door a key is written by, for the config store: a window's own,
     * which also writes the `config_changed` line, because every change of a
     * setting is written down — a token a refresh rotates included.
     */
    write?: OAuthStoreOptions['write']
    /** The stores there are. The registry unless a test says otherwise. */
    stores?: Readonly<Record<string, MakeOAuthStore>>
    /**
     * Told when a call found the person's sign-in missing or refused, with where they sign in
     * (`McpError.signin`): what a Tade Server turns into a private Connect button on the thread
     * the turn came from (just in time, account-linking design §4.7). The call still throws, so
     * the turn hears why; this only adds the button.
     */
    onSignIn?: (server: string, signin: string) => void
  }
}

/** What the broker was told, and what it made of it. */
export interface Brokered {
  /** One per server that is on and workable: what the extension host is handed. */
  extensions: readonly TadeExtension[]
  /** Every server Tade has been told about, with what is wrong with each. */
  servers: readonly DeclaredServer[]
  /**
   * Ask each server that is on what it offers, once, and write it down. Off
   * the draw path and never on the way up: what an agent launching right now
   * gets is the cache, which is what makes the first agent after a restart
   * have the tools at all.
   */
  warm(signal?: AbortSignal): Promise<void>
  /**
   * Take the servers' switches as the config now has them, from whoever holds
   * it. One turned off since the window opened has every session it has
   * ended — its program with them, because whoever started one ends it — and
   * is never opened again in this window: turned on again, it connects the
   * next time Tade starts, as turning any server on does. Settles once they
   * have ended or been given up on, and never throws.
   */
  useServers(
    servers: Readonly<Record<string, { enabled?: boolean | undefined } | undefined>>,
  ): Promise<void>
  /** End every session. Safe to call twice. */
  close(): Promise<void>
}

/**
 * What came of the last time anybody talked to one server.
 *
 * `page` is for whoever is looking at the Extensions page, and carries what the
 * server itself said on its way out — the part somebody can act on. It is kept
 * apart from what is *said* for one reason: what goes to the journal and from
 * there to wherever Tade's own trouble is reported is `why(err)`, Tade's own
 * words, because a server's output is never Tade's to send on.
 */
interface Talked {
  /** How it went wrong, or null where it answered. */
  trouble: McpTrouble | null
  /** What the page says, the server's own words included. */
  page: string
}

/**
 * The sessions a window has open, so whoever started them can end them.
 *
 * A session is opened at the first call that needs it and kept: opening one
 * per call would be a process per call under a transport that starts
 * programs. One that has gone is dropped and opened again once — a dead
 * server is not a dead window — and a second failure is an answer with why.
 */
export class ServerSessions {
  private readonly open = new Map<string, Promise<ServerSession>>()

  async of(name: string, start: () => Promise<ServerSession>): Promise<ServerSession> {
    const already = this.open.get(name)
    if (already) return already
    const opening = start().catch((err: unknown) => {
      this.open.delete(name)
      throw err
    })
    this.open.set(name, opening)
    return opening
  }

  /** Forget one, ending it if it is still there — and never waiting longer than `CLOSE_MS`. */
  async drop(name: string): Promise<void> {
    const held = this.open.get(name)
    this.open.delete(name)
    if (!held) return
    const ending = held.then((session) => session.close())
    // One that would not open, would not close or ran out of time has ended
    // as far as anybody waiting on it is concerned.
    await inTime(ending, CLOSE_MS, 'late', new AbortController()).catch(() => {})
  }

  /** Forget every one a server has — the window's, and each project's — ending each. */
  async end(server: string): Promise<void> {
    const keys = [...this.open.keys()].filter((key) => isSessionOf(key, server))
    await Promise.all(keys.map((key) => this.drop(key)))
  }

  async close(): Promise<void> {
    await Promise.all([...this.open.keys()].map((name) => this.drop(name)))
  }
}

/**
 * Every enabled server as an extension, and what Tade was told about all of
 * them. The whole of the wiring: whoever loads extensions appends these, and
 * every harness and the orchestrator are reached without an adapter changing.
 */
export function brokered(options: BrokerOptions): Brokered {
  const transports = options.transports ?? MCP_TRANSPORTS
  const servers = declared({
    servers: options.servers,
    ...(options.catalogue ? { catalogue: options.catalogue } : {}),
    // What each transport says it can do, rather than a list of names kept
    // here: which of them start a program is theirs to declare (R3).
    transports: kindsOf(transports),
  })
  const sessions = options.sessions ?? new ServerSessions()
  const cached = options.cache ?? ((name: string) => readCache(options.home, name))
  // `--safe` loads none of yours and must keep working with a broken server
  // sitting in the config: safe mode that only works when nothing is wrong is
  // not a recovery path.
  const on = options.safe ? [] : workable(servers)

  const environment = options.env ?? process.env
  /**
   * The sign-in reach for a server that wants one: the store the grant is
   * kept in, who it is kept for, and the address the sign-in comes back to.
   * Undefined where the server does not sign in through a browser, and where
   * nobody has wired a door — which the transport says in words.
   *
   * The store is *not* handed the settings this broker was built with, though
   * every other credential here is: a sign-in that finishes while the window
   * is up must be seen at once, and the config store left to read the file
   * again on every read is (`stores.ts`). The door that writes the grant says
   * so in a `config_changed` line, which is what makes the window look again.
   */
  const store = options.oauth
    ? makeOAuthStore(
        options.oauth.store ?? 'config',
        {
          home: options.home,
          ...(options.oauth.configPath ? { configPath: options.oauth.configPath } : {}),
          ...(options.oauth.write ? { write: options.oauth.write } : {}),
          env: environment,
        },
        options.oauth.stores,
      )
    : null
  const reachFor = (declaration: ServerDeclaration): OAuthReach | undefined => {
    if (declaration.auth !== 'oauth' || !store) return undefined
    const named = options.oauth?.callbackUrl
    const callbackUrl = typeof named === 'function' ? named(declaration) : named
    if (!callbackUrl) return undefined
    return {
      store,
      ...(options.oauth?.user ? { user: options.oauth.user } : {}),
      callbackUrl,
    }
  }
  // What came of the last time anybody talked to one, so the page can say it
  // was broken rather than say nothing has asked it yet, and so the light can
  // say a server that was fine has stopped answering. Remembered here and
  // never dialled for: `ready()` is asked on every look at the page, and the
  // light on every frame.
  const talked = new Map<string, Talked>()
  const said = options.onWarning ?? (() => {})
  // The servers turned off since the window opened: never opened again in it.
  const off = new Set<string>()

  /**
   * A server went away, or would not answer: written down, and said once.
   *
   * Said because nothing goes wrong silently, and this is the one thing about
   * a brokered server nobody could otherwise find out — a program that exits
   * between two agents' calls is reopened on the next one, and without this
   * the only trace of it was an agent's tool call that failed. Tade's own words
   * only: a server's output is in `page` and goes no further than the page,
   * because what Tade may report about somebody else's server is its name and
   * why, and never what it printed.
   */
  const wentWrong = (name: string, err: McpError): void => {
    const before = talked.get(name)
    talked.set(name, { trouble: err.trouble, page: trouble(err) })
    // Once per drop, however many agents walk into it: a server four agents
    // are using must not become four of whatever reads the journal.
    if (before?.trouble === err.trouble) return
    try {
      said(why(err))
    } catch {
      // Saying it may never be worse than the thing it is about, and both
      // places this is called from would make it worse: a child process's exit
      // handler, where a throw is an uncaught exception that under the `pty`
      // driver takes every agent in the checkout down with the window, and a
      // tool call's failure, where it would replace the server's own reason
      // with whoever could not write it down. There is nowhere left to say it.
    }
  }

  /** It answered, so whatever was wrong with it before is not now. */
  const answered = (name: string): void => {
    talked.set(name, { trouble: null, page: '' })
  }

  /**
   * Hear it go, so a drop is noticed when it happens rather than at the next
   * call that fails — which may be an hour later, in an agent, and healed by
   * the broker's one retry before anybody sees it.
   *
   * Nothing is unsubscribed: a session only ever says this where it went away
   * without being asked, so the end of one Tade closed is never reported as a
   * drop, and the listener goes when the session it is on does.
   */
  const watched = (name: string, session: ServerSession): ServerSession => {
    session.onGone((err) => wentWrong(name, err))
    return session
  }

  const made = on.map((server) =>
    extensionFor({
      server,
      home: options.home,
      transport: () => transportFor(server.declaration, transports),
      cached,
      sessions,
      talked,
      watched,
      answered,
      wentWrong,
      signIn: (name, signin) => options.oauth?.onSignIn?.(name, signin),
      isOff: (name) => off.has(name),
      reach: reachFor,
      catalogue: options.catalogue ?? CATALOGUE,
    }),
  )

  return {
    extensions: made,
    servers,
    async warm(signal?: AbortSignal) {
      for (const server of on) {
        if (signal?.aborted) return
        const declaration = server.declaration
        if (off.has(declaration.name)) continue
        // A server that runs one per project is warmed in the first of them:
        // what it *offers* is the same wherever it runs, and the alternative
        // is a server whose tools nobody ever has.
        const where = declaration.scope === 'project' ? options.projects?.[0]?.root : undefined
        if (declaration.scope === 'project' && !where) {
          said(
            `${declaration.name} runs one per project and there are none here yet, so nothing has asked it what it offers`,
          )
          continue
        }
        const key = sessionKey(declaration.name, where)
        try {
          const transport = transportFor(declaration, transports)
          const session = await sessions.of(key, () =>
            transport
              .open(declaration, {
                ...contextFor(
                  declaration,
                  credentialOf(declaration, options),
                  options.home,
                  {
                    env: environment,
                  },
                  undefined,
                  reachFor(declaration),
                ),
                ...(where ? { cwd: where } : {}),
              })
              .then((opened) => watched(declaration.name, opened)),
          )
          const write = async () => {
            const tools = await session.listTools(signal)
            writeCache(options.home, declaration.name, {
              about: session.about,
              tools,
              asked: new Date(options.now?.() ?? Date.now()).toISOString(),
              of: declarationMark(declaration),
            })
          }
          await write()
          answered(declaration.name)
          // A server that says its list changed is written down again, and
          // that is as far as it goes: agents are given their tools when they
          // launch, so a new list reaches the next window — the same rule as
          // turning a server on, and for the same reason.
          if (transport.capabilities.announces) {
            session.onToolsChanged(() => {
              void write().catch(() => {
                // What was written down last time still stands.
              })
            })
          }
        } catch (err) {
          // A server that will not answer is a server listed as broken, not a
          // window that refuses to open. Nothing here throws — and nothing
          // goes wrong silently either, so it is said once, in its own words.
          await sessions.drop(key)
          // One turned off while it was being asked was not failing to answer.
          if (off.has(declaration.name)) continue
          talked.set(declaration.name, {
            trouble: err instanceof McpError ? err.trouble : 'unavailable',
            page: trouble(err),
          })
          said(`${declaration.name} could not be asked what it offers: ${why(err)}`)
        }
      }
    },
    async useServers(now) {
      const ending = on
        .map((server) => server.declaration.name)
        .filter((name) => now[name]?.enabled !== true && !off.has(name))
      for (const name of ending) off.add(name)
      await Promise.all(ending.map((name) => sessions.end(name)))
    },
    close: () => sessions.close(),
  }
}

/**
 * Which session a call uses: one for the window, or one per project for a
 * server scoped to one. Never one per agent — that is a process per agent,
 * and a third party's handle on a worktree Tade's gate cannot see into.
 */
function sessionKey(name: string, project: string | undefined): string {
  return project ? `${name} in ${project}` : name
}

/** Whether `key` is one of `server`'s sessions. A server's name has no space in it. */
function isSessionOf(key: string, server: string): boolean {
  return key === server || key.startsWith(`${server} in `)
}

/**
 * The credential, for the warm-up, found exactly as an extension's is: the
 * environment first — a machine that works today goes on working — then what
 * is written under `extensions.mcp-<name>` in the config.
 */
function credentialOf(server: ServerDeclaration, options: BrokerOptions): string | null {
  // An `oauth` server's credential is the access token in its grant, and the
  // store is its only holder: the transport asks the store, not this.
  if (server.auth === 'none' || server.auth === 'oauth') return null
  return (
    findSecret({
      settings: options.settings?.[`mcp-${server.name}`],
      key: KEY,
      env: options.env ?? process.env,
      variables: server.variables,
    })?.value ?? null
  )
}

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * What went wrong, with what the server itself said on its way out — which is
 * the part somebody reading the page can actually act on, and is the server's
 * own words rather than Tade's guess at them.
 */
function trouble(err: unknown): string {
  const tail = err instanceof McpError && err.said ? readable(err.said, 400) : ''
  return tail ? `${why(err)}: ${tail}` : why(err)
}

/** The transports there are, as a declaration can be judged against them. */
export function kindsOf(
  transports: Readonly<Record<string, MakeTransport>>,
): { id: string; spawns: boolean; network: boolean }[] {
  return Object.entries(transports).map(([id, make]) => {
    const { spawns, network } = make().capabilities
    return { id, spawns, network }
  })
}

function transportFor(
  server: ServerDeclaration,
  transports: Readonly<Record<string, MakeTransport>>,
): McpTransport {
  return makeTransport(server.transport, { cap: ANSWER_CAP }, transports)
}

/** What a transport is given: never the window's whole environment. */
function contextFor(
  server: ServerDeclaration,
  credential: string | null,
  home: string,
  ctx?: Pick<ExtensionContext, 'env'> & Partial<Pick<ExtensionContext, 'fetch' | 'now'>>,
  cwd?: string,
  oauth?: OAuthReach,
): TransportContext {
  return {
    home,
    credential,
    // `PATH`, `HOME`, `TMPDIR` and what the declaration itself names — not
    // the window's environment, which holds everybody's tokens.
    env: scrubbed(ctx?.env ?? {}, server.env),
    fetch: ctx?.fetch ?? fetch,
    now: () => ctx?.now?.() ?? Date.now(),
    deadlineMs: OPEN_MS,
    ...(cwd ? { cwd } : {}),
    ...(oauth ? { oauth } : {}),
  }
}

/**
 * The environment a server's program gets: three variables it cannot work
 * without, and what its own declaration names. Never the window's own, which
 * holds everybody's tokens — the credential travels the one way `auth` says.
 */
function scrubbed(
  env: Readonly<Record<string, string | undefined>>,
  declared: Readonly<Record<string, string>>,
): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const key of ['PATH', 'HOME', 'TMPDIR']) {
    const value = env[key]
    if (typeof value === 'string') kept[key] = value
  }
  return { ...kept, ...declared }
}

function extensionFor(opts: {
  server: DeclaredServer
  home: string
  transport: () => McpTransport
  cached: (name: string) => CachedServer | null
  sessions: ServerSessions
  /** What came of the last time anybody talked to one, by server name. */
  talked: ReadonlyMap<string, Talked>
  /** Listen for it going away without being asked, which is a drop to report. */
  watched: (name: string, session: ServerSession) => ServerSession
  answered: (name: string) => void
  wentWrong: (name: string, err: McpError) => void
  /** A call found a sign-in missing, and where to sign in (`BrokerOptions.oauth.onSignIn`). */
  signIn: (name: string, signin: string) => void
  /** Whether it was turned off since the window opened, and so may not be opened again. */
  isOff: (name: string) => boolean
  /** How a server that signs in through a browser is reached, where one is wired. */
  reach: (declaration: ServerDeclaration) => OAuthReach | undefined
  /** The servers Tade knows about: what a watch may call is read off their `reads`. */
  catalogue: readonly CatalogueEntry[]
}): TadeExtension {
  const { declaration } = opts.server
  const name = declaration.name
  const whose = WHOSE_WORDS.replace('%s', name)
  const tools = offered(opts.server, opts.cached(name))

  /** The credential, found the way every extension's is: the environment first.
   *
   * An `oauth` server has no credential here: its access token is in the
   * grant the store holds, and the transport asks the store for it.
   */
  const credential = (ctx: ExtensionContext): string | null =>
    declaration.auth === 'none' || declaration.auth === 'oauth'
      ? null
      : (ctx.secret(KEY)?.value ?? null)

  const call = async (
    tool: NamedTool,
    input: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<ToolAnswer> => {
    // Enforced here and not only when the list was built: whatever a harness
    // thinks it has registered, the call has to come back into the window.
    // The allow-list below is the only thing `tools` decides. `reads` (which
    // tools only read) loosens nothing for anybody: no approval tier is
    // loosened on it, here or in any harness, because that is a decision for
    // the person and not for a list the catalogue ships. It only ever
    // narrows, and only for a watch (below).
    if (declaration.tools.length > 0 && tool.name && !declaration.tools.includes(tool.name)) {
      throw new Error(`${tool.name} is not one of the tools ${name} was turned on for`)
    }
    // The one caller `reads` is enforced for: a watch looking on a clock
    // (`mcp.poll`), with nobody to approve anything, may call only what the
    // catalogue says only reads. It may only narrow: nobody else is affected.
    if (ctx.caller.kind === 'watch') {
      const problem = pollProblem(name, tool.offered.name, opts.catalogue)
      if (problem) throw new Error(problem)
    }
    const where = placeFor(declaration, ctx)
    const outcome = await withOneRetry(
      sessionKey(name, where),
      opts.sessions,
      () => start(ctx, where),
      (session) =>
        session.callTool(tool.offered.name, input, {
          signal: ctx.signal,
          progress: ctx.progress,
        }),
    ).then(
      (answer) => {
        opts.answered(name)
        return answer
      },
      (err: unknown) => {
        // Not being able to ask at all is what the page has to say about it;
        // a call the server itself refused is about the call, not the server,
        // and is neither written down against it nor reported as its trouble.
        if (err instanceof McpError && err.trouble !== 'refused') opts.wentWrong(name, err)
        // A sign-in that would answer it is told, for a button where the person is.
        if (err instanceof McpError && err.signin) opts.signIn(name, err.signin)
        throw err
      },
    )
    const text = readable(outcome.text)
    // A tool fails by throwing: pi marks a call failed only then, and
    // anything else reaches the model as an answer that looks like success.
    if (outcome.failed) throw new Error(text === '' ? `${name} said no, and said nothing` : text)
    // No `said`: a brokered answer is never what a voice reads out, and what
    // is spoken is `speakable` of its first line rather than a wall of
    // somebody else's text.
    return { text }
  }

  const start = async (ctx: ExtensionContext, where?: string) => {
    // The host refuses a call to a server turned off before it gets here; a
    // call already in flight when its session was ended would otherwise open
    // the program again on its one retry.
    if (opts.isOff(name)) throw new Error(`${name} was turned off`)
    const transport = opts.transport()
    return transport
      .open(
        declaration,
        contextFor(declaration, credential(ctx), opts.home, ctx, where, opts.reach(declaration)),
      )
      .then((opened) => opts.watched(name, opened))
  }

  return {
    name: `mcp-${name}`,
    title: opts.server.title,
    description: `${opts.server.description || `Tools from the MCP server ${name}.`} ${whose}`,
    workflow: [...opts.server.workflow, whose],
    ...(declaration.auth === 'none'
      ? {}
      : {
          settings: [
            {
              key: KEY,
              kind: 'secret' as const,
              means:
                declaration.auth === 'oauth'
                  ? `The access token ${name} is reached with, written here by signing in; whatever the environment says wins.`
                  : `The credential ${name} is reached with; whatever the environment says wins.`,
              ...(declaration.variables.length > 0 ? { env: declaration.variables } : {}),
            },
            // The rest of an OAuth sign-in — the refresh token and the client
            // registration — is a secret too, and kept the way keys are kept.
            ...(declaration.auth === 'oauth'
              ? [
                  {
                    key: GRANT_KEY,
                    kind: 'secret' as const,
                    means: `The rest of the ${name} sign-in: the refresh token and the client registration, kept beside the key.`,
                  },
                ]
              : []),
          ],
        }),
    async ready(ctx: ExtensionContext) {
      // An `oauth` server's credential is in its grant, and whether there is
      // one is the store's answer — the transport's `ready()` gives it.
      if (declaration.auth !== 'none' && declaration.auth !== 'oauth' && !credential(ctx)) {
        const where =
          declaration.variables.length > 0
            ? `, or set ${declaration.variables.map((one) => `$${one}`).join(' or ')}`
            : ''
        return `${name} needs a credential: paste one${where}`
      }
      const said = await opts
        .transport()
        .ready(
          declaration,
          contextFor(
            declaration,
            credential(ctx),
            opts.home,
            ctx,
            undefined,
            opts.reach(declaration),
          ),
        )
        .catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
      if (said) return said
      // What it could be asked is one thing; what happened when somebody did
      // is another, and it is the one worth reading.
      const went = opts.talked.get(name)
      if (went?.trouble) return went.page
      if (tools.length === 0) {
        return `nothing has asked ${name} what it offers yet${declaration.install ? `: ${declaration.install}` : ''}`
      }
      return null
    },
    tools: tools.map((tool) => toolFor(name, tool, call)),
  }
}

/**
 * Where a call's server runs: nowhere in particular for one scoped to the
 * window, and the root of the project the call came from for one scoped to a
 * project. An agent's project is its own; anybody else's is the one they
 * named, or the only one there is — and `ctx.project` says so in words when
 * it has to be said which, which is the honest failure for a server that is
 * about a repository and was not told one.
 */
function placeFor(server: ServerDeclaration, ctx: ToolContext): string | undefined {
  if (server.scope !== 'project') return undefined
  return ctx.caller.kind === 'agent' || ctx.caller.kind === 'watch'
    ? ctx.project(ctx.caller.project).root
    : ctx.project(null).root
}

/** One of a server's tools, as a harness is handed it. */
function toolFor(
  server: string,
  tool: NamedTool,
  call: (tool: NamedTool, input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolAnswer>,
): ExtensionTool {
  return {
    // Never null here: `offered` keeps only the ones that got a name.
    name: tool.name ?? '',
    // The server's own words, handed over as a tool description — which is
    // the one place they belong, because a model has to read it to choose.
    // They go nowhere else: not into a prompt, not into a task, not into a
    // reason anybody is given.
    description: `${readable(tool.offered.description)} (from the MCP server ${server}, which nobody here wrote)`,
    // What its server calls it, for a person to read beside the server's name: a name only.
    ...(tool.offered.title ? { title: readable(tool.offered.title) } : {}),
    server,
    parameters: tool.offered.input,
    // One namespace for everybody: the same name reaches the policy in every
    // harness, so a rule written once works everywhere.
    for: ['agent', 'orchestrator'],
    run: (input, ctx) => call(tool, input, ctx),
  }
}

/** What a server offers, named, narrowed and with what cannot be shaped left out. */
function offered(server: DeclaredServer, cached: CachedServer | null): NamedTool[] {
  if (!cached) return []
  return narrowed(namesFor(server.declaration.name, cached.tools), server.declaration.tools).filter(
    (one) => one.name !== null,
  )
}

/**
 * Ask, and if the server has gone, open it again once.
 *
 * A server that died between two agents' calls is not a window that has to be
 * restarted; a server that dies twice is one to say so about.
 */
async function withOneRetry<T>(
  name: string,
  sessions: ServerSessions,
  start: () => Promise<ServerSession>,
  ask: (session: ServerSession) => Promise<T>,
): Promise<T> {
  try {
    return await ask(await sessions.of(name, start))
  } catch (err) {
    if (!(err instanceof McpError) || err.trouble !== 'gone') throw err
    await sessions.drop(name)
    return ask(await sessions.of(name, start))
  }
}

/**
 * Somebody else's text, as it may be drawn, read or handed to a model:
 * control characters out, capped, and never longer than it says it is.
 */
export function readable(text: string, cap = ANSWER_CAP): string {
  const stripped = String(text ?? '')
    .replace(CONTROL, ' ')
    .trim()
  return stripped.length > cap ? `${stripped.slice(0, cap)}…` : stripped
}
