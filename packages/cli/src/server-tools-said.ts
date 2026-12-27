import { homedir } from 'node:os'
import type { Entry } from '@tade/app/transcript'
import type { Server } from '@tade/server'

// The tools a server-held orchestrator reached for, settled, said on its conversation before
// whatever it says next (`Conversations.tool`), each once by its id and in the transcript's
// order — a call that settles in place above a later line is said as it settles (`saidSince`),
// and the ids keep it from being said twice. A call read back out of the record was the record's, and
// one you ran yourself is the window's: neither is said again.

/** What it needs of the server: its conversations and the keys it knows. */
export type ToolsServer = Pick<Server, 'conversations' | 'knownKeys'>

/** What a held Tade calls with its transcript's entries. */
export interface ToolsSaid {
  /** Before every line said: each settled call not seen yet, said; `trouble` told of one not written down. */
  say(entries: readonly Entry[]): void
  /** As it starts: every call already there was the record's, and is never said. */
  already(entries: readonly Entry[]): void
}

/** The tool lines of `user`'s orchestrator, said on the server's conversation for them. */
export function toolsSaidOn(
  server: ToolsServer,
  user: string,
  home: string,
  trouble: (message: string) => void,
): ToolsSaid {
  const seen = new Set<string>()
  const say = (entries: readonly Entry[]) => {
    for (const entry of entries) {
      if (entry.kind !== 'tool' || entry.state === 'running' || seen.has(entry.id)) continue
      seen.add(entry.id)
      if (entry.read === true || entry.yours === true) continue
      void server.conversations
        .tool(user, entry, server.knownKeys(), { work: null, tade: home, home: homedir() })
        .catch((cause: unknown) =>
          trouble(
            `a tool your orchestrator reached for was not written down: ${cause instanceof Error ? cause.message : String(cause)}`,
          ),
        )
    }
  }
  const already = (entries: readonly Entry[]) => {
    for (const entry of entries) if (entry.kind === 'tool') seen.add(entry.id)
  }
  return { say, already }
}
