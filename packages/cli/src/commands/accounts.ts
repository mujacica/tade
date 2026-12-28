import { spawn } from 'node:child_process'
import { join } from 'node:path'
import {
  type Config,
  configRefused,
  defaultConfigPath,
  HARNESS_IDS,
  loadConfig,
  orchestratorAccount,
  ownSignInName,
  runtimeDir,
  signInChosen,
  signsInAs,
  tadeHome,
  windowUsed,
} from '@tade/core'
import { groupOf } from '@tade/core/groups'
import type { LaunchSpec } from '@tade/harnesses-core'
import type { AccountRequest } from '@tade/workbench/account-requests'
// Subpath imports: the CLI must not load the driver stack to read who is signed in.
import { harnessAccount, listAccounts } from '@tade/workbench/accounts'
import { HARNESS_ADAPTERS } from '@tade/workbench/harnesses'
import type { Command } from 'commander'
import { configExit, Exit, type Io } from '../io.ts'

// Who each harness's agents run as, from a terminal. A question, so it never
// needs the window: it asks each harness itself, which is what the Accounts
// page in Settings does too. Signing in runs the harness's own sign-in here,
// so what you give it goes where the harness keeps it and never through Tade.
//
// Adding, removing and choosing one are the workbench's own acts — the very
// ones the Accounts page calls — so they open it. Where a window already holds
// the home — `tade serve` on a machine nobody sits at, whose shell is the only
// one there is — they are handed to that window instead (`account-requests.ts`),
// which does them on its next beat and answers here: a headless service has no
// Settings, and stopping it to add an account is stopping everything it runs.

/**
 * One of the workbench's own acts, from here: done here where nothing holds
 * the home, or handed to the window that does. `told` says what came of it,
 * with the config as it is after. Loaded only when one is asked for: listing
 * who is signed in must not load the driver stack.
 */
async function acting(
  io: Io,
  setExit: (code: number) => void,
  request: AccountRequest,
  told: (named: string | null, config: Config) => void,
): Promise<boolean> {
  const { withWorkbench } = await import('../with-workbench.ts')
  const { accountDone, awaitAccount, requestAccount } = await import(
    '@tade/workbench/account-requests'
  )
  let done = false
  await withWorkbench(
    io,
    setExit,
    async (tade) => {
      told(await accountDone(tade, request), tade.config)
      done = true
    },
    // A window holds the journal, so it does it (`AccountsHere.beat`).
    async (busy) => {
      const home = tadeHome()
      const answer = await awaitAccount(home, await requestAccount(home, request))
      if (answer === 'untaken') {
        throw new Error(
          `${busy.message}, and it did not take the request in time, so nothing was done: do it in Settings › Accounts there, or from another machine's Settings › Accounts`,
        )
      }
      if (answer === 'doing') {
        io.out('the window there is doing it: `tade accounts` shows it once it has')
        return
      }
      if (!answer.ok) throw new Error(answer.error)
      const cfg = await loadConfig(defaultConfigPath())
      if (!cfg.ok) throw new Error(configRefused(cfg))
      told(answer.named, cfg.config)
      done = true
    },
  )
  return done
}

/**
 * The words of a command with the harness taken off the front where one was
 * written there — `durable work`, or `claude-code work` from an older script —
 * and the one there is where none was. The harness is never asked for: there
 * is one, and which it is is Tade's business (`HARNESS_IDS`).
 */
export function harnessOff(words: readonly (string | undefined)[]): {
  harness: string
  rest: (string | undefined)[]
} {
  const [first, ...rest] = words
  if (first !== undefined && HARNESS_ADAPTERS[signsInAs(first)])
    return { harness: signsInAs(first), rest: [...rest, undefined] }
  return { harness: THE_HARNESS, rest: [...words] }
}

/** The harness every sign-in is of. */
const THE_HARNESS = HARNESS_IDS[0]

/** The adapter for one harness's sign-in, made as `tade accounts` makes it: never the workbench. */
export function adapterFor(config: Config, home: string, harness: string, chosen: string | null) {
  const make = HARNESS_ADAPTERS[harness]
  if (!make)
    throw new Error(
      `no harness called ${harness}: there are ${Object.keys(HARNESS_ADAPTERS).join(', ')}`,
    )
  // The own sign-in by `default` or the name it was given.
  const name = signInChosen(config, harness, chosen)
  if (name && config.accounts[name]?.harness !== harness) {
    throw new Error(`no account called ${name}`)
  }
  return make({
    runDir: join(home, 'runs'),
    socketDir: runtimeDir(home),
    approvals: config.approvals.mode,
    ...(name ? { account: harnessAccount(config, home, name) } : {}),
  })
}

/**
 * Run a harness's own sign-in in this terminal, handing it the keyboard.
 *
 * A sign-in that could not even start says why: it used to exit 1 with nothing
 * after Tade's own line, which is what a remote's sign-in looked like when its
 * harness was installed in `~/.local/bin` and the command came over SSH, whose
 * PATH is the system's and not the login shell's.
 */
function runHere(launch: LaunchSpec, say: (line: string) => void): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(launch.command, launch.args, {
      stdio: 'inherit',
      env: { ...process.env, ...launch.env },
    })
    child.on('exit', (code) => resolve(code ?? Exit.error))
    child.on('error', (err: NodeJS.ErrnoException) => {
      say(
        err.code === 'ENOENT'
          ? `${launch.command} is not on the PATH here, so its sign-in could not start: install it, or put the folder it is in on the PATH — a command over SSH gets the system's PATH, not your login shell's`
          : `${launch.command} could not start: ${err.message}`,
      )
      resolve(Exit.error)
    })
  })
}

interface Signing {
  config: string
  orchestrator?: boolean
}

/**
 * Which sign-in a `sign-in` or `sign-out` is about: the harness and account
 * named, or the orchestrator's (`--orchestrator`), read out of this machine's
 * own config. That is how another machine's window signs *this* machine's
 * orchestrator in over its link (`/login` on its tab): it cannot know which
 * account this one's orchestrator runs as, and this config can.
 */
export function whoSigns(
  config: Config,
  verb: 'sign-in' | 'sign-out',
  harness: string | undefined,
  account: string | undefined,
  orchestrator: boolean | undefined,
): { harness: string; name: string | null } {
  if (orchestrator) {
    if (harness !== undefined)
      throw new Error(
        `--orchestrator names its own account: \`tade accounts ${verb} --orchestrator\``,
      )
    return { harness: config.orchestrator.harness, name: orchestratorAccount(config) }
  }
  const { harness: of, rest } = harnessOff([harness, account])
  return { harness: of, name: rest[0] ?? null }
}

export function registerAccounts(program: Command, io: Io, setExit: (code: number) => void): void {
  const accounts = program
    .command('accounts')
    .description('Who agents run as: your own sign-in, and accounts added beside it in Settings')
    .option('--json', 'machine-readable output')
    .option('-c, --config <path>', 'config file path', defaultConfigPath())
    .action(async (opts: { json?: boolean; config: string }) => {
      const cfg = await loadConfig(opts.config)
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      const home = tadeHome()
      const views = await listAccounts(cfg.config, {
        adapterFor: (harness, name) => adapterFor(cfg.config, home, harness, name),
      })
      if (opts.json) {
        io.out(JSON.stringify(views, null, 2))
        return
      }
      for (const view of views) {
        // By the account alone, never the harness: there is one, and it is Tade's business.
        const name = view.name ?? view.ownName ?? 'own sign-in'
        const who = view.status.signedIn
          ? `signed in${view.status.who ? ` as ${view.status.who}` : ''}${view.status.plan ? ` (${view.status.plan})` : ''}`
          : (view.status.problem ?? 'not signed in')
        const shortest = view.limits?.windows[0]
        const used = shortest ? ` · ${windowUsed(shortest)}` : ''
        io.out(`${view.forNewAgents ? '▸' : ' '} ${name.padEnd(24)} ${who}${used}`)
        // The projects that run as it whatever the machine says.
        if (view.projects.length > 0) {
          io.out(`  ${''.padEnd(24)} new agents in ${view.projects.join(', ')}`)
        }
        // This machine's line for a harness that is not here, as setup says it.
        if (view.install) {
          const how = 'command' in view.install ? view.install.command : view.install.cannot
          io.out(`  ${''.padEnd(24)} ${how}`)
        }
      }
    })

  const signing = (verb: 'sign-in' | 'sign-out') =>
    accounts
      .command(`${verb} [account] [more]`)
      .option('-c, --config <path>', 'config file path', defaultConfigPath())
      .option(
        '--orchestrator',
        "the orchestrator's: the account it runs as (orchestrator.account), read here",
      )
      .action(async (named: string | undefined, more: string | undefined, opts: Signing) => {
        const cfg = await loadConfig(opts.config)
        if (!cfg.ok) {
          io.err(configRefused(cfg))
          setExit(configExit(cfg))
          return
        }
        try {
          const { harness, name } = whoSigns(cfg.config, verb, named, more, opts.orchestrator)
          const adapter = adapterFor(cfg.config, tadeHome(), harness, name)
          if (verb === 'sign-out') {
            await adapter.signOut()
            io.out(`signed ${name ?? 'your own sign-in'} out`)
            return
          }
          const signing = adapter.signIn()
          if (!signing) {
            io.err(
              `${name ?? 'your own sign-in'} is paid for with an API key: set it in Settings, Accounts`,
            )
            setExit(Exit.invalidInput)
            return
          }
          io.out(signing.how)
          setExit(await runHere(signing.launch, io.err))
        } catch (err) {
          io.err((err as Error).message)
          setExit(Exit.invalidInput)
        }
      })

  accounts
    .command('add <name> [more]')
    .description(
      'Add an account beside your own sign-in, in a folder of its own, then sign it in: `tade accounts add work`',
    )
    .option('--api-key', 'paid for with an API key rather than a subscription: set it in Settings')
    .option('--bare', 'start it without your own settings, skills and plugins')
    .action(
      async (
        first: string,
        more: string | undefined,
        opts: { apiKey?: boolean; bare?: boolean },
      ) => {
        const { harness, rest } = harnessOff([first, more])
        const name = rest[0] ?? first
        let named = name.trim().toLowerCase()
        const added = await acting(
          io,
          setExit,
          {
            do: 'add',
            harness,
            name,
            kind: opts.apiKey ? 'api-key' : 'subscription',
            share: !opts.bare,
          },
          (came) => {
            named = came ?? named
          },
        )
        if (!added) return
        if (opts.apiKey) {
          io.out(`added ${named}: set its key in Settings › Accounts`)
          return
        }
        // Its own sign-in next, as Settings goes straight into it — here, where
        // somebody is at the keyboard, and said as a command where nobody is.
        // Here even where a window did the adding: a sign-in needs no window.
        if (!process.stdin.isTTY) {
          io.out(`added ${named}: sign it in with \`tade accounts sign-in ${named}\``)
          return
        }
        const cfg = await loadConfig(defaultConfigPath())
        if (!cfg.ok) return
        const signing = adapterFor(cfg.config, tadeHome(), harness, named).signIn()
        if (!signing) return
        io.out(signing.how)
        setExit(await runHere(signing.launch, io.err))
      },
    )

  accounts
    .command('remove <name>')
    .description(
      'Take an account away: signed out, its folder removed, and every project that named it back on the machine’s',
    )
    .action(async (name: string) => {
      await acting(io, setExit, { do: 'remove', name }, () =>
        io.out(`${name} is gone, and signed out`),
      )
    })

  accounts
    .command('use [account] [more]')
    .description(
      "Which account new agents run as — no account, or `default`, for your own sign-in; with --project, that project's, remembered over the machine's. An agent already working stays where it is",
    )
    .option('-p, --project <name>', "this project's new agents only")
    .option('--unset', "with --project: give the question back to the machine's answer")
    .action(
      async (
        first: string | undefined,
        more: string | undefined,
        opts: { project?: string; unset?: boolean },
      ) => {
        const { harness, rest } = harnessOff([first, more])
        const account = rest[0]
        if (opts.unset && opts.project === undefined) {
          io.err('--unset is for a project: the machine has no answer above it')
          setExit(Exit.error)
          return
        }
        const name = opts.unset ? undefined : !account || account === 'default' ? null : account
        await acting(
          io,
          setExit,
          {
            do: 'use',
            harness,
            ...(name === undefined ? {} : { account: name }),
            ...(opts.project === undefined ? {} : { project: opts.project }),
          },
          (_, config) => {
            const who =
              name === undefined
                ? opts.project !== undefined && groupOf(config, opts.project) !== null
                  ? 'as its group does, or the machine'
                  : 'as the machine does'
                : (name ?? ownSignInName(config, harness) ?? 'its own sign-in')
            io.out(
              `new agents${opts.project ? ` in ${opts.project}` : ''} run as ${who}; an agent already working stays on its own`,
            )
          },
        )
      },
    )

  accounts
    .command('name [name] [more]')
    .description(
      'Call your own sign-in something, so it is shown and chosen by that name: `tade accounts name work`. It still signs in where it always did; no name takes it away',
    )
    .action(async (first: string | undefined, more: string | undefined) => {
      const { harness, rest } = harnessOff([first, more])
      const name = rest[0]
      await acting(io, setExit, { do: 'name', harness, name: name ?? null }, (named) =>
        io.out(
          named === null
            ? 'your own sign-in has no name'
            : `your own sign-in is called ${named}; \`default\` still means it too`,
        ),
      )
    })

  signing('sign-in').description(
    'Sign an account in, in this terminal — your own sign-in where none is named: `tade accounts sign-in work`',
  )
  signing('sign-out').description(
    'Sign an account out — your own sign-in where none is named: `tade accounts sign-out work`',
  )
}
