import { realpath } from 'node:fs/promises'
import type { ExtensionContext } from './port.ts'

/**
 * Where an agent works, as a place git and the project's own commands may be
 * run from here: the project's checkout or one of its worktrees, as the
 * project's own repository lists them, and null anywhere else.
 *
 * **Why not simply the agent's folder.** A Tade Server's agent works in its
 * box, in a clone at the same path on a machine that may be the server's too
 * (`@tade/node`'s `checkout.ts`), and everything in that clone is the box's to
 * write: its `.git/config` (`core.sshCommand`, `core.fsmonitor`,
 * `diff.external`, `remote.origin.uploadpack`), its commit hook, its
 * `package.json` scripts, a manifest that is a link to somewhere else. Git
 * reads the config as whoever runs git, and a hook or a test is run as
 * whoever runs it — here, outside the box, as the user holding every key. So
 * the folder is matched against what the project's repository says is its
 * own, and the path that repository listed is handed back, never the one the
 * agent sent. Every tool that runs something where an agent works asks this
 * (`review_open`, `checks_run`, `deps_update`, `jev_review`).
 */
export async function ownCheckout(
  ctx: Pick<ExtensionContext, 'exec'>,
  root: string,
  cwd: string,
): Promise<string | null> {
  // A folder that is not on this machine is nobody's checkout here; any other
  // failure to look is thrown, rather than read as "not ours".
  const real = (path: string) =>
    realpath(path).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT' || cause.code === 'ENOTDIR') return null
      throw cause
    })
  const at = await real(cwd)
  if (!at) return null
  const listed = await ctx.exec('git', ['-C', root, 'worktree', 'list', '--porcelain', '-z'], {
    timeoutMs: 10_000,
  })
  if (listed.code !== 0) return null
  for (const field of listed.stdout.split('\0')) {
    if (!field.startsWith('worktree ')) continue
    const path = field.slice('worktree '.length)
    if ((await real(path)) === at) return path
  }
  return null
}

/** What a tool says when an agent's folder is not one `ownCheckout` hands back. */
export function notOwnCheckout(cwd: string, project: string, what: string): string {
  return `${cwd} is not ${project}'s checkout or one of its worktrees on this machine, so ${what} here: what a box wrote is never run outside it`
}
