import type { TadeEvent } from '@tade/core/events'
import type { Answered } from './desk-intake.ts'
import { levelIn, setChannel, setGrant, startRefusal } from './grants.ts'
import type { Level, People, Role } from './home.ts'
import { activeIn, activeUser, type Mode, may } from './people.ts'
import { GovernAsk } from './socket.ts'
import type { Team } from './team.ts'

// Grants on the server's desk (the Server spike's §3.2, piece 4): who may read
// or start work in each project, which channels may start work where, and
// "Could … start here?" — `startRefusal` asked as a read, so an admin sees
// the exact sentence a request would get, and the grant that fixes it, before
// anybody is refused.
//
// **Every sentence about whether something starts is `grants.ts`'s.** The read
// answers what `levelIn` and `startRefusal` say of `people.yaml` as it is now,
// and a fix is offered only where applying it (`setGrant`, `setChannel`, the
// same pure functions `Team` writes with) makes `startRefusal` answer null — so
// the page never promises what the rule would not keep. A role no grant can
// widen is said, never offered a press.
//
// **A change is the signed-in person's act**, through `Team` (`grant`,
// `openProject`, `channel`): the same writes and `grant_changed` lines as
// `tade server grant`, but `by` is whoever pressed, never the owner by default,
// and the team refuses in its own words what their role may not do. The body is
// read by the socket's own schema (`GovernAsk`), so the desk accepts nothing
// the CLI would not.

/**
 * When a grant came to be as it is now, and who made it so: the newest
 * `grant_changed` line about it, where that line set what people.yaml says
 * now — a file changed by hand since is no line's, and says nothing.
 */
export interface GrantSince {
  /** When (ISO). */
  at: string
  /** Who, by id. */
  by: string
  /** Who, by name where people.yaml says one; the id otherwise. */
  who: string
  /** Whether it was the signed-in person. */
  yours: boolean
}

/** One person's reach into one project, as the Grants pane draws it. */
export interface GrantPerson {
  id: string
  name: string | null
  role: Role
  /** What `people.yaml` names them at on this project; null where it names them nowhere. */
  granted: Level | null
  /** How far they reach now (`levelIn`): null for not at all. */
  reaches: Level | null
  /** Why their grant cannot be changed here, in words; null where it can. */
  locked: string | null
  /** What a press can set them to: a viewer is never offered start, which their role would narrow to read. */
  levels: Array<Level | 'none'>
  /** When and by whom they were named at `granted`; null where they are not named, or no line says. */
  since: GrantSince | null
}

/** One project's grants. */
export interface DeskGrantProject {
  project: string
  /** Whether anybody is named on it, so it is no longer everybody's by their role. */
  restricted: boolean
  /** What that means, in words. */
  said: string
  people: GrantPerson[]
  /** The channels whose list names it, so work begun there may go in. */
  channels: string[]
  /** The newest change to who may work in it, and by whom; null where no line says. */
  changed: GrantSince | null
}

/** One channel's grant: the projects work begun there may go in. */
export interface DeskGrantChannel {
  channel: string
  projects: string[]
  /** When and by whom it was set to these projects; null where no line says. */
  since: GrantSince | null
}

/** What `GET /v1/grants` answers. */
export interface DeskGrants {
  mode: Mode
  /** Why nothing here applies, in words, on a personal server; null on a team's. */
  personal: string | null
  projects: DeskGrantProject[]
  channels: DeskGrantChannel[]
  /** Everybody using the server now, for Could … start here?'s picker. */
  people: Array<{ id: string; name: string | null; role: Role }>
}

/** A grant that, with any before it, lets the asked work start. */
export interface GrantFix {
  /** What the press is called. */
  press: string
  /** The route it is (`/v1/grants/<do>`) and its body, exactly as the page sends it. */
  route: 'grant' | 'channel'
  body: Record<string, unknown>
}

/** What `GET /v1/grants/could` answers: `startRefusal` as a read. */
export interface CouldStart {
  user: string
  project: string
  channel: string | null
  /** The sentence a request would be refused with now (`startRefusal`); null where it would start. */
  refused: string | null
  /** The server's answer in words, refused or not. */
  said: string
  /** What decided it: the part of `people.yaml` read. */
  by: string
  /** The presses that together let it start, in order; empty where it starts, or no grant can. */
  fixes: GrantFix[]
  /** Why no grant fixes it, where none can; null otherwise. */
  unfixable: string | null
  /** What is asked beyond grants at the moment a change starts, where something is; null otherwise. */
  then: string | null
}

/** Said on a personal server, where grants are kept and read nowhere: `grants.ts`'s own rule. */
export const PERSONAL =
  'this server is personal, so its one user reaches every project already: grants are kept for when it is a team’s again'

const nameOf = (people: People, user: string): string =>
  people.users.find((one) => one.id === user)?.name ?? user

/** The `grant_changed` lines Grants folds, and whose eyes they are read for. */
export interface GrantHistory {
  /** Every `grant_changed` line, in any order. */
  lines: readonly Pick<TadeEvent, 'seq' | 'ts' | 'actor' | 'detail'>[]
  /** The signed-in person. */
  user: string
}

type GrantLine = GrantHistory['lines'][number]

/** The newest line of `history` that `about` keeps; null where none. */
function newestOf(
  history: GrantHistory | undefined,
  about: (detail: Record<string, unknown>) => boolean,
): GrantLine | null {
  let newest: GrantLine | null = null
  for (const one of history?.lines ?? [])
    if (about(one.detail) && (newest === null || one.seq > newest.seq)) newest = one
  return newest
}

/** A line as a who-and-when, for the signed-in person; null for none. */
function sinceOf(people: People, line: GrantLine | null, user: string): GrantSince | null {
  if (line === null) return null
  const by = line.actor ?? 'system'
  return { at: line.ts, by, who: nameOf(people, by), yours: by === user }
}

/** Two lists of projects the same, in any order. */
const sameProjects = (a: unknown, b: readonly string[]): boolean =>
  Array.isArray(a) && a.length === b.length && b.every((one) => a.includes(one))

/** One person's row on one project. */
function personOn(
  people: People,
  mode: Mode,
  user: string,
  project: string,
  history?: GrantHistory,
): GrantPerson {
  const person = people.users.find((one) => one.id === user)
  const role = person?.role ?? 'viewer'
  const granted = people.grants?.projects?.[project]?.[user] ?? null
  const locked =
    role === 'owner'
      ? 'the owner reaches every project, by role'
      : role === 'admin'
        ? 'an admin reaches every project, by role'
        : null
  return {
    id: user,
    name: person?.name ?? null,
    role,
    granted,
    reaches: levelIn(people, mode, user, project),
    locked,
    levels:
      locked !== null ? [] : may(role, 'start') ? ['none', 'read', 'start'] : ['none', 'read'],
    // The newest line about this grant, where it set what the file says now.
    since: granted === null ? null : sinceAt(people, project, user, granted, history),
  }
}

/** When `user` was named at `granted` on `project`, where the newest line about it says that level. */
function sinceAt(
  people: People,
  project: string,
  user: string,
  granted: Level,
  history?: GrantHistory,
): GrantSince | null {
  const line = newestOf(
    history,
    (d) => d.what === 'project' && d.project === project && d.user === user,
  )
  return line?.detail.to === granted ? sinceOf(people, line, history?.user ?? '') : null
}

/**
 * Every project's grants and every channel's, as `people.yaml` says now, each
 * with when and by whom it came to be where `history` says.
 */
export function grantsOf(
  people: People,
  mode: Mode,
  known: readonly string[],
  history?: GrantHistory,
): DeskGrants {
  const projects = people.grants?.projects ?? {}
  const channels = people.grants?.channels ?? {}
  // The projects the owner's Tade has, and any a grant still names that it does not.
  const names = [
    ...new Set([...known, ...Object.keys(projects), ...Object.values(channels).flat()]),
  ].sort((a, b) => a.localeCompare(b))
  const using = mode === 'team' ? activeIn(people, mode) : []
  return {
    mode,
    personal: mode === 'team' ? null : PERSONAL,
    projects: names.map((project) => {
      const restricted = projects[project] !== undefined
      return {
        project,
        restricted,
        said: restricted
          ? `Restricted: only the owner, admins and the people named here reach ${project}, each no further than their role`
          : `Everybody’s by their role: naming anybody here restricts ${project} to them`,
        people: using.map((one) => personOn(people, mode, one.id, project, history)),
        channels: Object.entries(channels)
          .filter(([, list]) => list.includes(project))
          .map(([channel]) => channel)
          .sort(),
        changed: sinceOf(
          people,
          newestOf(
            history,
            (d) => (d.what === 'project' || d.what === 'opened') && d.project === project,
          ),
          history?.user ?? '',
        ),
      }
    }),
    channels: Object.entries(channels)
      .map(([channel, list]) => {
        // The newest line about the channel, where it set the projects it has now.
        const line = newestOf(history, (d) => d.what === 'channel' && d.channel === channel)
        return {
          channel,
          projects: [...list],
          since:
            line !== null && sameProjects(line.detail.projects, list)
              ? sinceOf(people, line, history?.user ?? '')
              : null,
        }
      })
      .sort((a, b) => a.channel.localeCompare(b.channel)),
    people: using.map((one) => ({ id: one.id, name: one.name ?? null, role: one.role })),
  }
}

/**
 * Could `user` start work in `project`, begun in `channel`: `startRefusal`
 * asked now, and the grants that would let it, each checked by asking it again
 * with the grant applied. `owner` is who may make every grant, so a fix is
 * never refused for whom it is made by.
 */
export function couldStart(
  people: People,
  mode: Mode,
  owner: string,
  ask: { user: string; project: string; channel: string | null },
): CouldStart {
  const { user, project, channel } = ask
  const refused = startRefusal(people, mode, user, project, channel)
  const person = activeUser(people, mode, user)
  const level = levelIn(people, mode, user, project)
  const by =
    person === null
      ? 'people.yaml · users'
      : level === null || (level === 'read' && may(person.role, 'start'))
        ? `people.yaml · grants.projects.${project}`
        : level === 'read'
          ? 'people.yaml · role'
          : refused !== null
            ? `people.yaml · grants.channels.${channel}`
            : mode === 'team'
              ? 'people.yaml · grants'
              : 'personal'
  const then =
    mode === 'team' && user !== owner
      ? `A change is asked one thing more at the moment it starts: whether ${nameOf(people, user)} may write to ${project}’s repository, asked of GitHub, never here`
      : null
  const answer = {
    user,
    project,
    channel,
    refused,
    by,
    then,
  }
  if (refused === null)
    return {
      ...answer,
      said: `Yes: ${nameOf(people, user)} may start work in ${project}${channel ? ` begun in ${channel}` : ''}`,
      fixes: [],
      unfixable: null,
    }
  if (person === null)
    return {
      ...answer,
      said: refused,
      fixes: [],
      unfixable: 'No grant brings back somebody who does not use the server: People does',
    }
  if (!may(person.role, 'start'))
    return {
      ...answer,
      said: refused,
      fixes: [],
      unfixable: `A grant narrows a role and never widens it: a ${person.role} is made a member in People`,
    }
  // Apply each grant the refusal asks for, as `Team` would, and ask again.
  const fixes: GrantFix[] = []
  let now = people
  if (levelIn(now, mode, user, project) !== 'start') {
    now = setGrant(now, mode, owner, project, user, 'start').people
    fixes.push({
      press: `Grant ${nameOf(people, user)} start on ${project}`,
      route: 'grant',
      body: { project, user, level: 'start' },
    })
  }
  if (channel !== null && startRefusal(now, mode, user, project, channel) !== null) {
    const allowed = now.grants?.channels?.[channel] ?? []
    now = setChannel(now, mode, owner, channel, [...allowed, project])
    fixes.push({
      press: `Let ${channel} start work in ${project}`,
      route: 'channel',
      body: { channel, projects: [...allowed, project] },
    })
  }
  const after = startRefusal(now, mode, user, project, channel)
  return {
    ...answer,
    said: refused,
    fixes: after === null ? fixes : [],
    unfixable: after === null ? null : after,
  }
}

// --- the routes, under the desk's session

/** What the desk hands the grant routes, per request. */
export interface GrantsRouteContext {
  /** The signed-in user, who is `by` on every change. */
  user: string
  /** Whether they may manage the server: see and change grants. */
  may(act: 'manage'): boolean
  role: string | null
  people: People
  mode: Mode
  /** Who may make every grant: the owner. */
  owner: string
  /** The projects the owner's Tade has now. */
  projects(): readonly string[]
  /** The team's three writes, each refusing in its own words. */
  team: Pick<Team, 'grant' | 'openProject' | 'channel'> | null
  /** Every `grant_changed` line, read by the desk for `GET /v1/grants`; none where not given. */
  lines?: GrantHistory['lines']
}

const refused = (status: number, why: string): Answered => ({ status, body: { why } })

/** `GET /v1/grants`: every project's grants and every channel's. */
export function grantsRead(ctx: GrantsRouteContext): Answered {
  if (!ctx.may('manage'))
    return refused(403, `a ${ctx.role ?? 'person'} does not see who may work where`)
  return {
    status: 200,
    body: grantsOf(ctx.people, ctx.mode, ctx.projects(), {
      lines: ctx.lines ?? [],
      user: ctx.user,
    }),
  }
}

/** What Could … start here? asks, checked: a user, a project, and a channel or none. */
export function couldAsked(
  query: URLSearchParams,
): { user: string; project: string; channel: string | null } | string {
  const user = query.get('user') ?? ''
  const project = query.get('project') ?? ''
  const channel = (query.get('channel') ?? '').trim()
  // The socket's schema reads the three, so the desk accepts what the CLI does.
  const parsed = GovernAsk.safeParse({ do: 'grant', project, user, level: 'start' })
  if (!parsed.success) return 'say whom, by their id, and which project, by its name'
  if (channel !== '' && !GovernAsk.safeParse({ do: 'channel', channel, projects: null }).success)
    return `${JSON.stringify(channel)} is not <integration>:<its place>, as slack:C0123`
  return { user, project, channel: channel === '' ? null : channel }
}

/** `GET /v1/grants/could`: `startRefusal` as a read, with the grants that fix it. */
export function couldRead(ctx: GrantsRouteContext, query: URLSearchParams): Answered {
  if (!ctx.may('manage'))
    return refused(403, `a ${ctx.role ?? 'person'} does not ask who may start where`)
  const asked = couldAsked(query)
  if (typeof asked === 'string') return refused(400, asked)
  return { status: 200, body: couldStart(ctx.people, ctx.mode, ctx.owner, asked) }
}

/** `POST /v1/grants/<grant|open|channel>`: one change to the grants, as the signed-in person. */
export async function grantsWrite(
  ctx: GrantsRouteContext,
  verb: string,
  body: Record<string, unknown> | null,
): Promise<Answered> {
  if (!ctx.may('manage'))
    return refused(403, `a ${ctx.role ?? 'person'} may not change who may work where`)
  if (verb !== 'grant' && verb !== 'open' && verb !== 'channel')
    return refused(404, 'a change to the grants is grant, open or channel')
  const parsed = GovernAsk.safeParse({ ...(body ?? {}), do: verb })
  if (!parsed.success)
    return refused(
      400,
      verb === 'grant'
        ? 'a grant names the project, the user and read, start or none'
        : verb === 'open'
          ? 'say which project'
          : 'a channel is <integration>:<its place>, with its projects or null for any',
    )
  const team = ctx.team
  if (team === null) return refused(409, PERSONAL)
  const ask = parsed.data
  try {
    if (ask.do === 'grant') {
      const level = ask.level === 'none' ? null : ask.level
      const done = await team.grant(ctx.user, ask.project, ask.user, level)
      return {
        status: 200,
        body: { ...done, to: level, said: grantSaid(ctx.people, ask.user, ask.project, level) },
      }
    }
    if (ask.do === 'open') {
      const done = await team.openProject(ctx.user, ask.project)
      return {
        status: 200,
        body: {
          ...done,
          said: done.was
            ? `${ask.project} is everybody’s by their role again`
            : `${ask.project} was everybody’s by their role already`,
        },
      }
    }
    if (ask.do === 'channel') {
      await team.channel(ctx.user, ask.channel, ask.projects)
      return {
        status: 200,
        body: {
          channel: ask.channel,
          projects: ask.projects,
          said:
            ask.projects === null
              ? `${ask.channel} starts work in any project its speaker may`
              : `${ask.channel} starts work in ${ask.projects.length ? ask.projects.join(', ') : 'no project'}`,
        },
      }
    }
    return refused(404, 'a change to the grants is grant, open or channel')
  } catch (cause) {
    // The team's own sentence (`grants.ts`'s `manager`, `setGrant`), never one written here.
    return refused(409, cause instanceof Error ? cause.message : String(cause))
  }
}

/** What a grant came to, in words. */
function grantSaid(people: People, user: string, project: string, level: Level | null): string {
  const who = nameOf(people, user)
  return level === null
    ? `${who} is named on ${project} no more`
    : `${who} may ${level === 'start' ? 'start work in' : 'read'} ${project}`
}
