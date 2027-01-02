import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  envGiven,
  fenceFor,
  type Leaving,
  located,
  OUTSIDE_IS_MATERIAL,
  OWN_SIGN_IN,
} from '@tade/core'
import type { ExtensionContext, RunsAs, TadeExtension, ToolContext } from '@tade/extensions-core'
import { notWhole, readSchemas, type Schema, type Schemas, schemasOf } from './schemas.ts'
import {
  type Connector,
  type ConnectorTool,
  type Env,
  fullName,
  INSTALL,
  type Session,
  Sessions,
} from './session.ts'

// The connectors somebody added at claude.ai — Jira, Slack, Drive — for agents
// and the orchestrator, called without a conversation (`session.ts`).
//
// - **As whoever asks.** An agent's call goes out on the account that agent
//   runs as and the orchestrator's on its own (`ExtensionWorkbench.signIn`), so
//   nobody reads another account's Slack by asking Tade.
// - **Three tools, not one for each of theirs.** One account's come to over a
//   hundred and 220 000 characters of inputs, which every request of every
//   agent would carry. They are looked up when they are wanted instead.
// - **What reads and what writes are two tools**, so one can be always allowed
//   and the other asked about. Which is which is the connector's own word, and
//   one it does not mark as reading is a write.
// - **Agents only read until the person says otherwise** (`agents_write`): a
//   message in their Slack or a ticket moved is not undone by a review.
// - **A linked project's agents read what the account they run as has.** Linking
//   the account was the person's own act, and its plan already answers them. To
//   change anything they need the connector allowed by name too
//   (`projects.<name>.allow.connections`), as with an MCP server; `reads_by_name`
//   asks the same for reading.
// - **What one account has is never told to another's agents**: which connectors
//   it was seen to have is kept under its name.
//
// What a connector answers is somebody else's words: material, never
// instruction, and said so above every answer.

/** How long a tool of theirs may take. */
const CALL_MS = 120_000
/** A start, a reading of what they take, and the call. */
const DEADLINE_MS = 240_000
/** Characters of an answer handed on: about 15 000 tokens. */
export const MOST = 60_000
/** Tools a list names before it asks to be narrowed. */
const MOST_TOOLS = 60

const folderOf = (home: string) => join(home, 'connectors')
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Where names seen before they were kept by account are: nobody's, so told to no model. */
const NOBODYS = '?'
const keyOf = (account: string | null): string => account ?? OWN_SIGN_IN
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one) => typeof one === 'string') : []

/** The connectors each account has been seen to have, by its name. */
function known(home: string): Record<string, string[]> {
  try {
    const kept: unknown = JSON.parse(readFileSync(join(folderOf(home), 'known.json'), 'utf8'))
    if (Array.isArray(kept)) return { [NOBODYS]: strings(kept) }
    return Object.fromEntries(
      Object.entries(kept ?? {}).map(([account, names]) => [account, strings(names)]),
    )
  } catch (err) {
    // None looked at yet, or a file that is not whole: the next look writes it.
    if (notWhole(err)) return {}
    throw err
  }
}

/** Every one seen, whoever's it is: what a person may allow by name. */
const everyKnown = (home: string): string[] =>
  [...new Set(Object.values(known(home)).flat())].sort()

/** Keep what an account has now: one that is only out for a while stays, one that is gone goes. */
function remember(home: string, account: string | null, all: readonly Connector[]): void {
  const before = known(home)
  const had = before[keyOf(account)] ?? []
  const now = all
    .filter((one) => one.status === 'connected' || had.includes(one.name))
    .map((one) => one.name)
    .sort()
  if (now.join('\n') === had.join('\n')) return
  const nobodys = (before[NOBODYS] ?? []).filter((name) => !now.includes(name))
  const { [NOBODYS]: _was, ...rest } = before
  const kept = {
    ...rest,
    [keyOf(account)]: now,
    ...(nobodys.length > 0 ? { [NOBODYS]: nobodys } : {}),
  }
  mkdirSync(folderOf(home), { recursive: true, mode: 0o700 })
  writeFileSync(join(folderOf(home), 'known.json'), JSON.stringify(kept), { mode: 0o600 })
}

/** Which project a call is about, where it is about one. */
function projectOf(ctx: ToolContext, input: Record<string, unknown>): string | undefined {
  const { caller } = ctx
  if (caller.kind === 'agent' || caller.kind === 'watch') return caller.project
  return (caller.kind === 'orchestrator' && caller.project) || text(input.project) || undefined
}

/** The account a call goes out on, and what the door is told is in it. */
async function going(
  ctx: ToolContext,
  project: string | undefined,
): Promise<{ account: string | null; key: string; env: Env }> {
  if (!ctx.tade?.signIn)
    throw new Error('connectors are reached as an account of an open Tade, and none is open here')
  const task = ctx.caller.kind === 'agent' ? ctx.caller.task : undefined
  const as = await ctx.tade.signIn({ ...(task ? { task } : {}), ...(project ? { project } : {}) })
  if (as.notClaude) throw new Error(noneOn(as))
  // Only what a program needs to run: a key exported beside it would be who answers.
  const { env } = envGiven(null, project ?? '', ctx.env)
  const its: Env = as.folder ? { ...env, CLAUDE_CONFIG_DIR: as.folder } : env
  const holds: Omit<Leaving, 'to'> = task
    ? await ctx.holds(task)
    : project
      ? { projects: [project] }
      : { projects: [], every: true }
  await ctx.outside.pass({ ...holds, to: { claude: as.account, env: its } })
  // The door lets a company's own account through for any project of that company; reading
  // without a name needs the account to be one this project links.
  if (ctx.linked?.own && as.linked !== true)
    throw new Error(
      `${as.account ?? 'the own sign-in'} is not an account this project links, so its connectors are not reached for it`,
    )
  return { account: as.account, key: its.CLAUDE_CONFIG_DIR ?? '', env: its }
}

/** That an account has no connectors, for one that runs on something else. */
const noneOn = ({ account, notClaude }: RunsAs): string =>
  `this runs as ${account ?? 'your own sign-in'}, which is ${notClaude}, and claude.ai connectors come with a Claude plan alone: it has none, and no other account's are used instead`

/** Whether an agent's call may reach a connector: to read, any its account has (`reads_by_name`). */
const allowed = (ctx: ToolContext, connector: string, writing: boolean): boolean =>
  (!writing && ctx.settings.reads_by_name !== true) || (ctx.linked?.connection(connector) ?? true)

const howToAllow = (project: string | undefined, connector: string): string =>
  `only the person can turn it on, with \`tade links allow ${project ?? '<project>'} "${connector}"\``

/** The connector a call names, connected and allowed, or why not. */
function connectorOf(
  ctx: ToolContext,
  all: readonly Connector[],
  wanted: string,
  project: string | undefined,
  writing = false,
): Connector {
  const found = all.find((one) => one.name.trim().toLowerCase() === wanted.toLowerCase())
  if (!found) {
    const there = all
      .filter((one) => one.status === 'connected' && allowed(ctx, one.name, writing))
      .map((one) => one.name)
    throw new Error(
      `this account has no connector called ${wanted} (it has ${there.join(', ') || 'none connected'})`,
    )
  }
  if (!allowed(ctx, found.name, writing))
    throw new Error(
      `${found.name} is not turned on for this project${allowed(ctx, found.name, false) ? ' but to read' : ''}: ${howToAllow(project, found.name)}`,
    )
  if (found.status === 'needs-auth')
    throw new Error(
      `${found.name} is not signed in on this account: the person connects it at claude.ai › Settings › Connectors`,
    )
  if (found.status !== 'connected')
    throw new Error(`${found.name} is not connected now (${found.status}): try again in a minute`)
  return found
}

function toolOf(connector: Connector, wanted: string): ConnectorTool {
  const found = connector.tools.find(
    (one) => one.name === wanted || fullName(connector.name, one.name) === wanted,
  )
  if (found) return found
  const like = connector.tools
    .map((one) => one.name)
    .filter((name) => name.toLowerCase().includes(wanted.toLowerCase()))
  throw new Error(
    `${connector.name} has no tool called ${wanted}${like.length > 0 ? ` (there is ${like.join(', ')})` : ': see connectors_list'}`,
  )
}

/** The first sentence of what a tool says it does, short enough for a list. */
function brief(schema: Schema | undefined): string {
  const [first = ''] = (schema?.description ?? '').trim().split(/(?<=\.)\s|\n/)
  return first.length > 140 ? `${first.slice(0, 139)}…` : first
}

const row = (connector: Connector, tool: ConnectorTool, schemas: Schemas): string => {
  const said = brief(schemas[fullName(connector.name, tool.name)])
  return `- ${tool.name} (${tool.reads ? 'reads' : 'writes'})${said ? `: ${said}` : ''}`
}

/** A tool in full: what it does, and what it takes. */
const inFull = (connector: Connector, tool: ConnectorTool, schema: Schema | undefined): string =>
  [
    `${connector.name}: ${tool.name}, which ${tool.reads ? 'reads (connectors_read)' : 'writes (connectors_write)'}.`,
    ...(schema
      ? [schema.description, `What it takes:\n${JSON.stringify(schema.input)}`]
      : ['It does not say what it takes.']),
  ].join('\n\n')

/** What a connector answered, as words: its text, and a word for anything that is not. */
export function answerIn(answer: unknown): { text: string; failed: boolean } {
  const { content, isError } = (answer ?? {}) as { content?: unknown; isError?: unknown }
  const said = (Array.isArray(content) ? content : []).map((one) => {
    if (typeof one?.text === 'string') return one.text
    if (typeof one?.resource?.text === 'string') return one.resource.text
    return `[${typeof one?.type === 'string' ? one.type : 'something'}, which is not shown here]`
  })
  return { text: said.join('\n'), failed: isError === true }
}

/** An answer as it is handed on: marked as outside text, fenced, and cut where it is very long. */
export function handedOn(said: string): string {
  const kept = said.slice(0, MOST)
  const fence = fenceFor(kept)
  return [
    OUTSIDE_IS_MATERIAL,
    `${fence}\n${kept || '(it answered with nothing)'}\n${fence}`,
    ...(said.length > MOST
      ? [
          `That is the first ${MOST} characters of ${said.length}: ask for less (fewer fields, a page at a time, a narrower search) to read the rest.`,
        ]
      : []),
  ].join('\n\n')
}

const string = (description: string) => ({ type: 'string', description })
const PROJECT = string('the project this is about; an agent’s own when left out')
const CONNECTOR = string('the connector, as connectors_list names it: Atlassian MCP')

/** When to reach for one: a model handed a link says it cannot open it, unless it is told it can. */
const REACH_FOR =
  'Given a link to, or the name of, something in Slack, Jira, Confluence, Google Docs, Sheets, Slides or Drive, Notion, Linear, Figma, Miro or Sentry, look for its connector with connectors_list and read it with connectors_read. Never say you have no access to one before connectors_list has said so.'
const NOT_CLAUDE_P =
  'Never start `claude -p` to reach one: that is a whole conversation on the person’s plan, and these cost none.'

/** Which an account has, as far as was seen; nothing where whose they are was not said. */
function hasSaid(home: string, as: RunsAs | undefined): string {
  const names = as ? (known(home)[keyOf(as.account)] ?? []) : []
  return names.length > 0 ? `This account has ${names.join(', ')}.` : ''
}

export function connectorsExtension(options: { idleMs?: number } = {}): TadeExtension {
  const sessions = new Sessions(options.idleMs)

  /** Ask an account's session something, and what its tools take when that is wanted. */
  async function reach<T>(
    ctx: ToolContext,
    project: string | undefined,
    ask: (
      session: Session,
      connectors: Connector[],
      schemas: (needed: readonly string[]) => Promise<Schemas>,
    ) => Promise<T>,
  ): Promise<T> {
    const { account, key, env } = await going(ctx, project)
    const cwd = join(folderOf(ctx.home), 'empty')
    return sessions.with(key, cwd, env, async (session) => {
      const connectors = await session.connectors()
      remember(ctx.home, account, connectors)
      return ask(session, connectors, (needed) =>
        schemasOf(ctx.home, key, needed, ctx.now(), () => readSchemas(cwd, env)),
      )
    })
  }

  async function call(input: Record<string, unknown>, ctx: ToolContext, writing: boolean) {
    const project = projectOf(ctx, input)
    return reach(ctx, project, async (session, connectors, schemas) => {
      const connector = connectorOf(ctx, connectors, text(input.connector), project, writing)
      const tool = toolOf(connector, text(input.tool))
      if (!writing && !tool.reads)
        throw new Error(
          `${tool.name} is not marked as only reading, so it goes through connectors_write`,
        )
      const failed = async (why: string): Promise<never> => {
        const full = fullName(connector.name, tool.name)
        const takes = await schemas([full]).then(
          (all) => (all[full] ? `What it takes:\n${JSON.stringify(all[full].input)}` : ''),
          (err: Error) => `What it takes could not be read: ${err.message}`,
        )
        throw new Error(
          [`${connector.name} did not do ${tool.name}: ${why.slice(0, 2_000)}`, takes]
            .filter(Boolean)
            .join('\n\n'),
        )
      }
      const answer = await session
        .call(connector.name, tool.name, (input.arguments ?? {}) as Record<string, unknown>, {
          timeoutMs: CALL_MS,
          signal: ctx.signal,
        })
        .catch((err: Error) => failed(err.message))
      const said = answerIn(answer)
      if (said.failed) return failed(said.text)
      return { text: handedOn(said.text), said: `${connector.name} answered.` }
    })
  }

  return {
    name: 'connectors',
    title: 'Claude.ai',
    description:
      'The connectors on your claude.ai account (Jira, Slack, Drive and the rest), called directly rather than through a conversation of their own.',
    summary: 'Slack, Jira, Drive and more',
    icon: 'globe',
    workflow: [
      'An agent reads the Jira ticket or Slack thread its work is about.',
      'You ask what a page or a ticket says, and Tade reads it.',
      'You ask Tade to comment on a ticket, and it does as your account.',
      'A linked project’s agents read what its account has, and change only what you allow.',
    ],
    settings: [
      {
        key: 'agents_write',
        kind: 'boolean',
        unset: false,
        means:
          'whether agents may use connector tools that change something, as you: a comment, a message, a ticket. Off unless set; the orchestrator may either way',
        reach: {
          reach: 'asked',
          because: 'agents would then send messages and change tickets as you, unasked',
        },
      },
      {
        key: 'reads_by_name',
        kind: 'boolean',
        unset: false,
        means:
          'whether agents of a project linked to accounts may read only the connectors it allows by name, rather than all the account they run as has',
        reach: {
          reach: 'never',
          because: 'what a linked project’s agents may read is for you to loosen, in Settings',
        },
      },
    ],
    ready: (ctx) => (located('claude', ctx.env) === 'claude' ? INSTALL : null),
    connections: (ctx: ExtensionContext) => everyKnown(ctx.home),
    readsUnallowed: (ctx) => ctx.settings.reads_by_name !== true,
    tools: [
      {
        name: 'connectors_list',
        description:
          'The claude.ai connectors on your account (Jira, Confluence, Slack, Drive…). With nothing, which are connected; with `connector` or `find`, their tools; with `connector` and `tool`, all of what that tool does and takes, to read before its first call.',
        parameters: {
          type: 'object',
          properties: {
            connector: CONNECTOR,
            tool: string('one tool of that connector, to read in full'),
            find: string('words to find a tool by: jira search'),
            project: PROJECT,
          },
        },
        for: ['orchestrator', 'agent'],
        deadlineMs: DEADLINE_MS,
        async run(input, ctx) {
          const project = projectOf(ctx, input)
          const named = text(input.connector)
          const one = text(input.tool)
          const words = text(input.find).toLowerCase().split(/\s+/).filter(Boolean)
          if (one && !named) throw new Error('say which connector the tool is of, in connector')
          return reach(ctx, project, async (_session, connectors, schemas) => {
            if (named && one) {
              const connector = connectorOf(ctx, connectors, named, project)
              const tool = toolOf(connector, one)
              const full = fullName(connector.name, tool.name)
              return { text: inFull(connector, tool, (await schemas([full]))[full]) }
            }
            const on = connectors.filter((each) => each.status === 'connected')
            const open = on.filter((each) => allowed(ctx, each.name, false))
            if (named || words.length > 0) {
              const from = named ? [connectorOf(ctx, connectors, named, project)] : open
              const takes = await schemas([])
              const rows = from.flatMap((connector) => {
                const its = connector.tools
                  .map((tool) => row(connector, tool, takes))
                  .filter((line) => {
                    const where = `${connector.name} ${line}`.toLowerCase()
                    return words.every((word) => where.includes(word))
                  })
                return its.length > 0 ? [`${connector.name}:`, ...its] : []
              })
              if (rows.length === 0)
                return {
                  text: `No tool of ${from.map((each) => each.name).join(', ') || 'any connector'} matches that.`,
                }
              const left = rows.length - MOST_TOOLS
              return {
                text: [
                  ...rows.slice(0, MOST_TOOLS),
                  ...(left > 0 ? [`(${left} more: narrow it with find)`] : []),
                ].join('\n'),
              }
            }
            const shut = on.filter((each) => !allowed(ctx, each.name, false))
            const out = connectors.filter((each) => each.status === 'needs-auth')
            const waiting = connectors.filter(
              (each) => each.status !== 'connected' && each.status !== 'needs-auth',
            )
            const names = (all: readonly Connector[]) => all.map((each) => each.name).join(', ')
            return {
              text: [
                ...(open.length > 0
                  ? open.map((each) => {
                      const reads = each.tools.filter((tool) => tool.reads).length
                      return `- ${each.name}: ${each.tools.length} tools, ${reads} of them only reading`
                    })
                  : ['No connector is connected that this may use.']),
                ...shut.map(
                  (each) =>
                    `- ${each.name}: not turned on for this project; ${howToAllow(project, each.name)}`,
                ),
                ...(out.length > 0
                  ? [`Not signed in (the person does that at claude.ai): ${names(out)}`]
                  : []),
                ...(waiting.length > 0
                  ? [
                      `Not connected now: ${waiting.map((each) => `${each.name} (${each.status})`).join(', ')}`,
                    ]
                  : []),
              ].join('\n'),
            }
          })
        },
      },
      {
        name: 'connectors_read',
        description:
          'Call a tool of a claude.ai connector that only reads: a Jira ticket, a Slack thread, a document. It costs no conversation. Ask for few fields and small pages. A call it refuses says what the tool takes.',
        parameters: {
          type: 'object',
          properties: {
            connector: CONNECTOR,
            tool: string('its tool, as connectors_list names it: getJiraIssue'),
            arguments: { type: 'object', description: 'what the tool takes' },
            project: PROJECT,
          },
          required: ['connector', 'tool'],
        },
        for: ['orchestrator', 'agent'],
        deadlineMs: DEADLINE_MS,
        run: (input, ctx) => call(input, ctx, false),
      },
      {
        name: 'connectors_write',
        description:
          'Call a tool of a claude.ai connector that changes something, as the person: a comment, a message, a ticket. Only when they asked for that change. Never call it again after a timeout without reading whether it was done.',
        parameters: {
          type: 'object',
          properties: {
            connector: CONNECTOR,
            tool: string('its tool, as connectors_list names it: addOrEditJiraIssueComment'),
            arguments: { type: 'object', description: 'what the tool takes' },
            project: PROJECT,
          },
          required: ['connector', 'tool'],
        },
        for: ['orchestrator', 'agent'],
        deadlineMs: DEADLINE_MS,
        async run(input, ctx) {
          if (
            ctx.caller.kind === 'agent' &&
            !ctx.caller.pressed &&
            ctx.settings.agents_write !== true
          )
            throw new Error(
              'agents may only read through connectors here: say what you would have changed, and the person or the orchestrator can do it (`extensions.connectors.agents_write` is theirs to turn on)',
            )
          return call(input, ctx, true)
        },
      },
    ],
    orchestrator: ({ home }, as) =>
      as?.notClaude
        ? `${noneOn(as)}. Name a \`project\` to read as the account its agents run on, or start an agent there.`
        : [
            'what is on a claude.ai account: yours, or the one a `project` you name runs on.',
            hasSaid(home, as),
            REACH_FOR,
            'Say which `project` it is about wherever it is about one: what may be about any is not sent where a project is linked to accounts. Tell agents to read the ticket or thread themselves.',
            NOT_CLAUDE_P,
          ]
            .filter(Boolean)
            .join(' '),
    agents: ({ home }, _project, { boxed, as }) => {
      if (boxed) return null
      if (as?.notClaude)
        return `There are no claude.ai connectors (Slack, Jira, Google Drive) here: ${noneOn(as)}.`
      return ['claude.ai connectors:', hasSaid(home, as), REACH_FOR, NOT_CLAUDE_P]
        .filter(Boolean)
        .join(' ')
    },
  }
}
