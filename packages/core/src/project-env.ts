import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from './config.ts'
import { type EnvGiven, envGiven } from './given.ts'
import { expandHome } from './home.ts'

// The variables a project gives its own commands: the `env` block of its
// `.claude/settings.local.json`, where people already keep a project's keys.
// This is the one reader of it.
//
// The file is the project's own, so its agents' commands have these whether or
// not the project links accounts, and no other project's ever do. Git ignores
// it, so a worktree has none: it is read from the project's own folder, and a
// worktree's own, where somebody put one there, goes over it.
//
// **Only names are ever said.** A value goes into a command's environment and
// nowhere else: not a prompt, a journal line, a launch file or a problem. A
// parser's own message quotes the text it failed on, so that is never said either.

/** Where a project keeps them, inside its folder. */
export const PROJECT_ENV_FILE = join('.claude', 'settings.local.json')

export interface ProjectEnv {
  env: Record<string, string>
  /** Names the file sets that are not given to anything (`steers`), in order. */
  ignored: string[]
  /** What could not be read, each a sentence with no value in it. */
  problems: string[]
}

/**
 * Names that decide how Tade, the harness, git or the program loader behave
 * rather than what a project's commands are told. git's are here because Tade
 * holds a push to main with them (`main-push.ts`).
 */
const STEERS_UNDER = /^(?:TADE|CLAUDE|ANTHROPIC|PI|LD|DYLD|GIT)_/
const STEERS: ReadonlySet<string> = new Set(
  [
    'PATH HOME USERPROFILE USER LOGNAME SHELL TMPDIR TMP TEMP PWD CLAUDECODE AI_AGENT',
    'BASH_ENV ENV ZDOTDIR SHELLOPTS BASHOPTS IFS COMSPEC PATHEXT SYSTEMROOT',
    'NODE_OPTIONS PYTHONSTARTUP PYTHONHOME PERL5OPT RUBYOPT JAVA_TOOL_OPTIONS JDK_JAVA_OPTIONS',
  ].flatMap((line) => line.split(' ')),
)

/** Whether a project's file may not set this name. */
export function steers(name: string): boolean {
  const known = name.toUpperCase()
  return STEERS.has(known) || STEERS_UNDER.test(known)
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** What one file's text sets. Null where it is no settings file at all. Pure, and never throws. */
export function projectEnvIn(text: string): Pick<ProjectEnv, 'env' | 'ignored'> | null {
  let all: unknown
  try {
    all = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof all !== 'object' || all === null || Array.isArray(all)) return null
  const block = (all as { env?: unknown }).env
  const out = { env: {} as Record<string, string>, ignored: [] as string[] }
  if (typeof block !== 'object' || block === null || Array.isArray(block)) return out
  for (const [name, value] of Object.entries(block)) {
    if (typeof value !== 'string' || value.includes('\0') || !NAME.test(name) || steers(name))
      out.ignored.push(name)
    else out.env[name] = value
  }
  out.ignored.sort()
  return out
}

/** What a project's folders set, a later one over an earlier. Read now, and never throws. */
export function projectEnvAt(folders: readonly string[]): ProjectEnv {
  const out: ProjectEnv = { env: {}, ignored: [], problems: [] }
  for (const path of new Set(folders.map((folder) => join(folder, PROJECT_ENV_FILE)))) {
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR')
        out.problems.push(
          `${path} could not be read (${code ?? 'unknown'}), so nothing in it is set.`,
        )
      continue
    }
    const said = projectEnvIn(text)
    if (said === null) {
      out.problems.push(`${path} is not valid JSON, so the variables in it are not set.`)
      continue
    }
    Object.assign(out.env, said.env)
    out.ignored = [...new Set([...out.ignored, ...said.ignored])].sort()
  }
  return out
}

/**
 * The same for a project by name, and the folder its work is in where that is not its own.
 * Nothing for one Tade does not have: a folder alone does not say whose it is.
 */
export function projectEnvOf(
  config: Pick<Config, 'projects'> | null,
  project: string,
  cwd?: string,
): ProjectEnv {
  const root =
    config && Object.hasOwn(config.projects, project) ? config.projects[project]?.root : undefined
  if (root === undefined) return { env: {}, ignored: [], problems: [] }
  return projectEnvAt([expandHome(root), ...(cwd === undefined ? [] : [cwd])])
}

/**
 * What a project's commands run under: what it is given of `env` (`given.ts`), and its own
 * variables over that. They are the project's, so its links hold none of them back.
 */
export function commandsEnv(
  config: Config | null,
  project: string,
  env: Readonly<Record<string, string | undefined>>,
  cwd?: string,
): EnvGiven & { own: ProjectEnv } {
  const given = envGiven(config, project, env)
  const own = projectEnvOf(config, project, cwd)
  return { ...given, env: { ...given.env, ...own.env }, own }
}

/** What an agent is told of them: the names and how to use them. Undefined where there are none. */
export function projectEnvTold({
  env,
  ignored,
}: Pick<ProjectEnv, 'env' | 'ignored'>): string | undefined {
  const names = Object.keys(env).sort()
  const lines = [
    ...(names.length > 0
      ? [
          `Set for every command here, from the project's ${PROJECT_ENV_FILE}: ${names.join(', ')}.`,
          'Use one as $NAME in a command when the work needs it. Never print a value, and never write one into a file, a commit or an answer.',
        ]
      : []),
    ...(ignored.length > 0
      ? [`That file also names ${ignored.join(', ')}, which Tade does not set.`]
      : []),
  ]
  return lines.length > 0 ? lines.join('\n') : undefined
}

/** The shortest value looked for in output: a `1` or `true` is everywhere and nobody's secret. */
const HIDDEN_FROM = 8

/** `text` with any of these values that is in it written as its `$NAME`. */
export function withoutValues(text: string, env: Readonly<Record<string, string>>): string {
  return Object.entries(env)
    .filter(([, value]) => value.length >= HIDDEN_FROM)
    .sort(([, a], [, b]) => b.length - a.length)
    .reduce((said, [name, value]) => said.replaceAll(value, () => `$${name}`), text)
}
