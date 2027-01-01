import { existsSync, lstatSync } from 'node:fs'
import { win32 } from 'node:path'
import {
  askForGit,
  belowOldest,
  type Config,
  envNamed,
  type GitOn,
  gitBash,
  gitPlaces,
  type InstallCommand,
  installedGit,
  installLaunch,
  parseVersion,
  resolveCommand,
  runProgram,
  stringEnv,
  TADE_PROGRAMS,
  windowsPowerShell,
} from '@tade/core'
import { loggedInProviders } from '@tade/harnesses-durable/pi-models'
import { type HarnessHere, lookAtHarnesses } from '@tade/workbench/machine'

// What a first run is missing, as facts an app can draw: each one thing, how
// it stands, and how it is put right without a terminal.
//
// Not `tade setup --check`, which is the same questions asked for a person at a
// shell: it proves a lane, lists every optional program and says what to type.
// This is the three things without which no agent can work — git, a harness,
// and somebody signed in — and answers in the time an app's first screen has.

/** How something is put right. */
export type Fix =
  /**
   * Run this, once the person has said yes to `says`. Nothing in it needs a
   * terminal; some of it opens a window of the system's own. `page` is where to
   * get it by hand, for when this did not work: an app older than it shows the
   * last line the command printed, which says the same.
   */
  | { kind: 'run'; command: string; args: string[]; says: string; page?: string }
  /** Sign in, with `{"do":"sign-in"}` on the same pipe. */
  | { kind: 'sign-in'; says: string }
  /** Nothing Tade can run: what to do, in words, and the `page` it is done on where there is one. */
  | { kind: 'tell'; says: string; page?: string }

export interface Need {
  id: 'git' | 'harness' | 'sign-in'
  title: string
  /** `unknown`: it could not be asked, which is not that it is missing. */
  state: 'ok' | 'missing' | 'too_old' | 'unknown'
  version: string | null
  /** How it stands, in a line for the person. */
  said: string
  /** Null where there is nothing to put right. */
  fix: Fix | null
}

export interface FirstRun {
  /** Whether an agent could be started now. */
  ready: boolean
  needs: Need[]
}

/** The Mac's own git: a stand-in for the real one until Apple's tools are there. */
const APPLE_GIT = '/usr/bin/git'
const XCODE_SELECT = '/usr/bin/xcode-select'

/** What looking needs of the machine, which a test may stand in for. */
export interface Machine {
  platform: string
  env: NodeJS.ProcessEnv
  run: typeof runProgram
  harnesses: (config: Config, home: string) => Promise<HarnessHere[]>
  providers: () => Promise<string[]>
  /** Whether a file is there, where the machine is a test's. */
  exists?: (path: string) => boolean
}

const HERE: Machine = {
  platform: process.platform,
  env: process.env,
  run: runProgram,
  harnesses: lookAtHarnesses,
  providers: loggedInProviders,
}

export async function firstRun(
  config: Config,
  home: string,
  machine: Machine = HERE,
): Promise<FirstRun> {
  const [git, [harness, signIn]] = await Promise.all([
    lookAtGit(machine),
    lookAtHarness(config, home, machine),
  ])
  const needs = [git, harness, signIn]
  // A harness is a way to sign in, and only Claude's: somebody signed in to
  // another provider has all an agent needs.
  const ready = git.state === 'ok' && signIn.state === 'ok'
  return { ready, needs }
}

async function lookAtGit(machine: Machine): Promise<Need> {
  if (machine.platform === 'win32') return lookAtWindowsGit(machine)
  const wanted = TADE_PROGRAMS.find((one) => one.command === 'git')
  const need = { id: 'git' as const, title: 'Git' }
  const mac = machine.platform === 'darwin'
  const at = resolveCommand('git', stringEnv(machine.env))
  const apple: Fix = mac
    ? {
        kind: 'run',
        command: XCODE_SELECT,
        args: ['--install'],
        says: 'Opens Apple’s own installer for its command line tools, which Git is part of.',
      }
    : { kind: 'tell', says: 'Install git with your system’s package manager.' }
  const missing: Need = {
    ...need,
    state: 'missing',
    version: null,
    said: 'Git is not on this computer, and agents keep their work in it.',
    fix: apple,
  }
  if (at === null) return missing
  // **Asked of `xcode-select` before git is run**: with no tools installed the
  // Mac's own git is a stand-in, and running it opens Apple's installer over
  // whatever the person is looking at.
  if (mac && at === APPLE_GIT) {
    const tools = await machine.run(XCODE_SELECT, ['-p'], { timeoutMs: 5_000 })
    if (tools.code !== 0) return missing
  }
  const ran = await machine.run(at, ['--version'], { env: machine.env, timeoutMs: 10_000 })
  const version = ran.code === 0 ? parseVersion(ran.stdout) : null
  if (version === null)
    return {
      ...need,
      state: 'unknown',
      version: null,
      said: `Git is here, at ${at}, and would not say its version.`,
      fix: null,
    }
  if (belowOldest(version, wanted?.oldest))
    return {
      ...need,
      state: 'too_old',
      version,
      said: `Git ${version} is too old: Tade needs ${wanted?.oldest}.`,
      fix:
        mac && at === APPLE_GIT
          ? {
              kind: 'tell',
              says: 'Update macOS, or Apple’s command line tools, in System Settings.',
            }
          : { kind: 'tell', says: `Update the git at ${at} the way it was installed.` },
    }
  return { ...need, state: 'ok', version, said: `Git ${version}`, fix: null }
}

/** Git for Windows, from its makers. */
const GIT_PAGE = 'https://git-scm.com/downloads/win'
/** In plain letters: a failed install prints it on a console, which may have no others. */
const BY_HAND = `Get it at ${GIT_PAGE}: download the Setup at the top, open it, and keep every choice as it is.`

/**
 * Git on Windows is Git for Windows: agents run their commands in the Git Bash it
 * comes with, so a Git without one is as good as none. Looked for where it is
 * installed and not only on a PATH that may be older than it.
 */
async function lookAtWindowsGit(machine: Machine): Promise<Need> {
  const { env, exists } = machine
  const on: GitOn = { platform: 'win32', env, ...(exists ? { exists, runs: exists } : {}) }
  const look = () => ({ at: resolveCommand('git', env, on) ?? installedGit(on), bash: gitBash(on) })
  let { at, bash } = look()
  let failed: string | null = null
  if (at === null || bash === null) {
    ;({ failed } = await askForGit(env, machine.run, 'win32'))
    ;({ at, bash } = look())
  }
  const need = { id: 'git' as const, title: 'Git' }
  if (at === null || bash === null)
    return {
      ...need,
      // One in a folder somebody chose would only be known from the registry.
      state: failed === null ? 'missing' : 'unknown',
      version: null,
      said:
        failed !== null
          ? `Git for Windows was not found, and Windows could not be asked whether it is in another folder: ${failed}`
          : at === null
            ? 'Git for Windows is not on this computer: agents keep their work in it, and run their commands with it.'
            : 'Git is here without Git Bash, which agents run their commands in. Git for Windows comes with both.',
      fix: windowsGitFix(machine),
    }
  const ran = await machine.run(at, ['--version'], { env, timeoutMs: 10_000 })
  const version = ran.code === 0 ? parseVersion(ran.stdout) : null
  const said = `Git is here, at ${at}, and would not say its version.`
  if (version === null) return { ...need, state: 'unknown', version, said, fix: null }
  const oldest = TADE_PROGRAMS.find((one) => one.command === 'git')?.oldest
  if (!belowOldest(version, oldest))
    return { ...need, state: 'ok', version, said: `Git ${version}`, fix: null }
  // One that came another way is first on the PATH and stays there, whatever is installed beside it.
  await askForGit(env, machine.run, 'win32')
  const own = gitPlaces(env).some((root) =>
    at.toLowerCase().startsWith(`${win32.normalize(root)}\\`.toLowerCase()),
  )
  return {
    ...need,
    state: 'too_old',
    version,
    said: `Git ${version} is too old: Tade needs ${oldest}.`,
    fix: own
      ? windowsGitFix(machine)
      : { kind: 'tell', says: `Update the Git at ${at} the way it was installed, or remove it.` },
  }
}

/** Whether a name is in its folder. Not `existsSync`: winget is a link only Windows can follow. */
function named(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (err) {
    // One that is there and cannot be looked at is there: running it says what is wrong.
    return !['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')
  }
}

/**
 * Git for Windows by winget, which Windows comes with, or by hand where it is not.
 *
 * `--force` installs over one that is already there, which is also how an old one
 * is updated. **Who it is for is not ours to say**: winget has the same installer
 * for one person and for everybody, and that asks an administrator for permission
 * and then installs for everybody, or installs for a standard account alone and
 * asks nothing.
 */
function windowsGitFix({ env, exists = named }: Machine): Fix {
  const local = envNamed(env, 'LOCALAPPDATA', 'win32')
  const winget = local ? win32.join(local, 'Microsoft', 'WindowsApps', 'winget.exe') : null
  if (winget === null || !exists(winget)) return { kind: 'tell', says: BY_HAND, page: GIT_PAGE }
  const line = [
    `& '${winget.replaceAll("'", "''")}' install --id Git.Git --exact --source winget --silent --force`,
    '--accept-package-agreements --accept-source-agreements --disable-interactivity;',
    'if ($LASTEXITCODE -eq 0) { exit 0 };',
    `'Git was not installed. ${BY_HAND}'; exit 1`,
  ].join(' ')
  return {
    kind: 'run',
    command: windowsPowerShell(env),
    args: ['-NoProfile', '-NonInteractive', '-Command', line],
    says: 'It is downloaded from its makers, which takes a minute or two. Windows may ask you to allow it.',
    page: GIT_PAGE,
  }
}

async function lookAtHarness(
  config: Config,
  home: string,
  machine: Machine,
): Promise<[Need, Need]> {
  const [all, providers] = await Promise.all([
    machine.harnesses(config, home),
    machine.providers().catch((err: unknown) => (err instanceof Error ? err : new Error('?'))),
  ])
  const one = all.find((each) => each.id === config.orchestrator.harness) ?? all[0]
  const other = Array.isArray(providers) ? providers : []
  const program = { id: 'harness' as const, title: 'Claude Code' }
  const signing = { id: 'sign-in' as const, title: 'Sign-in' }
  // Whether the sign-in's own program is here: the harness itself ships with Tade.
  const command = one?.signIn?.launch.command ?? 'claude'
  const here = resolveCommand(command, stringEnv(machine.env)) !== null
  const harness: Need = here
    ? { ...program, state: 'ok', version: null, said: 'Claude Code is here.', fix: null }
    : {
        ...program,
        state: 'missing',
        version: null,
        said: 'Claude Code is not on this computer. It is how a Claude plan is signed in to.',
        fix: fixOf(one?.install, machine),
      }
  if (one?.signedIn || other.length > 0)
    return [
      harness,
      {
        ...signing,
        state: 'ok',
        version: null,
        said: one?.signedIn
          ? `Signed in${one.who ? ` as ${one.who}` : ''}.`
          : `Signed in to ${other.join(', ')}.`,
        fix: null,
      },
    ]
  // Not found signed in, and one of the two places could not be read.
  const unread = !Array.isArray(providers)
  return [
    harness,
    {
      ...signing,
      state: unread ? 'unknown' : 'missing',
      version: null,
      said: unread
        ? `Whether anybody is signed in could not be read: ${(providers as Error).message}`
        : 'Nobody is signed in, and an agent needs somebody’s plan to work on.',
      fix: here
        ? { kind: 'sign-in', says: 'Gives a page to sign in on, and takes the code it shows.' }
        : { kind: 'tell', says: 'Install Claude Code first.' },
    },
  ]
}

function fixOf(install: InstallCommand | undefined, machine: Machine): Fix {
  if (install === undefined || 'cannot' in install)
    return {
      kind: 'tell',
      says: install?.cannot ?? 'claude.com/claude-code says how to install it',
    }
  const launch =
    machine.platform === 'win32'
      ? installLaunch(install.command, { platform: 'win32', env: machine.env })
      : {
          command: existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh',
          args: ['-c', install.command],
        }
  return { kind: 'run', ...launch, says: `Runs \`${install.command}\`.` }
}
