import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { EMAIL, IDENTITY, type Invite, type People, type Person, type Role } from './home.ts'

// Who uses a Tade Server, and what each of them may do (design §7.1, §7.2):
// the rules, pure over `people.yaml` as `home.ts` reads it. Every function
// here answers a new `People` or throws in words; writing it, and the journal
// line saying so, is the server's (`Server`), so a rule is never half applied.
//
// **Personal mode has one user.** Everybody else in the file is kept and is
// nobody: `activeIn` answers the owner alone, so a person linked while the
// server was a team's runs nothing once it is personal again.
//
// **Team mode is roles.** The owner is one person and stays one; admins
// invite, change roles and take people off; members start work; viewers read.
// What a role may do is one table (`MAY`), read by the server, the desk and
// each person's orchestrator's arm (`armOf`), never by a model.
//
// **Nobody becomes a user by saying so.** An invitation is a secret shown once
// to whoever made it and kept as a digest; an identity on a platform is linked
// only by whoever holds the server's machine (`tade server people link`), or
// by its person proving both ends — a link code minted for them while signed
// in, said back by the platform's own author (`LinkCodes`) — or by an address
// the platform verified that matches theirs, which they confirm once
// (`emailMatch`). The author always comes from the platform, never the text.

/** What a person may do on a server. */
export type Act =
  /** Read: status, their conversation, the projects they can see. */
  | 'read'
  /** Start, steer and stop work: their orchestrator acts for them. */
  | 'start'
  /** Invite somebody, and take an invitation back. */
  | 'invite'
  /** Change somebody's role, or take them off and put them back. */
  | 'manage'
  /** Change the server's own settings and keys. */
  | 'settings'
  /** Switch the server between personal and team. */
  | 'mode'

/** What each role may do: the one table (design §7.1). */
export const MAY: Readonly<Record<Role, ReadonlySet<Act>>> = {
  owner: new Set(['read', 'start', 'invite', 'manage', 'settings', 'mode']),
  admin: new Set(['read', 'start', 'invite', 'manage', 'settings']),
  member: new Set(['read', 'start']),
  viewer: new Set(['read']),
}

/** Whether `role` may do `act`. */
export function may(role: Role, act: Act): boolean {
  return MAY[role].has(act)
}

export type Mode = 'personal' | 'team'

/** The people who use the server now: the owner alone in personal mode, everybody not taken off in team. */
export function activeIn(people: People, mode: Mode): Person[] {
  return people.users.filter((one) =>
    mode === 'personal' ? one.role === 'owner' : one.disabled === undefined,
  )
}

/**
 * Who an id is, as a page says it: their name where people.yaml gives one, an
 * owner with none as `owner` (an owner made by `tade server` alone is
 * nameless, and `u_1` reads as nobody), and the id otherwise.
 */
export function calledIn(people: People, id: string): string {
  const person = people.users.find((one) => one.id === id)
  return person?.name ?? (person?.role === 'owner' ? 'owner' : id)
}

/** A person by id, using the server now; null for nobody, somebody taken off, or anybody but the owner in personal mode. */
export function activeUser(people: People, mode: Mode, user: string): Person | null {
  return activeIn(people, mode).find((one) => one.id === user) ?? null
}

/**
 * The user somebody on a platform is, or null for somebody no user using the
 * server now is linked to: the platform's own id for its author, never what
 * a message says.
 */
export function whoIs(
  people: People,
  integration: string,
  author: string,
  mode: Mode = 'team',
): string | null {
  const identity = `${integration}:${author}`
  return activeIn(people, mode).find((one) => one.linked?.includes(identity))?.id ?? null
}

/**
 * The one who may decide what `by` asks about `target`, or why not:
 * the owner is nobody's to change; an admin is the owner's to change;
 * anybody else is an admin's or the owner's.
 */
function overrules(people: People, by: string, target: Person, act: Act): Person {
  const asker = people.users.find((one) => one.id === by && one.disabled === undefined)
  if (!asker) throw new Error(`${by} does not use this server`)
  if (!may(asker.role, act)) throw new Error(`a ${asker.role} may not ${ACT_WORDS[act]}`)
  if (target.role === 'owner') throw new Error('the owner is nobody’s to change')
  if (target.role === 'admin' && asker.role !== 'owner')
    throw new Error('only the owner changes an admin')
  return asker
}

/**
 * Why `by` may not change what is `user`'s — their role, their devices, their
 * Tade — in the words `overrules` throws; null where they may.
 */
export function mayChange(people: People, by: string, user: string): string | null {
  const target = people.users.find((one) => one.id === user)
  if (!target) return `${user} does not use this server`
  try {
    overrules(people, by, target, 'manage')
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

const ACT_WORDS: Record<Act, string> = {
  read: 'read',
  start: 'start work',
  invite: 'invite anybody',
  manage: 'change who uses the server',
  settings: 'change the server’s settings',
  mode: 'switch the server between personal and team',
}

const digest = (secret: string) => createHash('sha256').update(secret).digest('hex')
const sameDigest = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** How long an invitation holds: a week. */
export const INVITE_MS = 7 * 24 * 60 * 60_000

/**
 * An invitation, by somebody who may invite, for a role below the owner's —
 * an admin only by the owner. Answers the people with it kept, and the
 * secret, which is shown once and kept nowhere. Lapsed ones go as it is made.
 */
export function invite(
  people: People,
  ask: { by: string; role: Invite['role']; name?: string; email?: string; linked?: string },
  now: number,
  secret: string = `ti_${randomBytes(24).toString('base64url')}`,
): { people: People; invite: Invite; secret: string } {
  const asker = people.users.find((one) => one.id === ask.by && one.disabled === undefined)
  if (!asker) throw new Error(`${ask.by} does not use this server`)
  if (!may(asker.role, 'invite')) throw new Error(`a ${asker.role} may not invite anybody`)
  if (ask.role === 'admin' && asker.role !== 'owner')
    throw new Error('only the owner invites an admin')
  if (ask.email !== undefined && !EMAIL.test(ask.email))
    throw new Error(`${JSON.stringify(ask.email)} is not an address`)
  const kept = (people.invites ?? []).filter((one) => Date.parse(one.until) > now)
  if (kept.length >= 100) throw new Error('a hundred invitations are waiting already')
  const made: Invite = {
    id: `i_${randomBytes(4).toString('hex')}`,
    role: ask.role,
    by: ask.by,
    digest: digest(secret),
    until: new Date(now + INVITE_MS).toISOString(),
    ...(ask.name ? { name: ask.name } : {}),
    ...(ask.email ? { email: ask.email.toLowerCase() } : {}),
    ...(ask.linked ? { linked: ask.linked } : {}),
  }
  return { people: { ...people, invites: [...kept, made] }, invite: made, secret }
}

/** The invitation a secret takes up, while it holds; null for none, lapsed, or used. */
export function inviteOf(people: People, secret: unknown, now: number): Invite | null {
  if (typeof secret !== 'string' || secret.length > 100) return null
  const held = digest(secret)
  return (
    (people.invites ?? []).find(
      (one) => sameDigest(one.digest, held) && Date.parse(one.until) > now,
    ) ?? null
  )
}

/** The next user's id: one past the highest, so an id is never given twice, even to somebody erased. */
export function nextUserId(people: People): string {
  const numbers = people.users.map((one) => Number(/^u_(\d+)$/.exec(one.id)?.[1] ?? 0))
  return `u_${Math.max(0, ...numbers) + 1}`
}

/**
 * An invitation taken up: a new user with its role, and the invitation gone,
 * so its secret takes nothing up twice. Refused for a lapsed or unknown one.
 * A server in personal mode takes nobody up — its one user is its owner.
 */
export function acceptInvite(
  people: People,
  mode: Mode,
  secret: unknown,
  now: number,
  said: { name?: string; email?: string } = {},
): { people: People; user: Person; invite: Invite } {
  if (mode !== 'team')
    throw new Error('this server is personal, so it has one user: its owner takes nobody up')
  const taken = inviteOf(people, secret, now)
  if (!taken) throw new Error('that invitation has lapsed, was used, or was never made here')
  const email = said.email ?? taken.email
  if (email !== undefined && !EMAIL.test(email))
    throw new Error(`${JSON.stringify(email)} is not an address`)
  const name = said.name ?? taken.name
  // An approved access request's account, linked as they join, where nobody took it meanwhile.
  const linked =
    taken.linked && !people.users.some((one) => one.linked?.includes(taken.linked as string))
      ? taken.linked
      : undefined
  // An address they typed themselves, other than the one they were invited at, is nobody's word but theirs.
  const unchecked = said.email !== undefined && said.email.toLowerCase() !== taken.email
  const user: Person = {
    id: nextUserId(people),
    role: taken.role,
    ...(name ? { name } : {}),
    ...(email ? { email: email.toLowerCase() } : {}),
    ...(email && unchecked ? { emailUnchecked: true as const } : {}),
    ...(linked ? { linked: [linked] } : {}),
  }
  return {
    people: {
      ...people,
      users: [...people.users, user],
      invites: (people.invites ?? []).filter((one) => one.id !== taken.id),
    },
    user,
    invite: taken,
  }
}

/** An invitation taken back, by somebody who may invite. */
export function withdrawInvite(people: People, by: string, id: string): People {
  const asker = people.users.find((one) => one.id === by && one.disabled === undefined)
  if (!asker || !may(asker.role, 'invite')) throw new Error(`${by} may not take an invitation back`)
  if (!(people.invites ?? []).some((one) => one.id === id))
    throw new Error(`there is no invitation ${id}`)
  return { ...people, invites: (people.invites ?? []).filter((one) => one.id !== id) }
}

/** Somebody's role changed, by whoever may: never the owner's, an admin's only by the owner, and nobody made owner. */
export function setRole(
  people: People,
  by: string,
  user: string,
  role: Role,
): { people: People; from: Role } {
  const target = people.users.find((one) => one.id === user)
  if (!target) throw new Error(`${user} does not use this server`)
  if (role === 'owner') throw new Error('a server has one owner, and it is not handed over here')
  const asker = overrules(people, by, target, 'manage')
  if (role === 'admin' && asker.role !== 'owner') throw new Error('only the owner makes an admin')
  return {
    people: {
      ...people,
      users: people.users.map((one) => (one.id === user ? { ...one, role } : one)),
    },
    from: target.role,
  }
}

/** Somebody taken off the server, their records kept: nothing they say runs from now on. */
export function disable(people: People, by: string, user: string, now: number): People {
  const target = people.users.find((one) => one.id === user)
  if (!target) throw new Error(`${user} does not use this server`)
  if (by === user) throw new Error('nobody takes themselves off')
  overrules(people, by, target, 'manage')
  return {
    ...people,
    users: people.users.map((one) =>
      one.id === user ? { ...one, disabled: { by, at: new Date(now).toISOString() } } : one,
    ),
  }
}

/** Somebody put back on the server who was taken off. */
export function enable(people: People, by: string, user: string): People {
  const target = people.users.find((one) => one.id === user)
  if (!target) throw new Error(`${user} does not use this server`)
  if (target.disabled === undefined) return people
  overrules(people, by, target, 'manage')
  return {
    ...people,
    users: people.users.map((one) => {
      if (one.id !== user) return one
      const { disabled: _gone, ...rest } = one
      return rest
    }),
  }
}

/** An identity taken off a user: by that user, or by whoever may manage them. */
export function unlinkIdentity(people: People, by: string, user: string, identity: string): People {
  const target = people.users.find((one) => one.id === user)
  if (!target) throw new Error(`${user} does not use this server`)
  if (by !== user) overrules(people, by, target, 'manage')
  if (!target.linked?.includes(identity)) throw new Error(`${identity} is not linked to ${user}`)
  return {
    ...people,
    users: people.users.map((one) =>
      one.id === user ? { ...one, linked: one.linked?.filter((it) => it !== identity) } : one,
    ),
  }
}

/**
 * Why the server cannot become a team's now, in words; empty where it can
 * (design §7.1: personal → team refuses until no route a non-owner could
 * start points at a subscription). What it is told is read by the server:
 *
 * - `unbounded`: the linked nodes whose boxes have no walls (`none`), which a
 *   team's work never runs in.
 *
 * Nothing here asks whose seat a member's work runs on: a box is on the
 * owner's subscription only when the owner's own Tade started it
 * (`server-tade.ts`), and a member's seat never falls back to the owner's
 * (`subscriptionSecret`).
 */
export function teamRefusals(facts: { unbounded: readonly string[] }): string[] {
  const refusals: string[] = []
  if (facts.unbounded.length > 0)
    refusals.push(
      `${facts.unbounded.join(', ')} ${facts.unbounded.length === 1 ? 'runs' : 'run'} boxes with no walls (the none sandbox), which a team’s work never runs in: run ${facts.unbounded.length === 1 ? 'it' : 'them'} on gvisor, or unlink ${facts.unbounded.length === 1 ? 'it' : 'them'}`,
    )
  return refusals
}

/**
 * The people once the server is a team's again: everybody the switch to
 * personal took off is back, and nobody an admin took off.
 */
export function toTeam(people: People): People {
  return {
    ...people,
    users: people.users.map((one) => {
      if (one.disabled?.by !== 'mode') return one
      const { disabled: _gone, ...rest } = one
      return rest
    }),
  }
}

/**
 * The people once the server is personal: everybody but the owner taken off,
 * by the switch, their records kept; invitations waiting are withdrawn,
 * since a personal server takes nobody up. Answers who was taken off.
 */
export function toPersonal(people: People, now: number): { people: People; off: string[] } {
  const at = new Date(now).toISOString()
  const off: string[] = []
  const users = people.users.map((one) => {
    if (one.role === 'owner' || one.disabled !== undefined) return one
    off.push(one.id)
    return { ...one, disabled: { by: 'mode' as const, at } }
  })
  return { people: { ...people, users, invites: [] }, off }
}

/**
 * The user whose address matches one a platform verified for its author,
 * where exactly one does and the identity is nobody's yet: offered to that
 * user to confirm once, never linked by itself (design §7.2).
 */
export function emailMatch(
  people: People,
  mode: Mode,
  identity: string,
  email: string | undefined,
): string | null {
  if (!email || !IDENTITY.test(identity)) return null
  if (people.users.some((one) => one.linked?.includes(identity))) return null
  const lower = email.toLowerCase()
  const matches = activeIn(people, mode).filter((one) => one.email === lower)
  return matches.length === 1 ? (matches[0] as Person).id : null
}

/**
 * The user a platform's verified address links an identity to by itself, with no button: exactly
 * one active user has that address, it is not their own unchecked word (`emailUnchecked`, typed
 * as they joined), and nobody has the identity yet. Whoever wrote the address — an admin's
 * invitation, the owner's own, or another platform that verified it — vouched for it, and the
 * platform verified the other end, so both ends are somebody's word but the person's. Amir's
 * call on 28 December ("link user accounts automatically … that should be seamless") over the
 * design's "an email is only an offer": an unchecked address is still only offered (`emailMatch`).
 */
export function emailLinks(
  people: People,
  mode: Mode,
  identity: string,
  email: string | undefined,
): string | null {
  const user = emailMatch(people, mode, identity, email)
  if (user === null) return null
  return people.users.find((one) => one.id === user)?.emailUnchecked ? null : user
}

/**
 * The people with a platform's verified address written for `user`, where they have none yet or
 * only their own unchecked word, and nobody else has it: so the next platform that verifies the
 * same address links them by itself (`emailLinks`). Null where nothing changes.
 */
export function withVerifiedEmail(people: People, user: string, email: string): People | null {
  if (!EMAIL.test(email)) return null
  const lower = email.toLowerCase()
  const person = people.users.find((one) => one.id === user)
  if (!person || (person.email !== undefined && !person.emailUnchecked)) return null
  if (people.users.some((one) => one.id !== user && one.email === lower)) return null
  return {
    ...people,
    users: people.users.map((one) => {
      if (one.id !== user) return one
      const { emailUnchecked: _unchecked, ...rest } = one
      return { ...rest, email: lower }
    }),
  }
}

/** RFC 8628 §6.1's alphabet: no vowels and no look-alikes, so a code reads aloud and is never a word. */
const ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ'

/** What a link code looks like said back on a platform: `link BCDF-GHJK`. */
export const LINK_CODE = /\b([B-DF-HJ-NP-TV-XZ]{4}-[B-DF-HJ-NP-TV-XZ]{4})\b/

/** How long a link code holds. */
export const LINK_CODE_MS = 15 * 60_000

/**
 * The codes that link a platform's identity to whoever asked for one, signed
 * in: minted for a user, said back by its person on Slack, Linear or GitHub,
 * where the platform says who said it — so the person proves both ends, and
 * the text names nobody. In memory: a server that restarts has none, and a
 * new one is minted. One use each; a few per person at once.
 */
export class LinkCodes {
  private readonly held = new Map<string, { user: string; until: number }>()

  mint(user: string, now: number): { code: string; until: string } {
    for (const [code, one] of this.held) if (now >= one.until) this.held.delete(code)
    const mine = [...this.held].filter(([, one]) => one.user === user)
    if (mine.length >= 3) this.held.delete((mine[0] as [string, unknown])[0])
    if (this.held.size >= 256) throw new Error('too many link codes are waiting: use one first')
    let code = linkCode()
    while (this.held.has(code)) code = linkCode()
    this.held.set(code, { user, until: now + LINK_CODE_MS })
    return { code, until: new Date(now + LINK_CODE_MS).toISOString() }
  }

  /** The user a code was minted for, taken once whatever comes of it; null for none or lapsed. */
  take(code: string, now: number): string | null {
    const one = this.held.get(code)
    this.held.delete(code)
    return one && now < one.until ? one.user : null
  }
}

function linkCode(): string {
  return Array.from(
    { length: 8 },
    (_, i) => (i === 4 ? '-' : '') + ALPHABET[randomInt(ALPHABET.length)],
  ).join('')
}
