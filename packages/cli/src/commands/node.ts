import { lastingNode } from '@tade/core/lasting-node'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'
import { notifier, takeNotifySocket } from '../notify.ts'
import { endSoon, hangingUp, onSignals } from '../quitting.ts'
import { version } from '../version.ts'

// `tade node` — a machine that runs agents for a Tade Server (design §6.1):
// its boxes, each box's one way out through its egress proxy, and its link to
// the master over tade/1, dialled out as a device of kind `node`.
//
// `link` makes that device: a code approved at the desk with your passkey, and
// the device key kept in the node's home. `run` holds the node until a signal,
// as `tade server run` holds the server: it says on standard error what it
// runs, writes nothing to standard output, tells systemd it is ready once the
// master has welcomed it, and leaves its boxes running when it stops. `unit`
// prints the systemd user unit it runs under, and writes nothing.

interface RunOptions {
  home?: string
  provider: string
  label?: string[]
  maxBoxes?: string
}

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * What the server calls this node: what it answered, or what it was asked
 * where it answered nothing — a server older than giving each node a name of
 * its own.
 */
function calledBy(answered: unknown, asked: string): string {
  return typeof answered === 'string' && answered.length > 0 ? answered : asked
}

/** Said where the server gave this node another name than it asked for. */
function renamed(asked: string, called: string): string {
  return `A node called ${asked} is linked to that server already, so this one is called ${called} there.`
}

export function registerNode(program: Command, io: Io, setExit: (code: number) => void): void {
  const node = program
    .command('node')
    .description(
      'A machine that runs a Tade Server’s agents in sandboxes (TADE_NODE_HOME, or /var/lib/tade-node): `link` it to the server, `run` it, and `unit` prints the service it runs under',
    )
  const homeOption = [
    '--home <dir>',
    'the node’s home (default: TADE_NODE_HOME, or /var/lib/tade-node)',
  ] as const

  /** The node run until a signal (`run`, and `--join` once it has joined). */
  async function runAction(opts: RunOptions): Promise<void> {
    const told = takeNotifySocket()
    const { nodeHome, runNode } = await import('@tade/node')
    const home = opts.home ?? nodeHome()
    // Its own trouble goes where its own home's config says — the node's
    // `<home>/config.yaml`, with $TADE_TELEMETRY_DSN under it — never the
    // server's nor this machine's user's: a node is a home of its own, and
    // its config is the one somebody wrote for it. Nowhere unless one is set.
    const { reporterIn, reportLines } = await import('../telemetry.ts')
    const { watchProcess } = await import('@tade/telemetry')
    const { join } = await import('node:path')
    const configPath = join(home, 'config.yaml')
    const report = await reporterIn(configPath, { said: (message) => io.err(message) })
    // Nothing to hand back first: its boxes run on in scopes of their own.
    const stopWatching = report.on ? watchProcess(report, { where: 'tade node' }) : () => {}
    let running: Awaited<ReturnType<typeof runNode>>
    let welcomed = (): void => {}
    const open = new Promise<void>((resolve) => {
      welcomed = resolve
    })
    try {
      running = await runNode({
        home,
        provider: opts.provider,
        version: version(),
        ...(opts.label?.length ? { labels: opts.label } : {}),
        ...(opts.maxBoxes ? { maxBoxes: Number(opts.maxBoxes) } : {}),
        onState: (state, said) => {
          if (state === 'open') welcomed()
          io.err(`link: ${state}${said ? ` (${said})` : ''}`)
        },
        trouble: (message) => {
          io.err(message)
          report.trouble({ error: message, where: 'tade node', level: 'warning' })
        },
        report,
      })
    } catch (err) {
      io.err(why(err))
      setExit(Exit.error)
      stopWatching()
      await report.close()
      return
    }
    // What its journal says of its own trouble — a box it could not take
    // back, a call its proxy could not read the usage of — and what was spent.
    const stopReporting = reportLines(report, { subscribe: (fn) => running.agent.lines(fn) })
    const notify = notifier(told, (message) => io.err(message))
    let stop: () => void = () => {}
    const stopped = new Promise<void>((resolve) => {
      stop = resolve
    })
    const unlisten = onSignals(
      process,
      stop,
      () => process.exit(130),
      () => false,
      hangingUp(process, stop),
    )
    try {
      io.err(
        `tade node ${running.master.name} on ${home}: boxes from ${opts.provider} (${running.agent.provider.capabilities.boundary}), linking to ${running.master.url} as device ${running.master.device}.`,
      )
      io.err(
        report.on
          ? `Its own trouble is reported where ${configPath} says, and its boxes and calls out are timed.`
          : `Its own trouble is reported nowhere: neither ${configPath} nor TADE_TELEMETRY_DSN says where.`,
      )
      void open.then(() => notify.ready(`linked to ${running.master.url}`))
      await stopped
    } finally {
      unlisten()
      stopReporting()
      await notify.stopping()
      await running.stop().catch((err: unknown) => {
        io.err(`the node did not close cleanly: ${why(err)}`)
        setExit(Exit.error)
      })
      stopWatching()
      await report.close()
      io.err(`tade node on ${home} stopped; its boxes are left as they are.`)
      endSoon()
    }
  }

  node
    .command('link [url]')
    .description(
      'Link this node to its server: prints a code to approve at the desk with your passkey, then keeps the node’s device key in its home. With --local, a server on this machine run as this same user enrols it through its own socket, with no code',
    )
    .option(...homeOption)
    .option(
      '--name <name>',
      'what the node is called, to its server (default: node — never its host name); one its server has a node called already gets -2, -3, …',
    )
    .option(
      '--local <server-home>',
      'the home of a server on this machine, run as this same user: linked through its socket, no code to approve',
    )
    .option('--json', 'the outcome as JSON')
    .action(
      async (
        url: string | undefined,
        opts: { home?: string; name?: string; local?: string; json?: boolean },
      ) => {
        const { askToLink, waitToBeLinked } = await import('@tade/protocol/linking')
        const { keepLinked, readLinked } = await import('@tade/protocol/linked')
        const { rename } = await import('@tade/core/rename')
        const { makeDeviceKey } = await import('@tade/protocol/keys')
        const { masterDir, nodeHome, KEYS_FILE } = await import('@tade/node')
        const home = opts.home ?? nodeHome()
        if (opts.local !== undefined) {
          if (url !== undefined) {
            io.err('--local finds the server by its home: give it no address as well')
            setExit(Exit.invalidInput)
            return
          }
          const name = (opts.name ?? 'node').toLowerCase()
          if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) {
            io.err(
              `a node may be called lower case letters, digits and dashes, not "${name}" (--name)`,
            )
            setExit(Exit.invalidInput)
            return
          }
          try {
            const dir = masterDir(home)
            if (await readLinked(dir)) {
              io.err(`This node is linked to a server already (${dir}/device.json).`)
              setExit(Exit.invalidInput)
              return
            }
            const { ask } = await import('@tade/server/socket')
            const { socketPath } = await import('@tade/server/home')
            const key = makeDeviceKey()
            const given = await ask(socketPath(opts.local), {
              op: 'enrol',
              ask: { key: key.publicKey, label: name, kind: 'node' },
            })
            // The server on this machine, on loopback: the port it listens on, never a public name.
            // Its proofs name the origin the server checks them against, which is not the address
            // it is dialled at where the server has a public one.
            const local = `http://127.0.0.1:${String(given.port)}`
            const origin = typeof given.origin === 'string' ? given.origin : null
            const called = calledBy(given.label, name)
            await keepLinked(
              dir,
              {
                name: called,
                url: local,
                ...(origin !== null && origin !== new URL(local).origin ? { origin } : {}),
                device: String(given.device),
                user: String(given.user),
                key,
                linked: new Date().toISOString(),
              },
              { rename },
            )
            if (opts.json)
              io.out(JSON.stringify({ name: called, url: local, device: given.device }))
            else
              io.out(
                `Node ${called} linked to the server in ${opts.local} at ${local}: device ${String(given.device)}.`,
              )
            if (called !== name) io.err(renamed(name, called))
          } catch (err) {
            io.err(why(err))
            setExit(Exit.error)
          }
          return
        }
        if (url === undefined) {
          io.err(
            "link wants the server's address, https://next.tade.example, or --local <server-home>",
          )
          setExit(Exit.invalidInput)
          return
        }
        const base = URL.canParse(url) ? new URL(url) : null
        if (base === null || (base.protocol !== 'https:' && base.protocol !== 'http:')) {
          io.err(`${url} is not a server's address: https://next.tade.example`)
          setExit(Exit.invalidInput)
          return
        }
        if (
          base.protocol === 'http:' &&
          !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
        ) {
          io.err('A node links over https, except to a server on this machine itself.')
          setExit(Exit.invalidInput)
          return
        }
        const name = (opts.name ?? 'node').toLowerCase()
        if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) {
          io.err(
            `a node may be called lower case letters, digits and dashes, not "${name}" (--name)`,
          )
          setExit(Exit.invalidInput)
          return
        }
        try {
          const dir = masterDir(home)
          if (await readLinked(dir)) {
            io.err(`This node is linked to a server already (${dir}/device.json).`)
            setExit(Exit.invalidInput)
            return
          }
          const key = makeDeviceKey()
          const given = await askToLink({
            url: base.origin,
            key: key.publicKey,
            label: name,
            kind: 'node',
          })
          io.err(`Approve node ${name} at ${given.approve} with your passkey.`)
          io.err(`  code ${given.user_code}   key ${given.fingerprint}`)
          io.err(`Waiting for up to ${Math.round(given.expires_in / 60)} minutes…`)
          const linked = await waitToBeLinked(base.origin, given, {
            slowed: (every) =>
              io.err(`The server asked for fewer polls; asking every ${every / 1000} s now.`),
          })
          if (linked === null) {
            io.err(
              'The code lapsed or was refused; nothing was kept. Run it again to get a new one.',
            )
            setExit(Exit.error)
            return
          }
          const called = linked.label ?? name
          await keepLinked(
            dir,
            {
              name: called,
              url: base.origin,
              device: linked.device,
              user: linked.user,
              key,
              linked: new Date().toISOString(),
            },
            { rename },
          )
          if (opts.json)
            io.out(JSON.stringify({ name: called, url: base.origin, device: linked.device }))
          else io.out(`Node ${called} linked to ${base.origin}: device ${linked.device}.`)
          if (called !== name) io.err(renamed(name, called))
          io.err(
            `Its keys go in ${home}/${KEYS_FILE}, one TADE_NODE_KEY_<NAME>=… line each (0600): the model routes it attaches outside its boxes, and an owner's claude setup-token token as TADE_NODE_KEY_SUBSCRIPTION.`,
          )
        } catch (err) {
          io.err(why(err))
          setExit(Exit.error)
        }
      },
    )

  node
    .command('join <url>')
    .description(
      'Join this node to its server with a one-time token the server minted (`tade server node-token`), with no code to approve, then run it: what the install script does for `--join <url> --token tj_…` (design §11). The node dials out; nothing listens here',
    )
    .requiredOption('--token <token>', 'the one-time join token: tj_…')
    .option(...homeOption)
    .option(
      '--name <name>',
      'what the node is called, to its server (default: node — never its host name); one its server has a node called already gets -2, -3, …',
    )
    .option('--provider <name>', 'the sandbox provider its boxes come from', 'gvisor')
    .option('--label <label...>', 'what this node is labelled, for work that wants a label')
    .option('--max-boxes <n>', 'the most boxes it holds at once (default 4)')
    .option('--no-run', 'join, and keep its key, without running it')
    .action(
      async (url: string, opts: RunOptions & { token: string; name?: string; run: boolean }) => {
        const { joinWithToken } = await import('@tade/protocol/linking')
        const { keepLinked, readLinked } = await import('@tade/protocol/linked')
        const { rename } = await import('@tade/core/rename')
        const { makeDeviceKey } = await import('@tade/protocol/keys')
        const { masterDir, nodeHome } = await import('@tade/node')
        const home = opts.home ?? nodeHome()
        const base = URL.canParse(url) ? new URL(url) : null
        if (base === null || (base.protocol !== 'https:' && base.protocol !== 'http:')) {
          io.err(`${url} is not a server's address: https://next.tade.example`)
          setExit(Exit.invalidInput)
          return
        }
        if (
          base.protocol === 'http:' &&
          !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
        ) {
          io.err('A node joins over https, except a server on this machine itself.')
          setExit(Exit.invalidInput)
          return
        }
        const name = (opts.name ?? 'node').toLowerCase()
        if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) {
          io.err(
            `a node may be called lower case letters, digits and dashes, not "${name}" (--name)`,
          )
          setExit(Exit.invalidInput)
          return
        }
        const dir = masterDir(home)
        try {
          // Joined already (an install run twice): run what is there, and spend no token.
          if (!(await readLinked(dir))) {
            const key = makeDeviceKey()
            const joined = await joinWithToken({
              url: base.origin,
              token: opts.token,
              key: key.publicKey,
              label: name,
            })
            const called = joined.label ?? name
            await keepLinked(
              dir,
              {
                name: called,
                url: base.origin,
                device: joined.device,
                user: joined.user,
                key,
                linked: new Date().toISOString(),
              },
              { rename },
            )
            io.err(`Node ${called} joined ${base.origin}: device ${joined.device}.`)
            if (called !== name) io.err(renamed(name, called))
          } else io.err(`This node is joined to a server already (${dir}/device.json); running it.`)
        } catch (err) {
          io.err(why(err))
          setExit(Exit.error)
          return
        }
        if (opts.run) await runAction({ ...opts, home })
      },
    )

  node
    .command('run')
    .description(
      'Run the node: boxes from its sandbox provider, their egress proxy, and its link to the server. Writes what it says to standard error, and stops on a signal, leaving its boxes running',
    )
    .option(...homeOption)
    .option('--provider <name>', 'the sandbox provider its boxes come from', 'gvisor')
    .option('--label <label...>', 'what this node is labelled, for work that wants a label')
    .option('--max-boxes <n>', 'the most boxes it holds at once (default 4)')
    .action((opts: RunOptions) => runAction(opts))

  node
    .command('unit')
    .description(
      'Print the systemd user unit a node runs under (its boxes run in scopes of their own, so a restart leaves them working). Writes nothing: put it in ~/.config/systemd/user/tade-node.service',
    )
    .option(...homeOption)
    .option('--exec <line>', 'the command line that runs the node (default: this tade, `node run`)')
    .action(async (opts: { home?: string; exec?: string }) => {
      const { nodeHome, nodeUnit } = await import('@tade/node')
      const home = opts.home ?? nodeHome()
      const execStart =
        opts.exec ?? `${lastingNode()} ${process.argv[1] ?? 'tade'} node run --home ${home}`
      try {
        io.out(nodeUnit({ execStart, home }).trimEnd())
      } catch (err) {
        io.err(why(err))
        setExit(Exit.invalidInput)
      }
    })
}
