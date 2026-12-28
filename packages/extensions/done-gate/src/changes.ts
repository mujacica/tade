import { readAttribution } from '@tade/core'
import type { ExtensionContext } from '@tade/extensions-core'

// What one task changed, read out of git: the files, and the lines it added to
// them. In a worktree of its own that is its branch since it began; in a
// checkout every task shares it is only its own commits, read by their
// `Tade-Task:` trailer or Tade's own record — never guessed, and never somebody else's work that
// happens to sit between its base and HEAD.

const TRAILER = (task: string) => `Tade-Task: ${task}`

/** The task's own commits, newest first. */
async function commitsOf(
  ctx: Pick<ExtensionContext, 'exec' | 'home'>,
  root: string,
  task: string,
  base: string | null,
  shared: boolean,
): Promise<string[]> {
  const range = base ? [`${base}..HEAD`] : ['-n', '200', 'HEAD']
  const listed = async (own: readonly string[]) => {
    const ran = await ctx.exec('git', ['log', '--format=%H', ...own, ...range], {
      cwd: root,
      timeoutMs: 30_000,
    })
    if (ran.code !== 0)
      throw new Error(`git could not list ${task}'s commits: ${ran.stderr.trim()}`)
    return ran.stdout.split('\n').filter((line) => /^[0-9a-f]{40}$/.test(line))
  }
  if (!shared) return listed([])
  const signed = await listed(['--fixed-strings', `--grep=${TRAILER(task)}`])
  // And those Tade recorded as its, where nothing in them may say so.
  const { commits: recorded } = await readAttribution(ctx.home)
  if (![...recorded.values()].includes(task)) return signed
  const said = new Set(signed)
  return (await listed([])).filter((sha) => said.has(sha) || recorded.get(sha) === task)
}

/** The files the task's commits changed, each once, as paths from the repository root. */
export async function changedFiles(
  ctx: Pick<ExtensionContext, 'exec' | 'home'>,
  root: string,
  task: string,
  base: string | null,
  shared: boolean,
): Promise<string[]> {
  const commits = await commitsOf(ctx, root, task, base, shared)
  if (commits.length === 0) return []
  const ran = await ctx.exec(
    'git',
    ['show', '--name-only', '--format=', '--no-renames', '-z', ...commits],
    { cwd: root, timeoutMs: 30_000, maxBuffer: 8 * 1024 * 1024 },
  )
  if (ran.code !== 0)
    throw new Error(`git could not say what ${task} changed: ${ran.stderr.trim()}`)
  return [
    ...new Set(
      ran.stdout
        .split('\0')
        .map((one) => one.trim())
        .filter(Boolean),
    ),
  ]
}

/** The lines the task's commits added to some files, at most `most` characters of them. */
export async function addedLines(
  ctx: Pick<ExtensionContext, 'exec' | 'home'>,
  root: string,
  task: string,
  base: string | null,
  shared: boolean,
  files: readonly string[],
  most = 16_000,
): Promise<string> {
  if (files.length === 0) return ''
  const commits = await commitsOf(ctx, root, task, base, shared)
  if (commits.length === 0) return ''
  const ran = await ctx.exec(
    'git',
    ['show', '--format=', '--unified=0', '--no-color', ...commits, '--', ...files],
    { cwd: root, timeoutMs: 30_000, maxBuffer: 8 * 1024 * 1024 },
  )
  if (ran.code !== 0) throw new Error(`git could not show what ${task} added: ${ran.stderr.trim()}`)
  const added = ran.stdout
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1))
    .join('\n')
  return added.slice(0, most)
}
