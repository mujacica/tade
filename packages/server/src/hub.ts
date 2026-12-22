import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { MachineSaid } from '@tade/protocol/machines'
import {
  NotRelayed,
  PlaceReport,
  type PlaceSession,
  READ_MS,
  READS,
  RELAY_MS,
  type Relayed,
  VIEW_MS,
} from '@tade/protocol/place'
import type { Device } from '@tade/protocol/serve'
import type { From } from '@tade/web/acting'
import {
  HERE,
  inboxThere,
  NoSuchPlace,
  type Place,
  type PlaceActed,
  type PlaceActFrom,
  type PlaceAgent,
  type PlaceProject,
  type PlaceReadAsk,
  type PlaceReaded,
  type PlaceSource,
  type PlaceState,
  type PlaceViewed,
} from '@tade/web/places'
import { VERBS } from '@tade/web/verbs'

// The Server as hub (the Away spike's R2): every local Tade linked to this
// server that offers itself as a place (`hub` in its hello) reports itself up
// — its Inbox, its projects and agents with what each may be asked, the newest
// of the person's conversation with it — and is relayed its owner's acts down,
// which it runs by its own verb table, `was` check and receipts
// (`@tade/protocol`'s `place.ts`).
//
// **One `Hub` per server, and one `hub` source per user** (`placesFor`): the
// rail a person's desk draws is this server, then each of *their own* linked
// local Tades in the order they were linked — never somebody else's laptop.
//
// **A laptop that sleeps is drawn from its last report, with when that was**,
// never as empty, and **across a restart of the server too**: the newest
// report of each is kept in `places.json` in the server's home, so a phone
// that opens the desk while the laptop is shut sees what it was doing.
// **Revoking it takes its tile off at once**: only devices the link server
// still holds unrevoked are listed (`known`), and a revoked one is forgotten.
//
// **The server relays and never widens.** A verb for a laptop is carried as
// the device sent it, less `place`; what comes back is the laptop's own
// answer. One that went and was not answered — the link dropped, or
// `RELAY_MS` passed — may have been done there, and is said to be not known.
//
// **The person's words go down the same way** (`tell`): typed on the desk on a
// laptop's screen, carried as theirs to that laptop's orchestrator, which hands
// them over as its own away view hands a paired phone's. Only to a laptop whose
// hello said it takes words (`PlaceSession.tell`); an older one is said to.
//
// **A look at one of its agents goes down too** (`view`): a read, so nothing
// is claimed or kept — the laptop answers with its own away view's answer
// about that agent, cleaned there, and the server passes it on as it came.
// Only the person's own laptops are on their rail, so only they may look.
//
// **And a read of its own halves** (`read`): one of a closed table of names
// (`READS`) with its route's query, answered with the JSON that route answers
// a paired phone there — an agent's own work, so the desk draws it with the
// away view's own work view — passed on as it came, never parsed here.

/** Where each local Tade's newest report is kept, past its link and the server's restarts. */
export const placesPath = (home: string) => join(home, 'places.json')

/** What is held of one local Tade. */
interface Held {
  device: string
  user: string
  /** What it was linked as: its tile's name until it says its own. */
  label: string
  session: PlaceSession | null
  report: PlaceReport | null
  /** When it last reported, or linked as a place where it never has; null before either. */
  asOf: number | null
}

/** What is kept on disk of each: its newest report, and when it came. */
interface Kept {
  user: string
  label: string
  report: PlaceReport
  asOf: number
}

/** Every verb the away view's table has: what the server's own tile may be asked, through its own acts. */
const HERE_VERBS: readonly string[] = VERBS.map((verb) => verb.name)

/** The server itself, as its own tile says it. */
export interface HubHere {
  name: string
  /** What waits on the person on the server, by the Inbox's rule; null where it cannot count. */
  inbox: number | null
}

export interface HubOptions {
  home: string
  clock?: () => number
  /** Something the hub could not do that somebody should hear of: a report it could not keep. */
  tell?: (said: string) => void
}

export class Hub {
  private readonly home: string
  private readonly clock: () => number
  private readonly tell: (said: string) => void
  private readonly held = new Map<string, Held>()
  /** Moves whenever anything a tile is drawn from does, so a source rebuilds only then. */
  private version = 0
  private writing: Promise<void> = Promise.resolve()

  /** A hub that has heard from nobody: `open` reads what was kept before. */
  constructor(opts: HubOptions) {
    this.home = opts.home
    this.clock = opts.clock ?? Date.now
    this.tell = opts.tell ?? (() => {})
  }

  /** The hub, with every report kept from before. A file that cannot be read is said, and nothing of it is believed. */
  static async open(opts: HubOptions): Promise<Hub> {
    const hub = new Hub(opts)
    let text: string | null = null
    try {
      text = await readFile(placesPath(opts.home), 'utf8')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT')
        hub.tell(`the places this server last heard from could not be read: ${String(cause)}`)
    }
    if (text !== null) {
      try {
        const kept = JSON.parse(text) as Record<string, Partial<Kept>>
        for (const [device, one] of Object.entries(kept)) {
          const report = PlaceReport.safeParse(one.report)
          if (!report.success || typeof one.user !== 'string' || typeof one.asOf !== 'number')
            continue
          hub.held.set(device, {
            device,
            user: one.user,
            label: typeof one.label === 'string' ? one.label : report.data.name,
            session: null,
            report: report.data,
            asOf: one.asOf,
          })
        }
      } catch (cause) {
        hub.tell(`the places this server last heard from could not be read: ${String(cause)}`)
      }
    }
    return hub
  }

  /** A local Tade linked and offered itself: acts go down its link until the way back is called. */
  join(place: { device: string; name: string; user: string }, session: PlaceSession): () => void {
    const was = this.held.get(place.device)
    const one: Held = was ?? {
      device: place.device,
      user: place.user,
      label: place.name,
      session: null,
      report: null,
      asOf: null,
    }
    one.session = session
    one.label = place.name
    one.asOf ??= this.clock()
    this.held.set(place.device, one)
    this.version++
    return () => {
      if (one.session !== session) return
      one.session = null
      this.version++
    }
  }

  /** What one said of itself: its tile from now on, kept past its link. */
  reported(place: { device: string; name: string; user: string }, report: PlaceReport): void {
    const one = this.held.get(place.device) ?? {
      device: place.device,
      user: place.user,
      label: place.name,
      session: null,
      report: null,
      asOf: null,
    }
    one.report = report
    one.asOf = this.clock()
    this.held.set(place.device, one)
    this.version++
    this.keep()
  }

  /** A device gone — revoked, or given up — is no place any more, here or on disk. */
  forget(device: string): void {
    if (!this.held.delete(device)) return
    this.version++
    this.keep()
  }

  /** The `hub` source for one user: this server, then their own linked local Tades. */
  placesFor(user: string, opts: HubSourceOptions): PlaceSource {
    return new HubPlaces(this, user, opts)
  }

  /**
   * What each of one user's own linked local Tades is labelled with, as it
   * last said: only theirs, only a local Tade, never one revoked, and only one
   * whose report said labels — an older one that never did is not a machine
   * labelled with nothing.
   */
  machinesOf(user: string, known: readonly Device[]): MachineSaid[] {
    const out: MachineSaid[] = []
    for (const device of known) {
      const one = this.held.get(device.id)
      if (one === undefined || one.user !== user || device.revoked || device.kind !== 'local')
        continue
      const labels = one.report?.labels
      if (labels === undefined) continue
      out.push({
        name: one.report?.name ?? one.label,
        kind: 'laptop',
        labels: [...labels],
        live: one.session !== null,
        asOf: one.asOf === null ? null : new Date(one.asOf).toISOString(),
      })
    }
    return out
  }

  /** The link a local Tade is held by now, as a place; null where it is not linked. */
  sessionOf(device: string): PlaceSession | null {
    return this.held.get(device)?.session ?? null
  }

  /** What a local Tade last said of itself, past its link; undefined where it never has. */
  reportOf(device: string): PlaceReport | undefined {
    return this.held.get(device)?.report ?? undefined
  }

  /** @internal What `HubPlaces` folds. */
  look(): { version: number; held: ReadonlyMap<string, Held> } {
    return { version: this.version, held: this.held }
  }

  /** The newest reports, written whole and renamed into place, one write after another. */
  private keep(): void {
    const kept: Record<string, Kept> = {}
    for (const one of this.held.values())
      if (one.report !== null && one.asOf !== null)
        kept[one.device] = { user: one.user, label: one.label, report: one.report, asOf: one.asOf }
    const path = placesPath(this.home)
    const text = `${JSON.stringify(kept)}\n`
    this.writing = this.writing
      .then(async () => {
        await mkdir(dirname(path), { recursive: true })
        await writeFile(`${path}.tmp`, text, { mode: 0o600 })
        await rename(`${path}.tmp`, path)
      })
      .catch((cause: unknown) => {
        this.tell(`what a linked Tade last reported could not be kept: ${String(cause)}`)
      })
  }

  /** Every write asked for so far, finished: for a test, and for closing. */
  settled(): Promise<void> {
    return this.writing
  }
}

export interface HubSourceOptions {
  /** The server itself, read when the places are. */
  here: () => HubHere
  /**
   * The devices the link server holds for this user now, in the order they
   * were linked, revoked ones included: what says a tile is still one.
   */
  known: () => readonly Device[]
}

/** A report's ISO time in this machine's clock, or null where it is not one. */
function timeOf(iso: string | null): number | null {
  if (iso === null) return null
  const at = Date.parse(iso)
  return Number.isNaN(at) ? null : at
}

function agentOf(agent: PlaceReport['projects'][number]['agents'][number]): PlaceAgent {
  return {
    ...(agent.approval === undefined ? {} : { approval: agent.approval }),
    task: agent.task,
    title: agent.title,
    mark: agent.mark,
    reason: agent.reason,
    movedAt: timeOf(agent.movedAt),
    rev: agent.rev,
    queued: agent.queued,
    parked: agent.parked,
    can: agent.can,
    cannot: agent.cannot,
  }
}

/** The server itself as the first tile: live, and asked through its own acts. */
export function placeOfHere(here: HubHere): Place {
  return {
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
  }
}

/** One local Tade as a tile: drawn from what it last said, live only while its link is. */
export function placeOfReport(one: {
  device: string
  label: string
  live: boolean
  report: PlaceReport | null
  asOf: number | null
}): Place {
  const report = one.report
  const projects: PlaceProject[] = (report?.projects ?? []).map((project) => ({
    name: project.name,
    title: project.title,
    rev: project.rev,
    can: project.can,
    cannot: project.cannot,
    agents: project.agents.map(agentOf),
    agentsMore: project.agentsMore,
  }))
  const verbs = new Set<string>()
  for (const project of projects) {
    for (const verb of project.can) verbs.add(verb)
    for (const agent of project.agents) for (const verb of agent.can) verbs.add(verb)
  }
  const state: PlaceState = one.live ? 'live' : report === null ? 'down' : 'stale'
  return {
    id: one.device,
    name: report?.name ?? one.label,
    kind: 'local',
    state,
    asOf: one.asOf,
    said:
      state === 'live'
        ? null
        : state === 'stale'
          ? 'not linked now: drawn from what it last said'
          : 'not linked now, and it has said nothing of itself yet',
    inbox: report === null ? null : (report.inbox ?? inboxThere(true, projects)),
    rev: report?.rev ?? null,
    verbs: [...verbs].sort(),
    projects,
    talk: (report?.talk ?? []).map((line) => ({
      who: line.who,
      text: line.text,
      at: timeOf(line.at),
    })),
    // What the report did not carry, counted, so its tile never reads as all of it.
    talkMore: report?.talkMore ?? 0,
    projectsMore: report?.projectsMore ?? 0,
  }
}

/**
 * R2: this server, then each of one user's own linked local Tades that
 * offered itself, in the order they were linked.
 */
export class HubPlaces implements PlaceSource {
  readonly name = 'hub'
  readonly capabilities = { acts: true, tells: true, views: true, reads: true, why: {} }
  private readonly hub: Hub
  private readonly user: string
  private readonly opts: HubSourceOptions
  private kept: {
    version: number
    known: readonly Device[]
    here: HubHere
    places: readonly Place[]
  } | null = null

  constructor(hub: Hub, user: string, opts: HubSourceOptions) {
    this.hub = hub
    this.user = user
    this.opts = opts
  }

  places(): readonly Place[] {
    const { version, held } = this.hub.look()
    const known = this.opts.known()
    const here = this.opts.here()
    const was = this.kept
    if (
      was !== null &&
      was.version === version &&
      sameDevices(was.known, known) &&
      was.here.name === here.name &&
      was.here.inbox === here.inbox
    )
      return was.places
    const places: Place[] = [placeOfHere(here)]
    for (const device of known) {
      const one = held.get(device.id)
      // Only this user's own, only a local Tade, and never one revoked.
      if (one === undefined || one.user !== this.user || device.revoked || device.kind !== 'local')
        continue
      places.push(
        placeOfReport({
          device: one.device,
          label: one.label,
          live: one.session !== null,
          report: one.report,
          asOf: one.asOf,
        }),
      )
    }
    this.kept = { version, known, here, places }
    return places
  }

  async act(
    place: string,
    verb: string,
    body: Record<string, unknown>,
    from: PlaceActFrom,
  ): Promise<PlaceActed> {
    const there = place === HERE ? undefined : this.places().find((one) => one.id === place)
    if (there === undefined) throw new NoSuchPlace(place)
    const session = this.hub.look().held.get(place)?.session ?? null
    if (there.state !== 'live' || session === null)
      return {
        kind: 'not',
        said: `${there.name} is not linked right now, so nothing was done there`,
      }
    return answered(there.name, () =>
      session.act(
        verb,
        body,
        from.how === 'remote' ? from.device : 'local',
        RELAY_MS,
        from.how === 'remote' ? from.owner : undefined,
      ),
    )
  }

  async tell(place: string, text: string, key: string, from: From): Promise<PlaceActed> {
    const there = place === HERE ? undefined : this.places().find((one) => one.id === place)
    if (there === undefined) throw new NoSuchPlace(place)
    const session = this.hub.look().held.get(place)?.session ?? null
    if (there.state !== 'live' || session === null)
      return {
        kind: 'not',
        said: `${there.name} is not linked right now, so nothing was said there`,
      }
    const tell = session.tell
    if (tell === undefined)
      return {
        kind: 'not',
        said: `${there.name} runs an older Tade, which takes no words from here: update it`,
      }
    return answered(there.name, () =>
      tell(text, key, from.how === 'remote' ? from.device : 'local', RELAY_MS),
    )
  }

  async view(place: string, task: string, seen: string | null, from: From): Promise<PlaceViewed> {
    const there = place === HERE ? undefined : this.places().find((one) => one.id === place)
    if (there === undefined) throw new NoSuchPlace(place)
    const session = this.hub.look().held.get(place)?.session ?? null
    if (there.state !== 'live' || session === null)
      return {
        kind: 'not',
        said: `${there.name} is not linked right now, so its agents cannot be looked at`,
      }
    const view = session.view
    if (view === undefined)
      return {
        kind: 'not',
        said: `${there.name} runs an older Tade, which shows no agent here: update it`,
      }
    try {
      const viewed = await view(task, seen, from.how === 'remote' ? from.device : 'local', VIEW_MS)
      if (viewed.agent === null)
        return { kind: 'not', said: viewed.refused ?? `${there.name} said nothing of it` }
      return { kind: 'seen', view: viewed.agent }
    } catch (cause) {
      return { kind: 'not', said: cause instanceof Error ? cause.message : String(cause) }
    }
  }

  async read(place: string, ask: PlaceReadAsk, from: From): Promise<PlaceReaded> {
    const there = place === HERE ? undefined : this.places().find((one) => one.id === place)
    if (there === undefined) throw new NoSuchPlace(place)
    // A name out of the table, never a path: what the web package says it may ask is checked here too.
    if (!(READS as readonly string[]).includes(ask.name))
      return { kind: 'not', said: `${ask.name} is not something a place is asked for` }
    const session = this.hub.look().held.get(place)?.session ?? null
    if (there.state !== 'live' || session === null)
      return {
        kind: 'not',
        said: `${there.name} is not linked right now, so its agents' work cannot be read`,
      }
    const read = session.read
    if (read === undefined)
      return {
        kind: 'not',
        said: `${there.name} runs an older Tade, which sends no agent's work here: update it`,
      }
    try {
      const readed = await read(ask, from.how === 'remote' ? from.device : 'local', READ_MS)
      if (readed.body === null)
        return { kind: 'not', said: readed.refused ?? `${there.name} said nothing of it` }
      return { kind: 'read', body: readed.body }
    } catch (cause) {
      return { kind: 'not', said: cause instanceof Error ? cause.message : String(cause) }
    }
  }
}

/** What a laptop answered something relayed down, as a place's answer: done, refused, or not known. */
async function answered(name: string, ask: () => Promise<Relayed>): Promise<PlaceActed> {
  try {
    const relayed = await ask()
    if (relayed.refused !== null) return { kind: 'not', said: relayed.refused }
    if (relayed.outcome === null)
      return { kind: 'not', said: `${name} answered without saying what came of it` }
    return { kind: 'did', outcome: relayed.outcome }
  } catch (cause) {
    const said = cause instanceof Error ? cause.message : String(cause)
    if (cause instanceof NotRelayed) return { kind: 'not', said }
    return { kind: 'unsure', said }
  }
}

function sameDevices(a: readonly Device[], b: readonly Device[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  return a.every((one, i) => one.id === b[i]?.id && one.revoked === b[i]?.revoked)
}
