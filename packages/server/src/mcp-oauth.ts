import { timingSafeEqual } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { loadConfig } from '@tade/core'
import { makeOAuthStore } from '@tade/mcp-broker'
import {
  beginSignIn,
  declared,
  finishSignIn,
  McpError,
  type OAuthGrant,
  type ServerDeclaration,
} from '@tade/mcp-core'

// The server's door for a browser sign-in (`auth: 'oauth'`): the connect press
// on the desk begins the flow for the signed-in user (`connectMcpSignIn`,
// posted to from `setup.ts`), and this route is where the authorization server
// sends their browser back (`routeMcpCallback`, dispatched from `desk.ts`).
//
// **The state says whose sign-in it is.** A desk session travels as a Bearer
// header, which a browser's redirect from another site does not carry, so the
// callback cannot be asked who is signed in. What it carries is the state —
// random bits written down per user when the flow began, single-use and ten
// minutes old at most (`oauth.ts`) — and that is enough: the route finds the
// user whose pending grant names it, and finishes theirs. A state that matches
// nobody is answered with its reason and changes nothing.
//
// **Per user, and theirs alone.** The grant is kept by the `file` store under
// `users/<id>/mcp/<server>.json`, so one person's token is never another's,
// and the broker each user's Tade runs is handed the same store and user
// (`server-tade.ts`). A token never travels in a URL or a page: the callback
// carries a code and a state, and the page the browser is left on says only
// that the sign-in is done.

/** The path the callback answers under, before the server's name. */
export const MCP_CALLBACK = '/mcp/oauth/callback'

/** A user's id, as far as a path is concerned: no separators, no dots. */
const USER = /^[A-Za-z0-9_-]{1,64}$/

/** Where the authorization server sends the person back, for one server. */
export function mcpCallbackUrl(origin: string, server: string): string {
  return `${origin.replace(/\/+$/, '')}${MCP_CALLBACK}/${encodeURIComponent(server)}`
}

export interface McpOAuthOptions {
  /** The server's home: where `users/<id>/` and `config.yaml` live. */
  home: string
  /** Where `config.yaml` is. Default `<home>/config.yaml`. */
  configPath?: string
  fetch?: typeof fetch
  now?: () => number
  /**
   * Told once a user's sign-in to a server is finished and kept: what carries on whatever waited
   * on it (a turn paused for it, account-linking design §4.7). Trouble here is its own to say.
   */
  finished?: (user: string, server: string) => void
}

/** The page the browser is left on, with the reason where it went wrong. */
function page(title: string, said: string, wrong = false): string {
  const escaped = (text: string) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped(title)}</title>
<body style="font: 16px/1.5 system-ui, sans-serif; margin: 3rem auto; max-width: 34rem; padding: 0 1rem; color: ${wrong ? '#b3261e' : '#1a1a1a'}">
<h1 style="font-size: 1.25rem">${escaped(title)}</h1>
<p>${escaped(said)}</p>
<p><a href="/?v=setup">Back to Setup</a></p>
</body>
</html>`
}

function answer(
  res: ServerResponse,
  status: number,
  title: string,
  said: string,
  wrong = false,
): void {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
  res.end(page(title, said, wrong))
}

/** The declaration of one server that signs in through a browser, or null. */
async function declarationOf(
  options: McpOAuthOptions,
  name: string,
): Promise<ServerDeclaration | null> {
  const read = await loadConfig(options.configPath ?? join(options.home, 'config.yaml'))
  if (!read.ok) return null
  const found = declared({ servers: read.config.mcp.servers }).find(
    (one) => one.declaration.name === name && one.declaration.auth === 'oauth',
  )
  return found?.declaration ?? null
}

/** One server that signs in through a browser, as Setup's row draws it for one user. */
export interface McpSignIn {
  name: string
  title: string
  about: string
  /** Whether this user has a sign-in kept; null where their grant could not be read. */
  signedIn: boolean | null
  /** Why it could not be read, in the store's words; null where it could. */
  problem: string | null
}

/**
 * Each server that is on and signs in through a browser, and whether this
 * user has a sign-in kept for it: what Setup's Connect rows are drawn from.
 * A grant that could not be read is said so (`signedIn: null`), never drawn
 * as no sign-in.
 */
export async function mcpSignIns(
  options: McpOAuthOptions & { user: string },
): Promise<McpSignIn[]> {
  const read = await loadConfig(options.configPath ?? join(options.home, 'config.yaml'))
  if (!read.ok) return []
  const store = makeOAuthStore('file', { home: options.home })
  const out: McpSignIn[] = []
  for (const one of declared({ servers: read.config.mcp.servers })) {
    const declaration = one.declaration
    if (declaration.auth !== 'oauth' || !declaration.enabled) continue
    const row = { name: declaration.name, title: one.title, about: declaration.about }
    try {
      const kept = await store.read(declaration, options.user)
      const signedIn = Boolean(kept?.tokens?.access_token || kept?.tokens?.refresh_token)
      out.push({ ...row, signedIn, problem: null })
    } catch (cause) {
      const problem = cause instanceof Error ? cause.message : String(cause)
      out.push({ ...row, signedIn: null, problem })
    }
  }
  return out
}

/** The same state, compared without leaking how much of it matched. */
function sameState(given: string, kept: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(kept)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Begin a user's sign-in with one server: discover, register where there is no
 * client kept, write the pending grant under their own `users/<id>/`, and
 * answer the address their browser is sent to. Throws with the reason where
 * it could not be begun.
 */
export async function connectMcpSignIn(
  options: McpOAuthOptions & { origin: string; user: string; server: string },
): Promise<string> {
  const declaration = await declarationOf(options, options.server)
  if (!declaration) {
    throw new McpError(
      'unavailable',
      `there is no server called ${options.server} that signs in through a browser`,
    )
  }
  const store = makeOAuthStore('file', { home: options.home })
  const begun = await beginSignIn({
    server: declaration,
    store,
    user: options.user,
    redirectUri: mcpCallbackUrl(options.origin, declaration.name),
    options: {
      fetch: options.fetch ?? fetch,
      ...(options.now ? { now: options.now } : {}),
    },
  })
  return begun.url
}

/**
 * Answer an authorization server's callback. True where this answered; false
 * where the path is not a callback's, so the desk's own routes go on.
 *
 * The user is found by the state, never by a session the redirect cannot
 * carry; where no pending grant names it, the answer is a refusal and nothing
 * is written.
 */
export async function routeMcpCallback(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  options: McpOAuthOptions,
): Promise<boolean> {
  if (req.method !== 'GET' || !url.pathname.startsWith(`${MCP_CALLBACK}/`)) return false
  const name = decodeURIComponent(url.pathname.slice(MCP_CALLBACK.length + 1))
  const declaration = await declarationOf(options, name)
  if (!declaration) {
    answer(res, 404, 'Nothing to finish', `There is no server called ${name} here.`)
    return true
  }
  const refused = url.searchParams.get('error')
  if (refused) {
    const said = url.searchParams.get('error_description') ?? refused
    answer(res, 200, `${name} would not sign in`, said, true)
    return true
  }
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  if (!code || !state) {
    answer(res, 400, 'Nothing to finish', 'The callback named no code and no state.', true)
    return true
  }
  const store = makeOAuthStore('file', { home: options.home })
  // Whose sign-in this is, read out of the pending grants themselves. A home
  // with no users directory yet has no sign-ins; one that could not be read
  // is not that, and says so rather than answering as nobody's.
  let user: string | null = null
  const users = await readdir(join(options.home, 'users')).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return [] as string[]
    throw cause
  })
  for (const one of users) {
    if (!USER.test(one)) continue
    let kept: OAuthGrant | null
    try {
      kept = await store.read(declaration, one)
    } catch (cause) {
      answer(
        res,
        500,
        'A sign-in could not be read',
        cause instanceof Error ? cause.message : String(cause),
        true,
      )
      return true
    }
    if (kept?.pending && sameState(state, kept.pending.state)) {
      user = one
      break
    }
  }
  if (user === null) {
    answer(
      res,
      400,
      'Nothing to finish',
      'No sign-in under way here answers that state: start it again from the desk.',
      true,
    )
    return true
  }
  try {
    await finishSignIn({
      server: declaration,
      store,
      user,
      code,
      state,
      options: {
        fetch: options.fetch ?? fetch,
        ...(options.now ? { now: options.now } : {}),
      },
    })
  } catch (err) {
    answer(
      res,
      400,
      `${name} did not sign in`,
      err instanceof Error ? err.message : String(err),
      true,
    )
    return true
  }
  options.finished?.(user, name)
  answer(
    res,
    200,
    `${name} is connected`,
    'The sign-in is kept, for you alone. Whatever was waiting on it carries on now — go back to where you asked.',
  )
  return true
}
