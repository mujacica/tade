import { createServer, type Server, type ServerResponse } from 'node:http'
import { inTime } from '@tade/extensions-core'
import {
  beginSignIn,
  finishSignIn,
  McpError,
  type OAuthStore,
  type ServerDeclaration,
} from '@tade/mcp-core'
import { makeOAuthStore } from './registry.ts'
import type { MakeOAuthStore, OAuthStoreOptions } from './stores.ts'

// The sign-in door for a server whose `auth` is `oauth`: the press that opens
// the person's browser, and the loopback listener its callback comes back to.
// `beginSignIn` and `finishSignIn` (`packages/mcp/core/src/oauth.ts`) are the
// two halves of the flow; this file is only the door between them and the
// person.
//
// **Loopback, and loopback only.** The listener binds `127.0.0.1`, so the
// callback can come from this machine's own browser and from nowhere else —
// the same reach a person already has over `config.yaml`, which is where the
// grant is kept. A door on a team server is that server's own route, not this
// listener; `user` and the `file` store are kept for there.
//
// **The state is the whole of the check.** The listener answers only the exact
// callback path of a sign-in under way, and `finishSignIn` refuses a state
// that was not written down here — compared without leaking how much of it
// matched, single-use, and ten minutes old at most. A callback that matches
// nothing is answered with its reason and changes nothing.
//
// **A token never travels in a URL or a page.** The callback carries a code
// and a state; the code is swapped for tokens here, and the page the browser
// is left on says only that the sign-in is done.

/** The path a server's callback answers on, under the listener's own origin. */
const CALLBACK = '/oauth/callback'

/** How long a sign-in waits for its callback before it is given up on. */
const WAIT_MS = 10 * 60_000

export interface SignInDoorOptions {
  /** Tade's home: where the grant is kept, through the store. */
  home: string
  /** The store's registered name. Default `config` — one person's Tade. */
  store?: string
  /** Who the grant is kept for: a user's id on a team server, absent here. */
  user?: string
  /** The stores there are. The registry unless a test says otherwise. */
  stores?: Readonly<Record<string, MakeOAuthStore>>
  /** Where `config.yaml` is, for the config store. Default `<home>/config.yaml`. */
  configPath?: string
  /** The environment the config store looks in first. */
  env?: Readonly<Record<string, string | undefined>>
  /**
   * The one door a key is written by, for the config store. A window hands in
   * its own, which also writes the `config_changed` line, because every change
   * of a setting is written down.
   */
  write?: OAuthStoreOptions['write']
  /** How the person's browser is opened at the authorization address. */
  open: (url: string) => void | Promise<void>
  /**
   * Said once a sign-in is kept, and awaited before the press that waited on
   * it is let go: the window takes its config again, so the broker sees the
   * new token at once and not at the next load.
   */
  onKept?: (server: ServerDeclaration) => void | Promise<void>
  fetch?: typeof fetch
  now?: () => number
  /** 32 random bytes, for the verifier and the state. The tests hand in a fixed one. */
  random?: (bytes: number) => Uint8Array
  /** How long a sign-in waits for its callback. Default ten minutes. */
  waitMs?: number
}

export interface SignInDoor {
  /** Start the loopback listener. Idempotent; answers once it is bound. */
  listen(): Promise<void>
  /**
   * The address the authorization server sends the person back to, for one
   * server. Throws where the listener is not up yet (`listen` first).
   */
  callbackUrl(server: ServerDeclaration): string
  /**
   * Whether each server has a sign-in kept — an access token or a refresh
   * token — read from the store and never dialled. Throws where a read fails:
   * a look that could not look is not a look that found nobody.
   */
  signIns(servers: readonly ServerDeclaration[]): Promise<Readonly<Record<string, boolean>>>
  /**
   * Sign one server in: begin the flow, open the browser, and finish on the
   * callback. Throws with the reason where it could not be finished — a
   * refusal, a callback that never came, a sign-in already under way.
   */
  connect(server: ServerDeclaration): Promise<void>
  /** Close the listener and give up any sign-in still waiting. Safe to call twice. */
  close(): Promise<void>
}

/** What a settled wait carries: a sign-in kept, or the reason it was not. */
type Settled = { kept: true } | { kept: false; err: unknown }

/** One sign-in under way: its server, and the wait its callback settles. */
interface Waiting {
  server: ServerDeclaration
  /**
   * Settle the wait with what happened. The wait only ever resolves, never
   * rejects: a rejection nobody has held yet is reported as one nobody will
   * read, and the press that waits throws what it is given.
   */
  settle: (result: Settled) => void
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
<p style="color: #666">Close this tab and go back to Tade.</p>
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

export function makeSignInDoor(options: SignInDoorOptions): SignInDoor {
  const store: OAuthStore = makeOAuthStore(
    options.store ?? 'config',
    {
      home: options.home,
      ...(options.configPath ? { configPath: options.configPath } : {}),
      ...(options.write ? { write: options.write } : {}),
      ...(options.env ? { env: options.env } : {}),
    },
    options.stores,
  )
  const flow = {
    fetch: options.fetch ?? fetch,
    ...(options.now ? { now: options.now } : {}),
    ...(options.random ? { random: options.random } : {}),
  }
  const waitMs = options.waitMs ?? WAIT_MS
  let listener: Server | null = null
  let origin: string | null = null
  /** The sign-ins under way, by server name: one at a time for each. */
  const waiting = new Map<string, Waiting>()

  /** The sign-in under way for this callback path, if there is one. */
  const waitingFor = (url: URL): Waiting | undefined =>
    [...waiting.values()].find(
      (one) => url.pathname === `${CALLBACK}/${encodeURIComponent(one.server.name)}`,
    )

  /** Answer the callback of the sign-in under way for this path, if there is one. */
  const callback = async (res: ServerResponse, url: URL): Promise<boolean> => {
    if (!url.pathname.startsWith(`${CALLBACK}/`)) return false
    const one = waitingFor(url)
    if (!one) {
      answer(res, 404, 'Nothing to finish', 'No sign-in is under way at this address.')
      return true
    }
    const fail = (status: number, title: string, said: string, err: unknown): true => {
      answer(res, status, title, said, true)
      one.settle({ kept: false, err: err instanceof Error ? err : new Error(said) })
      return true
    }
    const refused = url.searchParams.get('error')
    if (refused) {
      const said = url.searchParams.get('error_description') ?? refused
      return fail(
        200,
        `${one.server.name} would not sign in`,
        said,
        new McpError('refused', `${one.server.name} would not sign in: ${said}`),
      )
    }
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    if (!code || !state) {
      return fail(
        400,
        'Nothing to finish',
        'The callback named no code and no state.',
        new McpError('refused', `${one.server.name}'s callback named no code and no state`),
      )
    }
    try {
      await finishSignIn({
        server: one.server,
        store,
        user: options.user,
        code,
        state,
        options: flow,
      })
    } catch (err) {
      return fail(
        400,
        `${one.server.name} did not sign in`,
        err instanceof Error ? err.message : String(err),
        err,
      )
    }
    // The sign-in is kept, and the window is told before the press that waited
    // on it is let go, so what it reads back already has the token in it.
    try {
      await options.onKept?.(one.server)
    } catch (err) {
      return fail(
        500,
        `${one.server.name} is connected, but Tade did not take it`,
        err instanceof Error ? err.message : String(err),
        err,
      )
    }
    answer(res, 200, `${one.server.name} is connected`, 'The sign-in is kept.')
    one.settle({ kept: true })
    return true
  }

  const listen = async (): Promise<void> => {
    if (listener) return
    const bound = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      void callback(res, url).catch((err: unknown) => {
        // Nothing goes wrong silently, and a door that threw is said on the
        // page it was asked on; the sign-in waiting on it is let go with the
        // same reason rather than left to time out.
        waitingFor(url)?.settle({ kept: false, err })
        if (!res.headersSent) {
          answer(res, 500, 'The sign-in could not be finished', String(err), true)
        } else res.end()
      })
    })
    await new Promise<void>((resolve, reject) => {
      bound.once('error', reject)
      bound.listen(0, '127.0.0.1', () => {
        bound.off('error', reject)
        resolve()
      })
    })
    const at = bound.address()
    if (at === null || typeof at === 'string') {
      bound.close()
      throw new Error('the sign-in listener bound to no address')
    }
    listener = bound
    origin = `http://127.0.0.1:${at.port}`
  }

  const callbackUrl = (server: ServerDeclaration): string => {
    if (!origin) throw new Error('the sign-in listener is not up yet')
    return `${origin}${CALLBACK}/${encodeURIComponent(server.name)}`
  }

  return {
    listen,
    callbackUrl,
    async signIns(servers) {
      const found: Record<string, boolean> = {}
      for (const server of servers) {
        const kept = await store.read(server, options.user)
        found[server.name] = Boolean(kept?.tokens?.access_token || kept?.tokens?.refresh_token)
      }
      return found
    },
    async connect(server) {
      if (waiting.has(server.name)) {
        throw new McpError('refused', `${server.name} already has a sign-in under way`)
      }
      await listen()
      // A deferred the callback settles, written out rather than
      // `Promise.withResolvers`, which this repo's lib does not have yet. It
      // only ever resolves, so a callback that arrives while the flow is still
      // being begun is held rather than reported as a rejection nobody read.
      let settle!: (result: Settled) => void
      const answered = new Promise<Settled>((resolve) => {
        settle = resolve
      })
      waiting.set(server.name, { server, settle })
      try {
        const begun = await beginSignIn({
          server,
          store,
          user: options.user,
          redirectUri: callbackUrl(server),
          options: flow,
        })
        await options.open(begun.url)
        const result = await inTime(
          answered,
          waitMs,
          `${server.name}'s sign-in was not finished in ${Math.round(waitMs / 1000)}s: press Connect again`,
          new AbortController(),
        )
        if (!result.kept) throw result.err
      } finally {
        waiting.delete(server.name)
      }
    },
    async close() {
      const bound = listener
      listener = null
      origin = null
      for (const one of waiting.values()) {
        one.settle({
          kept: false,
          err: new McpError('unavailable', `${one.server.name}'s sign-in was given up on`),
        })
      }
      waiting.clear()
      if (!bound) return
      await new Promise<void>((resolve) => bound.close(() => resolve()))
    },
  }
}
