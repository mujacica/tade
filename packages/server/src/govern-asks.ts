import { isAbsolute } from 'node:path'
import type { Audited } from './audit.ts'
import type { People } from './home.ts'
import type { GovernAsk } from './socket.ts'
import type { Team } from './team.ts'

// `tade server grant …`, `channel`, `audit`, `export`, `erase` and
// `retention`, answered over the server's own socket. Reaching that socket is
// being the server's Unix user, so each is the owner's act: who asks is the
// owner, never anything in the request.

/** What the socket needs of the server to answer these. */
export interface GovernHolder {
  readonly owner: string
  readonly team: Team
  readonly users: People
  audit(ask: { after?: number; user?: string; limit?: number }): Promise<Audited[]>
  verifyChain(): Promise<{ segments: number; wrong: { segment: number; why: string }[] }>
  exportUser(by: string, user: string, to: string): Promise<{ lines: number; files: number }>
  erase(by: string, user: string): Promise<Record<string, unknown>>
  sweepRetention(now?: number): Promise<{ tasks: number; files: number }>
}

export async function governAsk(
  server: GovernHolder,
  ask: GovernAsk,
): Promise<Record<string, unknown>> {
  const owner = server.owner
  switch (ask.do) {
    case 'grant': {
      const level = ask.level === 'none' ? null : ask.level
      return { ...(await server.team.grant(owner, ask.project, ask.user, level)), to: level }
    }
    case 'open':
      return await server.team.openProject(owner, ask.project)
    case 'channel':
      await server.team.channel(owner, ask.channel, ask.projects)
      return { channel: ask.channel, projects: ask.projects }
    case 'grants':
      return { mode: server.team.mode, grants: server.users.grants ?? {} }
    case 'audit':
      return {
        lines: await server.audit({
          ...(ask.after !== undefined ? { after: ask.after } : {}),
          ...(ask.user ? { user: ask.user } : {}),
          ...(ask.limit !== undefined ? { limit: ask.limit } : {}),
        }),
      }
    case 'verify':
      return await server.verifyChain()
    case 'export':
      if (!isAbsolute(ask.to))
        throw new Error(`say where to write it as a whole path, not ${ask.to}`)
      return await server.exportUser(owner, ask.user, ask.to)
    case 'erase':
      return await server.erase(owner, ask.user)
    case 'retention':
      return await server.sweepRetention()
  }
}
