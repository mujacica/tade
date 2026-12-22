import { z } from 'zod'
import { Called } from './node.ts'

// The MCP servers a Tade Server holds, lent to its person's linked machines
// (`tools` → `tooled`, `use` → `used`; §8 item 6 of the meh comparison,
// "server-held-mcp"): a local Tade's agents call a server's turned-on MCP
// servers through the server's broker, the way a boxed agent's tools already
// run there — so a sign-in made once on the server reaches every machine, and
// no machine keeps a key or a grant for it.
//
// **Both ends say yes, and the server says it at every call.** A server whose
// welcome says `tools` answers only while its owner's `mcp.server_held` is on
// — read when it is asked, never at the welcome — and a local Tade asks only
// while its own is. Each `use` goes through the server's extension host and
// broker, so the allow-list, a server turned off and a credential gone are all
// answered there, at the moment of the call.
//
// **Only to a device linked as `local`**, and only for that device's own
// person: whose Tade answers is the asker's, so a grant kept under
// `users/<id>/` is only ever used for its own person.
//
// **What crosses is a tool's name, its description and its parameters**: the
// description is the server's own words with the broker's "which nobody here
// wrote" after them — material, handed over as a tool description and nowhere
// else.

/** A brokered tool's name, as the broker names one (`prefixFor`). */
export const LentName = z.string().regex(/^mcp_[a-z0-9_]{1,60}$/)

/** An MCP server's name, as the config names one. */
export const LentServer = z.string().regex(/^[a-z0-9][a-z0-9-]{0,15}$/)

/** The most of one tool's description a list carries. */
export const LENT_WORDS = 4_000

/** The most tools one list carries. */
export const LENT_MOST = 200

/** One tool a server lends: enough to offer it, nothing to run it. */
export const LentTool = z.strictObject({
  name: LentName,
  server: LentServer,
  /** What its server calls it, for a person to read beside the server's name. */
  title: z.string().max(200).optional(),
  description: z.string().max(LENT_WORDS),
  /** JSON Schema, an object: the server's own. */
  parameters: z.record(z.string(), z.unknown()),
})
export type LentTool = z.infer<typeof LentTool>

/** Every tool a server lends this person, and how many did not fit. */
export const LentTools = z.strictObject({
  tools: z.array(LentTool).max(LENT_MOST),
  more: z.int().nonnegative(),
})
export type LentTools = z.infer<typeof LentTools>

/** One call of a lent tool, as a local Tade's agent made it. */
export const LentUse = z.strictObject({
  tool: LentName,
  input: z.record(z.string(), z.unknown()),
  /** The task whose agent called it there, for the server's record; null where none. */
  task: z.string().min(1).max(300).nullable(),
})
export type LentUse = z.infer<typeof LentUse>

/** What a lent tool's call came to: its text, or why it failed — a box's `Called`. */
export const LentUsed = Called
export type LentUsed = Called

/**
 * How long a local Tade waits on a lent tool's answer: the ten minutes every
 * other tool gets, past which its own host gives it up and says so.
 */
export const USE_MS = 10 * 60_000

/**
 * Tools cut to what one `tooled` frame carries (`most` bytes as JSON): each
 * description to its cap, then the last tools, each counted.
 */
export function fitLent(tools: readonly LentTool[], most: number): LentTools {
  const size = (one: LentTools) => new TextEncoder().encode(JSON.stringify(one)).length
  const kept = tools.slice(0, LENT_MOST).map((one) => ({
    ...one,
    description: one.description.slice(0, LENT_WORDS),
  }))
  const out: LentTools = { tools: kept, more: Math.max(0, tools.length - LENT_MOST) }
  while (size(out) > most && out.tools.length > 0) {
    out.tools = out.tools.slice(0, -1)
    out.more++
  }
  return out
}
