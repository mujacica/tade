import type { Config } from './config.ts'
import { companyOf, type Grouped } from './groups.ts'
import { hasLinks, type Linking } from './links.ts'
import type { Note } from './memory.ts'
import { isInside, PATHS_HERE, type PathStyle } from './paths.ts'

// What an agent of a linked project (`links.ts`) is given of this machine's.
//
// An agent runs as the person, so by itself it inherits all they have: every
// company's keys in the environment, notes about everything, each server they
// signed in to. An agent of a project with links gets **a fixed list of
// variables, the notes about its own project, and no connection**, and the
// person allows more by name (`projects.<name>.allow`).
//
// A project with no links gives its agents everything, as it always did.
//
// Pure, over the config as it is now. The agent host asks at every command
// (`harnesses/durable/src/account-gate.ts`), the extension host at every call.

/** What a project may allow, by its key under `projects.<name>.allow`. */
export const ALLOWABLE = ['env', 'connections', 'notes', 'folders'] as const
export type Allowable = (typeof ALLOWABLE)[number]

/** What of the config's projects says who is linked, and what each allows. */
export interface LinkedProjects {
  projects: Readonly<
    Record<
      string,
      {
        links?: readonly unknown[] | undefined
        group?: string | undefined
        allow?: { connections?: readonly string[] | undefined } | undefined
      }
    >
  >
  /** Which groups are companies: left out where a company's project already says it links nobody (`projectsTold`). */
  groups?: Config['groups']
}

/** Whether a project's agents are held to what is its own: it has links, or is a company's (`hasLinks`). */
function held(config: LinkedProjects, project: string): boolean {
  if (!Object.hasOwn(config.projects, project)) return false
  return (
    config.projects[project]?.links !== undefined ||
    (config.groups !== undefined && companyOf(config as Grouped, project) !== null)
  )
}

/** What the person allowed a project's agents, by name. */
export function allowedTo(config: Linking, project: string, what: Allowable): readonly string[] {
  return config.projects[project]?.allow?.[what] ?? []
}

/**
 * The variables any program may need to run at all: who and where the person
 * is, the terminal, the way out to the network, and where toolchains are.
 * Never one that holds a key.
 */
const PLAIN: ReadonlySet<string> = new Set(
  [
    'PATH HOME USER LOGNAME SHELL TMPDIR TMP TEMP TZ LANG LANGUAGE CI PORT',
    'TERM TERMINFO TERMINFO_DIRS COLORTERM TERM_PROGRAM TERM_PROGRAM_VERSION COLUMNS LINES',
    'NO_COLOR FORCE_COLOR CLICOLOR EDITOR VISUAL PAGER LESS MANPATH INFOPATH',
    'DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS __CF_USER_TEXT_ENCODING',
    // Without it nothing is pushed over ssh. It is no key, but the way to use the person's.
    'SSH_AUTH_SOCK GPG_TTY',
    'HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY http_proxy https_proxy all_proxy no_proxy',
    'SSL_CERT_FILE SSL_CERT_DIR NODE_EXTRA_CA_CERTS REQUESTS_CA_BUNDLE CURL_CA_BUNDLE',
    'HOMEBREW_PREFIX HOMEBREW_CELLAR HOMEBREW_REPOSITORY DEVELOPER_DIR SDKROOT',
    'NVM_DIR NVM_BIN NVM_INC FNM_DIR FNM_MULTISHELL_PATH VOLTA_HOME ASDF_DIR ASDF_DATA_DIR',
    'PNPM_HOME COREPACK_HOME BUN_INSTALL DENO_INSTALL DENO_DIR PLAYWRIGHT_BROWSERS_PATH',
    'PYENV_ROOT RBENV_ROOT GEM_HOME GEM_PATH JAVA_HOME SDKMAN_DIR ANDROID_HOME ANDROID_SDK_ROOT',
    'GOPATH GOROOT GOBIN CARGO_HOME RUSTUP_HOME DOTNET_ROOT',
    // Its own run, and the folder of its own account.
    'TADE_RUN_SOCKET TADE_RUN_ID TADE_TASK_ID TADE_APPROVALS TADE_EXTENSION_TOOLS TADE_TITLE',
    'TADE_CALLED TADE_THREAD_OF CLAUDE_CONFIG_DIR PI_CLAUDE_CODE_CONFIG_DIR PI_CLAUDE_CODE_COMMAND',
    'PI_CODING_AGENT_DIR PI_OFFLINE',
  ].flatMap((line) => line.split(' ')),
)
const PLAIN_UNDER = /^(?:LC|XDG)_/

/** An address with a name and password in it: a proxy's is somebody's key. */
const SIGNED_IN_ADDRESS = /\/\/[^/@\s]+@/

/** Left out and not worth saying: a shell sets its own, and a Claude Code session's are its own. */
const UNSAID = /^(?:PWD|OLDPWD|SHLVL|_|CLAUDECODE|CLAUDE_(?:CODE|AGENT|PID|EFFORT).*|AI_AGENT)$/

/** What a program on Windows needs besides to run at all, by the names Windows gives them. */
const PLAIN_ON_WINDOWS: ReadonlySet<string> = new Set(
  [
    'PATHEXT SYSTEMROOT SYSTEMDRIVE WINDIR COMSPEC OS USERNAME USERPROFILE HOMEDRIVE HOMEPATH',
    'APPDATA LOCALAPPDATA PROGRAMDATA PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432',
    'COMMONPROGRAMFILES COMMONPROGRAMFILES(X86) NUMBER_OF_PROCESSORS PROCESSOR_ARCHITECTURE MSYSTEM',
  ].flatMap((line) => line.split(' ')),
)

export interface EnvGiven {
  env: Record<string, string>
  /** The names left out that a person would miss, in order. */
  held: string[]
  /** Whether it is all there was, as for a project with no links. */
  whole: boolean
}

/**
 * The environment a project's commands run under, out of `env`: all of it
 * where the project has no links. With links, the plain ones and those the
 * person allowed. One that names another project's folder is left out, and a
 * `PATH` loses only those folders. A null config is one that could not be read:
 * nothing then says what was allowed, so nothing is.
 */
export function envGiven(
  config: Linking | null,
  project: string,
  env: Readonly<Record<string, string | undefined>>,
  style: PathStyle = PATHS_HERE,
): EnvGiven {
  const windows = style === 'windows'
  const within = (path: string, root: string) => isInside(path, root, style)
  const all = Object.entries(env).filter((one): one is [string, string] => one[1] !== undefined)
  if (config && !hasLinks(config, project))
    return { env: Object.fromEntries(all), held: [], whole: true }
  const allowed = new Set(config ? allowedTo(config, project, 'env') : [])
  const own = config?.projects[project]?.root
  // A folder the person's own home or this project is in is no other project's alone.
  const around = [env.HOME, windows ? env.USERPROFILE : undefined, own].filter(
    (one): one is string => one !== undefined,
  )
  const others = Object.entries(config?.projects ?? {}).flatMap(([name, { root }]) =>
    name === project || around.some((one) => within(one, root)) ? [] : [root],
  )
  const elsewhere = (path: string): boolean =>
    !(own !== undefined && within(path, own)) && others.some((root) => within(path, root))
  const out: EnvGiven = { env: {}, held: [], whole: false }
  for (const [name, value] of all) {
    // Windows names one in any case: `Path`.
    const known = windows ? name.toUpperCase() : name
    if (allowed.has(name)) out.env[name] = value
    else if (known === 'PATH')
      out.env[name] = value
        .split(windows ? ';' : ':')
        .filter((one) => !elsewhere(one))
        .join(windows ? ';' : ':')
    else if (
      (PLAIN.has(known) || PLAIN_UNDER.test(known) || (windows && PLAIN_ON_WINDOWS.has(known))) &&
      !SIGNED_IN_ADDRESS.test(value) &&
      !value.split(windows ? ';' : /[:\s]+/).some(elsewhere)
    )
      out.env[name] = value
    else if (!UNSAID.test(name)) out.held.push(name)
  }
  out.held.sort()
  return out
}

/**
 * Whether a connection — an MCP server, or an extension that reads with one
 * sign-in for the whole machine — is offered to a project's agents. What it
 * answers cannot be narrowed to a project, so a project with links has none
 * until the person turns one on for it.
 */
export function connectionGiven(
  config: LinkedProjects,
  project: string,
  connection: string,
): boolean {
  const own = Object.hasOwn(config.projects, project) ? config.projects[project] : undefined
  return !held(config, project) || (own?.allow?.connections ?? []).includes(connection)
}

/** Of the notes recalled for a project's task, those its agent is told, and those only the person can give it. */
export function notesGiven(
  config: Linking,
  project: string,
  recalled: readonly Note[],
): { told: Note[]; held: Note[] } {
  if (!hasLinks(config, project)) return { told: [...recalled], held: [] }
  const allowed = new Set(allowedTo(config, project, 'notes'))
  const told: Note[] = []
  const held: Note[] = []
  for (const one of recalled) (one.scope !== null || allowed.has(one.at) ? told : held).push(one)
  return { told, held }
}

/**
 * Whether an agent of `project` may be told what is `other`'s: always its own;
 * another's only where neither has links, since what a linked project holds goes
 * to its own accounts and no other.
 */
export function mayKnowOf(config: LinkedProjects, project: string, other: string): boolean {
  return project === other || !(held(config, project) || held(config, other))
}

/**
 * The other projects a text names, by name or by what they are shown as: said
 * to the person, never a reason to stop, since a name may be an ordinary word.
 */
export function projectsNamed(config: Linking, project: string, text: string): string[] {
  const words = text.toLowerCase()
  const inWord = (one: string | undefined) => one !== undefined && /[\p{L}\p{N}_-]/u.test(one)
  const has = (name: string): boolean => {
    const want = name.toLowerCase()
    for (let at = words.indexOf(want); want && at >= 0; at = words.indexOf(want, at + 1))
      if (!inWord(words[at - 1]) && !inWord(words[at + want.length])) return true
    return false
  }
  return Object.entries(config.projects).flatMap(([name, { title }]) =>
    name !== project && (has(name) || (title !== undefined && has(title))) ? [name] : [],
  )
}

/** What a config allows that does nothing. */
export function allowWarnings(config: Config): string[] {
  return Object.entries(config.projects).flatMap(([project, { allow, other_folders }]) => {
    if (hasLinks(config, project)) return []
    const none = `does nothing: ${project} has no links, so its agents are given everything already`
    return [
      ...(allow !== undefined ? [`projects.${project}.allow ${none}`] : []),
      ...(other_folders !== undefined ? [`projects.${project}.other_folders ${none}`] : []),
    ]
  })
}
