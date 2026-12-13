import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'

// `tade server people …` and `tade server mode …` (design §7.1, §10.4): who
// uses a Tade Server and in which mode, asked of the running server over its
// own socket — so only its Unix user, who is its owner at the shell, can. The
// rules are the server's (`@tade/server`'s `people.ts`); this only asks and
// says what came back.

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

const homeOption = [
  '--home <dir>',
  'the server’s home (default: TADE_SERVER_HOME, or /var/lib/tade-server)',
] as const

type PeopleAsk = import('@tade/server/socket').PeopleAsk

async function askPeople(home: string | undefined, ask: PeopleAsk) {
  const { serverHome } = await import('@tade/server')
  const { ask: askSocket } = await import('@tade/server/socket')
  const { socketPath } = await import('@tade/server/home')
  return askSocket(socketPath(home ?? serverHome()), { op: 'people', ask })
}

interface Listed {
  mode: string
  users: {
    id: string
    role: string
    name?: string
    email?: string
    linked: string[]
    disabled?: { by: string; at: string }
    active: boolean
  }[]
  invites: { id: string; role: string; by: string; until: string; name?: string }[]
}

/** The people, one line each, as `tade server people list` says them. */
export function peopleLines(listed: Listed): string[] {
  const lines = [`This server is ${listed.mode === 'team' ? 'a team’s' : 'personal'}.`]
  for (const one of listed.users) {
    const off = one.disabled
      ? one.disabled.by === 'mode'
        ? ' — off while the server is personal'
        : ` — taken off by ${one.disabled.by}`
      : !one.active
        ? ' — not using it while the server is personal'
        : ''
    const who = [one.name, one.email ? `<${one.email}>` : null].filter(Boolean).join(' ')
    const linked = one.linked.length > 0 ? `; ${one.linked.join(', ')}` : ''
    lines.push(`${one.id}  ${one.role}${who ? `  ${who}` : ''}${linked}${off}`)
  }
  for (const one of listed.invites)
    lines.push(
      `${one.id}  invited as ${one.role}${one.name ? ` (${one.name})` : ''} by ${one.by}, until ${one.until}`,
    )
  return lines
}

export function registerServerPeople(
  server: Command,
  people: Command,
  io: Io,
  setExit: (code: number) => void,
): void {
  const run = async (
    home: string | undefined,
    ask: PeopleAsk,
    say: (answer: Record<string, unknown>) => string[],
  ) => {
    try {
      for (const line of say(await askPeople(home, ask))) io.out(line)
    } catch (err) {
      io.err(why(err))
      setExit(Exit.error)
    }
  }

  people
    .command('list')
    .description(
      'Who uses the server, their roles, the accounts linked to them, and the invitations waiting',
    )
    .option(...homeOption)
    .option('--json', 'as JSON')
    .action(async (opts: { home?: string; json?: boolean }) =>
      run(opts.home, { do: 'list' }, (answer) =>
        opts.json
          ? [JSON.stringify({ mode: answer.mode, users: answer.users, invites: answer.invites })]
          : peopleLines(answer as unknown as Listed),
      ),
    )

  people
    .command('invite <role>')
    .description(
      'Invite somebody to a team’s server as admin, member or viewer: prints a link, good once for a week, that makes them a passkey and a user',
    )
    .option(...homeOption)
    .option('--name <name>', 'who it is for, as a reminder in the list')
    .option(
      '--email <address>',
      'their address, which a platform’s verified one is matched against',
    )
    .action(async (role: string, opts: { home?: string; name?: string; email?: string }) => {
      if (role !== 'admin' && role !== 'member' && role !== 'viewer') {
        io.err('a role is admin, member or viewer')
        setExit(Exit.invalidInput)
        return
      }
      await run(
        opts.home,
        {
          do: 'invite',
          role,
          ...(opts.name ? { name: opts.name } : {}),
          ...(opts.email ? { email: opts.email } : {}),
        },
        (answer) => [
          answer.url
            ? `Send them this link, which is good once until ${answer.until}: ${answer.url}`
            : `This server takes no devices, so there is no desk to join at; the invitation ${answer.id} holds until ${answer.until}.`,
          `It is shown once: \`tade server people withdraw ${answer.id}\` takes it back.`,
        ],
      )
    })

  people
    .command('withdraw <invite>')
    .description('Take an invitation back before anybody takes it up')
    .option(...homeOption)
    .action(async (invite: string, opts: { home?: string }) =>
      run(opts.home, { do: 'withdraw', invite }, () => [`${invite} is withdrawn.`]),
    )

  people
    .command('role <user> <role>')
    .description(
      'Change what somebody may do: admin, member or viewer. The owner is nobody’s to change',
    )
    .option(...homeOption)
    .action(async (user: string, role: string, opts: { home?: string }) => {
      if (role !== 'admin' && role !== 'member' && role !== 'viewer') {
        io.err('a role is admin, member or viewer')
        setExit(Exit.invalidInput)
        return
      }
      await run(opts.home, { do: 'role', user, role }, (answer) => [
        answer.from === role
          ? `${user} was a ${role} already.`
          : `${user} is a ${role} now, not a ${String(answer.from)}.`,
      ])
    })

  people
    .command('disable <user>')
    .description('Take somebody off the server: nothing they say runs, and their records are kept')
    .option(...homeOption)
    .action(async (user: string, opts: { home?: string }) =>
      run(opts.home, { do: 'disable', user }, () => [
        `${user} is off the server: nothing they say runs, and what they did is kept.`,
      ]),
    )

  people
    .command('enable <user>')
    .description('Put somebody back on the server')
    .option(...homeOption)
    .action(async (user: string, opts: { home?: string }) =>
      run(opts.home, { do: 'enable', user }, () => [`${user} is back on the server.`]),
    )

  people
    .command('unlink <user> <integration> <id>')
    .description('Take an account on a platform off a user: what it says is nobody’s from then on')
    .option(...homeOption)
    .action(async (user: string, integration: string, id: string, opts: { home?: string }) =>
      run(opts.home, { do: 'unlink', user, identity: `${integration}:${id}` }, () => [
        `${integration} ${id} is nobody’s on this server now.`,
      ]),
    )

  server
    .command('mode <mode>')
    .description(
      'Switch the server between personal (one owner, subscriptions allowed) and team (users with roles, an orchestrator each, keys, and each member’s own seat for their own work). Team refuses while a node runs boxes with no walls; personal takes everybody but the owner off, their records kept',
    )
    .option(...homeOption)
    .action(async (mode: string, opts: { home?: string }) => {
      if (mode !== 'personal' && mode !== 'team') {
        io.err('a mode is personal or team')
        setExit(Exit.invalidInput)
        return
      }
      await run(opts.home, { do: 'mode', mode }, (answer) => {
        if (answer.from === answer.to) return [`This server was ${mode} already.`]
        const off = (answer.off as string[]) ?? []
        const back = (answer.back as string[]) ?? []
        return mode === 'team'
          ? [
              'This server is a team’s now: each user has their own orchestrator, and nobody runs on the owner’s subscription but the owner.',
              ...(back.length > 0 ? [`Back on it: ${back.join(', ')}.`] : []),
              'Invite people with `tade server people invite member`.',
            ]
          : [
              'This server is personal now: its owner is its one user.',
              ...(off.length > 0
                ? [`Off it, their records kept until it is a team’s again: ${off.join(', ')}.`]
                : []),
            ]
      })
    })
}
