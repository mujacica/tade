import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import {
  type AccountKind,
  accountModelsDir,
  type Config,
  configRefused,
  defaultConfigPath,
  FIRST_CHOSEN,
  firstChoices,
  goneSaid,
  HARNESS_IDS,
  headersIn,
  loadConfig,
  modelListSaid,
  orchestratorAccount,
  ownSignInName,
  ownSignInOn,
  PROVIDERS,
  runtimeDir,
  signInChosen,
  signInSaid,
  signsInAs,
  tadeHome,
  windowUsed,
} from '@tade/core'
import { groupOf } from '@tade/core/groups'
import type { LaunchSpec } from '@tade/harnesses-core'
import type { AccountRequest } from '@tade/workbench/account-requests'
// Subpath imports: the CLI must not load the driver stack to read who is signed in.
import { harnessAccount, listAccounts, signIns } from '@tade/workbench/accounts'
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
export async function acting(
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

/**
 * The home a config is of: its folder. An account's folder, key and models are
 * kept in its home by its name, so one named in another config is never taken
 * for this home's of that name.
 */
const homeOf = (config: string) => dirname(resolve(config))

/** The subcommands that read the config `-c` names. The rest change this home's own, and refuse another. */
const READS_CONFIG: ReadonlySet<string> = new Set(['accounts', 'models', 'sign-in', 'sign-out'])

/** The adapter for one harness's sign-in, made as `tade accounts` makes it: never the workbench. */
export function adapterFor(config: Config, home: string, harness: string, chosen: string | null) {
  const make = HARNESS_ADAPTERS[harness]
  if (!make)
    throw new Error(
      `no harness called ${harness}: there are ${Object.keys(HARNESS_ADAPTERS).join(', ')}`,
    )
  // The own sign-in by `default` or the name it was given.
  const name = signInChosen(config, harness, chosen)
  if (name === null && !ownSignInOn(config))
    throw new Error(
      'your own sign-in is turned off here: name an account, or turn it back on with `tade accounts own on`',
    )
  if (name && config.accounts[name]?.harness !== harness) {
    throw new Error(`no account called ${name}`)
  }
  return make({
    runDir: join(home, 'runs'),
    socketDir: runtimeDir(home),
    modelsDir: accountModelsDir(home),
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
      const home = homeOf(opts.config)
      const views = await listAccounts(cfg.config, {
        adapterFor: (harness, name) => adapterFor(cfg.config, home, harness, name),
      })
      if (opts.json) {
        io.out(JSON.stringify(views, null, 2))
        return
      }
      if (views.length === 0) io.out('no accounts: add one with `tade accounts add <name>`')
      for (const view of views) {
        // By the account alone, never the harness: there is one, and it is Tade's business.
        const name = view.name ?? view.ownName ?? 'own sign-in'
        const who = view.endpoint
          ? `custom endpoint at ${view.endpoint}`
          : view.status.signedIn
            ? `signed in${view.status.who ? ` as ${view.status.who}` : ''}${view.status.plan ? ` (${view.status.plan})` : ''}`
            : (view.status.problem ?? 'not signed in')
        const shortest = view.limits?.windows[0]
        const used = shortest ? ` · ${windowUsed(shortest)}` : ''
        io.out(`${view.forNewAgents ? '▸' : ' '} ${name.padEnd(24)} ${who}${used}`)
        if (view.folder) io.out(`  ${''.padEnd(24)} in ${view.folder}`)
        // The projects that run as it whatever the machine says.
        if (view.projects.length > 0) {
          io.out(`  ${''.padEnd(24)} new agents in ${view.projects.join(', ')}`)
        }
        // This machine's line for a harness that is not here, as setup says it.
        if (view.install) {
          const how = 'command' in view.install ? view.install.command : view.install.cannot
          io.out(`  ${''.padEnd(24)} ${how}`)
        }
        if (view.models) io.out(`  ${''.padEnd(24)} ${modelListSaid(view.models, Date.now())}`)
      }
    })

  // `accounts` takes `-c` wherever it is written, so one of these handed another
  // config went on to change this home's account of that name.
  accounts.hook('preAction', (_, command) => {
    if (READS_CONFIG.has(command.name())) return
    if (resolve(accounts.opts<{ config: string }>().config) === resolve(defaultConfigPath())) return
    command.error(
      `\`tade accounts ${command.name()}\` changes the accounts of the home Tade runs in, not of a config named with -c: set TADE_HOME to that config's folder instead`,
      { exitCode: Exit.invalidInput },
    )
  })

  const signing = (verb: 'sign-in' | 'sign-out') =>
    accounts
      .command(`${verb} [account] [more]`)
      .option('-c, --config <path>', 'config file path', defaultConfigPath())
      .option(
        '--orchestrator',
        "the orchestrator's: the account it runs as (orchestrator.account), read here",
      )
      .action(async (named: string | undefined, more: string | undefined, _: Signing, command) => {
        // `accounts` has a `-c` of its own, and takes it wherever it is written.
        const opts = (command as Command).optsWithGlobals<Signing>()
        const cfg = await loadConfig(opts.config)
        if (!cfg.ok) {
          io.err(configRefused(cfg))
          setExit(configExit(cfg))
          return
        }
        try {
          const { harness, name } = whoSigns(cfg.config, verb, named, more, opts.orchestrator)
          const adapter = adapterFor(cfg.config, homeOf(opts.config), harness, name)
          if (verb === 'sign-out') {
            await adapter.signOut()
            io.out(`signed ${name ?? 'your own sign-in'} out`)
            return
          }
          const signing = adapter.signIn()
          if (!signing) {
            io.err(
              cfg.config.accounts[name ?? '']?.kind === 'endpoint'
                ? `${name} is a custom endpoint, which nobody signs in to: its key and headers are set with \`tade accounts endpoint ${name}\``
                : `${name ?? 'your own sign-in'} is paid for with an API key: set it in Settings, Accounts`,
            )
            setExit(Exit.invalidInput)
            return
          }
          io.out(signing.how)
          const code = await runHere(signing.launch, io.err)
          // Whoever is signed in now has models of their own.
          if (code === Exit.ok) await adapter.refreshModels?.()
          setExit(code)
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
    .option(
      '--provider <name>',
      `whose it is: ${PROVIDERS.map((one) => one.id).join(', ')} (anthropic when left out). Every one but anthropic is an API key`,
    )
    .option(
      '--api-key',
      'paid for with the provider’s API key rather than a plan: set it in Settings',
    )
    .option(
      '--endpoint <url>',
      'an OpenAI-compatible server of your own instead: where it is, up to what comes before /chat/completions, like http://localhost:11434/v1',
    )
    .option(
      '--header <line>',
      'with --endpoint: a header sent with every request, as `Name: value`; say it again for another',
      (line: string, had: string[]) => [...had, line],
      [] as string[],
    )
    .option('--key-stdin', 'with --endpoint: its API key, read from standard input')
    .option('--model <model>', 'with --endpoint: what runs where nothing names a model')
    .option(
      '--models <models>',
      'with --endpoint: what it has, separated by commas, for one that does not list its models',
    )
    .option('--bare', 'start it without your own settings, skills and plugins')
    .option(
      '--folder <path>',
      'for a Claude plan: a Claude Code folder you already have, like ~/.claude-work, used as it is and never changed or removed',
    )
    .action(
      async (
        first: string,
        more: string | undefined,
        opts: EndpointOpts & {
          apiKey?: boolean
          bare?: boolean
          folder?: string
          provider?: string
          endpoint?: string
        },
      ) => {
        const { harness, rest } = harnessOff([first, more])
        const name = rest[0] ?? first
        let named = name.trim().toLowerCase()
        if (opts.endpoint !== undefined || endpointSaid(opts)) {
          await addEndpoint(io, setExit, harness, name, opts)
          return
        }
        const chosen = await choosesFirst(
          opts.apiKey || (opts.provider !== undefined && !paysByPlan(opts.provider))
            ? 'api-key'
            : 'subscription',
        )
        const added = await acting(
          io,
          setExit,
          {
            do: 'add',
            harness,
            name,
            // A provider with no plan here is paid for with its key, said or not.
            kind:
              opts.apiKey || (opts.provider !== undefined && !paysByPlan(opts.provider))
                ? 'api-key'
                : 'subscription',
            ...(opts.provider ? { provider: opts.provider } : {}),
            share: !opts.bare,
            ...(opts.folder ? { folder: opts.folder } : {}),
          },
          (came) => {
            named = came ?? named
          },
        )
        if (!added) return
        if (chosen) io.out(`${FIRST_CHOSEN}.`)
        if (opts.apiKey || (opts.provider !== undefined && !paysByPlan(opts.provider))) {
          io.out(`added ${named}: set its key in Settings › Accounts`)
          return
        }
        // Its own sign-in next, as Settings goes straight into it — here, where
        // somebody is at the keyboard, and said as a command where nobody is.
        // Here even where a window did the adding: a sign-in needs no window.
        if (!process.stdin.isTTY && !opts.folder) {
          io.out(`added ${named}: sign it in with \`tade accounts sign-in ${named}\``)
          return
        }
        const cfg = await loadConfig(defaultConfigPath())
        if (!cfg.ok) return
        const adapter = adapterFor(cfg.config, tadeHome(), harness, named)
        // One in a folder of theirs may be signed in already.
        if (opts.folder && (await adapter.account()).signedIn) {
          io.out(`added ${named}, signed in already in ${opts.folder}`)
          return
        }
        if (!process.stdin.isTTY) {
          io.out(`added ${named}: sign it in with \`tade accounts sign-in ${named}\``)
          return
        }
        const signing = adapter.signIn()
        if (!signing) return
        io.out(signing.how)
        const code = await runHere(signing.launch, io.err)
        if (code === Exit.ok) await adapter.refreshModels?.()
        setExit(code)
      },
    )

  accounts
    .command('endpoint <name> [url]')
    .description(
      'Change where a custom endpoint is, or what is sent there: `tade accounts endpoint local http://localhost:8000/v1`. What is left out stays as it is',
    )
    .option(
      '--header <line>',
      'a header sent with every request, as `Name: value`, in place of the ones it had; say it again for another',
      (line: string, had: string[]) => [...had, line],
      [] as string[],
    )
    .option('--no-headers', 'send none')
    .option('--key-stdin', 'its API key, read from standard input; nothing there takes it away')
    .option('--model <model>', 'what runs where nothing names a model; empty for its only one')
    .option('--models <models>', 'what it has, separated by commas; empty to ask the server itself')
    .action(
      async (name: string, url: string | undefined, opts: EndpointOpts & { headers?: boolean }) => {
        try {
          const { headers, key, model, models } = await endpointOpts(opts)
          await acting(
            io,
            setExit,
            {
              do: 'endpoint',
              name,
              ...(url === undefined ? {} : { endpoint: url }),
              ...(opts.headers === false ? { headers: null } : headers ? { headers } : {}),
              ...(key === undefined ? {} : { key: key || null }),
              ...(model === undefined ? {} : { model: model || null }),
              ...(models === undefined ? {} : { models: models.length > 0 ? models : null }),
            },
            (said) => io.out(said ?? ''),
          )
        } catch (err) {
          io.err((err as Error).message)
          setExit(Exit.invalidInput)
        }
      },
    )

  accounts
    .command('orchestrator [account]')
    .description(
      'Which account the orchestrator runs as — `default` for your own sign-in — and which it goes on as while that one’s plan is full',
    )
    .option(
      '--when-full <accounts>',
      'the accounts it goes on as, in order, separated by commas, and back once there is room',
    )
    .option('--no-when-full', 'stay on its own when its plan is full')
    .option(
      '--company <group>',
      'a company’s own orchestrator; its account is `tade companies orchestrator`',
    )
    .action(
      async (
        account: string | undefined,
        opts: { whenFull?: string | boolean; company?: string },
      ) => {
        const next = opts.whenFull === false ? null : listOf(opts.whenFull)
        if (account === undefined && next === undefined) {
          io.err('say the account, or --when-full and the ones for when its plan is full')
          setExit(Exit.invalidInput)
          return
        }
        await acting(
          io,
          setExit,
          {
            do: 'orchestrator',
            ...(account === undefined ? {} : { account }),
            ...(next === undefined ? {} : { whenFull: next && next.length > 0 ? next : null }),
            ...(opts.company === undefined ? {} : { company: opts.company }),
          },
          (said) => io.out(said ?? ''),
        )
      },
    )

  accounts
    .command('models [account]')
    .description(
      'The models each account has, as that account last said them — `default` for your own sign-in',
    )
    .option('--refresh', 'ask the account now, which spends no model turn')
    .action(async (named: string | undefined, _opts: unknown, command: Command) => {
      // `accounts` has `--json` and `-c` of its own, and takes them wherever they are written.
      const opts = command.optsWithGlobals<{ refresh?: boolean; json?: boolean; config: string }>()
      const cfg = await loadConfig(opts.config)
      if (!cfg.ok) {
        io.err(configRefused(cfg))
        setExit(configExit(cfg))
        return
      }
      const { config } = cfg
      try {
        const which =
          named === undefined ? signIns(config) : [{ harness: THE_HARNESS, name: named }]
        const lists = await Promise.all(
          which.map(async ({ harness, name }) => {
            const adapter = adapterFor(config, homeOf(opts.config), harness, name)
            return (opts.refresh ? await adapter.refreshModels?.() : adapter.modelList?.()) ?? null
          }),
        )
        const read = lists.filter((one) => one !== null)
        if (opts.json) {
          io.out(JSON.stringify(read, null, 2))
          return
        }
        for (const list of read) {
          const own = ownSignInName(config, THE_HARNESS)
          const name = list.account ?? own ?? signInSaid(null)
          io.out(`${name}: ${modelListSaid(list, Date.now())}`)
          for (const one of list.models)
            io.out(`  ${one.id.padEnd(34)} ${one.name}${one.default ? ' (its default)' : ''}`)
        }
      } catch (err) {
        io.err((err as Error).message)
        setExit(Exit.invalidInput)
      }
    })

  accounts
    .command('remove <name>')
    .description(
      'Take an account away: signed out, its folder removed, and every project that named it back on the machine’s. A folder of your own is left as it is, signed in',
    )
    .option('--agents-to <account>', 'the account its agents go on as, working and saved')
    .action(async (name: string, opts: { agentsTo?: string }) => {
      const was = await loadConfig(defaultConfigPath())
      const folder = was.ok ? was.config.accounts[name]?.folder : undefined
      await acting(
        io,
        setExit,
        { do: 'remove', name, ...(opts.agentsTo ? { agentsTo: opts.agentsTo } : {}) },
        () => io.out(goneSaid(name, folder)),
      )
    })

  accounts
    .command('rename <name> <to>')
    .description(
      'Give an added account another name, everywhere the config names it: `tade accounts rename claude-work work`. A folder Tade made stays where it is, and what was recorded under the old name is the account’s',
    )
    .action(async (name: string, to: string) => {
      await acting(io, setExit, { do: 'rename', name, to }, (said) => io.out(said ?? ''))
    })

  accounts
    .command('folder <name> [path]')
    .description(
      'Have an account be a Claude Code folder you already have: `tade accounts folder work ~/.claude-work`. The folder it had, and its sign-in, are left as they are',
    )
    .option('--none', 'back to the one Tade makes')
    .action(async (name: string, path: string | undefined, opts: { none?: boolean }) => {
      if ((path === undefined) === !opts.none) {
        io.err('say the folder, or --none for the one Tade makes')
        setExit(Exit.invalidInput)
        return
      }
      await acting(io, setExit, { do: 'folder', name, folder: path ?? null }, (said) =>
        io.out(said ?? ''),
      )
    })

  accounts
    .command('move-own <folder>')
    .description(
      'Move what your own sign-in is called to an account of that name, in a folder you have: every project, size and agent that ran as it names the account. ~/.claude is left as it is',
    )
    .option('--as <name>', 'what to call the account, where your own sign-in has no name')
    .action(async (folder: string, opts: { as?: string }) => {
      await acting(
        io,
        setExit,
        { do: 'move-own', folder, ...(opts.as ? { name: opts.as } : {}) },
        (said) => io.out(said ?? ''),
      )
    })

  accounts
    .command('own <on|off>')
    .description(
      'Whether your own sign-in (~/.claude) is an account at all. Off, nothing runs as it; its folder and sign-in are left as they are',
    )
    .option('--agents-to <account>', 'with off: move the agents still on it to this account first')
    .action(async (to: string, opts: { agentsTo?: string }) => {
      if (to !== 'on' && to !== 'off') {
        io.err('say on or off')
        setExit(Exit.invalidInput)
        return
      }
      await acting(
        io,
        setExit,
        {
          do: 'own',
          on: to === 'on',
          ...(opts.agentsTo && to === 'off' ? { agentsTo: opts.agentsTo } : {}),
        },
        (said) => io.out(said ?? ''),
      )
    })

  accounts
    .command('every-project <account> <on|off>')
    .description(
      'Let an account — `default` for your own sign-in — see every project, whatever they link: for the orchestrator and chats. An agent still needs a link',
    )
    .action(async (account: string, to: string) => {
      if (to !== 'on' && to !== 'off') {
        io.err('say on or off')
        setExit(Exit.invalidInput)
        return
      }
      const { linking } = await import('./links.ts')
      await linking(io, setExit, { do: 'every', account, on: to === 'on' })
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

/** What is said of a custom endpoint beside its address. */
interface EndpointOpts {
  header?: string[]
  keyStdin?: boolean
  model?: string
  models?: string
}

/** Names separated by commas; undefined where nothing was said. */
function listOf(said: string | boolean | undefined): string[] | undefined {
  return typeof said === 'string'
    ? said
        .split(',')
        .map((one) => one.trim())
        .filter((one) => one !== '')
    : undefined
}

const endpointSaid = (opts: EndpointOpts): boolean =>
  (opts.header ?? []).length > 0 ||
  opts.keyStdin === true ||
  opts.model !== undefined ||
  opts.models !== undefined

/** What was said of an endpoint, read: a key never as an argument, which every process here can see. */
async function endpointOpts(opts: EndpointOpts) {
  const lines = opts.header ?? []
  let key: string | undefined
  if (opts.keyStdin) {
    const { text } = await import('node:stream/consumers')
    key = (await text(process.stdin)).trim()
  }
  return {
    headers: lines.length > 0 ? headersIn(lines) : undefined,
    key,
    model: opts.model?.trim(),
    models: listOf(opts.models),
  }
}

/** Add a custom endpoint, and ask it for its models, which says at once whether it answers. */
/** Whether adding an account of this kind writes down who runs on the own sign-in (`firstChoices`). */
async function choosesFirst(kind: AccountKind): Promise<boolean> {
  const cfg = await loadConfig(defaultConfigPath())
  return cfg.ok && firstChoices(cfg.config, kind).length > 0
}

async function addEndpoint(
  io: Io,
  setExit: (code: number) => void,
  harness: string,
  name: string,
  opts: EndpointOpts & {
    endpoint?: string
    apiKey?: boolean
    folder?: string
    provider?: string
  },
): Promise<void> {
  const refuse = (why: string) => {
    io.err(why)
    setExit(Exit.invalidInput)
  }
  if (opts.endpoint === undefined) return refuse('say where the endpoint is, with --endpoint <url>')
  if (opts.apiKey || opts.folder || opts.provider)
    return refuse('a custom endpoint has no provider, folder or --api-key: its key is --key-stdin')
  try {
    const { headers, key, model, models } = await endpointOpts(opts)
    let named = name.trim().toLowerCase()
    const chosen = await choosesFirst('endpoint')
    const added = await acting(
      io,
      setExit,
      {
        do: 'add',
        harness,
        name,
        kind: 'endpoint',
        share: false,
        endpoint: opts.endpoint,
        ...(headers ? { headers } : {}),
        ...(key ? { key } : {}),
        ...(model ? { model } : {}),
        ...(models && models.length > 0 ? { models } : {}),
      },
      (came) => {
        named = came ?? named
      },
    )
    if (!added) return
    if (chosen) io.out(`${FIRST_CHOSEN}.`)
    io.out(
      `added ${named}. Nothing runs on it until you say so: \`tade links add <project> ${named}\`, \`tade accounts use ${named}\` or \`tade accounts orchestrator ${named}\``,
    )
    const cfg = await loadConfig(defaultConfigPath())
    if (!cfg.ok) return
    const list = await adapterFor(cfg.config, tadeHome(), harness, named).refreshModels?.()
    if (list) io.out(`${named}: ${modelListSaid(list, Date.now())}`)
  } catch (err) {
    refuse((err as Error).message)
  }
}

/** Whether a provider can be paid for with a plan here: Claude, today. An unknown one is refused by the add itself. */
function paysByPlan(provider: string): boolean {
  return (
    PROVIDERS.find((one) => one.id === provider.trim().toLowerCase())?.pays.includes(
      'subscription',
    ) ?? true
  )
}
