import type { Device } from '@tade/protocol/serve'
import { grantsOf } from './desk-grants.ts'
import type { Answered } from './desk-intake.ts'
import type { Level, People, Role } from './home.ts'
import { keyVariable } from './node-keys.ts'
import { activeUser, invite, type Mode, mayChange, setRole } from './people.ts'
import { MODEL_ROUTES, type ModelRoute, SIGN_INS, type SignInHarness } from './setup.ts'

// People and You on the server's desk (the Server spike's §3.2 and §3.4, piece
// 5): who uses the server, each with their role, what is linked, their devices,
// their model seat and their own Tade — and what you yourself may do here.
//
// **Every sentence about who may change what is `people.ts`'s.** A role segment
// is offered only where `setRole` — the same pure rule `Team` writes with —
// would take it, and a segment it would refuse carries the rule's own words,
// so the page never offers what the server would refuse. Taking somebody off,
// revoking their device and starting their Tade again ask `mayChange`, which
// is `overrules`: the owner is nobody's, an admin only the owner's.
//
// **A seat is a name, never a key.** What is read is whether the node on this
// machine keeps a key under a person's name (`<route>:<id>`, `keyFor`), and
// the value is never read out of the map, let alone sent.
//
// **A link code is only ever made for its own person**, while they are signed
// in (`people.ts`: "its person proving both ends"). So an admin's Send a link
// code makes no code: it asks the person, on their You, to take one.

/** A device as the desk shows it: never its key. */
export interface DeskDevice {
  id: string
  label: string
  kind: Device['kind']
  linked: string
  revoked: boolean
  /** When a browser last logged in with its passkey; null for none written. */
  login: string | null
}

/** What is kept for somebody's model calls on this machine's node. */
export interface DeskSeat {
  /** The titles of what is kept: the server's own for the owner, theirs alone for anybody else. */
  kept: string[]
  /** Whose these are, and what their work runs on where nothing of their own is kept. */
  said: string
  /** Why nothing could be read, where the server knows of no node on this machine; null otherwise. */
  unread: string | null
}

/** Somebody's own Tade on the server. */
export interface DeskTade {
  running: boolean
  /** Why it cannot be started again from here, by whoever asked; null where it can. */
  again: string | null
}

/** A role somebody may be moved to, and why not where they may not. */
export interface RoleOffer {
  role: 'admin' | 'member' | 'viewer'
  /** The rule's own words, where `setRole` would refuse it; null where a press takes it. */
  refused: string | null
}

/** One project's reach for one person, as their row of grants draws it. */
export interface PersonReach {
  project: string
  restricted: boolean
  /** What `people.yaml` names them at; null where it names them nowhere. */
  granted: Level | null
  /** How far they reach now (`levelIn`): null for not at all. */
  reaches: Level | null
  /** Why it cannot be changed here, where their role decides it; null otherwise. */
  locked: string | null
  levels: Array<Level | 'none'>
}

/** One person on the People page. */
export interface DeskPerson {
  id: string
  role: Role
  name: string | null
  linked: string[]
  disabled: { by: string; at: string } | null
  active: boolean
  you: boolean
  roles: RoleOffer[]
  /** Why whoever asked may not take them off, revoke their devices or start their Tade again; null where they may. */
  locked: string | null
  devices: DeskDevice[]
  seat: DeskSeat
  tade: DeskTade
  reach: PersonReach[]
  /** Whether they have been asked to link an account and not taken a code since. */
  asked: boolean
}

/** What `GET /v1/people` answers. */
export interface DeskPeople {
  mode: Mode
  you: string
  /** The roles whoever asked may invite somebody as. */
  invites: Array<'admin' | 'member' | 'viewer'>
  users: DeskPerson[]
  waiting: Array<{ id: string; role: Role; until: string; name: string | null }>
}

/** Somebody's own Tade, as the server holds it. */
export interface HeldTades {
  /** Whether their Tade is open on the server now. */
  running(user: string): boolean
  /** What closes somebody's Tade and opens it again, asked when it is wanted; null where nothing here would. */
  restarts(): ((user: string) => Promise<void>) | null
}

/** Who asked somebody to link an account, and when: kept in memory, a week. */
export class LinkAsks {
  private readonly asked = new Map<string, Array<{ by: string; at: number }>>()

  /** How long an ask is shown. */
  static readonly MS = 7 * 24 * 60 * 60_000

  ask(user: string, by: string, now: number): void {
    const kept = this.of(user, now).filter((one) => one.by !== by)
    this.asked.set(user, [...kept.slice(-4), { by, at: now }])
  }

  of(user: string, now: number): Array<{ by: string; at: number }> {
    return (this.asked.get(user) ?? []).filter((one) => now - one.at < LinkAsks.MS)
  }

  /** Answered: they took a code. */
  done(user: string): void {
    this.asked.delete(user)
  }
}

export interface PeopleRouteContext {
  /** Whoever is signed in. */
  user: string
  people: People
  mode: Mode
  now: number
  /** Whether somebody uses the server now. */
  active: (user: string) => boolean
  /** Somebody's devices, revoked ones too. */
  devices: (user: string) => readonly Device[]
  /** When each browser device last logged in. */
  logins: ReadonlyMap<string, number>
  /** The variables the node on this machine keeps a key under; null where the server knows of no node here. */
  kept: () => ReadonlySet<string> | null
  tades: HeldTades | null
  /** The projects the owner's Tade has now. */
  projects: () => readonly string[]
  asks: LinkAsks
  /** Revoke a device. */
  revoke: (device: string) => Promise<void>
  /** Take an account off somebody, as `by` (`Team.unlink`); none where nobody links anybody here. */
  unlink: ((by: string, user: string, identity: string) => Promise<void>) | null
}

/** What each route of a key is called, the subscriptions by the vendor that signs in to them. */
const SEATS: ReadonlyArray<{ name: string; title: string }> = [
  ...Object.values(SIGN_INS).map((one) => ({ name: one.kept, title: `${one.title} subscription` })),
  ...(Object.keys(MODEL_ROUTES) as ModelRoute[])
    .filter((route) => route !== 'subscription')
    .map((route) => ({ name: route, title: MODEL_ROUTES[route].title })),
]

export const NO_NODE_HERE =
  'this server knows of no node on its own machine, so what is kept for anybody’s model calls cannot be read here'

/**
 * What the node here keeps for somebody's work: by name, never a value. Said about them on People,
 * and to them (`you`) on their own You page.
 */
export function seatOf(
  kept: ReadonlySet<string> | null,
  person: { id: string; role: Role },
  mode: Mode,
  you = false,
): DeskSeat {
  if (kept === null) return { kept: [], said: '', unread: NO_NODE_HERE }
  const owner = person.role === 'owner'
  const titles = SEATS.filter((one) =>
    kept.has(keyVariable(owner ? one.name : `${one.name}:${person.id}`)),
  ).map((one) => one.title)
  const said = owner
    ? titles.length > 0
      ? 'the server’s own'
      : 'the server keeps none yet'
    : mode !== 'team'
      ? you
        ? 'nothing of yours runs while the server is personal'
        : 'nothing of theirs runs while the server is personal'
      : titles.length > 0
        ? you
          ? 'your own, used only for work you ask for'
          : 'their own, used only for work they ask for'
        : you
          ? 'none of your own: your work uses the server’s keys, and never the owner’s subscription'
          : 'none of their own: their work uses the server’s keys, and never the owner’s subscription'
  return { kept: titles, said, unread: null }
}

const ROLES = ['viewer', 'member', 'admin'] as const

/** Each role but the owner's, and the rule's words where `setRole` would refuse it. */
export function roleOffers(people: People, by: string, user: string): RoleOffer[] {
  return ROLES.map((role) => {
    try {
      setRole(people, by, user, role)
      return { role, refused: null }
    } catch (err) {
      return { role, refused: err instanceof Error ? err.message : String(err) }
    }
  })
}

/** The roles `by` may invite somebody as, by the rule that invites. */
export function invitable(people: People, by: string, now: number): DeskPeople['invites'] {
  return (['admin', 'member', 'viewer'] as const).filter((role) => {
    try {
      invite(people, { by, role }, now, 'ti_trial')
      return true
    } catch (err) {
      // The rule refusing in words is the answer; anything else is not this trial's to hide.
      if (err instanceof Error) return false
      throw err
    }
  })
}

/** Somebody's Tade, and why whoever asked may not start it again. */
function tadeOf(ctx: PeopleRouteContext, user: string): DeskTade {
  const person = ctx.people.users.find((one) => one.id === user)
  const running = ctx.tades?.running(user) ?? false
  const why =
    person?.role === 'owner'
      ? 'the owner’s Tade is the server’s own: it starts again with the server'
      : !ctx.active(user)
        ? 'they do not use the server now'
        : !ctx.tades?.restarts()
          ? 'nothing here starts a Tade again'
          : user === ctx.user
            ? null
            : mayChange(ctx.people, ctx.user, user)
  return { running, again: why }
}

function devicesOf(ctx: PeopleRouteContext, user: string): DeskDevice[] {
  return ctx.devices(user).map((one) => ({
    id: one.id,
    label: one.label,
    kind: one.kind,
    linked: one.linked,
    revoked: one.revoked,
    login: ctx.logins.has(one.id) ? new Date(ctx.logins.get(one.id) as number).toISOString() : null,
  }))
}

/** Somebody's reach into each project, as Grants says it. */
function reachOf(ctx: PeopleRouteContext, user: string): PersonReach[] {
  if (ctx.mode !== 'team') return []
  return grantsOf(ctx.people, ctx.mode, ctx.projects()).projects.flatMap((project) => {
    const one = project.people.find((person) => person.id === user)
    return one
      ? [
          {
            project: project.project,
            restricted: project.restricted,
            granted: one.granted,
            reaches: one.reaches,
            locked: one.locked,
            levels: one.levels,
          },
        ]
      : []
  })
}

/** One person as the People page draws them. */
function personOf(ctx: PeopleRouteContext, id: string): DeskPerson | null {
  const one = ctx.people.users.find((person) => person.id === id)
  if (!one) return null
  return {
    id: one.id,
    role: one.role,
    name: one.name ?? null,
    linked: one.linked ?? [],
    disabled: one.disabled ?? null,
    active: ctx.active(one.id),
    you: one.id === ctx.user,
    roles: one.role === 'owner' ? [] : roleOffers(ctx.people, ctx.user, one.id),
    locked:
      one.id === ctx.user ? 'nobody takes themselves off' : mayChange(ctx.people, ctx.user, one.id),
    devices: devicesOf(ctx, one.id),
    seat: seatOf(ctx.kept(), one, ctx.mode),
    tade: tadeOf(ctx, one.id),
    reach: reachOf(ctx, one.id),
    asked: ctx.asks.of(one.id, ctx.now).length > 0,
  }
}

/** `GET /v1/people`: everybody the file keeps, and the invitations waiting. Never a secret, a digest or a key. */
export function peopleRead(ctx: PeopleRouteContext): Answered {
  const body: DeskPeople = {
    mode: ctx.mode,
    you: ctx.user,
    invites: ctx.mode === 'team' ? invitable(ctx.people, ctx.user, ctx.now) : [],
    users: ctx.people.users.flatMap((one) => personOf(ctx, one.id) ?? []),
    waiting: (ctx.people.invites ?? []).map((one) => ({
      id: one.id,
      role: one.role,
      until: one.until,
      name: one.name ?? null,
    })),
  }
  return { status: 200, body }
}

/**
 * The keys somebody may keep as their own from You (`POST /v1/setup/models`
 * with `mine`, `setup.ts`): a member's or an admin's on a team's server with a
 * node here. None for the owner, whose key is the server's own and kept in
 * Setup; none for a viewer, who starts nothing; none on a personal server.
 */
export function ownKeys(
  kept: ReadonlySet<string> | null,
  person: { role: Role },
  mode: Mode,
): Array<{ route: ModelRoute; title: string }> {
  if (kept === null || mode !== 'team') return []
  if (person.role !== 'member' && person.role !== 'admin') return []
  return (Object.keys(MODEL_ROUTES) as ModelRoute[]).map((route) => ({
    route,
    title: MODEL_ROUTES[route].title,
  }))
}

/** A subscription somebody may sign in to from You, and whether the node keeps their sign-in. */
export interface OwnSignIn {
  harness: SignInHarness
  title: string
  kept: boolean
}

/**
 * The subscriptions somebody may sign in to from You, in a box on the node
 * (`POST /v1/setup/models/sign-in`, `setup.ts`), as that route decides it:
 * anybody who may start work, on a server with a node here — the owner's the
 * server's own (`subscription`), anybody else's theirs alone
 * (`subscription:<id>`) — and on a personal server its owner alone.
 */
export function ownSignIns(
  kept: ReadonlySet<string> | null,
  person: { id: string; role: Role },
  mode: Mode,
): OwnSignIn[] {
  if (kept === null || person.role === 'viewer') return []
  const owner = person.role === 'owner'
  if (mode !== 'team' && !owner) return []
  return (Object.keys(SIGN_INS) as SignInHarness[]).map((harness) => {
    const name = SIGN_INS[harness].kept
    return {
      harness,
      title: SIGN_INS[harness].title,
      kept: kept.has(keyVariable(owner ? name : `${name}:${person.id}`)),
    }
  })
}

/** What `/v1/me` adds for You: your seat, the keys you may keep and the subscriptions you may sign in to, your Tade, how far you reach and who asked you to link. */
export function yourself(ctx: PeopleRouteContext): {
  seat: DeskSeat
  keys: Array<{ route: ModelRoute; title: string }>
  signIns: OwnSignIn[]
  tade: DeskTade
  reach: PersonReach[]
  asked: Array<{ by: string; at: string }>
} {
  const me = activeUser(ctx.people, ctx.mode, ctx.user) ?? { id: ctx.user, role: 'viewer' as Role }
  const kept = ctx.kept()
  return {
    seat: seatOf(kept, me, ctx.mode, true),
    keys: ownKeys(kept, me, ctx.mode),
    signIns: ownSignIns(kept, me, ctx.mode),
    tade: tadeOf(ctx, ctx.user),
    reach: reachOf(ctx, ctx.user),
    asked: ctx.asks.of(ctx.user, ctx.now).map((one) => ({
      by: ctx.people.users.find((person) => person.id === one.by)?.name ?? one.by,
      at: new Date(one.at).toISOString(),
    })),
  }
}

/** The acts People adds to `/v1/people/…`. */
export type PeopleVerb = 'revoke' | 'tade' | 'link-ask' | 'unlink'

/**
 * `POST /v1/people/{revoke,tade,link-ask,unlink}`: a device of somebody else's
 * revoked, their Tade started again, asking them to link an account, and an
 * account taken off them — each by whoever may change what is theirs
 * (`mayChange`), and their own Tade by themselves too.
 */
export async function peopleAct(
  ctx: PeopleRouteContext,
  verb: PeopleVerb,
  body: Record<string, unknown> | null,
): Promise<Answered> {
  const target = typeof body?.user === 'string' ? body.user : ''
  if (target === '') return { status: 400, body: { why: 'say whom' } }
  if (!ctx.people.users.some((one) => one.id === target))
    return { status: 404, body: { why: `${target} does not use this server` } }
  if (verb === 'tade') {
    const why = tadeOf(ctx, target).again
    if (why !== null) return { status: 409, body: { why } }
    try {
      await ctx.tades?.restarts()?.(target)
    } catch (err) {
      return {
        status: 409,
        body: { why: `it did not start again: ${err instanceof Error ? err.message : err}` },
      }
    }
    return {
      status: 200,
      body: {
        said: ctx.tades?.running(target)
          ? 'Started again.'
          : 'Asked to start again, and it is not running yet: the server’s log says why.',
      },
    }
  }
  const why =
    target === ctx.user
      ? verb === 'link-ask'
        ? 'take a link code yourself, on You'
        : 'what is your own is changed on You'
      : mayChange(ctx.people, ctx.user, target)
  if (why !== null) return { status: 403, body: { why } }
  if (verb === 'unlink') {
    const identity = typeof body?.identity === 'string' ? body.identity : ''
    const person = ctx.people.users.find((one) => one.id === target)
    if (!(person?.linked ?? []).includes(identity))
      return { status: 404, body: { why: 'that account is not linked to them' } }
    if (ctx.unlink === null) return { status: 404, body: { why: 'this server links nobody' } }
    try {
      await ctx.unlink(ctx.user, target, identity)
    } catch (err) {
      return { status: 409, body: { why: err instanceof Error ? err.message : String(err) } }
    }
    return {
      status: 200,
      body: { said: `Unlinked: what ${identity} says no longer reaches them.` },
    }
  }
  if (verb === 'link-ask') {
    if (!ctx.active(target)) return { status: 409, body: { why: 'they do not use the server now' } }
    ctx.asks.ask(target, ctx.user, ctx.now)
    return {
      status: 200,
      body: { said: 'Asked. It shows on their You, where they take a code of their own.' },
    }
  }
  const device = typeof body?.device === 'string' ? body.device : ''
  if (!ctx.devices(target).some((one) => one.id === device && !one.revoked))
    return { status: 404, body: { why: 'no such device of theirs' } }
  await ctx.revoke(device)
  return {
    status: 200,
    body: { said: 'Revoked: it reaches this server no more.', revoked: device },
  }
}
