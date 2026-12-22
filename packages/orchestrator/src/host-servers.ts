// The `ToolHost` methods behind the linked-server tools (`tools-servers.ts`):
// reading what a Tade Server has, a conversation there, a verb on its work and
// words to its orchestrator. Their own file because `tool-host.ts` is at its
// budget, and because four methods that share one boundary read better in one
// place.
//
// **All four are the window's**: it holds the `tade/1` link to each server
// (`ServerSource`), and it checks the person's words for an act against the
// journal (`wire/server-tools.ts`) — never here, where the model's call lands.

type Handler = (params: Record<string, unknown>) => Promise<string>

/** What the window answers for them. Without a window, there is no link to a server. */
export interface ServersHost {
  read(req: { server: string | null }): Promise<string>
  conversation(req: { server: string | null; task: string | null; most: number }): Promise<string>
  act(req: {
    server: string | null
    verb: string
    task: string | null
    project: string | null
    words: string
    /** For `add`: the labels a machine there must carry to run it (`TaskFile.needs`). */
    needs?: readonly string[]
    said: string
  }): Promise<string>
  say(req: { server: string | null; text: string; said: string }): Promise<string>
}

export function serverMethods(host: () => ServersHost | undefined): Record<string, Handler> {
  const of = (): ServersHost => {
    const found = host()
    if (!found) throw new Error('the linked Tade Servers are the window’s, and no window is open')
    return found
  }
  const server = (p: Record<string, unknown>) => (p.server ? String(p.server) : null)
  const named = (value: unknown) => (value ? String(value) : null)
  return {
    'servers/read': async (p) => of().read({ server: server(p) }),
    'servers/conversation': async (p) =>
      of().conversation({
        server: server(p),
        task: named(p.task),
        most: Number(p.most) > 0 ? Number(p.most) : 40,
      }),
    'servers/act': async (p) =>
      of().act({
        server: server(p),
        verb: String(p.verb ?? ''),
        task: named(p.task),
        project: named(p.project),
        words: String(p.words ?? ''),
        ...(Array.isArray(p.needs) ? { needs: p.needs.map(String) } : {}),
        said: String(p.said ?? ''),
      }),
    'servers/say': async (p) =>
      of().say({ server: server(p), text: String(p.text ?? ''), said: String(p.said ?? '') }),
  }
}
