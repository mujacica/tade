import { randomBytes } from 'node:crypto'
import type { FrozenTade } from '@tade/extensions-core'
import { startOf, travelling } from '@tade/protocol/backlog'
import {
  backlogMost,
  type Item,
  Item as ItemSchema,
  MAX_FRAME,
  type StreamOf,
  TOOL_TYPE,
  TURN_TYPE,
} from '@tade/protocol/frames'
import { fitGlance, Glance } from '@tade/protocol/glance'
import {
  type Asker,
  type BackendCapabilities,
  type DeviceLine,
  type Following,
  type LinkBackend,
  LinkServer,
} from '@tade/protocol/serve'
import { fitStanding, ProjectStanding } from '@tade/protocol/standing'

// A frozen copy of this machine's Tade, served by a throwaway `tade/1`: what
// the done-gate points a phone app at while it shoots it. On 27 Dec the
// installed app scrolled for fifteen seconds on opening the orchestrator and
// said 404 on connect, against the person's own 50-odd tasks and their long
// conversation; against the scripted fixture's handful neither showed. So the
// gate serves what a device would read of this machine now — its glance, each
// project's standing and the newest lines its streams carry, as Away says them
// (`ExtensionWorkbench.frozen`) — and the app is shot against that.
//
// **Only reads, and only this copy.** Every verb, word said and terminal is
// refused in words, so nothing the app presses while it is shot reaches the
// person's real Tade: the copy is a photograph, not a door. It listens on
// loopback, links any device that asks at once (the simulator's app has no
// person to approve it, and nothing it links to holds anything to protect but
// the copy), and is closed when the run ends. Its devices are held in memory
// and die with it.
//
// What it serves is read against the protocol's own schemas first: a copy a
// client could not parse ends the client's socket, so a part that does not
// read is dropped and named (`unread`) rather than served.

/** What the copy offers: reads, and nothing that changes anything. */
const FROZEN_CAPABILITIES: BackendCapabilities = {
  says: false,
  acts: false,
  terminal: false,
  glances: true,
  looks: true,
  places: true,
  limits: true,
  spend: true,
  machine: true,
  checkRows: true,
  inboxSays: true,
  why: {
    says: 'this is a frozen copy of a Tade for a screenshot: nothing said here reaches anybody',
    acts: 'this is a frozen copy of a Tade for a screenshot: nothing pressed here changes anything',
    terminal: 'this is a frozen copy of a Tade for a screenshot: it has no terminals',
  },
}

/** Why a verb is refused, in the words a device shows. */
export const FROZEN_REFUSED =
  'this is a frozen copy of a Tade for a screenshot: nothing pressed here changes anything'

/** The copy read against the protocol, with what did not read named. */
export interface FrozenRead {
  glance: Glance | string
  standings: ReadonlyMap<string, ProjectStanding>
  lines: Item[]
  /** Each part that did not read, in a clause. */
  unread: string[]
}

/** The copy, read against the protocol's schemas: a part that does not read is named, never served. */
export function frozenRead(copy: FrozenTade): FrozenRead {
  const unread: string[] = []
  let glance: Glance | string
  if (typeof copy.glance === 'string') glance = copy.glance
  else {
    const read = Glance.safeParse(copy.glance)
    if (read.success) glance = fitGlance(read.data, MAX_FRAME - 1024)
    else {
      glance = 'the copy’s glance did not read'
      unread.push(`its glance (${issueOf(read.error)})`)
    }
  }
  const standings = new Map<string, ProjectStanding>()
  for (const [project, said] of Object.entries(copy.standings)) {
    if (typeof said === 'string') continue
    const read = ProjectStanding.safeParse(said)
    if (read.success && read.data.project === project)
      standings.set(project, fitStanding(read.data, MAX_FRAME - 1024))
    else
      unread.push(
        `${project}’s standing (${read.success ? 'about another project' : issueOf(read.error)})`,
      )
  }
  const lines: Item[] = []
  let dropped = 0
  for (const one of copy.lines) {
    const read = ItemSchema.safeParse(one)
    if (read.success) lines.push(read.data)
    else dropped++
  }
  if (dropped > 0) unread.push(`${dropped} journal ${dropped === 1 ? 'line' : 'lines'}`)
  lines.sort((a, b) => a.seq - b.seq)
  return { glance, standings, lines, unread }
}

function issueOf(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string {
  const issue = error.issues[0]
  return `${issue?.path.map(String).join('.') ?? ''} ${issue?.message ?? ''}`.trim().slice(0, 160)
}

/** Which lines a stream carries: by kind, and the user's own (the scripted backend's rule). */
export function carries(stream: StreamOf, asker: Asker, item: Item): boolean {
  if (item.for !== null && item.for !== asker.user) return false
  switch (stream.kind) {
    case 'tasks':
      return item.task !== null
    case 'task':
      return item.task === stream.task
    case 'conversation':
      return (
        item.message?.conversation === stream.conversation ||
        ((item.type === TURN_TYPE || item.type === TOOL_TYPE) &&
          item.detail.conversation === stream.conversation)
      )
    case 'conversations':
      return item.message !== undefined
    case 'usage':
      return item.type === 'usage'
    case 'nodes':
      return false
  }
}

/** The copy as a `tade/1` backend: it answers reads from the copy and refuses everything else. */
export class FrozenBackend implements LinkBackend {
  readonly name = 'frozen'
  readonly capabilities = FROZEN_CAPABILITIES
  private readonly copy: FrozenRead
  private readonly epochId = randomBytes(6).toString('hex')
  private readonly deviceLines: DeviceLine[] = []
  /** When a device last asked for anything: what tells the shooter the app has drawn. */
  askedAt = 0
  private readonly clock: () => number

  constructor(read: FrozenRead, clock: () => number = Date.now) {
    this.copy = read
    this.clock = clock
  }

  epoch(): string {
    return this.epochId
  }

  async devices(): Promise<DeviceLine[]> {
    return [...this.deviceLines]
  }

  async tellDevice(line: DeviceLine): Promise<void> {
    this.deviceLines.push(line)
  }

  follow(
    asker: Asker,
    stream: StreamOf,
    after: number,
    deliver: (item: Item) => void,
    caught: (seq: number) => void,
    cut: () => void,
  ): Following | string {
    this.askedAt = this.clock()
    if (stream.kind === 'nodes') return 'a frozen copy holds no nodes'
    if (
      stream.kind === 'conversation' &&
      stream.conversation.startsWith('orchestrator:') &&
      stream.conversation !== `orchestrator:${asker.user}`
    )
      return 'a conversation with somebody else’s orchestrator is theirs alone'
    const lines = this.copy.lines
    // A `tasks` or `usage` stream hands over at most its newest `most` lines, as a real Tade does.
    const most = backlogMost(stream)
    const from =
      most === null
        ? after
        : startOf(
            after,
            most,
            lines
              .filter((item) => item.seq > after)
              .reverse()
              .map((item) => {
                const kept = carries(stream, asker, item)
                return { seq: item.seq, kept, bytes: kept ? travelling(item) : 0 }
              }),
            false,
          )
    if (from > after && after > 0) cut()
    for (const item of lines) {
      if (item.seq <= from || !carries(stream, asker, item)) continue
      deliver(item)
    }
    // Frozen: nothing comes after the backlog, so the stream is caught up and stays so.
    caught(lines.at(-1)?.seq ?? 0)
    return { close: () => {} }
  }

  async say(): Promise<string> {
    this.askedAt = this.clock()
    return FROZEN_CAPABILITIES.why.says ?? FROZEN_REFUSED
  }

  async glance(): Promise<Glance | string> {
    this.askedAt = this.clock()
    return this.copy.glance
  }

  async look(_asker: Asker, project: string): Promise<ProjectStanding | string> {
    this.askedAt = this.clock()
    return this.copy.standings.get(project) ?? `the copy holds nothing about ${project}`
  }

  async act(): Promise<{ outcome: null; again: false; refused: string }> {
    this.askedAt = this.clock()
    return { outcome: null, again: false, refused: FROZEN_REFUSED }
  }

  async terminal(): Promise<string> {
    return FROZEN_CAPABILITIES.why.terminal ?? FROZEN_REFUSED
  }
}

/** A frozen copy listening on loopback, until it is closed. */
export interface FrozenServer {
  /** Where a device dials it: `http://127.0.0.1:<port>`. */
  origin: string
  backend: FrozenBackend
  /** What of the copy did not read, and was left out. */
  unread: readonly string[]
  /** What went wrong while it served — a device it could not let in — for the run's verdict. */
  troubles: readonly string[]
  close(): Promise<void>
}

/** How often a code waiting is let in: a simulator's app polls every few seconds. */
const LET_IN_MS = 200

/**
 * Serve a copy on loopback, at a port of its own. Every device that asks for a
 * code is let in at once, as the person's own: the copy has no person to ask.
 */
export async function serveFrozen(
  copy: FrozenTade,
  clock: () => number = Date.now,
): Promise<FrozenServer> {
  const read = frozenRead(copy)
  const backend = new FrozenBackend(read, clock)
  const waiting = new Set<string>()
  const server = await LinkServer.open({
    backend,
    clock,
    asked: (code) => {
      waiting.add(code)
    },
    // Any request at all is the app asking: linking and signing in come before the first read.
    admit: () => {
      backend.askedAt = clock()
      return true
    },
  })
  const port = await server.listen(0, '127.0.0.1')
  const troubles: string[] = []
  const letIn = setInterval(() => {
    for (const code of [...waiting]) {
      waiting.delete(code)
      void server
        .claim(code)
        ?.finish(true)
        .catch((err: unknown) => {
          troubles.push(`a device could not be let in: ${String(err).slice(0, 160)}`)
        })
    }
  }, LET_IN_MS)
  letIn.unref()
  return {
    origin: `http://127.0.0.1:${port}`,
    backend,
    unread: read.unread,
    troubles,
    close: async () => {
      clearInterval(letIn)
      await server.close()
    },
  }
}
