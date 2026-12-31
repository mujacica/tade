import type { Config } from '@tade/core'
import type { ExtensionTool, TadeExtension } from '@tade/extensions-core'
import type { LentSource } from './linked-servers.ts'

// The tools a linked Tade Server lends this machine of the MCP servers it
// holds (`mcp.server_held`, `@tade/protocol`'s `lent.ts`): one extension whose
// tools are what the servers last said they lend, called through the server
// that lent each — so a sign-in made once there reaches this machine's agents,
// and nothing here keeps a key or a grant for it.
//
// **Loaded only where `mcp.server_held` was on as Tade started**, as an MCP
// server turned on connects at the next start; turned off, it lends nothing
// at once — the tools go and every call is refused — and nothing else here
// changes. Off, it is not loaded at all.
//
// **This machine's own servers win.** A lent tool of a server this machine
// has turned on itself is not offered: its own extension (`mcp-<server>`)
// already offers that name, called here.
//
// **The server decides each call.** Whether it lends now, the allow-list, a
// server turned off there and a credential gone are all answered there, at the
// moment of the call; one that is not linked now is a failed call that says so.

/** The extension's name: its tools are the brokered names, `mcp_<server>_…`. */
export const LENT_EXTENSION = 'mcp'

/** Whose words a lent tool's description is: the server's, then the broker's, then this. */
const LENT_FROM = (server: string) => ` (lent by the Tade Server ${server})`

export function lentExtension(opts: {
  servers: LentSource
  /** The config as it is now: read at every look and every call. */
  config: () => Config
}): TadeExtension {
  const own = (config: Config) =>
    new Set(
      Object.entries(config.mcp.servers)
        .filter(([, server]) => server?.enabled === true)
        .map(([name]) => name),
    )
  const offered = (): { server: string; tool: ExtensionTool }[] => {
    const config = opts.config()
    if (!config.mcp.server_held) return []
    const mine = own(config)
    const seen = new Set<string>()
    const out: { server: string; tool: ExtensionTool }[] = []
    for (const { server, tools } of opts.servers.lent()) {
      for (const lent of tools) {
        // The first server to lend a name has it: two servers lending one
        // name would be two tools a model cannot tell apart.
        if (mine.has(lent.server) || seen.has(lent.name)) continue
        seen.add(lent.name)
        out.push({
          server,
          tool: {
            name: lent.name,
            description: `${lent.description}${LENT_FROM(server)}`,
            ...(lent.title ? { title: lent.title } : {}),
            server: lent.server,
            parameters: { type: 'object', ...lent.parameters },
            for: ['agent', 'orchestrator'],
            run: async (input, ctx) => {
              // Asked again at the call: turned off since the list was made is off now.
              if (!opts.config().mcp.server_held)
                throw new Error(`${lent.name} is a server's tool, and mcp.server_held is off here`)
              const used = await opts.servers.useLent(server, {
                tool: lent.name,
                input,
                task: ctx.caller.kind === 'agent' ? ctx.caller.task : null,
              })
              // A tool fails by throwing.
              if (!used.ok) throw new Error(used.text || `${server} said no, and said nothing`)
              return { text: used.text }
            },
          },
        })
      }
    }
    return out
  }
  return {
    name: LENT_EXTENSION,
    title: 'Tools held by a Tade Server',
    summary: 'Your server’s tools, here',
    icon: 'globe',
    // What each server said when it lent nothing, read as the page reads it.
    get description() {
      const why = opts.servers.unlent().map((one) => `${one.server}: ${one.why}`)
      return `The MCP servers a linked Tade Server holds, lent to this machine’s agents: signed in once there, and no key kept here.${why.length > 0 ? ` Lending nothing now — ${why.join('; ')}.` : ''}`
    },
    workflow: [
      'An agent here calls a tool of a server signed in on your Tade Server',
      'Your own servers of the same name win over the lent ones',
    ],
    get tools() {
      return offered().map((one) => one.tool)
    },
  }
}
