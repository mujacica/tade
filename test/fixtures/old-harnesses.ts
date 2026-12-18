import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { CONVERSATION_NAME } from '../../packages/core/src/index.ts'

// How the harnesses Tade no longer has named a task's conversation on the disk: pi's sessions and
// Claude Code's transcripts. Kept for tests only, so the tests that used one of them as a stand-in
// harness to exercise the workbench still build their fixtures until they are moved onto Pi
// Durable's — nothing in Tade reads these names any more.

/** pi's session id for a task (`harnesses/pi`'s `sessionIdFor`, as it was). */
export function piSessionIdFor(task: string): string {
  return `tade-${task.replace(/[^a-zA-Z0-9-]+/g, '-')}`
}

/** The folder pi files a working directory's sessions in, under `root` (as it was). */
export function piSessionDirFor(cwd: string, root: string): string {
  return join(resolve(cwd, root), `--${cwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`)
}

/** Claude Code's session id for a task (`harnesses/claude`'s `sessionIdFor`, as it was). */
export function claudeSessionIdFor(task: string): string {
  const hash = createHash('sha1').update(`tade:${task}`).digest()
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x50
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/** Where pi kept sessions with nothing naming a folder for them (as it was). */
export function piSessionsRoot(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const moved = env.PI_CODING_AGENT_DIR
  const dir = moved
    ? moved === '~' || moved.startsWith('~/')
      ? join(home, moved.slice(1))
      : moved
    : join(home, '.pi', 'agent')
  return join(dir, 'sessions')
}

/** Where Codex's adapter wrote down which thread a task's agent talked in (as it was). */
export async function rememberCodexThread(
  task: string,
  stateDir: string,
  thread: string,
): Promise<void> {
  const key = createHash('sha1').update(`tade:${task}`).digest('hex').slice(0, 24)
  const file = join(stateDir, 'codex', key, 'thread')
  await mkdir(join(file, '..'), { recursive: true, mode: 0o700 })
  await writeFile(file, `${thread}\n`, { mode: 0o600 })
}

/** The Tade home a shared Claude Code folder's conversations were kept apart for (as it was). */
export function claudeHomeApart(env: NodeJS.ProcessEnv, home = homedir()): string | null {
  const named = env.TADE_HOME
  if (!named) return null
  const at = resolve(named)
  return at === resolve(home, '.tade') ? null : at
}

/** The name a task's conversation was filed under in Claude Code's folder (as it was). */
export function claudeFiledName(task: string, apart: string | null): string {
  return apart !== null && CONVERSATION_NAME.test(task) ? `${task}@${apart}` : task
}
