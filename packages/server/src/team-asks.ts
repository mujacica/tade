import type { PeopleAsk } from './socket.ts'
import type { Team } from './team.ts'

// `tade server people …` and `tade server mode …`, answered over the server's
// own socket. Reaching that socket is being the server's Unix user — who can
// read its whole home — so each of these is the owner's act; who asks is the
// owner, never anything in the request.

/** What the socket needs of the server to answer these. */
export interface PeopleHolder {
  readonly owner: string
  readonly team: Team
  readonly users: import('./home.ts').People
  readonly linked: { originNow: string } | null
}

/** Where an invitation is taken up: the desk's join page, the secret in the fragment so no log keeps it. */
export function joinUrl(origin: string, secret: string): string {
  return `${origin}/join#i=${secret}`
}

export async function peopleAsk(
  server: PeopleHolder,
  ask: PeopleAsk,
): Promise<Record<string, unknown>> {
  const owner = server.owner
  const team = server.team
  switch (ask.do) {
    case 'list': {
      const people = server.users
      return {
        mode: team.mode,
        users: people.users.map((one) => ({
          id: one.id,
          role: one.role,
          ...(one.name ? { name: one.name } : {}),
          ...(one.email ? { email: one.email } : {}),
          linked: one.linked ?? [],
          ...(one.disabled ? { disabled: one.disabled } : {}),
          active: team.user(one.id) !== null,
        })),
        invites: (people.invites ?? []).map((one) => ({
          id: one.id,
          role: one.role,
          by: one.by,
          until: one.until,
          ...(one.name ? { name: one.name } : {}),
        })),
      }
    }
    case 'invite': {
      const made = await team.invite(owner, {
        role: ask.role,
        ...(ask.name ? { name: ask.name } : {}),
        ...(ask.email ? { email: ask.email } : {}),
      })
      const origin = server.linked?.originNow ?? null
      return {
        ...made,
        url: origin === null ? null : joinUrl(origin, made.secret),
      }
    }
    case 'withdraw':
      await team.withdraw(owner, ask.invite)
      return { withdrawn: ask.invite }
    case 'role':
      return { user: ask.user, to: ask.role, ...(await team.setRole(owner, ask.user, ask.role)) }
    case 'disable':
      await team.disable(owner, ask.user)
      return { user: ask.user, disabled: true }
    case 'enable':
      await team.enable(owner, ask.user)
      return { user: ask.user, disabled: false }
    case 'unlink':
      await team.unlink(owner, ask.user, ask.identity)
      return { user: ask.user, unlinked: ask.identity }
    case 'mode':
      return { ...(await team.setMode(owner, ask.mode)) }
  }
}
