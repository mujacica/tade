import { join } from 'node:path'
import type { MachineLink } from '@tade/app/machines'
import type { ServerActed, ServerHeld, ServerLine, ServerSource } from '@tade/app/servers'
import { serverDir } from '@tade/core/home'
import type { LinkClient } from '@tade/protocol/client'
import type { Item } from '@tade/protocol/frames'
import { clientOf, type LinkedServer, listLinked, StreamCopy } from '@tade/protocol/linked'

// The window's linked servers (design §8.4, §8.5), read over `tade/1`: the one
// place that speaks the protocol for the window, which only folds what it is
// handed (`@tade/app/servers`). Every server this machine linked to with
// `tade server link` is read on its `tasks` stream — first the copy this
// machine kept under `servers/<name>/streams/`, so what it last read shows
// while it is offline, then live from that copy's cursor, each line added to
// the copy as it comes. A copy, never a second truth: a `resync` throws it
// away and the stream is read again from its start.
//
// **And its verbs are asked here** (`act`), over the same client: a verb that
// wants the person's passkey on the press through `actPressedAt`, whose page
// the window opens. What an act's answer says a task or project stands at is
// held (`told`) until a newer line about it says where it stands now.

/** The stream the window reads of each server. */
const STREAM = 'tasks'

/** The most lines held in memory per server: the copy on disk keeps every one. */
export const MOST_LINES = 20_000

const LINK_OF: Record<string, MachineLink> = {
  connecting: 'linking',
  open: 'live',
  offline: 'down',
  revoked: 'ended',
  closed: 'ended',
}

interface One {
  name: string
  link: MachineLink
  said: string | null
  asOf: number | null
  lines: ServerLine[]
  /** Where an act's answer said a task or project stands, newer than any line about it. */
  told: Map<string, string>
  client: LinkClient | null
  close: () => Promise<void>
}

/** The project half of a task id. */
const projectOf = (task: string): string => task.slice(0, Math.max(0, task.indexOf('/')))

/** The servers linked under `<home>/servers`, read for the window. */
export function linkedServers(
  home: string,
  opts: { list?: (dir: string) => Promise<LinkedServer[]>; now?: () => number } = {},
): ServerSource {
  const now = opts.now ?? Date.now
  const list = opts.list ?? listLinked
  const all: One[] = []
  let shown: readonly ServerHeld[] = []
  let dirty = false
  let closed = false
  let changed: () => void = () => {}
  const moved = () => {
    dirty = true
    changed()
  }

  const read = async (server: LinkedServer): Promise<void> => {
    const copy = new StreamCopy(serverDir(home, server.name), STREAM)
    const one: One = {
      name: server.name,
      link: 'linking',
      said: null,
      asOf: null,
      lines: [],
      told: new Map(),
      client: null,
      close: async () => {},
    }
    all.push(one)
    moved()
    const keep = (item: Item) => {
      one.lines.push(item)
      if (one.lines.length > MOST_LINES) one.lines.splice(0, one.lines.length - MOST_LINES)
      // A line that says where its task stands is newer than any answer before it.
      if (item.task !== null && item.now !== undefined) {
        one.told.delete(item.task)
        one.told.delete(projectOf(item.task))
      }
    }
    let before: Awaited<ReturnType<StreamCopy['read']>>
    try {
      before = await copy.read()
    } catch (err) {
      // A copy that cannot be read is read again from the server, from its start.
      before = { items: [], cursor: null }
      one.said = `its copy here could not be read: ${(err as Error).message}`
    }
    for (const item of before.items) keep(item)
    moved()
    if (closed) return
    const client = clientOf(server, {
      onState: (state, why) => {
        one.link = LINK_OF[state] ?? 'down'
        one.said = state === 'open' ? null : (why ?? one.said)
        if (state === 'open') one.asOf = now()
        moved()
      },
    })
    one.client = client
    let writes = Promise.resolve()
    const write = (step: () => Promise<void>) => {
      writes = writes.then(step).catch((err: Error) => {
        one.said = `its copy here could not be written: ${err.message}`
        moved()
      })
    }
    const sub = client.subscribe(STREAM, before.cursor, {
      item: (item, at) => {
        keep(item)
        one.asOf = now()
        write(() => copy.add(item, at))
        moved()
      },
      caught: (at) => {
        one.asOf = now()
        write(() => copy.at(at))
        moved()
      },
      resync: () => {
        one.lines = []
        write(() => copy.forget())
        moved()
      },
      refused: (why) => {
        one.said = `it would not serve its tasks: ${why}`
        moved()
      },
    })
    one.close = async () => {
      sub.close()
      await client.close()
      await writes
    }
    client.connect()
  }

  return {
    open(onChange) {
      changed = onChange
      void list(join(home, 'servers'))
        .then((servers) => Promise.all(servers.map((server) => read(server))))
        .catch((err: Error) => {
          // Said on a row of its own, since no server can be named.
          all.push({
            name: 'servers',
            link: 'down',
            said: `the linked servers could not be read: ${err.message}`,
            asOf: null,
            lines: [],
            told: new Map(),
            client: null,
            close: async () => {},
          })
          moved()
        })
    },
    held() {
      if (dirty) {
        dirty = false
        shown = all.map((one) => ({
          name: one.name,
          link: one.link,
          said: one.said,
          asOf: one.asOf,
          lines: [...one.lines],
          told: new Map(one.told),
        }))
      }
      return shown
    },
    async act(name, verb, body, press): Promise<ServerActed> {
      const one = all.find((server) => server.name === name)
      if (!one?.client) throw new Error(`${name} is not a linked server here`)
      const acted = press
        ? await one.client.actPressedAt(verb, body, press)
        : await one.client.act(verb, body)
      // Where it stands now, as the server answered: the `was` of the next press.
      const rev = acted.outcome?.rev ?? ''
      const about =
        typeof body.project === 'string'
          ? body.project
          : typeof body.task === 'string'
            ? body.task
            : null
      if (about !== null && rev !== '' && rev !== 'gone' && rev.length <= 64) {
        one.told.set(about, rev)
        moved()
      }
      return { outcome: acted.outcome, refused: acted.refused }
    },
    async close() {
      closed = true
      await Promise.all(all.map((one) => one.close()))
    },
  }
}
