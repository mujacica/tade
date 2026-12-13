import { resolve } from 'node:path'
import { type Audited, auditLine } from '@tade/server/audit'
import type { Command } from 'commander'
import { Exit, type Io } from '../io.ts'

// `tade server grant`, `grants`, `channel`, `audit`, `export`, `erase` and
// `retention` (design §6.3, §7.1, §13.1, §17 phase 6): a team's governance,
// asked of the running server over its own socket — so only its Unix user,
// who is its owner at the shell, can. The rules are the server's
// (`grants.ts`, `erasure.ts`, `retention.ts`, `audit.ts`); this asks, and
// says what came back.

type GovernAsk = import('@tade/server/socket').GovernAsk

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

const homeOption = [
  '--home <dir>',
  'the server’s home (default: TADE_SERVER_HOME, or /var/lib/tade-server)',
] as const

async function askGovern(home: string | undefined, ask: GovernAsk, ms?: number) {
  const { serverHome } = await import('@tade/server')
  const { ask: askSocket } = await import('@tade/server/socket')
  const { socketPath } = await import('@tade/server/home')
  return askSocket(socketPath(home ?? serverHome()), { op: 'govern', ask }, ms)
}

/** The grants as `tade server grants` says them. */
export function grantLines(answer: {
  mode: string
  grants: {
    projects?: Record<string, Record<string, string>>
    channels?: Record<string, string[]>
  }
}): string[] {
  const lines: string[] = []
  if (answer.mode !== 'team')
    lines.push(
      'This server is personal: its owner reaches every project, and grants wait for a team.',
    )
  const projects = Object.entries(answer.grants.projects ?? {})
  if (projects.length === 0)
    lines.push('Every project is everybody’s by their role: none is restricted.')
  for (const [project, users] of projects) {
    const named = Object.entries(users).map(([user, level]) => `${user} ${level}`)
    lines.push(
      `${project}: the owner, admins${named.length ? `, ${named.join(', ')}` : ' and nobody else'}`,
    )
  }
  for (const [channel, names] of Object.entries(answer.grants.channels ?? {}))
    lines.push(`${channel} starts work in ${names.length ? names.join(', ') : 'no project'}`)
  return lines
}

export function registerServerGovern(
  server: Command,
  io: Io,
  setExit: (code: number) => void,
): void {
  const run = async (
    home: string | undefined,
    ask: GovernAsk,
    say: (answer: Record<string, unknown>) => string[],
    ms?: number,
  ) => {
    try {
      for (const line of say(await askGovern(home, ask, ms))) io.out(line)
    } catch (err) {
      io.err(why(err))
      setExit(Exit.error)
    }
  }

  server
    .command('grant <project> <user> <level>')
    .description(
      'On a team’s server, let somebody read or start work in a project, or none to take it away. The first grant on a project restricts it to the owner, admins and whom it names; never past their role',
    )
    .option(...homeOption)
    .action(async (project: string, user: string, level: string, opts: { home?: string }) => {
      if (level !== 'read' && level !== 'start' && level !== 'none') {
        io.err('a level is read, start or none')
        setExit(Exit.invalidInput)
        return
      }
      await run(opts.home, { do: 'grant', project, user, level }, (answer) => [
        level === 'none'
          ? `${user} has no grant on ${project} now${answer.from ? ` (was ${String(answer.from)})` : ''}.`
          : `${user} may ${level} in ${project} now${answer.from ? ` (was ${String(answer.from)})` : ''}.`,
      ])
    })

  server
    .command('grants')
    .description('Which projects are restricted to whom, and which channels start work where')
    .option(...homeOption)
    .option('--json', 'as JSON')
    .action(async (opts: { home?: string; json?: boolean }) =>
      run(opts.home, { do: 'grants' }, (answer) =>
        opts.json
          ? [JSON.stringify(answer.grants)]
          : grantLines(answer as unknown as Parameters<typeof grantLines>[0]),
      ),
    )

  server
    .command('open <project>')
    .description(
      'Make a restricted project everybody’s by their role again: every grant on it goes',
    )
    .option(...homeOption)
    .action(async (project: string, opts: { home?: string }) =>
      run(opts.home, { do: 'open', project }, (answer) => [
        answer.was
          ? `${project} is everybody’s by their role again.`
          : `${project} was not restricted.`,
      ]),
    )

  server
    .command('channel <channel> [projects...]')
    .description(
      'The projects work begun in a channel (<integration>:<place>, as slack:C0123) may go in; --any for any its speaker may',
    )
    .option(...homeOption)
    .option('--any', 'any project its speaker may start work in')
    .action(async (channel: string, projects: string[], opts: { home?: string; any?: boolean }) => {
      if (!opts.any && projects.length === 0) {
        io.err('name the projects, or say --any')
        setExit(Exit.invalidInput)
        return
      }
      await run(opts.home, { do: 'channel', channel, projects: opts.any ? null : projects }, () => [
        opts.any
          ? `${channel} starts work in any project its speaker may.`
          : `${channel} starts work in ${projects.join(', ')} and nowhere else.`,
      ])
    })

  server
    .command('audit')
    .description(
      'Who changed who may do what, what the server let somebody start or refused, and what it forgot: every privileged act in the journal, with who did it',
    )
    .option(...homeOption)
    .option('--user <id>', 'only what was done by or about this user')
    .option('--after <seq>', 'only lines after this one', (value) => Number.parseInt(value, 10))
    .option('--limit <n>', 'at most this many lines (200)', (value) => Number.parseInt(value, 10))
    .option('--verify', 'walk the journal’s chain again and say whether every segment holds')
    .option('--json', 'as JSON')
    .action(
      async (opts: {
        home?: string
        user?: string
        after?: number
        limit?: number
        verify?: boolean
        json?: boolean
      }) => {
        if (opts.verify) {
          await run(
            opts.home,
            { do: 'verify' },
            (answer) => {
              const wrong = (answer.wrong as { segment: number; why: string }[]) ?? []
              if (wrong.length > 0) setExit(Exit.error)
              if (opts.json) return [JSON.stringify(answer)]
              return wrong.length === 0
                ? [`All ${String(answer.segments)} segments walk to the chain they say.`]
                : wrong.map((one) => `segment ${one.segment}: ${one.why}`)
            },
            120_000,
          )
          return
        }
        await run(
          opts.home,
          {
            do: 'audit',
            ...(opts.user ? { user: opts.user } : {}),
            ...(opts.after !== undefined && Number.isFinite(opts.after)
              ? { after: opts.after }
              : {}),
            ...(opts.limit !== undefined && Number.isFinite(opts.limit)
              ? { limit: opts.limit }
              : {}),
          },
          (answer) => {
            const lines = (answer.lines as Audited[]) ?? []
            if (opts.json) return lines.map((one) => JSON.stringify(one))
            if (lines.length === 0) return ['Nothing in the audit there.']
            return lines.map(auditLine)
          },
        )
      },
    )

  server
    .command('export <user>')
    .description(
      'Write out everything of one user’s — their entry, the journal’s lines for or by them, their folder and their tasks’ files — to a new or empty folder',
    )
    .option(...homeOption)
    .requiredOption('--to <dir>', 'the folder to write it to: new, or empty')
    .action(async (user: string, opts: { home?: string; to: string }) =>
      run(
        opts.home,
        { do: 'export', user, to: resolve(opts.to) },
        (answer) => [
          `${user}’s ${String(answer.lines)} journal lines and ${String(answer.files)} files are in ${resolve(opts.to)}.`,
        ],
        120_000,
      ),
    )

  server
    .command('erase <user>')
    .description(
      'On a team’s server, erase somebody taken off: their words blanked in the journal and their tasks, their folder, devices and entry gone, a new epoch begun. Cannot be undone; --yes says you mean it',
    )
    .option(...homeOption)
    .option('--yes', 'erase them: this cannot be undone')
    .action(async (user: string, opts: { home?: string; yes?: boolean }) => {
      if (!opts.yes) {
        io.err(
          `erasing ${user} cannot be undone: \`tade server export ${user} --to <dir>\` first if anything should be kept, then say --yes`,
        )
        setExit(Exit.invalidInput)
        return
      }
      await run(
        opts.home,
        { do: 'erase', user, yes: true },
        (answer) => [
          `${user} is erased: ${String(answer.blanked)} journal lines and ${String(answer.messages)} messages blanked, ${String(answer.devices)} devices revoked, their folder and entry gone.`,
          'The journal began a new epoch, so every copy of it starts its streams again.',
        ],
        600_000,
      )
    })

  server
    .command('retention')
    .description(
      'Let go now of finished tasks’ transcripts and threads older than transcripts.keep_days, as the server does hourly',
    )
    .option(...homeOption)
    .action(async (opts: { home?: string }) =>
      run(
        opts.home,
        { do: 'retention' },
        (answer) => [
          Number(answer.files) > 0
            ? `${String(answer.files)} transcripts and threads of ${String(answer.tasks)} finished tasks are gone.`
            : 'Nothing has outlived transcripts.keep_days.',
        ],
        120_000,
      ),
    )
}
