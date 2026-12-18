import { chmod, rm } from 'node:fs/promises'
import { connect, createServer, type Server as NetServer, type Socket } from 'node:net'
import type { EventInput } from '@tade/core/event-input'
import { EventType, Urgency } from '@tade/core/events'
import { QUEUE_CHANGES } from '@tade/core/queue'
import { Given } from '@tade/journal'
import { z } from 'zod'
import { ACTOR, IDENTITY, PROJECT, USER_ID } from './home.ts'

// Where other processes on the server's machine hand the one writer a line
// (design §6.3: "other processes never append"). A Unix socket in the home's
// `run/`, made `0600` in a `0700` folder, so only the server's own Unix user
// reaches it; one JSON request a line and one JSON answer a line. A `tade
// server` subcommand, and a node agent on the master's own machine, write
// through here, and so does `tade queue` while the server holds the home; a
// node on another machine reaches the master over `tade/1`.
//
// What arrives is checked before anything is written: an event of a kind Tade
// has, an actor and a user that look like one, and a warning with words.

/** The most one request may be: a node's batch of lines, with room. */
const LINE_MOST = 16 * 1024 * 1024

const Appended = z
  .strictObject({
    type: EventType,
    urgency: Urgency.optional(),
    task: z.string().max(400).nullable().optional(),
    lane: z.string().max(400).nullable().optional(),
    run: z.string().max(400).nullable().optional(),
    actor: z.string().regex(ACTOR).nullable().optional(),
    for: z.string().regex(USER_ID).nullable().optional(),
    project: z.string().max(200).nullable().optional(),
    detail: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((one) => one.type !== 'warning' || typeof one.detail?.message === 'string', {
    message: "a warning's words are its detail.message",
  })

/**
 * A node on the server's own machine, enrolled without a code (`tade node link
 * --local`). Reaching this socket is already being the server's Unix user —
 * who can read its whole home, every device and key in it — so a passkey
 * would prove nothing more about this one; a node is all it may enrol, as the
 * owner's, and anything else still links with a code approved at the desk.
 */
const Enrol = z.strictObject({
  key: z.string().min(40).max(200),
  label: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  kind: z.literal('node'),
})

/**
 * Somebody on a platform, linked to a user (`people.yaml`): reaching this
 * socket is already being the server's Unix user, which is what may say who
 * somebody on Slack is (design §7.2) — never a message on Slack itself.
 */
const Link = z.strictObject({
  identity: z.string().regex(IDENTITY),
  user: z.string().regex(USER_ID).optional(),
})

/**
 * A change to the owner's queued work (`tade queue …` on the server's machine):
 * reaching this socket is already being the server's Unix user, which is the
 * owner at the shell, so it is written as theirs (`by: you`, from the CLI) by
 * the owner's own Tade on the server, with the checks every other door's goes
 * through. Who asked is never read out of the request: it has no `by` or `said`.
 */
const Queued = z.strictObject({
  change: z.enum(QUEUE_CHANGES),
  task: z.string().max(400).optional(),
  project: z.string().max(200).optional(),
  order: z.array(z.string().max(400)).max(1_000).optional(),
  after: z
    .array(
      z.strictObject({
        task: z.string().max(400),
        why: z.string().max(4_000),
        approved: z.boolean().optional(),
      }),
    )
    .max(1_000)
    .optional(),
  replace: z.boolean().optional(),
  prompt: z.string().max(1_000_000).optional(),
  touches: z.array(z.string().max(4_000)).max(1_000).optional(),
})
export type Queued = z.infer<typeof Queued>

/**
 * A task of the owner's set aside or picked back up (`tade task park|unpark`
 * on the server's machine): the owner at the shell, like `Queued`, so it is
 * written as theirs by the owner's own Tade on the server through the one park
 * door (`parkTask`). Any task, started or not — a started one is the case no
 * queue change reaches. Who asked is never read out of the request.
 */
const Parked = z.strictObject({
  task: z.string().max(400),
  parked: z.boolean(),
})
export type Parked = z.infer<typeof Parked>

/**
 * Who uses the server, as its owner asks on its machine (`tade server people
 * …`, `tade server mode …`): reaching this socket is being the server's Unix
 * user, so every one of these is the owner's act — who asks is never read out
 * of the request.
 */
export const PeopleAsk = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('list') }),
  z.strictObject({
    do: z.literal('invite'),
    role: z.enum(['admin', 'member', 'viewer']),
    name: z.string().min(1).max(200).optional(),
    email: z.string().min(3).max(254).optional(),
  }),
  z.strictObject({ do: z.literal('withdraw'), invite: z.string().regex(/^i_[0-9a-f]{8}$/) }),
  z.strictObject({
    do: z.literal('role'),
    user: z.string().regex(USER_ID),
    role: z.enum(['admin', 'member', 'viewer']),
  }),
  z.strictObject({ do: z.literal('disable'), user: z.string().regex(USER_ID) }),
  z.strictObject({ do: z.literal('enable'), user: z.string().regex(USER_ID) }),
  z.strictObject({
    do: z.literal('unlink'),
    user: z.string().regex(USER_ID),
    identity: z.string().regex(IDENTITY),
  }),
  z.strictObject({ do: z.literal('mode'), mode: z.enum(['personal', 'team']) }),
])
export type PeopleAsk = z.infer<typeof PeopleAsk>

/**
 * A team's governance, as its owner asks on its machine (`tade server grant`,
 * `audit`, `export`, `erase`, `retention`): reaching this socket is being the
 * server's Unix user, so each is the owner's act — who asks is never read out
 * of the request. Erasing asks `yes`, because it cannot be undone.
 */
export const GovernAsk = z.discriminatedUnion('do', [
  z.strictObject({
    do: z.literal('grant'),
    project: z.string().regex(PROJECT),
    user: z.string().regex(USER_ID),
    level: z.enum(['read', 'start', 'none']),
  }),
  z.strictObject({ do: z.literal('open'), project: z.string().regex(PROJECT) }),
  z.strictObject({
    do: z.literal('channel'),
    channel: z.string().regex(IDENTITY),
    projects: z.array(z.string().regex(PROJECT)).max(200).nullable(),
  }),
  z.strictObject({ do: z.literal('grants') }),
  z.strictObject({
    do: z.literal('audit'),
    after: z.int().nonnegative().optional(),
    user: z.string().regex(USER_ID).optional(),
    limit: z.int().positive().max(5_000).optional(),
  }),
  z.strictObject({ do: z.literal('verify') }),
  z.strictObject({
    do: z.literal('export'),
    user: z.string().regex(USER_ID),
    to: z.string().min(1).max(4_000),
  }),
  z.strictObject({ do: z.literal('erase'), user: z.string().regex(USER_ID), yes: z.literal(true) }),
  z.strictObject({ do: z.literal('retention') }),
])
export type GovernAsk = z.infer<typeof GovernAsk>

/** A node drained, or taken back into use, by its name: `tade server drain` and the desk's Drain alike. */
export const DrainAsk = z.strictObject({
  node: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
  draining: z.boolean(),
})

/** A request from outside, approved by the person at this machine (`tade server intake approve`). */
const IntakeApprove = z.strictObject({
  item: z.string().min(1).max(400),
  start: z.boolean().optional(),
})

/**
 * A request from outside refused by the person at this machine (`tade server
 * intake refuse`): written down, nothing posted, and — where the grant lets it
 * reply — its source told `declined`. `why` is the person's own, for the journal.
 */
const IntakeRefuse = z.strictObject({
  item: z.string().min(1).max(400),
  why: z.string().max(2_000).optional(),
})

/** A request whose delivery failed, tried again because the person at this machine asked (`tade server intake retry`). */
const IntakeRetry = z.strictObject({ item: z.string().min(1).max(400) })

export const SocketRequest = z.discriminatedUnion('op', [
  z.strictObject({ id: z.int(), op: z.literal('hello') }),
  z.strictObject({ id: z.int(), op: z.literal('enrol'), ask: Enrol }),
  z.strictObject({ id: z.int(), op: z.literal('append'), event: Appended }),
  z.strictObject({ id: z.int(), op: z.literal('take'), given: Given }),
  z.strictObject({ id: z.int(), op: z.literal('link'), ask: Link }),
  z.strictObject({ id: z.int(), op: z.literal('people'), ask: PeopleAsk }),
  z.strictObject({ id: z.int(), op: z.literal('govern'), ask: GovernAsk }),
  // A one-time link that makes the owner a passkey at the server's current
  // name (`owner-link.ts`): reaching this socket is being on the machine.
  z.strictObject({ id: z.int(), op: z.literal('owner-link') }),
  z.strictObject({ id: z.int(), op: z.literal('queue'), ask: Queued }),
  z.strictObject({ id: z.int(), op: z.literal('park'), ask: Parked }),
  // A one-time token a node joins with (`tade node --join`), and the nodes as
  // they stand, drained or taken back into use: reaching this socket is being
  // on the machine, as the owner.
  z.strictObject({ id: z.int(), op: z.literal('join-token') }),
  z.strictObject({ id: z.int(), op: z.literal('nodes') }),
  z.strictObject({ id: z.int(), op: z.literal('drain'), ...DrainAsk.shape }),
  z.strictObject({ id: z.int(), op: z.literal('intake-approve'), ask: IntakeApprove }),
  z.strictObject({ id: z.int(), op: z.literal('intake-refuse'), ask: IntakeRefuse }),
  z.strictObject({ id: z.int(), op: z.literal('intake-retry'), ask: IntakeRetry }),
])
export type SocketRequest = z.infer<typeof SocketRequest>

/** A request as somebody asks it: the socket numbers it. */
export type Asked = SocketRequest extends infer R
  ? R extends unknown
    ? Omit<R, 'id'>
    : never
  : never

/** What the socket asks of the server behind it. */
export interface SocketAnswers {
  hello(): Promise<Record<string, unknown>>
  append(event: EventInput): Promise<Record<string, unknown>>
  take(given: Given): Promise<Record<string, unknown>>
  /** A node of this machine's, enrolled as the owner's device: its id. */
  enrol(ask: z.infer<typeof Enrol>): Promise<Record<string, unknown>>
  /** Somebody on a platform, linked to a user: whether they already were. None where nobody is linked here. */
  link?(ask: z.infer<typeof Link>): Promise<Record<string, unknown>>
  /** Who uses the server, read or changed as its owner. None where nobody is kept here. */
  people?(ask: PeopleAsk): Promise<Record<string, unknown>>
  /** Grants, the audit, export, erasure and retention, as the owner asks. None where nobody is kept here. */
  govern?(ask: GovernAsk): Promise<Record<string, unknown>>
  /** The owner's one-time link to a new passkey: its `url` and `until`. None where there is no desk. */
  ownerLink?(): Promise<Record<string, unknown>>
  /** A change to the owner's queued work, by their Tade here: what it now waits on and is told, for `after` and `retell`. None where nothing holds a queue. */
  queue?(ask: Queued): Promise<Record<string, unknown>>
  /** One of the owner's tasks parked or picked back up, by their Tade here. None where nothing holds their tasks. */
  park?(ask: Parked): Promise<Record<string, unknown>>
  /** A one-time token a node may join with: its `token` and `until`. None where no node can link. */
  joinToken?(): Promise<Record<string, unknown>>
  /** The nodes as they stand (`nodes`). None where the server holds none. */
  nodes?(): Promise<Record<string, unknown>>
  /** A node drained, or taken back into use. None where the server holds none. */
  drain?(node: string, draining: boolean): Promise<Record<string, unknown>>
  /** A request from outside approved, as a person at this machine would. None where nothing holds intake. */
  intakeApprove?(ask: { item: string; start: boolean }): Promise<Record<string, unknown>>
  /** A request from outside refused, as a person at this machine would. None where nothing holds intake. */
  intakeRefuse?(ask: { item: string; why: string | null }): Promise<Record<string, unknown>>
  /** A failed request tried again, as a person at this machine would. None where nothing holds intake. */
  intakeRetry?(ask: { item: string }): Promise<Record<string, unknown>>
}

/** What the socket answers about nodes, or a refusal in words where nothing here holds them. */
function nodesOf(
  answers: SocketAnswers,
  request:
    | { op: 'join-token' }
    | { op: 'nodes' }
    | { op: 'drain'; node: string; draining: boolean },
): Promise<Record<string, unknown>> {
  const none = 'this server takes no nodes (--no-listen)'
  if (request.op === 'join-token') {
    if (!answers.joinToken) throw new Error(none)
    return answers.joinToken()
  }
  if (request.op === 'nodes') {
    if (!answers.nodes) throw new Error(none)
    return answers.nodes()
  }
  if (!answers.drain) throw new Error(none)
  return answers.drain(request.node, request.draining)
}

/** Listen at a path, a stale socket there taken away first: the caller holds the home, so nobody else is listening. */
export async function listen(path: string, answers: SocketAnswers): Promise<NetServer> {
  await rm(path, { force: true })
  const server = createServer((socket) => serve(socket, answers))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => {
      server.off('error', reject)
      resolve()
    })
  })
  await chmod(path, 0o600)
  return server
}

function serve(socket: Socket, answers: SocketAnswers): void {
  let buf = ''
  socket.setEncoding('utf8')
  socket.on('error', () => {
    // A client that went away mid-answer is not the server's trouble.
  })
  socket.on('data', (chunk: string) => {
    buf += chunk
    if (buf.length > LINE_MOST) {
      socket.end(
        `${JSON.stringify({ id: null, ok: false, error: 'a request may be 16 MB at most' })}\n`,
      )
      buf = ''
      return
    }
    for (;;) {
      const nl = buf.indexOf('\n')
      if (nl < 0) break
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      void answer(line, answers).then((reply) => {
        if (!socket.destroyed) socket.write(`${JSON.stringify(reply)}\n`)
      })
    }
  })
}

async function answer(line: string, answers: SocketAnswers): Promise<Record<string, unknown>> {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch (cause) {
    return {
      id: null,
      ok: false,
      error: `that is not JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    }
  }
  const parsed = SocketRequest.safeParse(raw)
  const id = (raw as { id?: unknown } | null)?.id ?? null
  if (!parsed.success) {
    return {
      id,
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'that is not a request this socket takes',
    }
  }
  const request = parsed.data
  try {
    const out =
      request.op === 'hello'
        ? await answers.hello()
        : request.op === 'append'
          ? await answers.append(request.event as EventInput)
          : request.op === 'enrol'
            ? await answers.enrol(request.ask)
            : request.op === 'link'
              ? await linkOf(answers, request.ask)
              : request.op === 'people'
                ? await peopleOf(answers, request.ask)
                : request.op === 'govern'
                  ? await governOf(answers, request.ask)
                  : request.op === 'owner-link'
                    ? await ownerLinkOf(answers)
                    : request.op === 'queue'
                      ? await queueOf(answers, request.ask)
                      : request.op === 'park'
                        ? await parkOf(answers, request.ask)
                        : request.op === 'intake-approve' ||
                            request.op === 'intake-refuse' ||
                            request.op === 'intake-retry'
                          ? await intakeOf(answers, request)
                          : request.op === 'join-token' ||
                              request.op === 'nodes' ||
                              request.op === 'drain'
                            ? await nodesOf(answers, request)
                            : await answers.take(request.given)
    return { id: request.id, ok: true, ...out }
  } catch (cause) {
    return {
      id: request.id,
      ok: false,
      error: cause instanceof Error ? cause.message : String(cause),
    }
  }
}

function linkOf(answers: SocketAnswers, ask: z.infer<typeof Link>) {
  if (!answers.link) throw new Error('this socket links nobody')
  return answers.link(ask)
}

function peopleOf(answers: SocketAnswers, ask: PeopleAsk) {
  if (!answers.people) throw new Error('this socket keeps nobody')
  return answers.people(ask)
}

function governOf(answers: SocketAnswers, ask: GovernAsk) {
  if (!answers.govern) throw new Error('this socket keeps nobody')
  return answers.govern(ask)
}

/** A person's act on a request from outside, or a refusal in words where nothing here holds intake. */
function intakeOf(
  answers: SocketAnswers,
  request:
    | { op: 'intake-approve'; ask: z.infer<typeof IntakeApprove> }
    | { op: 'intake-refuse'; ask: z.infer<typeof IntakeRefuse> }
    | { op: 'intake-retry'; ask: z.infer<typeof IntakeRetry> },
): Promise<Record<string, unknown>> {
  if (request.op === 'intake-approve') {
    if (!answers.intakeApprove) throw new Error('this socket approves no requests')
    return answers.intakeApprove({ item: request.ask.item, start: request.ask.start === true })
  }
  if (request.op === 'intake-refuse') {
    if (!answers.intakeRefuse) throw new Error('this socket refuses no requests')
    const why = request.ask.why?.trim()
    return answers.intakeRefuse({ item: request.ask.item, why: why ? why : null })
  }
  if (!answers.intakeRetry) throw new Error('this socket tries no requests again')
  return answers.intakeRetry({ item: request.ask.item })
}

function ownerLinkOf(answers: SocketAnswers) {
  if (!answers.ownerLink)
    throw new Error('this server serves no desk, so there is no passkey to make')
  return answers.ownerLink()
}

function queueOf(answers: SocketAnswers, ask: Queued) {
  if (!answers.queue) throw new Error('this socket changes no queue')
  return answers.queue(ask)
}

function parkOf(answers: SocketAnswers, ask: Parked) {
  if (!answers.park) throw new Error('this socket parks nothing')
  return answers.park(ask)
}

/** What asking a server that is not running answers with: named, so a command can say to start one. */
export class NotRunning extends Error {
  constructor(path: string, cause: string) {
    super(`no server is listening at ${path} (${cause}): \`tade server run\` starts one`)
    this.name = 'NotRunning'
  }
}

/**
 * Ask the server one thing over its socket, and wait at most `ms` for the
 * answer: a request that is not answered in time is a failure, never a hang.
 */
export function ask(path: string, request: Asked, ms = 5_000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const socket = connect(path)
    let buf = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error(`the server at ${path} did not answer within ${ms} ms`))
    }, ms)
    const done = (fn: () => void) => {
      clearTimeout(timer)
      socket.destroy()
      fn()
    }
    socket.setEncoding('utf8')
    socket.on('error', (cause: NodeJS.ErrnoException) =>
      done(() =>
        reject(
          cause.code === 'ENOENT' || cause.code === 'ECONNREFUSED'
            ? new NotRunning(path, cause.code)
            : cause,
        ),
      ),
    )
    socket.on('connect', () => socket.write(`${JSON.stringify({ id: 1, ...request })}\n`))
    socket.on('data', (chunk: string) => {
      buf += chunk
      const nl = buf.indexOf('\n')
      if (nl < 0) return
      const reply = JSON.parse(buf.slice(0, nl)) as Record<string, unknown>
      done(() => {
        if (reply.ok === true) resolve(reply)
        else reject(new Error(String(reply.error ?? 'the server refused that')))
      })
    })
  })
}
