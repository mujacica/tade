import type { EventInput } from '@tade/core/event-input'
import { erasable } from './erasure.ts'
import { openProject, setChannel, setGrant, withoutUser } from './grants.ts'
import {
  IDENTITY,
  type Level,
  linkIdentity,
  type People,
  type Person,
  type Role,
  type ServerFile,
  writeMode,
  writePeople,
} from './home.ts'
import {
  acceptInvite,
  activeIn,
  activeUser,
  disable,
  emailLinks,
  emailMatch,
  enable,
  invite,
  inviteOf,
  LinkCodes,
  type Mode,
  may,
  setRole,
  teamRefusals,
  toPersonal,
  toTeam,
  unlinkIdentity,
  withdrawInvite,
  withVerifiedEmail,
} from './people.ts'

// Who uses a Tade Server, changed (design §7.1, §7.2): the server's one place
// that writes `people.yaml` and the mode in `server.json`, each change beside
// a journal line naming who made it and nothing personal — ids, roles and
// counts, never a name, an address or a secret. The rules are `people.ts`'s;
// this applies them, writes, and tells whoever listens (`onChange`), which is
// how each user's own Tade is opened and closed as people come and go.
//
// Every act takes who asks (`by`), read by whoever called from an
// authenticated session — the desk's passkey, the server's own socket, which
// is its Unix user and so its owner — never from what a request body says.

export interface TeamOptions {
  home: string
  people: () => People
  setPeople: (people: People) => void
  identity: () => ServerFile
  setIdentity: (file: ServerFile) => void
  append: (input: EventInput) => Promise<unknown>
  /** The linked nodes whose boxes have no walls: what a team's work never runs in. */
  unbounded: () => readonly string[]
  clock?: () => number
}

/** A link a platform's verified address suggested, waiting for its user to confirm. */
export interface Offered {
  identity: string
  /** What the platform calls them, where it said. */
  name: string | null
  at: number
}

/** How long a suggested link waits for its user to confirm it. */
const OFFERED_MS = 7 * 24 * 60 * 60_000

export class Team {
  private readonly opts: TeamOptions
  private readonly clock: () => number
  private readonly codes = new LinkCodes()
  /** Links suggested by a verified address, by user: in memory, offered again the next time they write. */
  private readonly offered = new Map<string, Offered[]>()
  private readonly listeners = new Set<(people: People, mode: Mode) => void>()
  private chain: Promise<unknown> = Promise.resolve()

  constructor(opts: TeamOptions) {
    this.opts = opts
    this.clock = opts.clock ?? Date.now
  }

  get mode(): Mode {
    return this.opts.identity().mode
  }

  /** The people using the server now: the owner alone in personal mode. */
  active(): Person[] {
    return activeIn(this.opts.people(), this.mode)
  }

  /** A person using the server now, or null. */
  user(id: string): Person | null {
    return activeUser(this.opts.people(), this.mode, id)
  }

  /** What a user using the server now may do; nothing for anybody else. */
  may(id: string, act: Parameters<typeof may>[1]): boolean {
    const person = this.user(id)
    return person !== null && may(person.role, act)
  }

  /**
   * Every change, one at a time, in the order asked: each reads `people.yaml`
   * as the one before left it, so two takers of one invitation, or a join
   * beside a switch to personal, can never both pass a check the other's
   * write would have failed.
   */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.chain.then(work, work)
    // Its failure is the caller's, handed back as `next`; the queue goes on.
    this.chain = next.catch(() => {})
    return next
  }

  invite(
    by: string,
    ask: { role: 'admin' | 'member' | 'viewer'; name?: string; email?: string },
  ): Promise<{ id: string; secret: string; until: string; role: Role }> {
    return this.serial(() => this.inviteNow(by, ask))
  }

  /**
   * An access request approved (account-linking design phase 4, decision 3a: an admin approves
   * each one, nobody is admitted by themselves): an invitation by `by` for a member, carrying
   * the platform account they asked from, which is linked to the user it makes once they take
   * it up with a passkey. Refused, in words, as any invitation by them would be.
   */
  approve(
    by: string,
    ask: { identity: string; name?: string },
  ): Promise<{ id: string; secret: string; until: string; role: Role }> {
    return this.serial(() =>
      this.inviteNow(by, {
        role: 'member',
        ...(ask.name ? { name: ask.name } : {}),
        linked: ask.identity,
      }),
    )
  }

  withdraw(by: string, id: string): Promise<void> {
    return this.serial(() => this.withdrawNow(by, id))
  }

  accept(secret: unknown, said: { name?: string; email?: string } = {}): Promise<Person> {
    return this.serial(() => this.acceptNow(secret, said))
  }

  setRole(by: string, user: string, role: Role): Promise<{ from: Role }> {
    return this.serial(() => this.setRoleNow(by, user, role))
  }

  disable(by: string, user: string): Promise<void> {
    return this.serial(() => this.disableNow(by, user))
  }

  enable(by: string, user: string): Promise<void> {
    return this.serial(() => this.enableNow(by, user))
  }

  /**
   * `how` is said on the journal's line (`detail.how`): `button` for one proved both ends on the
   * link page, `button-unconfirmed` where the platform's end was the person's word alone, or the
   * service's name for a sign-in to it (`github`, `linear`).
   */
  link(
    user: string,
    identity: string,
    actor: 'system' | string = 'system',
    how?: string,
  ): Promise<{ already: boolean }> {
    return this.serial(() => this.linkNow(user, identity, actor, how))
  }

  unlink(by: string, user: string, identity: string): Promise<void> {
    return this.serial(() => this.unlinkNow(by, user, identity))
  }

  redeem(code: string, identity: string): Promise<string> {
    return this.serial(() => this.redeemNow(code, identity))
  }

  confirm(user: string, identity: string, yes: boolean): Promise<{ already: boolean }> {
    return this.serial(() => this.confirmNow(user, identity, yes))
  }

  setMode(
    by: string,
    mode: Mode,
  ): Promise<{ from: Mode; to: Mode; off: string[]; back: string[] }> {
    return this.serial(() => this.setModeNow(by, mode))
  }

  /** A user's grant on a project set, or (null) taken away: by somebody who may manage people. */
  grant(
    by: string,
    project: string,
    user: string,
    level: Level | null,
  ): Promise<{ from: Level | null }> {
    return this.serial(async () => {
      const made = setGrant(this.opts.people(), this.mode, by, project, user, level)
      if (made.from === level && this.opts.people().grants?.projects?.[project] !== undefined)
        return { from: made.from }
      await this.write(made.people)
      await this.opts.append({
        type: 'grant_changed',
        actor: by,
        for: user,
        project,
        detail: { what: 'project', project, user, from: made.from, to: level },
      })
      this.told()
      return { from: made.from }
    })
  }

  /** A project made everybody's by their role again. */
  openProject(by: string, project: string): Promise<{ was: boolean }> {
    return this.serial(async () => {
      const made = openProject(this.opts.people(), this.mode, by, project)
      if (!made.was) return { was: false }
      await this.write(made.people)
      await this.opts.append({
        type: 'grant_changed',
        actor: by,
        project,
        detail: { what: 'opened', project },
      })
      this.told()
      return { was: true }
    })
  }

  /** The projects a channel may start work in set, or (null) any its speaker may. */
  channel(by: string, channel: string, projects: readonly string[] | null): Promise<void> {
    return this.serial(async () => {
      await this.write(setChannel(this.opts.people(), this.mode, by, channel, projects))
      await this.opts.append({
        type: 'grant_changed',
        actor: by,
        detail: { what: 'channel', channel, projects: projects === null ? null : [...projects] },
      })
      this.told()
    })
  }

  /**
   * Somebody taken off, erased (design §6.3): checked (`erasable`), then
   * `forget` does what forgets them — the journal and the files, the epoch —
   * then `user_erased` is written with what `forget` answered, and their
   * entry goes from people.yaml and from every grant. In order with every
   * other change, so nobody is put back halfway through. The line is written
   * before the entry goes, since a line is only ever `for` somebody the
   * server has.
   */
  erase(
    by: string,
    user: string,
    forget: () => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    return this.serial(async () => {
      erasable(this.opts.people(), this.mode, by, user)
      const did = await forget()
      // Written while the id is still somebody's, which a line `for` must be; their entry goes next.
      await this.opts.append({ type: 'user_erased', actor: by, for: user, detail: did })
      const people = withoutUser(this.opts.people(), user)
      await this.write({ ...people, users: people.users.filter((one) => one.id !== user) })
      this.offered.delete(user)
      this.told()
      return did
    })
  }

  /** Told of every change to who uses the server, or its mode. Returns the way to stop. */
  onChange(listener: (people: People, mode: Mode) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private async write(next: People): Promise<void> {
    await writePeople(this.opts.home, next)
    this.opts.setPeople(next)
  }

  private told(): void {
    // A listener only takes note and does its work later (`ServerTades`), so it never throws.
    for (const listener of this.listeners) listener(this.opts.people(), this.mode)
  }

  /** Refused unless the server is a team's: everything about other people is team mode's. */
  private teamOnly(what: string): void {
    if (this.mode !== 'team')
      throw new Error(
        `this server is personal, so it has one user and ${what} is a team’s: tade server mode team`,
      )
  }

  /** An invitation made: its id, its secret (shown once, kept nowhere), and until when. */
  private async inviteNow(
    by: string,
    ask: { role: 'admin' | 'member' | 'viewer'; name?: string; email?: string; linked?: string },
  ): Promise<{ id: string; secret: string; until: string; role: Role }> {
    this.teamOnly('inviting anybody')
    const made = invite(this.opts.people(), { by, ...ask }, this.clock())
    await this.write(made.people)
    await this.opts.append({
      type: 'user_invited',
      actor: by,
      detail: {
        invite: made.invite.id,
        role: made.invite.role,
        ...(ask.linked ? { request: ask.linked.slice(0, ask.linked.indexOf(':')) } : {}),
      },
    })
    return {
      id: made.invite.id,
      secret: made.secret,
      until: made.invite.until,
      role: made.invite.role,
    }
  }

  /** An invitation taken back. */
  private async withdrawNow(by: string, id: string): Promise<void> {
    await this.write(withdrawInvite(this.opts.people(), by, id))
    await this.opts.append({ type: 'invite_withdrawn', actor: by, detail: { invite: id } })
  }

  /** The invitation a secret takes up, as the page that takes it up shows it; null for none. */
  invited(secret: unknown): { role: Role; name: string | null } | null {
    if (this.mode !== 'team') return null
    const one = inviteOf(this.opts.people(), secret, this.clock())
    return one ? { role: one.role, name: one.name ?? null } : null
  }

  /** An invitation taken up: the new user. */
  private async acceptNow(
    secret: unknown,
    said: { name?: string; email?: string } = {},
  ): Promise<Person> {
    const taken = acceptInvite(this.opts.people(), this.mode, secret, this.clock(), said)
    await this.write(taken.people)
    await this.opts.append({
      type: 'user_joined',
      actor: taken.user.id,
      for: taken.user.id,
      detail: { role: taken.user.role, invite: taken.invite.id },
    })
    // An approved access request: the account they asked from, linked as they join.
    for (const identity of taken.user.linked ?? []) {
      const colon = identity.indexOf(':')
      await this.opts.append({
        type: 'identity_linked',
        actor: taken.invite.by,
        for: taken.user.id,
        detail: {
          integration: identity.slice(0, colon),
          external: identity.slice(colon + 1),
          how: 'request',
        },
      })
    }
    this.told()
    return taken.user
  }

  private async setRoleNow(by: string, user: string, role: Role): Promise<{ from: Role }> {
    this.teamOnly('a role')
    const changed = setRole(this.opts.people(), by, user, role)
    if (changed.from === role) return { from: role }
    await this.write(changed.people)
    await this.opts.append({
      type: 'role_changed',
      actor: by,
      for: user,
      detail: { from: changed.from, to: role },
    })
    this.told()
    return { from: changed.from }
  }

  private async disableNow(by: string, user: string): Promise<void> {
    await this.write(disable(this.opts.people(), by, user, this.clock()))
    this.offered.delete(user)
    await this.opts.append({ type: 'user_disabled', actor: by, for: user, detail: {} })
    this.told()
  }

  private async enableNow(by: string, user: string): Promise<void> {
    this.teamOnly('putting somebody back')
    const before = this.opts.people()
    const next = enable(before, by, user)
    if (next === before) return
    await this.write(next)
    await this.opts.append({ type: 'user_enabled', actor: by, for: user, detail: {} })
    this.told()
  }

  /**
   * Somebody on a platform linked to a user by whoever holds the server's
   * machine (`tade server people link`): its Unix user, so the owner's act.
   */
  private async linkNow(
    user: string,
    identity: string,
    actor: 'system' | string = 'system',
    how?: string,
  ): Promise<{ already: boolean }> {
    const linked = await linkIdentity(this.opts.home, this.opts.people(), user, identity)
    this.opts.setPeople(linked.people)
    if (!linked.already) {
      const colon = identity.indexOf(':')
      await this.opts.append({
        type: 'identity_linked',
        actor,
        for: user,
        detail: {
          integration: identity.slice(0, colon),
          external: identity.slice(colon + 1),
          ...(how ? { how } : {}),
        },
      })
      for (const [who, offers] of this.offered)
        this.offered.set(
          who,
          offers.filter((one) => one.identity !== identity),
        )
    }
    return { already: linked.already }
  }

  private async unlinkNow(by: string, user: string, identity: string): Promise<void> {
    await this.write(unlinkIdentity(this.opts.people(), by, user, identity))
    const colon = identity.indexOf(':')
    await this.opts.append({
      type: 'identity_unlinked',
      actor: by,
      for: user,
      detail: { integration: identity.slice(0, colon), external: identity.slice(colon + 1) },
    })
  }

  /** A link code for a user signed in, to say back on Slack, Linear or GitHub. */
  linkCode(user: string): { code: string; until: string } {
    if (this.user(user) === null) throw new Error(`${user} does not use this server`)
    return this.codes.mint(user, this.clock())
  }

  /**
   * A link code said back on a platform by `identity`, the platform's own id
   * for who said it: linked to the user it was minted for, and what to tell
   * them. Thrown, in words, for a code that holds nothing, or an identity
   * that is somebody else's.
   */
  private async redeemNow(code: string, identity: string): Promise<string> {
    if (!IDENTITY.test(identity)) throw new Error('that is nobody a platform names')
    const user = this.codes.take(code, this.clock())
    if (user === null || this.user(user) === null)
      throw new Error('that link code has lapsed, was used, or was never given here')
    const linked = await this.linkNow(user, identity, user, 'code')
    return linked.already
      ? 'This account was linked to you already.'
      : 'This account is linked to you on this Tade Server now: what you say here is yours.'
  }

  /**
   * Somebody nobody linked, whose address the platform verified, linked by itself to the one
   * user it is (`emailLinks`): no button, no question. The user it linked, or null where it is
   * nobody's, more than one's, or only that user's own unchecked word, which is offered instead.
   */
  linkByEmail(identity: string, email: string): Promise<string | null> {
    return this.serial(async () => {
      const user = emailLinks(this.opts.people(), this.mode, identity, email)
      if (user === null) return null
      await this.linkNow(user, identity, 'system', 'email')
      return user
    })
  }

  /**
   * An address a platform verified is `user`'s (Sign in with Slack's `email_verified`): written
   * down where they had none or only their own word, so the next platform that verifies the
   * same address links them by itself. Nothing where it is somebody else's already.
   */
  verifiedEmail(user: string, email: string): Promise<boolean> {
    return this.serial(async () => {
      const next = withVerifiedEmail(this.opts.people(), user, email)
      if (next === null) return false
      await this.write(next)
      return true
    })
  }

  /**
   * A platform's verified address for somebody nobody linked, matched against
   * the users': offered to the one it is, to confirm once. True where it was.
   */
  async offer(identity: string, email: string, name: string | null): Promise<boolean> {
    const user = emailMatch(this.opts.people(), this.mode, identity, email)
    if (user === null) return false
    const now = this.clock()
    const kept = (this.offered.get(user) ?? []).filter(
      (one) => now - one.at < OFFERED_MS && one.identity !== identity,
    )
    this.offered.set(user, [...kept.slice(-9), { identity, name, at: now }])
    return true
  }

  /** The links waiting for a user to confirm. */
  offers(user: string): Offered[] {
    const now = this.clock()
    return (this.offered.get(user) ?? []).filter((one) => now - one.at < OFFERED_MS)
  }

  /** A suggested link confirmed (or turned down) by its user, signed in. */
  private async confirmNow(
    user: string,
    identity: string,
    yes: boolean,
  ): Promise<{ already: boolean }> {
    const offers = this.offers(user)
    if (!offers.some((one) => one.identity === identity))
      throw new Error(`nothing suggested linking ${identity} to you`)
    this.offered.set(
      user,
      offers.filter((one) => one.identity !== identity),
    )
    if (!yes) return { already: false }
    return this.linkNow(user, identity, user)
  }

  /**
   * Switch the server between personal and team (design §7.1, §10.4), by its
   * owner. To team: refused, in words, until nothing would run a team's work
   * where it must not (`teamRefusals`); everybody the switch to personal took
   * off is back. To personal: everybody but the owner is taken off, their
   * records kept, and invitations waiting are withdrawn.
   */
  private async setModeNow(
    by: string,
    mode: Mode,
  ): Promise<{ from: Mode; to: Mode; off: string[]; back: string[] }> {
    const people = this.opts.people()
    const asker = people.users.find((one) => one.id === by && one.disabled === undefined)
    if (!asker || !may(asker.role, 'mode'))
      throw new Error('only the owner switches the server between personal and team')
    const from = this.mode
    if (from === mode) return { from, to: mode, off: [], back: [] }
    let next: People
    let off: string[] = []
    let back: string[] = []
    if (mode === 'team') {
      const refusals = teamRefusals({ unbounded: this.opts.unbounded() })
      if (refusals.length > 0)
        throw new Error(`this server cannot be a team’s yet: ${refusals.join('; ')}`)
      next = toTeam(people)
      back = people.users.filter((one) => one.disabled?.by === 'mode').map((one) => one.id)
    } else {
      const made = toPersonal(people, this.clock())
      next = made.people
      off = made.off
      this.offered.clear()
    }
    await this.write(next)
    this.opts.setIdentity(await writeMode(this.opts.home, mode, this.clock()))
    await this.opts.append({
      type: 'mode_changed',
      actor: by,
      detail: { from, to: mode, off, back },
    })
    this.told()
    return { from, to: mode, off, back }
  }
}
