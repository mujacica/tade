import type { People } from './home.ts'
import {
  backFor,
  type LinkFor,
  type LinkProvider,
  LinkStates,
  linkPageUrl,
  type NeedsSignIn,
  type Pending,
  type Resume,
} from './link-providers.ts'
import { calledIn } from './people.ts'

// The server's half of asking for a sign-in just in time (`link-providers.ts`, design §4.7):
// a button minted for one person (`button`), the link page's questions about it (`about`), the
// person's browser sent to the provider (`begin`) and brought back (`back`), the link made, and
// whatever waited on it carried on (`resumers`, one per kind of `Resume`, registered by whoever
// can carry that kind on: the surface layer a held message, the server a task).
//
// **Both ends are proved, never claimed.** The Tade end is the desk session the person signed
// in to with their passkey; the service's end is what the provider's sign-in says, which for an
// identity button must be the very identity the button was minted for — a stranger who forwards
// their own button to the owner is refused here, because the owner's Slack sign-in names the
// owner. Where the provider cannot confirm (Slack's app without the OpenID scopes yet, or Slack
// refusing them), the page may link on the passkey and the person's word alone, said on the
// journal as `button-unconfirmed` and on the page as unconfirmed — and only then.

export interface ConnectOptions {
  providers(): Map<string, LinkProvider>
  /** The server's public address now, or null. */
  origin(): string | null
  people(): People
  /** Whether a user uses the server now (`Team.user`). */
  active(user: string): boolean
  /** Personal or team: a personal server has one user, which the page says to anybody else. */
  mode(): 'personal' | 'team'
  link(user: string, identity: string, by: string, how: string): Promise<{ already: boolean }>
  /** An address a provider verified is `user`'s (`Team.verifiedEmail`): kept where they had none. */
  verified?(user: string, email: string): Promise<unknown>
  trouble(message: string): void
  clock?: () => number
}

/** What the link page shows of a button, before anybody signs in. */
export interface LinkAbout {
  provider: string
  label: string
  kind: 'identity' | 'credential'
  /** Whom an identity button is about, as the platform named them; null for a user's own sign-in. */
  name: string | null
  workspace: string | null
  /** Whether the provider will confirm the sign-in; false and the page links unconfirmed. */
  confirms: boolean
  /** Why it will not, in words; null where it will. */
  why: string | null
  mode: 'personal' | 'team'
}

/** What carries a `Resume` of one kind on, once `user` signed in. */
export type Resumer = (resume: Resume, user: string, pending: Pending) => Promise<void>

/** What a press and its sign-in came to, for the page the browser is left on. */
export interface Linked {
  provider: string
  label: string
  /** The identity linked; null where a credential was kept. */
  identity: string | null
  confirmed: boolean
  already: boolean
}

export class Connect {
  private readonly opts: ConnectOptions
  /** The buttons out, by their secret: what the link page is opened with. */
  readonly buttons: LinkStates
  /** The sign-ins under way, by the state the provider comes back with. */
  private readonly signIns: LinkStates
  /** The button each sign-in began from, by the sign-in's state: spent with it. */
  private readonly from = new Map<string, string>()
  /** Providers that refused to confirm a sign-in since this server started: linked unconfirmed until it does. */
  private readonly refused = new Map<string, string>()
  readonly resumers = new Map<Resume['kind'], Resumer>()
  /**
   * Credential sign-ins handed to a door of their own (a tool server's, `mcp-oauth.ts`), by
   * `<user>\n<provider>`: what to carry on when that door says it is done (`credentialKept`).
   * In memory and ten minutes, like everything else waiting here.
   */
  private readonly atDoor = new Map<string, Pending & { until: number }>()

  constructor(opts: ConnectOptions) {
    this.opts = opts
    this.buttons = new LinkStates(opts.clock)
    this.signIns = new LinkStates(opts.clock)
  }

  /**
   * The link page's address for a button for this person, carrying this on once they signed
   * in; null where the server has no address to send them to, or no such provider.
   */
  button(provider: string, whose: LinkFor, resume: Resume): string | null {
    const origin = this.opts.origin()
    if (origin === null || !this.opts.providers().has(provider)) return null
    const { secret } = this.buttons.mint({ provider, for: whose, resume })
    return linkPageUrl(origin, secret)
  }

  /** What a provider's button says, or null for none by that name. */
  labelOf(provider: string): string | null {
    return this.opts.providers().get(provider)?.label ?? null
  }

  /** Null where the server can sign somebody in to this provider now; what to set up otherwise. */
  async ready(provider: string): Promise<string | null> {
    const one = this.opts.providers().get(provider)
    if (!one) return `nothing here signs anybody in to ${provider}`
    return one.ready().catch((cause: unknown) => String(cause))
  }

  /** The providers a person can sign in to from the desk now, by name: what You › Accounts offers. */
  async offered(): Promise<string[]> {
    const out: string[] = []
    for (const [name, one] of this.opts.providers()) {
      if (one.kind !== 'identity' || name === 'slack') continue
      // One that could not say is not offered, and why is said rather than passed over.
      const why = await one.ready().catch((cause: unknown) => {
        this.opts.trouble(
          `whether ${name} can sign anybody in could not be asked: ${String(cause)}`,
        )
        return 'unknown'
      })
      if (why === null) out.push(name)
    }
    return out
  }

  /**
   * A user's accounts, for the app's own page: each service the server can sign somebody in to
   * now, the account linked there or null, and for one not linked a fresh Connect button's
   * address. A credential (a tool server) is linked where a grant is kept for them (`kept`).
   */
  async accounts(
    user: string,
    kept: (provider: string) => Promise<boolean> = async () => false,
  ): Promise<{ label: string; linked: string | null; connect: string | null }[]> {
    const linked = this.opts.people().users.find((one) => one.id === user)?.linked ?? []
    const out: { label: string; linked: string | null; connect: string | null }[] = []
    for (const [name, one] of this.opts.providers()) {
      if (name === 'slack') continue
      const why = await one.ready().catch((cause: unknown) => {
        this.opts.trouble(
          `whether ${name} can sign anybody in could not be asked: ${String(cause)}`,
        )
        return 'unknown'
      })
      if (why !== null) continue
      const label = one.label.replace(/^Connect /, '')
      const mine =
        one.kind === 'identity'
          ? (linked.find((id) => id.startsWith(`${name}:`))?.slice(name.length + 1) ?? null)
          : (await kept(name))
            ? 'signed in'
            : null
      out.push({
        label,
        linked: mine,
        connect: mine === null ? this.button(name, { user }, { kind: 'none' }) : null,
      })
    }
    return out
  }

  /** A refusal some code threw, as the button for it: null where none can be made. */
  buttonFor(needs: NeedsSignIn): string | null {
    return this.button(needs.provider, needs.for, needs.resume)
  }

  /** What a button is about, for the page, before anybody signs in; null for none or lapsed. */
  async about(secret: unknown): Promise<LinkAbout | null> {
    const pending = this.buttons.peek(secret)
    if (pending === null) return null
    const provider = this.opts.providers().get(pending.provider)
    if (!provider) return null
    const why = await this.unconfirmedWhy(provider)
    return {
      provider: provider.name,
      label: provider.label,
      kind: provider.kind,
      name: 'identity' in pending.for ? (pending.for.name ?? null) : null,
      workspace: 'identity' in pending.for ? (pending.for.workspace ?? null) : null,
      confirms: why === null,
      why,
      mode: this.opts.mode(),
    }
  }

  /** Why a provider will not confirm a sign-in now, or null where it will. */
  private async unconfirmedWhy(provider: LinkProvider): Promise<string | null> {
    const refused = this.refused.get(provider.name)
    if (refused) return refused
    return provider.ready().catch((cause: unknown) => String(cause))
  }

  /** Who may press a button: a user of the server now, and for a user's own button, that user. */
  private mayPress(pending: Pending, user: string): string | null {
    if (!this.opts.active(user)) return 'you do not use this Tade Server now'
    if ('user' in pending.for && pending.for.user !== user)
      return 'this button was for somebody else'
    return null
  }

  /**
   * A signed-in user pressed on: the address their browser goes to, to sign in to the provider.
   * The button is not spent until that comes back, so a refusal there can still link unconfirmed.
   */
  async begin(secret: unknown, user: string): Promise<string> {
    const pending = this.buttons.peek(secret)
    if (pending === null)
      throw new Error('this button has run out or was used: ask again where you were')
    const refused = this.mayPress(pending, user)
    if (refused) throw new Error(refused)
    const provider = this.opts.providers().get(pending.provider)
    const origin = this.opts.origin()
    if (!provider || origin === null)
      throw new Error('this server cannot sign anybody in to that now')
    const why = await this.unconfirmedWhy(provider)
    if (why !== null) throw new Error(why)
    const nonce = crypto.randomUUID()
    const { secret: state, until } = this.signIns.mint({ ...pending, user, nonce })
    this.from.set(state, secret as string)
    // A credential whose sign-in finishes at a door of its own: its button is spent now, and what
    // it carries on is kept for that door to say done.
    if (provider.kind === 'credential') {
      this.buttons.take(secret)
      this.atDoor.set(`${user}\n${provider.name}`, { ...pending, user, until })
    }
    return provider.begin({
      state,
      nonce,
      back: backFor(origin, provider.name),
      for: pending.for,
      user,
    })
  }

  /**
   * Linked on the person's passkey and their word alone, where the provider will not confirm it
   * (`about.confirms` false): an identity button only, said as unconfirmed everywhere.
   */
  async confirm(secret: unknown, user: string): Promise<Linked> {
    const pending = this.buttons.peek(secret)
    if (pending === null)
      throw new Error('this button has run out or was used: ask again where you were')
    const refused = this.mayPress(pending, user)
    if (refused) throw new Error(refused)
    const provider = this.opts.providers().get(pending.provider)
    if (!provider || !('identity' in pending.for))
      throw new Error('only an account somebody spoke from can be linked without signing in to it')
    if ((await this.unconfirmedWhy(provider)) === null)
      throw new Error(`sign in with ${provider.name} to link this account`)
    if (this.buttons.take(secret) === null) throw new Error('this button was used just now')
    return this.made(provider, { ...pending, user }, pending.for.identity, user, false)
  }

  /**
   * The provider sent the browser back: its code traded for what it proves, checked against the
   * button, the link made and what waited carried on. A refusal there (`error`) leaves the button
   * to link unconfirmed, and says where the page is again; anything else throws in words.
   */
  async back(
    provider: string,
    query: { code: string | null; state: string | null; error: string | null },
  ): Promise<Linked | { again: string; why: string }> {
    const pending = this.signIns.take(query.state)
    const button = query.state ? this.from.get(query.state) : undefined
    if (query.state) this.from.delete(query.state)
    if (pending === null || pending.provider !== provider || !pending.user)
      throw new Error('no sign-in under way here answers that: press the button again')
    const one = this.opts.providers().get(provider)
    const origin = this.opts.origin()
    if (!one || origin === null) throw new Error('this server cannot finish that sign-in now')
    if (query.error !== null || query.code === null) {
      // Slack refuses an app without the OpenID scopes: the page links on the passkey instead.
      const why = `${one.label} did not confirm it (${query.error ?? 'no code came back'}), so this links on your passkey and your word`
      if (one.kind === 'identity') this.refused.set(provider, why)
      if (button !== undefined && this.buttons.peek(button) !== null)
        return { again: linkPageUrl(origin, button), why }
      throw new Error(why)
    }
    const finished = await one.finish({
      code: query.code,
      state: query.state as string,
      nonce: pending.nonce ?? '',
      back: backFor(origin, provider),
      for: pending.for,
      user: pending.user,
    })
    // What its sign-in proved must be whom the button was for: a forwarded button finds nothing.
    if (
      'identity' in finished &&
      'identity' in pending.for &&
      finished.identity !== pending.for.identity
    )
      throw new Error(
        `you signed in as somebody else on ${one.label.replace(/^(Sign in with|Connect) /, '')} than the account this button was for, so nothing was linked`,
      )
    if (button !== undefined) this.buttons.take(button)
    this.refused.delete(provider)
    if ('kept' in finished) {
      await this.carryOn(pending, pending.user)
      return { provider, label: one.label, identity: null, confirmed: true, already: false }
    }
    const user = pending.user
    const linked = await this.made(one, pending, finished.identity, user, finished.confirmed)
    if (finished.email && this.opts.verified)
      await this.opts
        .verified(user, finished.email)
        .catch((cause: unknown) =>
          this.opts.trouble(
            `the address ${one.label.replace(/^(Sign in with|Connect) /, '')} verified for ${calledIn(this.opts.people(), user)} was not kept: ${cause instanceof Error ? cause.message : String(cause)}`,
          ),
        )
    return linked
  }

  /**
   * A door of its own kept a credential for `user` (a tool server's sign-in finished): whatever a
   * button for it was carrying on, carried on. Nothing where no button began it.
   */
  async credentialKept(user: string, provider: string): Promise<void> {
    const key = `${user}\n${provider}`
    const pending = this.atDoor.get(key)
    this.atDoor.delete(key)
    if (!pending || (this.opts.clock ?? Date.now)() >= pending.until) return
    await this.carryOn(pending, user)
  }

  /** The link made, as the user, and whatever waited on it carried on. */
  private async made(
    provider: LinkProvider,
    pending: Pending,
    identity: string,
    user: string,
    confirmed: boolean,
  ): Promise<Linked> {
    const how =
      provider.name === 'slack' ? (confirmed ? 'button' : 'button-unconfirmed') : provider.name
    const linked = await this.opts.link(user, identity, user, how)
    await this.carryOn(pending, user)
    return {
      provider: provider.name,
      label: provider.label,
      identity,
      confirmed,
      already: linked.already,
    }
  }

  /** What waited on a sign-in, carried on by whoever registered its kind; trouble is said, never thrown. */
  private async carryOn(pending: Pending, user: string): Promise<void> {
    const resumer = this.resumers.get(pending.resume.kind)
    if (!resumer) return
    await resumer(pending.resume, user, pending).catch((cause: unknown) =>
      this.opts.trouble(
        `what waited on ${calledIn(this.opts.people(), user)}’s sign-in to ${pending.provider} did not carry on: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
    )
  }
}
