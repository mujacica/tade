import { join } from 'node:path'
import type { MachineLink } from '@tade/app/machines'
import {
  copyFold,
  foldLines,
  type PlaceOffer,
  type ServerActed,
  type ServerFold,
  type ServerForgot,
  type ServerHeld,
  type ServerLine,
  type ServerLinking,
  type ServerSource,
  type ServerTerminal,
} from '@tade/app/servers'
import { serverDir } from '@tade/core/home'
import { lastingNode } from '@tade/core/lasting-node'
import { rename } from '@tade/core/rename'
import { type LinkClient, NO_MACHINES } from '@tade/protocol/client'
import { type ConversationId, type Item, turnOf } from '@tade/protocol/frames'
import { makeDeviceKey } from '@tade/protocol/keys'
import type { LentTool, LentUse, LentUsed } from '@tade/protocol/lent'
import {
  clientOf,
  forgetLinked,
  keepLinked,
  type LinkedServer,
  listLinked,
  readLinked,
  StreamCopy,
} from '@tade/protocol/linked'
import { askToLink, waitToBeLinked } from '@tade/protocol/linking'
import { type PlaceHandler, REPORT_EVERY_MS } from '@tade/protocol/place'
import type { ProjectStanding } from '@tade/protocol/standing'
import { LOST } from './server-attach.ts'

// The window's linked servers (design §8.4, §8.5), read over `tade/1`: the one
// place that speaks the protocol for the window, which only folds what it is
// handed (`@tade/app/servers`). Every server this machine linked to with
// `tade server link` is read on its `tasks` stream — first the copy this
// machine kept under `servers/<name>/streams/`, so what it last read shows
// while it is offline, then live from that copy's cursor, each line added to
// the copy as it comes. A copy, never a second truth: a `resync` throws it
// away and the stream is read again from its start.
//
// **And its verbs are asked here** (`act`), over the same client. What an
// act's answer says a task or project stands at is held (`told`) until a newer
// line about it says where it stands now.
//
// **And the person's orchestrator conversation there** (§8.4: the window's
// tab for that server is it), read the same way on
// `conversation/orchestrator:<user>` beside `tasks`, its own copy kept beside
// that one's; `say` puts words into it. Its turn lines say where its
// orchestrator's turn stands (`turn`), and `interrupt` stops the one a line
// began. **Where each project stands past its tasks** — its queued work,
// schedules and checks, with the `was` each verb on them echoes — is asked
// (`look`) of a server whose welcome says `looks`: when the link opens, when a
// line about the project comes, after a press on it, and at most every
// `LOOK_EVERY_MS` otherwise, since a schedule's changes are on no task's line.
// One look per project at a time; what moved while it was out is looked at
// once more after it. **What a project's checkout and notes hold** is asked
// (`peek`) by the window, only while it stands in the project, of a server
// whose welcome says `peeks`. `terminal` is the command that takes
// a lane's keyboard there (`tade server attach`), run in a lane by the window.

/** Why a relayed verb is refused before the window has offered this machine as a place. */
export const NOT_OFFERED =
  'this Tade is still opening, so it runs nothing yet: ask again in a moment'

/** The stream the window reads of each server. */
const STREAM = 'tasks'

/**
 * The most lines held in memory per server: the copy on disk keeps every one,
 * and what is let go of from the front is folded (`One.earlier`), so an agent
 * whose box line is older than these is still drawn as it stands.
 */
export const MOST_LINES = 20_000

/** The most messages of the person's conversation held in memory per server. */
export const MOST_TALK = 2_000

/** The least time between two glances a stream of lines asks for. */
export const GLANCE_EVERY_MS = 2_000

/** Why nothing is glanced at on a server that does not say `glances`. */
export const NO_GLANCES_THERE =
  'that Tade Server is older than this machine and does not say what waits there'

/** How often each project's standing is asked again while nothing about it moved. */
export const LOOK_EVERY_MS = 30_000

/** How often a linked server is asked what its machines are labelled with, past every link. */
export const MACHINES_EVERY_MS = 10 * 60_000

/** How often a linked server is asked what tools it lends, past every link, while this machine takes them. */
export const LENT_EVERY_MS = 60_000

/**
 * What the linked servers lend this machine of the MCP servers they hold
 * (`@tade/protocol`'s `lent.ts`): each server's tools as it last said them,
 * and one call through the server that lent it. Asked only while `wanted`.
 */
export interface LentSource {
  lent(): readonly { server: string; tools: readonly LentTool[] }[]
  /** Why each server that was asked lends nothing now, in its words or the link's. */
  unlent(): readonly { server: string; why: string }[]
  useLent(server: string, use: LentUse): Promise<LentUsed>
}

/**
 * This program, run again: how a lane here becomes `tade server attach`. A
 * lane's spec is kept and relaunched, so its Node is one an upgrade leaves.
 */
const SELF: ServerTerminal = {
  command: lastingNode(),
  args: [...process.execArgv, process.argv[1] ?? 'tade'],
}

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
  /** What the lines let go of from the front of `lines` said of each task, folded. */
  earlier: ServerFold
  /** Where an act's answer said a task or project stands, newer than any line about it. */
  told: Map<string, string>
  /** The person's orchestrator conversation there, its messages only. */
  talk: ServerLine[]
  /** Where its orchestrator's turn stands, as that conversation's newest turn line said. */
  turn: { seq: number; busy: boolean } | null
  /** Which conversation that is: null on the row that names no server. */
  conversation: ConversationId | null
  /** Where each project stands past its tasks, as its newest look answered. */
  standing: Map<string, ProjectStanding>
  /**
   * What waits on the person and how each queue stands, as the server's own
   * Tade said it (`glance`): its away view's own projection there, so the page
   * draws that machine as it draws this one. Absent before one was answered.
   */
  glance?: ServerHeld['glance']
  /** Ask where a project stands; asked again once, after, where one is out. */
  look: (project: string) => void
  /** Ask again soon what waits on the person there: after an act that may have settled some of it. */
  glanceSoon: () => void
  /** What the server last said its machines are labelled with, or why not; absent before it was asked. */
  machines?: ServerHeld['machines']
  /** What it last said it lends this machine; empty where it lends none or was not asked. */
  lent: readonly LentTool[]
  /** Why it lends nothing, where it was asked and said so or could not be asked; null otherwise. */
  unlentWhy?: string | null
  /** Whether its last welcome said it keeps this machine's shares (`shares`). */
  keepsShares?: boolean
  /** Whether its last welcome said it hands this machine's shares to its people (`picks`). */
  takesPicks?: boolean
  client: LinkClient | null
  close: () => Promise<void>
}

/** The project half of a task id. */
const projectOf = (task: string): string => task.slice(0, Math.max(0, task.indexOf('/')))

/** The servers linked under `<home>/servers`, read for the window. */
/** A row that says why there is nothing to draw under a name, rather than nothing. */
function downRow(name: string, said: string): One {
  return {
    name,
    link: 'down',
    said,
    asOf: null,
    lines: [],
    earlier: copyFold(),
    told: new Map(),
    talk: [],
    turn: null,
    conversation: null,
    standing: new Map(),
    look: () => {},
    glanceSoon: () => {},
    lent: [],
    client: null,
    close: async () => {},
  }
}

export function linkedServers(
  home: string,
  opts: {
    list?: (dir: string) => Promise<LinkedServer[]>
    now?: () => number
    /** How this program is run again, for a terminal; this process's own unless said. */
    self?: ServerTerminal
    /** How long forgetting one waits on it (`forgetLinked`); its own unless said. */
    forgetMs?: number
    /** How a link is asked for and waited on (`tade server link`'s); the protocol's own unless said. */
    linking?: { ask: typeof askToLink; wait: typeof waitToBeLinked }
    /** Whether this machine takes what a server lends now (`mcp.server_held`); never unless said. */
    wanted?: () => boolean
  } = {},
): ServerSource & LentSource {
  const wanted = opts.wanted ?? (() => false)
  const now = opts.now ?? Date.now
  const self = opts.self ?? SELF
  const list = opts.list ?? listLinked
  const all: One[] = []
  let shown: readonly ServerHeld[] = []
  let dirty = false
  let closed = false
  /** What each server was linked as, by its name: what forgetting it asks with. */
  const kept = new Map<string, LinkedServer>()
  /** Servers let go of, so a read still opening one stops there. */
  const dropped = new Set<One>()
  let changed: () => void = () => {}
  /** This machine as a place, as the window offered it; null until it has. */
  let offered: PlaceOffer | null = null
  const moved = () => {
    dirty = true
    changed()
  }

  const read = async (server: LinkedServer): Promise<void> => {
    const copy = new StreamCopy(serverDir(home, server.name), STREAM, { rename })
    const one: One = {
      name: server.name,
      link: 'linking',
      said: null,
      asOf: null,
      lines: [],
      earlier: copyFold(),
      told: new Map(),
      talk: [],
      turn: null,
      conversation: `orchestrator:${server.user}` as ConversationId,
      standing: new Map(),
      look: () => {},
      glanceSoon: () => {},
      lent: [],
      client: null,
      close: async () => {},
    }
    all.push(one)
    kept.set(server.name, server)
    moved()
    const out = new Set<string>()
    const again = new Set<string>()
    let lookSaid: string | null = null
    one.look = (project) => {
      const client = one.client
      if (closed || client === null || one.link !== 'live' || project === '') return
      if (client.welcome?.caps.looks !== true) return
      if (out.has(project)) return void again.add(project)
      out.add(project)
      client
        .look(project)
        .then(
          (standing) => {
            one.standing.set(project, standing)
            if (one.said !== null && one.said === lookSaid) one.said = null
          },
          (err: Error) => {
            // Not said now: absent, so nothing of it is drawn as standing
            // anywhere — and why, on its row, until a look answers again.
            one.standing.delete(project)
            lookSaid = `it would not say where ${project} stands: ${err.message}`
            one.said = lookSaid
          },
        )
        .finally(() => {
          out.delete(project)
          moved()
          if (again.delete(project)) one.look(project)
        })
    }
    const lookAll = () => {
      const tasks = [...one.earlier.tasks.keys(), ...one.lines.map((line) => line.task ?? '')]
      for (const project of new Set(tasks.map(projectOf))) one.look(project)
    }
    // What waits on the person there and how each queue stands (`glance`):
    // on every link, after a line about its tasks — at most every
    // `GLANCE_EVERY_MS`, since a busy agent writes many — and with the looks.
    // A server that does not say `glances` is said to be older.
    let glancing = false
    let glanceDue: ReturnType<typeof setTimeout> | null = null
    const glance = () => {
      const client = one.client
      if (closed || glancing || client === null || one.link !== 'live') return
      if (client.welcome?.caps.glances !== true) {
        one.glance = { unsaid: client.welcome?.why.glances ?? NO_GLANCES_THERE }
        return void moved()
      }
      glancing = true
      client
        .glance()
        .then(
          (said) => {
            one.glance = { said, at: now() }
          },
          (err: Error) => {
            // What it last said stays, as of when; why it would not now beside it.
            one.glance =
              one.glance && 'said' in one.glance
                ? { ...one.glance, why: err.message }
                : { unsaid: err.message }
          },
        )
        .finally(() => {
          glancing = false
          moved()
        })
    }
    const glanceSoon = () => {
      if (glanceDue !== null) return
      glanceDue = setTimeout(() => {
        glanceDue = null
        glance()
      }, GLANCE_EVERY_MS)
      glanceDue.unref?.()
    }
    one.glanceSoon = glanceSoon
    // What its machines are labelled with: on every link, and every so often
    // after, since a label moves only when a tool is installed. Asked only of a
    // server whose welcome says `machines`; an older one is said to be older.
    let asking = false
    const askMachines = () => {
      const client = one.client
      if (closed || asking || client === null || one.link !== 'live') return
      if (client.welcome?.caps.machines !== true) {
        one.machines = { unsaid: client.welcome?.why.machines ?? NO_MACHINES }
        return void moved()
      }
      asking = true
      client
        .machines()
        .then(
          (said) => {
            one.machines = { said: said.machines }
          },
          (err: Error) => {
            one.machines = { unsaid: err.message }
          },
        )
        .finally(() => {
          asking = false
          moved()
        })
    }
    // What it lends this machine: on every link and every so often, while
    // this machine takes it. A server that lends none now — its own switch
    // off — or says nothing of tools is said to lend nothing.
    let lending = false
    const askLent = () => {
      const client = one.client
      if (closed || lending || client === null || one.link !== 'live') return
      if (!wanted() || client.welcome?.caps.tools !== true) {
        one.lent = []
        one.unlentWhy = wanted() ? (client.welcome?.why.tools ?? 'it lends no tools') : null
        return
      }
      lending = true
      client
        .lentTools()
        .then(
          (said) => {
            one.lent = said.tools
            one.unlentWhy = null
          },
          (err: Error) => {
            // Nothing lent now, and why: kept for the Extensions page to say.
            one.lent = []
            one.unlentWhy = err.message
          },
        )
        .finally(() => {
          lending = false
        })
    }
    const keep = (item: Item) => {
      one.lines.push(item)
      if (one.lines.length > MOST_LINES) {
        foldLines(one.earlier, one.lines.splice(0, one.lines.length - MOST_LINES))
      }
      // A line that says where its task stands is newer than any answer before it.
      if (item.task !== null && item.now !== undefined) {
        one.told.delete(item.task)
        one.told.delete(projectOf(item.task))
      }
    }
    const conversation = one.conversation
    const talkStream = `conversation/${conversation}`
    const talkCopy = new StreamCopy(serverDir(home, server.name), talkStream, { rename })
    const said = (item: Item) => {
      const turn = turnOf(item)
      if (turn !== null && item.detail.conversation === conversation) {
        one.turn = { seq: item.seq, busy: turn.busy }
        return
      }
      if (item.message?.conversation !== conversation) return
      one.talk.push(item)
      if (one.talk.length > MOST_TALK) one.talk.splice(0, one.talk.length - MOST_TALK)
    }
    const before = await readCopy(copy, one)
    for (const item of before.items) keep(item)
    const talkBefore = await readCopy(talkCopy, one)
    for (const item of talkBefore.items) said(item)
    moved()
    if (closed || dropped.has(one)) return
    // This machine as a place on that server's rail (R2): what the window
    // offers (`offer`) is reported as it moves, and a verb the server relays
    // down is run by this machine's own table. A server that is no hub is
    // told nothing and relays nothing (`hub` in its welcome).
    let reporting: ReturnType<typeof setInterval> | null = null
    // What this machine shares, put on a server that keeps it (`shares` in its
    // welcome) on every link and whenever a share moves here, whole.
    let unshared: () => void = () => {}
    const place: PlaceHandler = {
      linked: (up) => {
        if (reporting !== null) clearInterval(reporting)
        unshared()
        unshared = () => {}
        const putShares = up.shares
        if (putShares !== undefined) {
          const put = () => {
            const shares = offered?.shares?.()
            if (shares !== undefined) putShares(shares)
          }
          put()
          unshared = offered?.onShares?.(put) ?? (() => {})
        }
        let last = ''
        const report = () => {
          const said = offered?.report() ?? null
          if (said === null) return
          const text = JSON.stringify(said)
          if (text === last) return
          last = text
          up.report(said)
        }
        report()
        reporting = setInterval(report, REPORT_EVERY_MS)
        reporting.unref?.()
      },
      act: async (verb, body, by, owner) =>
        offered === null
          ? { outcome: null, again: false, refused: NOT_OFFERED }
          : await offered.act(server.name, verb, body, by, owner),
      tell: async (text, key, by) =>
        offered === null
          ? { outcome: null, again: false, refused: NOT_OFFERED }
          : await offered.tell(server.name, text, key, by),
      view: async (task, seen, by) =>
        offered === null
          ? { agent: null, refused: NOT_OFFERED }
          : await offered.view(server.name, task, seen, by),
      read: async (ask, by) =>
        offered === null
          ? { body: null, refused: NOT_OFFERED }
          : await offered.read(server.name, ask, by),
      share: async (ask, by) =>
        offered?.share === undefined
          ? { body: null, refused: NOT_OFFERED }
          : await offered.share(server.name, ask, by),
    }
    const client = clientOf(server, {
      onState: (state, why) => {
        one.link = LINK_OF[state] ?? 'down'
        one.said = state === 'open' ? null : (why ?? one.said)
        if (state === 'open') {
          one.keepsShares = client.welcome?.caps.shares === true
          one.takesPicks = client.welcome?.caps.picks === true
        }
        if (state === 'open') {
          one.asOf = now()
          lookAll()
          glance()
          askMachines()
          askLent()
        }
        moved()
      },
      place,
    })
    one.client = client
    let writes = Promise.resolve()
    const write = (step: () => Promise<void>) => {
      writes = writes.then(step).catch((err: Error) => {
        one.said = `its copy here could not be written: ${err.message}`
        moved()
      })
    }
    const follow = (
      stream: string,
      from: typeof before.cursor,
      kept: StreamCopy,
      add: (item: Item) => void,
      forget: () => void,
      what: string,
      after: (item: Item) => void = () => {},
    ) =>
      client.subscribe(stream, from, {
        item: (item, at) => {
          add(item)
          after(item)
          one.asOf = now()
          write(() => kept.add(item, at))
          moved()
        },
        caught: (at) => {
          one.asOf = now()
          write(() => kept.at(at))
          moved()
        },
        resync: () => {
          forget()
          write(() => kept.forget())
          moved()
        },
        refused: (why) => {
          one.said = `it would not serve ${what}: ${why}`
          moved()
        },
      })
    const subs = [
      follow(
        STREAM,
        before.cursor,
        copy,
        keep,
        () => {
          one.lines = []
          one.earlier = copyFold()
        },
        'its tasks',
        (item) => {
          one.look(projectOf(item.task ?? ''))
          glanceSoon()
        },
      ),
      follow(
        talkStream,
        talkBefore.cursor,
        talkCopy,
        said,
        () => {
          one.talk = []
          one.turn = null
        },
        'your conversation there',
      ),
    ]
    const every = setInterval(() => {
      lookAll()
      glance()
    }, LOOK_EVERY_MS)
    every.unref?.()
    const labelled = setInterval(askMachines, MACHINES_EVERY_MS)
    labelled.unref?.()
    const lentAgain = setInterval(askLent, LENT_EVERY_MS)
    lentAgain.unref?.()
    one.close = async () => {
      clearInterval(every)
      clearInterval(labelled)
      clearInterval(lentAgain)
      if (glanceDue !== null) clearTimeout(glanceDue)
      if (reporting !== null) clearInterval(reporting)
      unshared()
      for (const sub of subs) sub.close()
      await client.close()
      await writes
    }
    client.connect()
  }

  /** One server let go of here: off the list at once, then its link and its copies closed. */
  const drop = async (one: One): Promise<void> => {
    dropped.add(one)
    const at = all.indexOf(one)
    if (at >= 0) all.splice(at, 1)
    kept.delete(one.name)
    moved()
    await one.close()
  }

  return {
    lent() {
      return all
        .filter((one) => one.lent.length > 0)
        .map((one) => ({ server: one.name, tools: one.lent }))
    },
    unlent() {
      return all.flatMap((one) => (one.unlentWhy ? [{ server: one.name, why: one.unlentWhy }] : []))
    },
    async useLent(name, use) {
      const one = all.find((server) => server.name === name)
      if (!one?.client) throw new Error(`${name} is not a linked server here`)
      if (one.link !== 'live')
        throw new Error(`${name} is not linked right now, so the tool it lends cannot be called`)
      return one.client.useLent(use)
    },
    offer(place) {
      offered = place
    },
    open(onChange) {
      changed = onChange
      void list(join(home, 'servers'))
        .then((servers) => Promise.all(servers.map((server) => read(server))))
        .catch((err: Error) => {
          // Said on a row of its own, since no server can be named.
          all.push(downRow('servers', `the linked servers could not be read: ${err.message}`))
          moved()
        })
    },
    async link(url, label): Promise<ServerLinking> {
      const base = URL.canParse(url) ? new URL(url) : null
      const here = ['127.0.0.1', 'localhost', '[::1]']
      if (
        base === null ||
        !(base.protocol === 'https:' || (base.protocol === 'http:' && here.includes(base.hostname)))
      ) {
        throw new Error(`${url} is not a server's address: https://next.tade.example`)
      }
      const name = (base.hostname.split('.')[0] || 'server').toLowerCase()
      const dir = serverDir(home, name)
      if (kept.has(name) || (await readLinked(dir)) !== null) {
        throw new Error(`This machine is linked to a server called ${name} already.`)
      }
      const key = makeDeviceKey()
      const linking = opts.linking ?? { ask: askToLink, wait: waitToBeLinked }
      const given = await linking.ask({
        url: base.origin,
        key: key.publicKey,
        label: label.slice(0, 64) || 'a machine',
        kind: 'local',
      })
      // Waited on here, as `tade server link` waits: once the person approves it
      // at the desk, the key is kept and the server is opened like any other.
      void linking
        .wait(base.origin, given)
        .then(async (linked) => {
          if (linked === null) throw new Error('the code lapsed or was refused; nothing was kept')
          if (closed) return
          const record: LinkedServer = {
            name,
            url: base.origin,
            device: linked.device,
            user: linked.user,
            key,
            linked: new Date(now()).toISOString(),
          }
          await keepLinked(dir, record, { rename })
          await read(record)
        })
        .catch((err: Error) => {
          // Said on a row of its own, where the person who asked will look.
          all.push(downRow(name, `linking ${base.origin} did not finish: ${err.message}`))
          moved()
        })
      return {
        server: name,
        approve: given.approve,
        code: given.user_code,
        fingerprint: given.fingerprint,
        minutes: Math.round(given.expires_in / 60),
      }
    },
    held() {
      if (dirty) {
        dirty = false
        shown = all.map((one) => ({
          name: one.name,
          ...(kept.has(one.name) ? { url: kept.get(one.name)?.url } : {}),
          ...(kept.has(one.name) ? { device: kept.get(one.name)?.device } : {}),
          link: one.link,
          said: one.said,
          asOf: one.asOf,
          ...(one.keepsShares === undefined ? {} : { keepsShares: one.keepsShares }),
          ...(one.takesPicks === undefined ? {} : { takesPicks: one.takesPicks }),
          lines: [...one.lines],
          ...(one.earlier.tasks.size > 0 ? { earlier: copyFold(one.earlier) } : {}),
          told: new Map(one.told),
          talk: [...one.talk],
          turn: one.turn,
          standing: new Map(one.standing),
          ...(one.glance === undefined ? {} : { glance: one.glance }),
          ...(one.machines === undefined ? {} : { machines: one.machines }),
        }))
      }
      return shown
    },
    async act(name, verb, body): Promise<ServerActed> {
      const one = all.find((server) => server.name === name)
      if (!one?.client) throw new Error(`${name} is not a linked server here`)
      const acted = await one.client.act(verb, body)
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
      // What it changed past the project's tasks is looked at again, not guessed.
      if (about !== null) one.look(about.includes('/') ? projectOf(about) : about)
      // And what waits on the person there: a question answered leaves at the next glance.
      one.glanceSoon()
      return { outcome: acted.outcome, refused: acted.refused }
    },
    async say(name, text, key) {
      const one = all.find((server) => server.name === name)
      if (!one?.client) throw new Error(`${name} is not a linked server here`)
      if (one.conversation === null) throw new Error(`${name} is not a linked server here`)
      if (one.link !== 'live') throw new Error(`${name} is not linked right now`)
      await one.client.say(one.conversation, text, key)
    },
    async interrupt(name, turn) {
      const one = all.find((server) => server.name === name)
      if (!one?.client || one.conversation === null)
        throw new Error(`${name} is not a linked server here`)
      if (one.link !== 'live') throw new Error(`${name} is not linked right now`)
      await one.client.interrupt(one.conversation, turn)
    },
    async read(name, ask) {
      const one = all.find((server) => server.name === name)
      if (!one?.client) throw new Error(`${name} is not a linked server here`)
      if (one.link !== 'live') return { body: null, refused: `${name} is not linked right now` }
      try {
        return await one.client.read('here', { ...ask })
      } catch (err) {
        // An older server says it sends none: its own words, never an empty page.
        return { body: null, refused: (err as Error).message }
      }
    },
    async peek(name, ask) {
      const one = all.find((server) => server.name === name)
      if (!one?.client) throw new Error(`${name} is not a linked server here`)
      if (one.link !== 'live') throw new Error(`${name} is not linked right now`)
      return one.client.peek({ ...ask, open: ask.open === null ? null : [...ask.open] })
    },
    async people(name, ask) {
      const one = all.find((server) => server.name === name)
      if (!one?.client) throw new Error(`${name} is not a linked server here`)
      if (one.link !== 'live') throw new Error(`${name} is not linked right now`)
      return one.client.pickPlace({ share: ask.share, to: ask.to })
    },
    async forget(name): Promise<ServerForgot> {
      const one = all.find((server) => server.name === name)
      const linked = kept.get(name)
      if (one === undefined || linked === undefined)
        throw new Error(`${name} is not a linked server here`)
      // Closed first, so nothing it was still writing lands in the folder after it goes.
      await drop(one)
      const letGo = await forgetLinked(serverDir(home, name), linked, {
        ...(opts.forgetMs !== undefined ? { ms: opts.forgetMs } : {}),
      })
      return {
        server: name,
        url: linked.url,
        device: linked.device,
        letGo: letGo.at,
        ...(letGo.at === 'unsure' ? { why: letGo.why } : {}),
      }
    },
    async forgotten(name) {
      const one = all.find((server) => server.name === name)
      if (one !== undefined) await drop(one)
    },
    terminal(name, lane) {
      const one = all.find((server) => server.name === name)
      if (!one?.client) return `${name} is not a linked server here`
      if (one.link !== 'live')
        return `${name} is not linked right now, so no terminal to it can be opened`
      const welcome = one.client.welcome
      if (welcome !== null && welcome.caps.terminal !== true) {
        return welcome.why.terminal ?? 'it opens no terminals'
      }
      return {
        command: self.command,
        args: [...self.args, 'server', 'attach', lane, '--server', name],
        lost: LOST,
      }
    },
    async close() {
      closed = true
      await Promise.all(all.map((one) => one.close()))
    },
  }
}

/** A copy kept here, read: one that cannot be is read again from the server, from its start, and said. */
async function readCopy(
  copy: StreamCopy,
  one: { said: string | null },
): Promise<Awaited<ReturnType<StreamCopy['read']>>> {
  let read: Awaited<ReturnType<StreamCopy['read']>>
  try {
    read = await copy.read()
  } catch (err) {
    one.said = `its copy here could not be read: ${(err as Error).message}`
    return { items: [], cursor: null, repeated: 0 }
  }
  // Lines kept more than once (`StreamCopy`) are written away before anything
  // is added, so the next open reads each once. A copy that cannot be written
  // is still read right, and says why.
  if (read.repeated > 0) {
    await copy.compact(read.items).catch((err: Error) => {
      one.said = `its copy here could not be written: ${err.message}`
    })
  }
  return read
}
