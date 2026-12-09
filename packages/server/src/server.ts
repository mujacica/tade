import { rm } from 'node:fs/promises'
import type { Server as NetServer } from 'node:net'
import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import {
  DEFAULT_INDEX,
  type Given,
  HeldFeeds,
  Journal,
  type JournalOptions,
  openIndex,
  type Taken,
} from '@tade/journal'
import type { JournalIndex } from '@tade/journal-index-core'
import { type HomeLock, lockHome } from '@tade/workbench/lock'
import {
  ensurePeople,
  ensureServerFile,
  indexPath,
  isActor,
  journalDir,
  machinesDir,
  makeHome,
  type People,
  type ServerFile,
  socketPath,
  USER_ID,
} from './home.ts'
import { ServerNotes } from './notes.ts'
import { listen } from './socket.ts'

// `tade server`'s core: a Tade home with people in it, held by one process.
//
// It holds the home as the window does (`tade.lock`), so there is one writer of
// its journal; opens the journal's index through the registry (`openIndex`),
// the nodes' journals it holds as feeds (`HeldFeeds`) and the journal itself
// over both; keeps who it is and its epoch across restarts (`server.json`) and
// who uses it (`people.yaml`); and listens on a local socket for lines other
// processes on this machine hand the writer. Everything else the server does —
// orchestrators, the protocol, sandboxes — is built on these.

/** What `tade server run` serves today, said first in its log. */
export const SERVES =
  'the journal in sealed segments with one writer, its index, the nodes’ journals held as feeds, and notes per user'

/** What it does not serve yet, said beside it, because a person reading the log is deciding whether it is enough. */
export const NOT_YET =
  'Not served yet: the orchestrators, the tade/1 protocol and the desk, sandboxes and the node agent, which are phase 1’s other parts.'

export interface ServerOptions {
  home: string
  /** The journal index by its registry name; SQLite unless said. */
  index?: string
  /** A made index, for a test: used as it is, and closed with the server. */
  makeIndex?: () => JournalIndex
  /** Listen on the local socket; on unless a test says not. */
  socket?: boolean
  /** The journal's batch, segment size and ring, for a test. */
  journal?: Pick<JournalOptions, 'batch' | 'maxSegmentBytes' | 'ring'>
  clock?: () => number
  version?: string
  /**
   * Where what could not even be written down is said: the journal refusing a
   * warning about the journal. Standard error unless said, which is the log
   * `tade server run` writes and systemd keeps.
   */
  trouble?: (message: string) => void
}

const words = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export class Server {
  readonly home: string
  readonly identity: ServerFile
  readonly journal: Journal
  readonly feeds: HeldFeeds
  readonly notes: ServerNotes
  readonly index: JournalIndex
  private people: People
  private readonly lock: HomeLock
  private readonly trouble: (message: string) => void
  private listener: NetServer | null = null
  private compaction: NodeJS.Timeout | null = null
  private closing: Promise<void> | null = null

  private constructor(parts: {
    home: string
    identity: ServerFile
    people: People
    journal: Journal
    feeds: HeldFeeds
    index: JournalIndex
    lock: HomeLock
    trouble: (message: string) => void
  }) {
    this.home = parts.home
    this.identity = parts.identity
    this.people = parts.people
    this.journal = parts.journal
    this.feeds = parts.feeds
    this.index = parts.index
    this.lock = parts.lock
    this.trouble = parts.trouble
    this.notes = new ServerNotes(parts.home, () => this.people)
  }

  /** The users the server has; in personal mode, its owner. */
  get users(): People {
    return this.people
  }

  /** The one user who owns it. */
  get owner(): string {
    return this.people.users.find((one) => one.role === 'owner')!.id
  }

  /**
   * Open the server's home and hold it. Refused while another process holds
   * it (`HomeBusyError`), and everything it opened is let go of again where
   * any step fails.
   */
  static async open(opts: ServerOptions): Promise<Server> {
    const unnarrowed = await makeHome(opts.home)
    const lock = await lockHome(opts.home)
    const opened: Array<() => Promise<unknown>> = [() => lock.release()]
    try {
      const clock = opts.clock ?? Date.now
      const { file: identity, made } = await ensureServerFile(opts.home, clock())
      const people = await ensurePeople(opts.home)
      const said: string[] = []
      if (unnarrowed) said.push(unnarrowed)
      let index: JournalIndex
      if (opts.makeIndex) index = opts.makeIndex()
      else {
        const name = opts.index ?? DEFAULT_INDEX
        try {
          index = openIndex(name, { path: indexPath(opts.home) })
        } catch (cause) {
          // Derived and always safe to delete: one that will not open is built again.
          for (const end of ['', '-wal', '-shm'])
            await rm(`${indexPath(opts.home)}${end}`, { force: true })
          index = openIndex(name, { path: indexPath(opts.home) })
          said.push(
            `the journal's index would not open (${cause instanceof Error ? cause.message : String(cause)}), so it was built again`,
          )
        }
      }
      opened.unshift(() => index.close())
      const feeds = new HeldFeeds({ root: machinesDir(opts.home), index, clock })
      opened.unshift(() => feeds.close())
      await feeds.openAll()
      const trouble = opts.trouble ?? ((message: string) => process.stderr.write(`${message}\n`))
      const journal = await Journal.open({
        dir: journalDir(opts.home),
        trouble,
        index,
        held: (origin) => feeds.filesOf(origin),
        clock,
        ...opts.journal,
      })
      opened.unshift(() => journal.close())
      feeds.heardBy(journal)
      const server = new Server({
        home: opts.home,
        identity,
        people,
        journal,
        feeds,
        index,
        lock,
        trouble,
      })
      for (const message of said)
        await journal.append({ type: 'warning', actor: 'system', detail: { message } })
      await journal.append({
        type: 'tade_opened',
        actor: 'system',
        detail: {
          server: identity.id,
          epoch: identity.epoch.id,
          new: made,
          mode: identity.mode,
          pid: process.pid,
          version: opts.version ?? null,
          index: index.name,
          segments: journal.segments.length,
          nodes: (await feeds.list()).length,
          users: people.users.length,
        },
      })
      if (opts.socket !== false) {
        server.listener = await listen(socketPath(opts.home), {
          hello: async () => ({
            server: identity.id,
            epoch: identity.epoch,
            seq: journal.seq,
            pid: process.pid,
          }),
          append: async (event) => {
            const written = await server.append(event)
            return { seq: written.seq }
          },
          take: async (given) => ({ taken: await server.take(given) }),
        })
      }
      server.compactLater()
      return server
    } catch (cause) {
      // What would not let go is said beside why it was being let go of, never instead.
      const left: unknown[] = []
      for (const close of opened) await close().catch((also: unknown) => left.push(also))
      if (left.length === 0) throw cause
      throw new AggregateError(
        [cause, ...left],
        `${words(cause)}; and letting go of what was opened failed too: ${left.map(words).join('; ')}`,
      )
    }
  }

  /**
   * Write one line. Its actor and owner are checked, because the journal is
   * what "whose was this" is read from: an actor is somebody a line may name,
   * and a line is for a user this server has.
   */
  append(input: EventInput): Promise<TadeEvent> {
    if (input.actor != null && !isActor(input.actor)) {
      return Promise.reject(
        new Error(`${JSON.stringify(input.actor)} is not somebody a line may say caused it`),
      )
    }
    if (input.for != null) {
      if (!USER_ID.test(input.for) || !this.people.users.some((one) => one.id === input.for)) {
        return Promise.reject(
          new Error(`${JSON.stringify(input.for)} is not somebody who uses this server`),
        )
      }
    }
    return this.journal.append(input)
  }

  /** Take a batch of a node's journal, and write down what was set aside where anything was. */
  async take(given: Given): Promise<Taken> {
    const taken = await this.feeds.take(given)
    if (taken.setAside) {
      await this.journal.append({
        type: 'feed_forked',
        actor: `node:${given.node}`,
        detail: {
          node: given.node,
          epoch: given.epoch.id,
          kept: taken.setAside,
          why:
            'refused' in taken
              ? taken.refused
              : 'the node began a new epoch; its old one is kept beside it',
        },
      })
    }
    return taken
  }

  /**
   * Compact sealed segments now and then, at the lowest priority anything
   * here has: never in the way of an append. What goes wrong is a warning.
   */
  private compactLater(): void {
    const run = () => {
      void this.journal.compactSealed().catch((cause: unknown) =>
        this.journal
          .append({
            type: 'warning',
            actor: 'system',
            detail: {
              message: `the journal's sealed segments were not compacted: ${words(cause)}`,
            },
          })
          .catch((also: unknown) =>
            this.trouble(
              `the journal's sealed segments were not compacted (${words(cause)}), and the journal would not take a warning saying so: ${words(also)}`,
            ),
          ),
      )
    }
    const first = setTimeout(run, 60_000)
    first.unref()
    this.compaction = setInterval(run, 60 * 60_000)
    this.compaction.unref()
    this.compactionFirst = first
  }

  private compactionFirst: NodeJS.Timeout | null = null

  /** Let go of everything, in the reverse of how it was opened, and the home last. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      if (this.compaction) clearInterval(this.compaction)
      if (this.compactionFirst) clearTimeout(this.compactionFirst)
      const listener = this.listener
      if (listener) await new Promise<void>((resolve) => listener.close(() => resolve()))
      await rm(socketPath(this.home), { force: true })
      await this.journal
        .append({ type: 'tade_closing', actor: 'system', detail: { server: this.identity.id } })
        .catch((cause: unknown) =>
          this.trouble(
            `the journal would not take the line saying the server closed: ${words(cause)}`,
          ),
        )
      try {
        await this.journal.close()
        await this.feeds.close()
        await this.index.close()
      } finally {
        await this.lock.release()
      }
    })()
    return this.closing
  }
}
