import { machineLabel } from '@tade/core'
import {
  type From,
  HERE,
  inboxThere,
  NoSuchPlace,
  type Place,
  type PlaceActed,
  type PlaceAgent,
  type PlacePeek,
  type PlacePeekAsk,
  type PlacePeeked,
  type PlaceProject,
  type PlaceReadAsk,
  type PlaceReaded,
  type PlaceSource,
  type PlaceSourceCapabilities,
  type PlaceState,
  VERBS,
} from '@tade/web'
import { listedThere, type Machine, type MachineLink, type Machines } from '../machines.ts'

// The machine rail's places, for the away view (`@tade/web`'s `places.ts`).
//
// **One registry and one source today.** `links` is R1: the Tade you paired
// with lists itself, then each Tade Server it is linked to in the order the
// window's machine tabs draw them, out of the very fold those tabs are drawn
// from (`Servers.machines()`, `wire/servers.ts`) — so the window and a phone
// show the same machines in the same order. A verb for one of those is
// carried over `tade/1` by `actThere` (`server-acts.ts`), and the server runs
// it through its own verb table, `was` check and receipts. R2's `hub` is the
// second entry here, and nothing that reads a `PlaceSource` changes for it.
//
// Nothing here waits on anything: `places()` is a fold, kept while what it was
// folded from is the same, because the away view asks it every beat for every
// device.

/** This machine as its tile says it: its name, and what waits on you here. */
export interface HerePlace {
  name: string
  inbox: number | null
}

/** What any source may be built over; each reads what it needs of it. */
export interface PlaceSourceOptions {
  /** This machine, read when the places are. */
  here: () => HerePlace
  /** The linked Tade Servers, as the window folded them (`Servers.machines`). */
  machines: () => Machines
  /** One verb carried to a linked server (`Servers.placeAct`). */
  act: (machine: string, verb: string, body: Record<string, unknown>) => Promise<PlaceActed>
  /**
   * One read of an agent's work on a linked server (`ServerSource.read`): its
   * away view's own route's JSON, or why none. Absent, none is read.
   */
  read?: (
    machine: string,
    ask: PlaceReadAsk,
  ) => Promise<{ body: string | null; refused: string | null }>
  /**
   * A look at a linked server's checkout (`Servers.serverPeek`): null for a
   * machine that is not one, and rejects with why it could not be had. Absent,
   * none is looked at.
   */
  peek?: (machine: string, ask: PlacePeekAsk) => Promise<PlacePeek> | null
}

/** Said where nothing here can look at a linked server's checkout. */
const NO_PEEK = 'this window looks at no linked Tade Server’s checkout'

/** Every place source by its name: a call site asks this, and never makes one itself. */
export const PLACE_SOURCES: Readonly<Record<string, (opts: PlaceSourceOptions) => PlaceSource>> = {
  links: (opts) => new LinksPlaces(opts),
}

/** The source of that name, or thrown with the names there are. */
export function placeSourceFor(name: string, opts: PlaceSourceOptions): PlaceSource {
  const make = PLACE_SOURCES[name]
  if (make === undefined) {
    throw new Error(`no place source called ${name}: ${Object.keys(PLACE_SOURCES).join(', ')}`)
  }
  return make(opts)
}

/**
 * This machine's name on its tile, and on each linked server's rail: the name
 * the person gave it (`machine.name`), or the kind of machine it is — never
 * its host name (`test/hostname.test.ts`).
 */
export function hereName(): string {
  return machineLabel()
}

/** Every verb this machine's own table has: what `HERE` may be asked. */
const HERE_VERBS: readonly string[] = VERBS.map((verb) => verb.name)

/** A link's word as a tile's: up, its last word only, or not answering. */
export function stateOf(link: MachineLink): PlaceState {
  if (link === 'live') return 'live'
  return link === 'linking' ? 'stale' : 'down'
}

function agentOf(agent: Machine['projects'][number]['agents'][number]): PlaceAgent {
  return {
    task: agent.id,
    title: agent.title,
    mark: agent.mark,
    reason: agent.reason,
    movedAt: agent.movedAt,
    rev: agent.rev,
    queued: agent.queued,
    parked: agent.parked,
    ...(agent.startSizes === undefined ? {} : { startSizes: agent.startSizes }),
    can: agent.can,
    cannot: agent.cannot,
  }
}

/**
 * A linked server as a tile: its projects with the agents the window lists
 * (`listedThere` — what is working, waiting, failed, queued or parked; its
 * history is its own desk's), and its badge counted from them.
 */
export function placeOfMachine(machine: Machine): Place {
  const projects: PlaceProject[] = machine.projects.map((project) => ({
    name: project.name,
    title: project.title,
    rev: project.rev,
    can: project.can,
    cannot: project.cannot,
    agents: project.agents.filter(listedThere).map(agentOf),
  }))
  const verbs = new Set<string>()
  for (const project of projects) {
    for (const verb of project.can) verbs.add(verb)
    for (const agent of project.agents) for (const verb of agent.can) verbs.add(verb)
  }
  const state = stateOf(machine.link)
  // The questions its own orchestrator put, as its glance said them; absent where it said none.
  const asked = machine.detail.asked
  return {
    id: machine.name,
    name: machine.name,
    kind: 'server',
    state,
    asOf: machine.asOf,
    said: state === 'live' ? null : (machine.said ?? (state === 'stale' ? 'linking' : 'down')),
    inbox: inboxThere(machine.heard, projects, asked ?? []),
    ...(asked === undefined
      ? {}
      : { asked: asked.map((one) => ({ ...one, options: [...one.options] })) }),
    rev: machine.rev,
    verbs: [...verbs].sort(),
    projects,
  }
}

/**
 * R1: this Tade and the Tade Servers it is linked to (`tade server link`).
 *
 * Its own tile is `HERE`, whose verbs are this machine's own path and never
 * carried; another is a server, acted on only while its link is live.
 */
export class LinksPlaces implements PlaceSource {
  readonly name = 'links'
  readonly capabilities: PlaceSourceCapabilities
  /** Read by the page's own work view, older history and all (`tade/1`'s `read`, `work`). */
  private readonly readsOn: boolean
  private readonly opts: PlaceSourceOptions
  private held: {
    machines: Machines
    here: HerePlace
    places: readonly Place[]
  } | null = null

  constructor(opts: PlaceSourceOptions) {
    this.opts = opts
    this.readsOn = opts.read !== undefined
    if (this.readsOn) this.read = (place, ask, from) => this.readThere(place, ask, from)
    const peeks = opts.peek !== undefined
    if (peeks) this.peek = (place, ask, from) => this.peekThere(place, ask, from)
    this.capabilities = {
      acts: true,
      tells: false,
      views: false,
      reads: this.readsOn,
      peeks,
      why: {
        // A linked server's conversation is its own tab's, said over `tade/1`'s `say`.
        tells: 'a linked Tade Server is talked to in its own conversation, never relayed',
        // A linked server's agents are drawn by this page's own view: their work is read (`read`).
        views: 'a linked Tade Server’s agents are drawn by their work, read over the link',
        ...(this.readsOn ? {} : { reads: 'this window reads no linked Tade Server’s work' }),
        ...(peeks ? {} : { peeks: NO_PEEK }),
      },
    }
  }

  /** Present only where it reads (`capabilities.reads`): one with no reader is never declared. */
  read?: (place: string, ask: PlaceReadAsk, from: From) => Promise<PlaceReaded>

  /** Present only where it looks at a checkout there (`capabilities.peeks`). */
  peek?: (place: string, ask: PlacePeekAsk, from: From) => Promise<PlacePeeked>

  private async peekThere(place: string, ask: PlacePeekAsk, _from: From): Promise<PlacePeeked> {
    const there = place === HERE ? undefined : this.places().find((one) => one.id === place)
    if (there === undefined) throw new NoSuchPlace(place)
    if (there.state !== 'live')
      return {
        kind: 'not',
        said: `${there.name} is not linked right now, so its files cannot be read`,
      }
    try {
      const peek = await (this.opts.peek?.(place, ask) ?? null)
      return peek === null ? { kind: 'not', said: NO_PEEK } : { kind: 'peeked', peek }
    } catch (err) {
      // An older server, or a link that dropped: its words are the answer.
      return { kind: 'not', said: err instanceof Error ? err.message : String(err) }
    }
  }

  private async readThere(place: string, ask: PlaceReadAsk, _from: From): Promise<PlaceReaded> {
    const there = place === HERE ? undefined : this.places().find((one) => one.id === place)
    if (there === undefined) throw new NoSuchPlace(place)
    const read = this.opts.read
    if (read === undefined)
      return { kind: 'not', said: 'this window reads no linked Tade Server’s work' }
    if (there.state !== 'live')
      return {
        kind: 'not',
        said: `${there.name} is not linked right now, so its agents’ work cannot be read`,
      }
    const readed = await read(place, ask).catch((err: Error) => ({
      body: null,
      refused: err.message,
    }))
    return readed.body === null
      ? { kind: 'not', said: readed.refused ?? `${there.name} said nothing of it` }
      : { kind: 'read', body: readed.body }
  }

  places(): readonly Place[] {
    const machines = this.opts.machines()
    const here = this.opts.here()
    const was = this.held
    if (
      was !== null &&
      was.machines === machines &&
      was.here.name === here.name &&
      was.here.inbox === here.inbox
    ) {
      return was.places
    }
    const places: Place[] = [
      {
        id: HERE,
        name: here.name,
        kind: 'this',
        state: 'live',
        asOf: null,
        said: null,
        inbox: here.inbox,
        rev: null,
        verbs: HERE_VERBS,
        projects: [],
      },
      // A server linked under the name `here` would be two tiles of one id: it is
      // this machine's word, so it is left off rather than mistaken for it.
      ...machines.remotes.filter((one) => one.name !== HERE).map(placeOfMachine),
    ]
    this.held = { machines, here, places }
    return places
  }

  async act(
    place: string,
    verb: string,
    body: Record<string, unknown>,
    _from: From,
  ): Promise<PlaceActed> {
    const there = place === HERE ? undefined : this.places().find((one) => one.id === place)
    if (there === undefined) throw new NoSuchPlace(place)
    if (there.state !== 'live') {
      return {
        kind: 'not',
        said: `${there.name} is not linked right now, so nothing was done there`,
      }
    }
    return this.opts.act(place, verb, body)
  }
}
