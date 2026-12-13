import { stat } from 'node:fs/promises'
import { join } from 'node:path'

// A Tade Server's home is a Tade home with people in it (`@tade/server`'s
// `home.ts`), and `tade status` cannot read one: the journal is in sealed
// segments under `journal/` rather than `events.jsonl`, and the agents work in
// boxes on its nodes, which no lane file here and no process on this machine
// shows. Pointed at one, it read the `events.jsonl` a personal Tade had left
// there before the server took the home over, found no agent, and drew all
// thirty-nine tasks as `queued, no agent has started` — finished ones and
// three running in boxes among them. So it says whose home this is and what
// reads it, rather than an answer made of what it cannot see — and so does
// every other question read off that file: `tade logs`, `tade summary` and
// `tade spend` would answer out of the same stale journal.

/** What a server writes in its home the first time it opens it (`ensureServerFile`). */
export const SERVER_MARK = 'server.json'

/**
 * Why `asked` (`tade status`, `tade spend`, …) will not answer for this home,
 * or null where it is not a server's. A home this user cannot look into is
 * not called a server's: what reads its config says that it cannot be read.
 */
export async function serverHomeSays(home: string, asked = 'tade status'): Promise<string | null> {
  try {
    await stat(join(home, SERVER_MARK))
  } catch (err) {
    // Not there, or not this user's to look into — the config reader says the
    // second. Anything else is a failed look, and thrown rather than passed
    // off as "not a server's home".
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM')
      return null
    throw err
  }
  return `${home} is a Tade Server's home: its journal is in ${join(home, 'journal')} and its agents work in boxes, neither of which \`${asked}\` reads, so it answers nothing rather than out of an \`events.jsonl\` nobody writes. Ask the server: \`tade server status --home ${home}\` for what it holds, \`tade server log --home ${home}\` for what happened (\`--type task_done\`, \`--task <id>\`), or its desk.`
}
