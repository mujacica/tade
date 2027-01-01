import { existsSync } from 'node:fs'
import {
  belowOldest,
  type Config,
  type InstallCommand,
  installLaunch,
  parseVersion,
  resolveCommand,
  runProgram,
  stringEnv,
  TADE_PROGRAMS,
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
   * terminal; some of it opens a window of the system's own.
   */
  | { kind: 'run'; command: string; args: string[]; says: string }
  /** Sign in, with `{"do":"sign-in"}` on the same pipe. */
  | { kind: 'sign-in'; says: string }
  /** Nothing Tade can name: what to do, in words. */
  | { kind: 'tell'; says: string }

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
