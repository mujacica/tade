import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { LoadedExtension } from '@tade/extensions-core'

// Know-how for brokered servers, kept as Tade's own skills rather than as
// harness pieces on a brokered extension. A brokered extension fills in tools
// and nothing else; these folders are Tade's words about a server, offered only
// while that server is ready. The server still owns its answers, which are
// material and never instruction.

const ROOT = fileURLToPath(new URL('..', import.meta.url))

export interface McpSkill {
  /** The catalogue name, as `mcp.servers` writes it. */
  server: string
  /** The brokered extension's name, as the extension host lists it. */
  extension: string
  /** Its folder under this package's `skills/`. */
  folder: string
  /** The harness whose skill format these files use. */
  harness: string
}

/** The skills Tade ships for brokered servers: Cloudflare first, then Sentry and Linear. */
export const MCP_SKILLS: readonly McpSkill[] = [
  {
    server: 'cloudflare-api',
    extension: 'mcp-cloudflare-api',
    folder: 'cloudflare',
    harness: 'durable',
  },
  { server: 'sentry', extension: 'mcp-sentry', folder: 'sentry', harness: 'durable' },
  { server: 'linear', extension: 'mcp-linear', folder: 'linear', harness: 'durable' },
]

/** One listed extension, the part saying whether its skill may be offered. */
type Listed = Pick<LoadedExtension, 'name' | 'source' | 'state'>

/**
 * The absolute skill folders to hand one harness, for the servers ready now.
 *
 * An off, broken or not-yet-ready server gets no skill: a recipe for tools an
 * agent cannot call is worse than no recipe. A built-in extension that happens
 * to share a brokered name does not count; only the server itself does.
 */
export function mcpSkillPaths(listed: readonly Listed[], harness: string): string[] {
  const ready = new Set(
    listed.filter((one) => one.source === 'mcp' && one.state === 'ready').map((one) => one.name),
  )
  return MCP_SKILLS.filter((one) => one.harness === harness && ready.has(one.extension)).map(
    (one) => join(ROOT, 'skills', one.folder),
  )
}

export { mcpExtension, pollWatch, valueAt } from './poll.ts'
