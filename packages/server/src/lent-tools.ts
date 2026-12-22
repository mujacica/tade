import type { LentTool, LentUse, LentUsed } from '@tade/protocol/lent'

// The MCP servers a Tade Server holds, lent to its people's linked machines
// (`tade/1`'s `tools` and `use`, `@tade/protocol`'s `lent.ts`; §8 item 6 of
// the meh comparison, "server-held-mcp").
//
// **Each person's own Tade here lends, and only to that person.** A grant is
// kept per user (`users/<id>/mcp/`), and the broker that reaches it is that
// user's Tade's (`cli/src/server-tade.ts`), so whose Tade answers is the
// asker's — never the owner's on another's behalf. One not running lends
// nothing, and says so.
//
// **Whether it lends is asked at every call** (`HeldLending.lends`, its
// `mcp.server_held` as the config is now): turned off, the next call is
// refused, whatever a laptop listed a minute ago. The broker's own gate — the
// allow-list, a server turned off, a credential gone — is in the call itself.

/** What one person's Tade here lends, as it holds it. */
export interface HeldLending {
  /** Why it lends nothing now, in words — `mcp.server_held` off — or null where it lends. */
  lends(): string | null
  /** The tools of the servers turned on here, as its broker named them. */
  tools(): readonly LentTool[]
  /** One call, through its extension host and broker: the text, or a throw in words. */
  use(use: LentUse, by: string, signal: AbortSignal): Promise<string>
}

/** Why nothing is lent where a person's Tade is not running here. */
export const NOT_RUNNING_TO_LEND =
  'your Tade on the server is not running, so it lends no tools until it is'

export class LentTools {
  private readonly held = new Map<string, HeldLending>()

  /** A user's own Tade lends its tools: the way to stop, when it closes. */
  hold(user: string, lending: HeldLending): () => void {
    this.held.set(user, lending)
    return () => {
      if (this.held.get(user) === lending) this.held.delete(user)
    }
  }

  /** The tools a person's machine is lent now, or why none. */
  async toolsFor(user: string): Promise<readonly LentTool[] | string> {
    const lending = this.held.get(user)
    if (!lending) return NOT_RUNNING_TO_LEND
    const no = lending.lends()
    if (no !== null) return no
    return lending.tools()
  }

  /** One call from a person's machine, asked again whether it lends at this moment. */
  async use(user: string, device: string, use: LentUse, signal: AbortSignal): Promise<LentUsed> {
    const lending = this.held.get(user)
    if (!lending) return { ok: false, text: NOT_RUNNING_TO_LEND }
    const no = lending.lends()
    if (no !== null) return { ok: false, text: no }
    try {
      return { ok: true, text: await lending.use(use, device, signal) }
    } catch (cause) {
      return { ok: false, text: cause instanceof Error ? cause.message : String(cause) }
    }
  }
}
