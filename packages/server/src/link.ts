import { appendFile, open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import type { Where } from '@tade/journal-index-core'
import type { ConversationId, Item, StreamOf } from '@tade/protocol/frames'
import type {
  Asker,
  BackendCapabilities,
  DeviceLine,
  Following,
  LinkBackend,
  TerminalSide,
} from '@tade/protocol/serve'
import type { ServerActs } from './acting.ts'
import { CONVERSATION_TYPES, type Conversations, conversationOf, partsOf } from './conversations.ts'

// Tade Server's end of `tade/1` (design §8.4, §8.5): the protocol's
// `LinkBackend` over the server's journal, its conversations, its acts and its
// lanes. Everything a stream carries is a line of the one journal, read by
// cursor through `Journal.follow` — subscribe first, then the backlog, then
// deduplicated by seq — so a stream has no gap and no repeat whatever is
// written while it catches up.
//
// **The epoch is the home's** (`server.json`): it survives a restart and
// changes only when the journal's history is lost (`bumpEpoch`), so a device
// that comes back resumes rather than starting over (the pairing spike's
// §2.3 #3).
//
// **Who sees what** (§8.5): a user's orchestrator conversation is theirs
// alone; a task's agent conversation and its thread are everybody's who can
// see its project, which in personal mode is the one user.

/** Where the devices are told, one line each: linked, revoked. */
export const devicesPath = (home: string) => join(home, 'devices.jsonl')

/** A lane's terminal, as whatever runs lanes on the server hands one over. */
export interface Lanes {
  open(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<TerminalSide | string>
}

/** Where a device's words were said, as a conversation marks them. */
export const SURFACE_OF: Record<Asker['kind'], string> = {
  local: 'local',
  browser: 'desk',
  phone: 'phone',
  node: 'node',
}

/** Why there are no terminals yet, where nothing runs lanes. */
export const NO_LANES =
  'the server runs no lanes yet: agents run in sandboxes, which arrive with the node agent'

/** What a stream is, as a read of the journal: an index range, and what the index cannot ask. */
export function readingOf(
  stream: StreamOf,
  user: string,
): { where: Where; keep: (event: TadeEvent) => boolean } | string {
  switch (stream.kind) {
    case 'tasks':
      return { where: {}, keep: (event) => event.task !== null }
    case 'task':
      return { where: { task: stream.task }, keep: () => true }
    case 'usage':
      return { where: { types: ['usage'] }, keep: () => true }
    case 'nodes':
      return 'there are no nodes on this server yet: they arrive in phase 5'
    case 'conversations':
      return {
        where: { types: CONVERSATION_TYPES },
        keep: (event) => {
          const conversation = conversationOf(event)
          if (conversation === null) return false
          const parts = partsOf(conversation)
          return parts.kind !== 'orchestrator' || parts.user === user
        },
      }
    case 'conversation': {
      const conversation: ConversationId = stream.conversation
      const parts = partsOf(conversation)
      if (parts.kind === 'orchestrator') {
        if (parts.user !== user)
          return 'a conversation with somebody else’s orchestrator is theirs alone'
        return {
          where: { for: user, types: CONVERSATION_TYPES },
          keep: (event) => conversationOf(event) === conversation,
        }
      }
      return {
        where: { task: parts.task, types: CONVERSATION_TYPES },
        keep: (event) => conversationOf(event) === conversation,
      }
    }
  }
}

/** A journal line as a stream carries it: the words a person said are the message's, not the detail's. */
export function itemOf(event: TadeEvent, message: Item['message']): Item {
  const { text: _text, digest: _digest, ...detail } = event.detail
  return {
    seq: event.seq,
    ts: event.ts,
    type: event.type,
    urgency: event.urgency,
    actor: event.actor ?? null,
    for: event.for ?? null,
    task: event.task,
    detail: event.type === 'said' ? detail : event.detail,
    ...(message === undefined ? {} : { message }),
  }
}

export interface ServerBackendOptions {
  home: string
  epoch: () => string
  follow: (opts: {
    after: number
    where: Where
    deliver: (event: TadeEvent) => Promise<void>
    caught: (cursor: number) => void
  }) => { close(): void }
  conversations: Conversations
  acts: ServerActs
  lanes?: Lanes
  noted?: LinkBackend['noted']
}

export class ServerBackend implements LinkBackend {
  readonly name = 'server'
  readonly capabilities: BackendCapabilities
  private readonly opts: ServerBackendOptions

  constructor(opts: ServerBackendOptions) {
    this.opts = opts
    this.capabilities = {
      says: true,
      acts: true,
      terminal: opts.lanes !== undefined,
      why: opts.lanes === undefined ? { terminal: NO_LANES } : {},
    }
    if (opts.noted) this.noted = opts.noted
  }

  noted?: LinkBackend['noted']

  epoch(): string {
    return this.opts.epoch()
  }

  async devices(): Promise<DeviceLine[]> {
    const text = await readFile(devicesPath(this.opts.home), 'utf8').catch(
      (cause: NodeJS.ErrnoException) => {
        if (cause.code === 'ENOENT') return ''
        throw cause
      },
    )
    const lines: DeviceLine[] = []
    for (const one of text.split('\n')) {
      if (one.trim() === '') continue
      try {
        lines.push(JSON.parse(one) as DeviceLine)
      } catch {
        // A torn last line after a crash: the device it began is not linked, and polls again.
      }
    }
    return lines
  }

  /** Told before anybody is answered: on the disk, synced. */
  async tellDevice(line: DeviceLine): Promise<void> {
    const path = devicesPath(this.opts.home)
    await appendFile(path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
    const handle = await open(path, 'r')
    try {
      await handle.datasync()
    } finally {
      await handle.close()
    }
  }

  follow(
    asker: Asker,
    stream: StreamOf,
    after: number,
    deliver: (item: Item) => void,
    caught: (seq: number) => void,
  ): Following | string {
    const reading = readingOf(stream, asker.user)
    if (typeof reading === 'string') return reading
    return this.opts.follow({
      after,
      where: reading.where,
      deliver: async (event) => {
        if (!reading.keep(event)) return
        deliver(itemOf(event, await this.opts.conversations.messageOf(event)))
      },
      caught,
    })
  }

  say(
    asker: Asker,
    conversation: ConversationId,
    text: string,
    key: string,
  ): Promise<{ seq: number; again: boolean } | string> {
    return this.opts.conversations.say(conversation, text, {
      user: asker.user,
      surface: SURFACE_OF[asker.kind],
      key,
      device: asker.device,
    })
  }

  act(asker: Asker, verb: string, body: unknown) {
    return this.opts.acts.act(asker, verb, body)
  }

  async terminal(
    _asker: Asker,
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): Promise<TerminalSide | string> {
    if (!this.opts.lanes) return NO_LANES
    return this.opts.lanes.open(lane, mode, bytes, ended)
  }
}
