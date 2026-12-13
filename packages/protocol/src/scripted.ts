import { createHash, randomBytes } from 'node:crypto'
import {
  type Challenge,
  type ConversationId,
  type Item,
  type Outcome,
  type Proof,
  type StreamOf,
  TURN_TYPE,
} from './frames.ts'
import type { Glance } from './glance.ts'
import type { Called, FeedBatch, FeedTaken, LaneDoing, ToolCall } from './node.ts'
import type { PeekAsk, PeekNow } from './peek.ts'
import {
  type Asker,
  type DeviceLine,
  type Following,
  type LinkBackend,
  LinkServer,
  type NodeSession,
} from './serve.ts'
import type { ProjectStanding } from './standing.ts'

// A `tade/1` backend held in memory, for tests: a journal that is a list, a
// handful of tasks with a revision each, one act (`park`), and one lane that
// echoes what is typed into it. It is what clients are held to in the client
// conformance suite, and it passes the server suite itself, which is how that
// suite is known to ask for nothing a server cannot do.
//
// Its state outlives the `LinkServer` in front of it, so a test can close one
// and open another on the same backend: a restart, with every device and every
// line kept and the epoch unchanged. `loseHistory` is the other case — a
// restore — which changes the epoch.

interface Follower {
  asker: Asker
  stream: StreamOf
  cursor: number
  deliver: (item: Item) => void
  live: boolean
}

/** The one lane the scripted backend has. */
export const SCRIPTED_LANE = 'demo/echo/agent'

/**
 * The scripted verb that asks for the person's passkey on the very press: a
 * comment on a task, `{ task, was, key, words }`, as the away view's `comment`
 * is on a review.
 */
export const SCRIPTED_PROVED = 'comment'

/** Where the scripted backend says a person presses a passkey: never a page anybody serves. */
export const SCRIPTED_PAGE = 'https://scripted.invalid/prove'

/** How long a scripted ceremony lasts. */
const CEREMONY_MS = 60_000

/** The person's authenticator, in the scripted world: it answers a challenge by signing it. */
export function scriptedAnswer(options: Record<string, unknown>): unknown {
  return { signed: options.challenge }
}

interface Ceremony {
  device: string
  act: string
  challenge: string
  until: number
  /** Settled once the person pressed on the page: true where the answer held. */
  pressed: Promise<boolean>
  press: (held: boolean) => void
}

export class ScriptedBackend implements LinkBackend {
  readonly name = 'scripted'
  readonly capabilities = {
    says: true,
    acts: true,
    terminal: true,
    node: true,
    proofs: true,
    turns: true,
    looks: true,
    glances: true,
    peeks: true,
    why: {},
  }
  /** Where each project stands past its tasks, as a test sets it: what `look` answers. */
  readonly standings = new Map<string, ProjectStanding>()
  /** What waits on the person, as a test sets it: what `glance` answers. Null is a Tade not running. */
  glanced: Glance | null = null
  /** What each project's checkout and notes hold, as a test sets it: what `peek` answers, about whichever agent it asked. */
  readonly peeked = new Map<string, PeekNow>()
  /** The nodes linked in now, by device: what a test asks of each. */
  readonly nodes = new Map<string, NodeSession>()
  private epochId = randomBytes(6).toString('hex')
  private readonly lines: Item[] = []
  private readonly deviceLines: DeviceLine[] = []
  private readonly followers = new Set<Follower>()
  private readonly saids = new Map<string, { seq: number; text: string }>()
  private readonly acted = new Map<string, Outcome>()
  readonly tasks = new Map<string, { parked: boolean; rev: number }>()
  /** The passkey ceremonies set, by id: each good once, for one act. */
  private readonly ceremonies = new Map<string, Ceremony>()
  /** Each node's journal as given, by its name: the lines held, and the chain after the last. */
  readonly feeds = new Map<string, { seq: number; h: string; lines: string[] }>()
  /** What was typed into the lane, for a test to read. */
  typed = ''
  /**
   * Whether what is said to an orchestrator begins a turn that goes on until
   * it is stopped (`interrupt`), rather than one that answers and ends: a
   * test's orchestrator thinking.
   */
  thinking = false
  /** Each orchestrator conversation's turn in flight, by the `seq` of the line that began it. */
  private readonly turns = new Map<string, number>()
  /** What each node last told of each of its lanes' agents, by lane (`doing`). */
  readonly doings = new Map<string, LaneDoing | null>()
  /** How a tool a node's agent calls is answered: by its name and words, unless a test says. */
  answerCalls: (call: ToolCall, signal?: AbortSignal) => Promise<string> = async (call) =>
    `${call.tool} said ${String(call.input.words)}`

  constructor() {
    for (const task of ['demo/one', 'demo/two']) {
      this.tasks.set(task, { parked: false, rev: 1 })
      this.write({ type: 'task_created', task, detail: { rev: 'r1' } })
    }
  }

  epoch(): string {
    return this.epochId
  }

  get seq(): number {
    return this.lines.at(-1)?.seq ?? 0
  }

  async devices(): Promise<DeviceLine[]> {
    return [...this.deviceLines]
  }

  async tellDevice(line: DeviceLine): Promise<void> {
    this.deviceLines.push(line)
  }

  /** Something happening on the server: a line on a task, as an agent's work would write. */
  happen(task = 'demo/two', urgency: Item['urgency'] = 'notable'): Item {
    const one = this.tasks.get(task)
    if (one) one.rev++
    return this.write({ type: 'task_named', task, urgency, detail: { rev: `r${one?.rev ?? 0}` } })
  }

  /** The history was lost — a restore: a new epoch, and every cursor into the old one is stale. */
  loseHistory(): void {
    this.epochId = randomBytes(6).toString('hex')
  }

  private write(line: {
    type: string
    task?: string | null
    urgency?: Item['urgency']
    actor?: string | null
    for?: string | null
    detail?: Record<string, unknown>
    message?: Item['message']
  }): Item {
    const item: Item = {
      seq: this.seq + 1,
      ts: new Date().toISOString(),
      type: line.type,
      urgency: line.urgency ?? 'routine',
      actor: line.actor ?? 'system',
      for: line.for ?? 'u_1',
      task: line.task ?? null,
      detail: line.detail ?? {},
      ...(line.message ? { message: line.message } : {}),
    }
    this.lines.push(item)
    for (const follower of this.followers) this.offer(follower, item)
    return item
  }

  private offer(follower: Follower, item: Item): void {
    if (!follower.live || item.seq <= follower.cursor) return
    if (!matches(follower.stream, follower.asker, item)) return
    follower.cursor = item.seq
    follower.deliver(this.now(item))
  }

  /**
   * A line as it is sent: with where its task stands now (`Item.now`), as a
   * real server's Tade says it, so a client can echo it as `was`. The scripted
   * world has no project revisions.
   */
  private now(item: Item): Item {
    if (item.task === null) return item
    const task = this.tasks.get(item.task)
    return { ...item, now: { task: task === undefined ? null : `r${task.rev}`, project: null } }
  }

  follow(
    asker: Asker,
    stream: StreamOf,
    after: number,
    deliver: (item: Item) => void,
    caught: (seq: number) => void,
  ): Following | string {
    if (stream.kind === 'nodes') return 'the scripted server has no nodes'
    const follower: Follower = { asker, stream, cursor: after, deliver, live: false }
    for (const item of this.lines) {
      if (item.seq <= follower.cursor || !matches(stream, asker, item)) continue
      follower.cursor = item.seq
      deliver(this.now(item))
    }
    caught(Math.max(after, follower.cursor))
    follower.live = true
    this.followers.add(follower)
    return { close: () => this.followers.delete(follower) }
  }

  async say(
    asker: Asker,
    conversation: ConversationId,
    text: string,
    key: string,
  ): Promise<{ seq: number; again: boolean } | string> {
    const before = this.saids.get(key)
    if (before)
      return before.text === text
        ? { seq: before.seq, again: true }
        : 'that key was used for other words'
    const said = this.write({
      type: 'said',
      actor: asker.user,
      for: asker.user,
      detail: { conversation, surface: 'scripted', key },
      message: { conversation, role: 'person', author: asker.user, surface: 'scripted', text },
    })
    this.saids.set(key, { seq: said.seq, text })
    if (!conversation.startsWith('orchestrator:')) return { seq: said.seq, again: false }
    if (this.turns.has(conversation)) return { seq: said.seq, again: false }
    const began = this.turn(asker.user, conversation, true)
    this.turns.set(conversation, began.seq)
    if (this.thinking) return { seq: said.seq, again: false }
    this.write({
      type: 'said_back',
      actor: `orchestrator:${asker.user}`,
      for: asker.user,
      detail: { conversation, surface: 'scripted' },
      message: {
        conversation,
        role: 'tade',
        author: `orchestrator:${asker.user}`,
        surface: 'scripted',
        text: `heard: ${text}`,
      },
    })
    this.turns.delete(conversation)
    this.turn(asker.user, conversation, false)
    return { seq: said.seq, again: false }
  }

  /** A turn of a user's orchestrator beginning or ending, as the line its conversation carries. */
  private turn(user: string, conversation: ConversationId, busy: boolean): Item {
    return this.write({
      type: TURN_TYPE,
      actor: `orchestrator:${user}`,
      for: user,
      detail: { conversation, busy },
    })
  }

  /** The turn begun at `turn` stopped, where it is the one in flight in this user's conversation. */
  async look(_asker: Asker, project: string): Promise<ProjectStanding | string> {
    return this.standings.get(project) ?? `there is no project called ${project} here`
  }

  async glance(_asker: Asker): Promise<Glance | string> {
    return this.glanced ?? 'nothing is running here that could say what waits on you'
  }

  async peek(_asker: Asker, ask: PeekAsk): Promise<PeekNow | string> {
    const peeked = this.peeked.get(ask.project)
    return peeked ? { ...peeked, task: ask.task } : `there is no project called ${ask.project} here`
  }

  async interrupt(
    asker: Asker,
    conversation: ConversationId,
    turn: number,
  ): Promise<string | null> {
    if (conversation !== `orchestrator:${asker.user}`)
      return 'a conversation with somebody else’s orchestrator is theirs alone'
    const now = this.turns.get(conversation)
    if (now === undefined) return 'nothing is in flight to stop'
    if (now !== turn) return 'that turn is over, and another has begun'
    this.turns.delete(conversation)
    this.turn(asker.user, conversation, false)
    return null
  }

  /** A ceremony for exactly one comment: this device, this task, these words, this `was` and key. */
  async prove(asker: Asker, verb: string, body: unknown): Promise<Challenge | string> {
    if (verb === 'park') return 'that one asks for no passkey: send it as it is'
    if (verb !== SCRIPTED_PROVED) return `there is no verb ${verb}`
    const call = commentOf(body)
    if (call === null) return 'malformed'
    const ceremony = randomBytes(12).toString('base64url')
    const challenge = randomBytes(16).toString('base64url')
    let press: (held: boolean) => void = () => {}
    const pressed = new Promise<boolean>((resolve) => {
      press = resolve
    })
    const until = Date.now() + CEREMONY_MS
    this.ceremonies.set(ceremony, {
      device: asker.device,
      act: actOf(asker.device, call),
      challenge,
      until,
      pressed,
      press,
    })
    return {
      ceremony,
      options: { challenge },
      at: `${SCRIPTED_PAGE}#c=${ceremony}`,
      until: new Date(until).toISOString(),
    }
  }

  /** The person pressing their passkey on the page a challenge named (`Challenge.at`). */
  press(at: string): void {
    const ceremony = /#c=([A-Za-z0-9_-]+)$/.exec(at)?.[1]
    const held = ceremony ? this.ceremonies.get(ceremony) : undefined
    held?.press(true)
  }

  /** Whether `proof` is the person's press for exactly this act: null where it is, or why not. Good once. */
  private async proved(
    asker: Asker,
    act: string,
    proof: Proof | undefined,
  ): Promise<string | null> {
    if (proof === undefined) return 'that one asks for your passkey on the very press'
    const held = this.ceremonies.get(proof.ceremony)
    if (!held || Date.now() >= held.until) return 'no challenge was set for that, or it ran out'
    if (held.device !== asker.device) return 'that challenge was set for another device'
    if (held.act !== act) {
      this.ceremonies.delete(proof.ceremony)
      return 'that challenge was set for another act'
    }
    if (proof.assertion !== undefined) {
      this.ceremonies.delete(proof.ceremony)
      const signed = (proof.assertion as { signed?: unknown } | null)?.signed
      return signed === held.challenge ? null : 'not that passkey’s answer'
    }
    // Held, still findable by the page, until the person presses or it runs out.
    const timer = setTimeout(() => held.press(false), held.until - Date.now())
    const pressed = await held.pressed
    clearTimeout(timer)
    this.ceremonies.delete(proof.ceremony)
    return pressed ? null : 'nobody pressed the passkey for that in time'
  }

  async act(
    asker: Asker,
    verb: string,
    body: unknown,
    proof?: Proof,
  ): Promise<{ outcome: Outcome | null; again: boolean; refused: string | null }> {
    if (verb === SCRIPTED_PROVED) {
      const call = commentOf(body)
      if (call === null) return { outcome: null, again: false, refused: 'malformed' }
      const refused = await this.proved(asker, actOf(asker.device, call), proof)
      if (refused !== null) return { outcome: null, again: false, refused }
      const task = this.tasks.get(call.task)
      const outcome: Outcome = !task
        ? { did: false, rev: 'gone', said: 'there is no such task' }
        : call.was !== `r${task.rev}`
          ? {
              did: false,
              rev: `r${task.rev}`,
              said: 'the task moved on since your screen showed it',
            }
          : { did: true, rev: `r${task.rev}`, said: 'commented' }
      if (outcome.did)
        this.write({
          type: 'web_did',
          task: call.task,
          actor: asker.user,
          detail: { verb, device: asker.device, rev: outcome.rev },
        })
      return { outcome, again: false, refused: null }
    }
    const call = body as { task?: unknown; was?: unknown; key?: unknown; parked?: unknown } | null
    const fields = new Set(['task', 'was', 'key', 'rev', 'parked'])
    if (
      verb !== 'park' ||
      Object.keys(call ?? {}).some((field) => !fields.has(field)) ||
      typeof call?.task !== 'string' ||
      typeof call.was !== 'string' ||
      typeof call.key !== 'string' ||
      typeof call.parked !== 'boolean'
    )
      return { outcome: null, again: false, refused: 'malformed' }
    const before = this.acted.get(call.key)
    if (before) return { outcome: before, again: true, refused: null }
    const task = this.tasks.get(call.task)
    let outcome: Outcome
    if (!task) outcome = { did: false, rev: 'gone', said: 'there is no such task' }
    else if (call.was !== `r${task.rev}`)
      outcome = {
        did: false,
        rev: `r${task.rev}`,
        said: 'the task moved on since your screen showed it',
      }
    else {
      task.parked = call.parked
      task.rev++
      outcome = { did: true, rev: `r${task.rev}`, said: call.parked ? 'parked' : 'picked back up' }
      this.write({
        type: 'web_did',
        task: call.task,
        actor: asker.user,
        detail: { verb, device: asker.device, rev: outcome.rev },
      })
    }
    this.acted.set(call.key, outcome)
    return { outcome, again: false, refused: null }
  }

  node(asker: Asker, session: NodeSession): () => void {
    this.nodes.set(asker.device, session)
    return () => {
      if (this.nodes.get(asker.device) === session) this.nodes.delete(asker.device)
    }
  }

  /**
   * A node's journal, held by the feed rules at their plainest: a batch follows
   * the copy exactly, with the chain its lines make (`sha256(h ‖ '\n' ‖ line)`),
   * or it is refused with where the copy ends.
   */
  async take(node: { device: string; name: string }, batch: FeedBatch): Promise<FeedTaken> {
    const held = this.feeds.get(node.name) ?? { seq: 0, h: '0'.repeat(64), lines: [] }
    const want = { seq: held.seq, h: held.h }
    if (batch.after !== held.seq || batch.h !== held.h)
      return {
        refused: `the batch follows line ${batch.after}, and the copy holds up to ${held.seq}`,
        want,
      }
    let h = held.h
    let seq = held.seq
    for (const line of batch.lines) {
      const at = (JSON.parse(line) as { seq?: unknown }).seq
      if (typeof at !== 'number' || at <= seq) return { refused: 'a line is out of order', want }
      h = createHash('sha256').update(h).update('\n').update(line).digest('hex')
      seq = at
    }
    if (batch.lines.length > 0 && (seq !== batch.to.seq || h !== batch.to.h))
      return { refused: 'the chain the batch says it ends at is not the one its lines make', want }
    this.feeds.set(node.name, { seq, h, lines: [...held.lines, ...batch.lines] })
    return { took: batch.lines.length, held: { seq, h } }
  }

  doing(_node: { device: string; name: string }, lane: string, now: LaneDoing | null): void {
    this.doings.set(lane, now)
  }

  /** A node's agent's tool, run only for a run its node said is on that lane. */
  async call(
    _node: { device: string; name: string },
    call: ToolCall,
    signal?: AbortSignal,
  ): Promise<Called> {
    if (this.doings.get(call.lane)?.run !== call.run)
      return { ok: false, text: `no node said ${call.run} runs on ${call.lane}` }
    try {
      return { ok: true, text: await this.answerCalls(call, signal) }
    } catch (cause) {
      return { ok: false, text: (cause as Error).message }
    }
  }

  async terminal(
    _asker: Asker,
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<import('./serve.ts').TerminalSide | string> {
    if (lane !== SCRIPTED_LANE) return `there is no lane ${lane}`
    queueMicrotask(() => bytes(new TextEncoder().encode(`$ ${mode}ing ${lane}\r\n`)))
    let open = true
    return {
      write: (data) => {
        if (!open) return
        const text = new TextDecoder().decode(data)
        this.typed += text
        bytes(new TextEncoder().encode(text))
        if (text.includes('\u0004')) {
          open = false
          ended('the lane exited')
        }
      },
      resize: () => {},
      close: () => {
        open = false
      },
    }
  }
}

/** A scripted comment's body, or null where it is not one. */
function commentOf(
  body: unknown,
): { task: string; was: string; key: string; words: string } | null {
  const call = body as Record<string, unknown> | null
  if (
    typeof call !== 'object' ||
    call === null ||
    Object.keys(call).some((field) => !['task', 'was', 'key', 'words'].includes(field)) ||
    typeof call.task !== 'string' ||
    typeof call.was !== 'string' ||
    typeof call.key !== 'string' ||
    typeof call.words !== 'string'
  )
    return null
  return { task: call.task, was: call.was, key: call.key, words: call.words }
}

/** What one press is good for: this device, this comment, what the screen showed, this key. */
function actOf(device: string, call: { task: string; was: string; key: string; words: string }) {
  return [device, SCRIPTED_PROVED, call.task, call.words, call.was, call.key].join('\n')
}

/** Which lines a stream carries, in the scripted backend: by kind, and the user's own. */
function matches(stream: StreamOf, asker: Asker, item: Item): boolean {
  if (item.for !== null && item.for !== asker.user) return false
  switch (stream.kind) {
    case 'tasks':
      return item.task !== null
    case 'task':
      return item.task === stream.task
    case 'conversation':
      return (
        item.message?.conversation === stream.conversation ||
        (item.type === TURN_TYPE && item.detail.conversation === stream.conversation)
      )
    case 'conversations':
      return item.message !== undefined
    case 'usage':
      return item.type === 'usage'
    case 'nodes':
      return false
  }
}

/** A scripted server listening on loopback, which can be restarted over the same state. */
export class ScriptedServer {
  readonly backend = new ScriptedBackend()
  private server: LinkServer | null = null
  port = 0

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  get link(): LinkServer {
    if (!this.server) throw new Error('the scripted server is not running')
    return this.server
  }

  /** Listen on loopback: a new port the first time, the same one after a restart. */
  async start(): Promise<void> {
    this.server = await LinkServer.open({ backend: this.backend })
    this.port = await this.server.listen(this.port)
  }

  async restart(): Promise<void> {
    await this.stop()
    await this.start()
  }

  async stop(): Promise<void> {
    await this.server?.close()
    this.server = null
  }
}
