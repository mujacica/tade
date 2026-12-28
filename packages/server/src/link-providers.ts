import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// Asking for a sign-in just in time, with a button, then carrying on (account-linking design
// §4.7, decided by Amir on 26 December: "when it needs permissions it asks with the button and I
// want the same behavior for all services in the future"). One mechanism every service plugs
// into, the way Junior's `oauth-flow.ts` does at getsentry/junior@f6836eb:
//
// 1. **A provider** (R1: this port and one registry map, `LINK_PROVIDERS`, filled by name): what
//    a service needs to sign somebody in — where to send their browser (`begin`), what its answer
//    proves (`finish`: an identity to link, or a credential kept for them), and whether the
//    server holds what it needs (`ready`, with why not). Slack's OpenID, GitHub's App, Linear's
//    `actor=user` and every MCP server that signs in through a browser are entries in it.
// 2. **One refusal** (`NeedsSignIn`): whatever finds a sign-in missing — the surface layer on
//    somebody nobody linked, the start gate on a change, the broker on a tool — throws it, never
//    an empty answer. Only the surface layer turns it into a button, shown to that person alone.
// 3. **What to carry on** (`Pending`): kept by the state the provider's sign-in comes back with,
//    in memory, single-use, ten minutes, its digest only. What must outlive a restart is written
//    elsewhere already — the held message as `surface_held`, the task's refusal as its gate's
//    line — so after a restart the next attempt throws again and a fresh button is sent.
//
// **The decision to ask is never a model's**: a refusal some code threw. **The button goes only
// to the person whose sign-in is missing**, and a press by anybody else finds nothing: the token
// in the button names whom it is for, and every finish checks the identity a provider proves
// against it. **A sign-in only ever adds**: it links an identity or keeps a credential, never a
// role or a grant. **Nothing is kept of a provider's token used only to read who somebody is.**

/** How long a link button and the sign-in it starts hold: Junior's `OAUTH_STATE_TTL_MS`. */
export const LINK_MS = 10 * 60_000

/** How many buttons may be out for one person or identity at once; the oldest goes first. */
export const LINK_EACH = 3

/** What a sign-in proves: who somebody is on a service, or a credential the server keeps for them. */
export type LinkKind = 'identity' | 'credential'

/** Whose sign-in a button is for: a user of the server, or somebody a platform names. */
export type LinkFor =
  /** A user of the server, signing in to a service for themselves (GitHub, Linear, an MCP server). */
  | { user: string }
  /** Somebody on a platform nobody here is linked to, proving who they are (Slack's first contact). */
  | { identity: string; name?: string | null; workspace?: string | null }

/** What a press carries on once the sign-in is done. */
export type Resume =
  /** A held message, by the surface layer's id for it: answered as theirs once linked. */
  | { kind: 'message'; id: string }
  /** A task whose start the gate refused for this sign-in: asked again once it is done. */
  | { kind: 'task'; task: string }
  /** An orchestrator turn that needed it: told it may go on. */
  | { kind: 'turn'; user: string; conversation: string }
  /** Nothing waits on it: a sign-in begun from the desk or the accounts page. */
  | { kind: 'none' }

/** What a provider's sign-in came back with. */
export type Finished =
  /**
   * Who they are on the service: `<service>:<its id>`, linked to the user through `Team.link`;
   * and the address the service verified for them, where it said one, kept as the user's so the
   * next platform that verifies the same address links them by itself (`Team.verifiedEmail`).
   */
  | { identity: string; confirmed: boolean; email?: string }
  /** A credential kept for the user by the provider itself (an MCP server's grant). */
  | { kept: true }

/** What `begin` is handed: whose sign-in, the state to come back with, and where to. */
export interface Begin {
  state: string
  nonce: string
  /** Where the provider sends the browser back: `<origin>/link/<provider>/back`. */
  back: string
  for: LinkFor
  /** The user signing in, where one is: a credential is kept for them. */
  user: string | null
}

/** What `finish` is handed: what the browser came back with, and what began it. */
export interface Finish {
  code: string
  state: string
  nonce: string
  back: string
  for: LinkFor
  user: string | null
}

/** A service a person can sign in to just in time (R1, R2: no service's words in its methods). */
export interface LinkProvider {
  readonly name: string
  readonly kind: LinkKind
  /** What its button says: `Connect GitHub`. */
  readonly label: string
  /** Null where the server holds what it needs; otherwise what the owner has to set up, in words. */
  ready(): Promise<string | null>
  /** Where to send the person's browser to sign in. Throws in words where it cannot. */
  begin(ask: Begin): Promise<string>
  /** What the sign-in proved, once the browser is back. Throws in words where it proved nothing. */
  finish(ask: Finish): Promise<Finished>
}

/**
 * Thrown wherever a sign-in a person lacks is found missing, and turned into a button by the
 * surface layer alone (§4.7 part 2): never an empty answer that looks like success.
 */
export class NeedsSignIn extends Error {
  readonly provider: string
  readonly for: LinkFor
  readonly resume: Resume
  /** What it was needed for, in a sentence: said beside the button. */
  readonly why: string

  constructor(provider: string, whose: LinkFor, resume: Resume, why: string) {
    super(`${why}: a sign-in to ${provider} is needed`)
    this.name = 'NeedsSignIn'
    this.provider = provider
    this.for = whose
    this.resume = resume
    this.why = why
  }
}

/** A link button's or a sign-in's waiting state: whose, for which provider, and what to carry on. */
export interface Pending {
  provider: string
  for: LinkFor
  resume: Resume
  until: number
  /** Set once the person's browser is sent to the provider: the state and nonce it carries. */
  nonce?: string
  /** The user on the server who pressed, once their passkey or session said so. */
  user?: string
}

const digestOf = (secret: string) => createHash('sha256').update(secret).digest('hex')
const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** Whose a pending state is, as one string: what `LINK_EACH` counts by. */
function whoseKey(whose: LinkFor): string {
  return 'user' in whose ? `user:${whose.user}` : `identity:${whose.identity}`
}

/**
 * The buttons out and the sign-ins under way, by their secret's digest: in memory, ten minutes,
 * spent on the claim (`take`) before anything else is looked at, so a replay, a race and a
 * refused sign-in all find nothing. Like `LinkCodes` and `OwnerLinks`, nothing is on a disk.
 */
export class LinkStates {
  private readonly held = new Map<string, Pending>()
  private readonly clock: () => number

  constructor(clock: () => number = Date.now) {
    this.clock = clock
  }

  /** A new secret for a button or a sign-in, `lk_` and 24 random bytes; the oldest of LINK_EACH goes. */
  mint(pending: Omit<Pending, 'until'>): { secret: string; until: number } {
    const now = this.clock()
    this.sweep(now)
    const whose = whoseKey(pending.for)
    const theirs = [...this.held].filter(([, one]) => whoseKey(one.for) === whose)
    if (theirs.length >= LINK_EACH) this.held.delete((theirs[0] as [string, Pending])[0])
    if (this.held.size >= 1_024) throw new Error('too many sign-ins are waiting: finish one first')
    const secret = `lk_${randomBytes(24).toString('base64url')}`
    const until = now + LINK_MS
    this.held.set(digestOf(secret), { ...pending, until })
    return { secret, until }
  }

  /** What a secret waits for, still in time; asking spends nothing. */
  peek(secret: unknown): Pending | null {
    if (typeof secret !== 'string' || secret.length > 200) return null
    const digest = digestOf(secret)
    for (const [kept, one] of this.held) {
      if (!same(kept, digest)) continue
      if (this.clock() >= one.until) {
        this.held.delete(kept)
        return null
      }
      return one
    }
    return null
  }

  /** The claim: what a secret waited for, and then it waits no more. Synchronous, so two claims in one tick are never both first. */
  take(secret: unknown): Pending | null {
    const one = this.peek(secret)
    if (one === null) return null
    this.held.delete(digestOf(secret as string))
    return one
  }

  /** Every state still waiting for this provider and whose: what a refusal looks at before asking again. */
  waiting(provider: string, whose: LinkFor): number {
    this.sweep(this.clock())
    const key = whoseKey(whose)
    return [...this.held.values()].filter(
      (one) => one.provider === provider && whoseKey(one.for) === key,
    ).length
  }

  private sweep(now: number): void {
    for (const [kept, one] of this.held) if (now >= one.until) this.held.delete(kept)
  }
}

/** A provider made for this server: what it is handed to sign people in. */
export interface ProviderContext {
  /** The server's public address now, or null where it has none a browser can come back to. */
  origin(): string | null
  /** A credential the config keeps, by its setting path, or null; the environment always wins. */
  secret(path: string): Promise<string | null>
  fetch: typeof fetch
}

/** A provider, made from what the server holds. */
export type ProviderMaker = (ctx: ProviderContext) => LinkProvider

/**
 * The registry (R1): every provider by name, the one place a call site finds one. A service
 * added later is an entry here — and an MCP server that signs in through a browser is one
 * without an entry, added per server where the broker's declarations are read (`mcpProvider`).
 */
export const LINK_PROVIDERS = new Map<string, ProviderMaker>()

/** The providers made for a server, by name. */
export function providersFor(
  ctx: ProviderContext,
  more: readonly LinkProvider[] = [],
): Map<string, LinkProvider> {
  const out = new Map<string, LinkProvider>()
  for (const [name, make] of LINK_PROVIDERS) out.set(name, make(ctx))
  for (const one of more) out.set(one.name, one)
  return out
}

/** Where a provider sends the browser back, on this server's address. */
export function backFor(origin: string, provider: string): string {
  return `${origin.replace(/\/+$/, '')}/link/${encodeURIComponent(provider)}/back`
}

/** The page a link button opens: the token in the fragment, which no access log keeps. */
export function linkPageUrl(origin: string, secret: string): string {
  return `${origin.replace(/\/+$/, '')}/link#t=${secret}`
}
