import { type ConversationAsk, hubOf, hubOwns, machineLabel, printable } from '@tade/core'
import {
  ConversationRecords,
  conversationKeptDir,
  HubAway,
  type HubLink,
  HubOlder,
  HubStarting,
  type MachineNamed,
  type OneConversation,
  type Settled,
} from '@tade/harnesses-core'
import { type Answer, LinkError, type Remote, type RemoteLink } from '@tade/remotes-core'
import { type OrchestratorStanding, STARTING, type WebConversation } from '@tade/web'
import { clockOf, type Wiring, why } from './context.ts'
import { HubOwner } from './hub-owner.ts'
import { seenName } from './machines-seen.ts'

// One orchestrator conversation on every machine, from the heart and the
// window (`@tade/harnesses-core`'s `one-conversation.ts` is when its turns run
// and how two branches become one, `conversation-share.ts` the exchange).
//
// **The far half is the heart's**, so a `tade serve` hub with no screen
// answers it: `/api/conversation` (`@tade/web`'s `shared-conversation.ts`),
// the exchange and the turn lease in one door. **The near half is the
// window's**, because only a window dials another machine: the hub this
// machine's config names (`hubOf`), over the owner link it already holds.
// Where the config names none, this machine keeps the lease itself.
//
// **On the beat**, between turns, it exchanges with the hub every `AGAIN_MS` —
// every `FAST_MS` while another machine's turn holds the lease — and takes in
// what nothing forked, so the strip shows a turn the hub ran as it is written
// rather than at the next thing you say; the hub takes in what its machines
// gave it the same way. Nothing that draws waits on any of it.

/** How often the conversation is exchanged with the hub between turns. */
const AGAIN_MS = 30_000
/** How often, while another machine's turn is going. */
const FAST_MS = 3_000

/** How long after the hub was not given the conversation it is tried again. */
const TURN_AGAIN_MS = 30_000

/** The hub's door for it (`@tade/web`'s `shared-conversation.ts`). */
const DOOR = '/api/conversation'

export type ConversationReach = (
  name: string,
) => { link: RemoteLink; remote: Remote; live: boolean } | null

/** What whoever starts the orchestrator needs to make its conversation one on every machine. */
export interface ConversationPlace {
  home: string
  me(): MachineNamed
  hub(): HubLink | null
  /** Said where the conversation is drawn, in Tade's words. */
  say(text: string): void
  /** Written down where Tade's own trouble goes. */
  warn(text: string): void
  /** Entries another machine wrote were taken in: drawn below the conversation, marked with whose they are. */
  took(settled: readonly Settled[]): void
  clock(at: number): string
  now(): number
  /** What this process has read of the records, kept while an orchestrator is started again. */
  records?: ConversationRecords
  /**
   * The orchestrator's, once it is up on a harness that keeps one conversation
   * everywhere; `'starting'` while it is coming up again; null where it runs on
   * one that keeps none, or did not start.
   */
  use(one: OneConversation | 'starting' | null): void
  /**
   * Asked as the orchestrator is about to be started: the hub that owns this
   * machine's conversation, which then runs no orchestrator of its own — what
   * stands in for it is already there — or null, and one is started here.
   */
  owner?(): Promise<string | null>
  /** This machine's own came up, where it was not it that was answering before: what waited for it is said. */
  ownUp?(): void
}

export interface FleetConversationDeps {
  /** Said in the strip. */
  say(said: string): void
  /**
   * Drawn below the conversation: what another machine said, read back out of
   * the record — `said` naming the machine each entry was said on, by when it
   * was written (`saidOnIn`).
   */
  later(said: ReadonlyMap<number, string>): void
  /** What stands in here for the hub's orchestrator, and what it keeps (`hub-talk.ts`). */
  standIn?: StandIn
}

/** What the window does as the conversation goes to the hub and comes back. */
export interface StandIn {
  /** Put the stand-in where the orchestrator is: what is said from here on is kept, and sent on `release`. */
  in(): void
  /** What is kept may go to the hub. */
  release(): void
  /** What never reached the hub, said to this machine's own orchestrator, which is up. */
  back(): Promise<void>
}

/**
 * Which machine said each entry just taken in, by when it was written, as the
 * record's history reads that (`HistoryItem.at`): what marks another machine's
 * line with its name where it arrives only by the record (`withLater`). Only a
 * host name's letters of what that machine calls itself; an entry nobody could
 * say whose it was is not in it, and is drawn unmarked rather than guessed.
 */
export function saidOnIn(settled: readonly Settled[]): Map<number, string> {
  const out = new Map<number, string>()
  for (const one of settled) {
    if (!('said' in one)) continue
    for (const { at, on } of one.said) {
      const when = Date.parse(at)
      if (!Number.isNaN(when)) out.set(when, machineLabel(on))
    }
  }
  return out
}

/**
 * Whether a hub that would not read an ask naming the conversation this
 * machine is on refuses `session` itself: an ask of nothing but who this is
 * and the conversation is refused, and the same without the conversation is
 * answered. That is a Tade older than fresh conversations, whose door refuses
 * a field it does not know (`ConversationBody`) — not this machine's request
 * being wrong, which still says so. Neither ask gives, wants or leases
 * anything, so neither can write into the copy of another conversation; a
 * link that fails meanwhile is a hub that cannot say, and the 400 stands.
 */
async function refusesSession(
  link: RemoteLink,
  name: string,
  ask: ConversationAsk,
): Promise<boolean> {
  const who = { from: ask.from, harness: ask.harness }
  try {
    const named = await link.request(name, DOOR, { ...who, session: ask.session })
    if (named.status !== 400) return false
    return (await link.request(name, DOOR, who)).status === 200
  } catch (err) {
    if (err instanceof LinkError) return false
    throw err
  }
}

export class FleetConversation {
  private readonly wire: Wiring
  private readonly deps: FleetConversationDeps
  private one: OneConversation | null = null
  /**
   * Until the orchestrator's start has settled, a machine asking is told to
   * wait (`STARTING`) rather than refused: the door opens before the
   * orchestrator is up, and refusing then was a 500 reported from both ends
   * on every start of a hub (TADE-A, TADE-B).
   */
  private starting = true
  private reach: ConversationReach | null = null
  /** Whether the orchestrator came up, and why not where it did not: told by whoever starts it. */
  private thinker: { state: OrchestratorStanding['state']; said: string | null } = {
    state: 'starting',
    said: null,
  }
  private readonly downAt = new Map<string, number>()
  /** What was read of the records, kept past an orchestrator started again and past a restart. */
  private readonly records: ConversationRecords
  private lastAt = 0
  private busy = false
  /**
   * The machines that link here whose exchange this machine, as the hub,
   * last took rather than refused, by the name their copy is kept under
   * (`seenName`): their turns are turns of this conversation (`joinedBy`).
   */
  private readonly joiners = new Set<string>()
  /** Who owns this machine's conversation, as settled with the hub (`hub-owner.ts`). */
  private readonly ownership: HubOwner
  /** The conversation the orchestrator here last had: what is handed over, once nothing writes it. */
  private last: OneConversation | null = null
  /** The hub the stand-in is in for, from before the hub owns the conversation until this machine's own is up again. */
  private standsFor: string | null = null
  /** The stand-in is in, and it is not settled yet whether the hub owns the conversation. */
  private leaving = false
  /** The hub gave the conversation back, or never had it: what waits here goes to this machine's own. */
  private returning = false
  private triedAt = Number.NEGATIVE_INFINITY
  private notYet = ''

  constructor(wire: Wiring, deps: FleetConversationDeps) {
    this.wire = wire
    this.deps = deps
    this.ownership = new HubOwner(wire.opts.home)
    this.records = new ConversationRecords({
      dir: conversationKeptDir(wire.opts.home),
      machine: wire.opts.client.machine.id,
      warn: (text) => this.warn(text),
    })
  }

  /** Written down where Tade's own trouble goes. */
  private warn(text: string): void {
    void this.wire.opts.client.log
      .append({ type: 'warning', task: null, detail: { message: `the conversation: ${text}` } })
      .catch((err: unknown) => this.wire.note(err))
  }

  /**
   * The hub that owns this machine's conversation now, by its name here, or
   * null: the switch is on, and the hub said it has all that was said here.
   */
  owned(): string | null {
    const hub = hubOwns(this.wire.opts.config)
    return hub !== null && this.ownership.hub === hub ? hub : null
  }

  /** The hub the line is for: the one that owns it, or that the stand-in here is in for. */
  ownedOrGoing(): string | null {
    return this.owned() ?? this.standsFor
  }

  /**
   * Who owns the conversation, settled as the orchestrator is to be started.
   * The hub only where it has everything said here: an orchestrator here that
   * has never run has said nothing, and one that has hands over what it said
   * first, between the last thing it wrote and anything else.
   */
  private async settleOwner(): Promise<string | null> {
    const hub = hubOwns(this.wire.opts.config)
    if (hub === null) {
      if (this.ownership.hub !== null) {
        this.returning = true
        const was = this.ownership.hub
        // Nothing more goes there meanwhile: what never reached it is said here.
        this.stand(was)
        await this.ownership.none()
        this.deps.say(
          `This machine's own orchestrator answers here again. What was said on ${was} meanwhile is copied back as it is reached.`,
        )
      }
      return null
    }
    if (this.ownership.hub !== hub) {
      const given = (await this.neverRan())
        ? { given: true as const }
        : this.last
          ? await this.last.handOver()
          : { given: false as const, because: 'the orchestrator here has not come up yet' }
      if (!given.given) {
        this.later(hub, given.because)
        if (this.leaving) this.returning = true
        this.leaving = false
        return null
      }
      await this.ownership.is(hub, this.wire.now())
      this.last = null
      this.deps.say(
        `${hub} has everything said here and owns the conversation from now on: what you type here goes to its orchestrator, and this machine keeps no copy.`,
      )
    }
    this.leaving = false
    this.notYet = ''
    this.stand(hub)
    this.deps.standIn?.release()
    this.starting = false
    this.thinker = { state: 'up', said: null }
    return hub
  }

  /** Whether no orchestrator ever came up in this home: there is nothing to hand over. */
  private async neverRan(): Promise<boolean> {
    if (this.last !== null) return false
    const told = await this.wire.opts.client.events({ types: ['orchestrator_told'], limit: 1 })
    return told.length === 0
  }

  /** The switch is on and the hub does not own it yet: said once for each reason, and tried again. */
  private later(hub: string, because: string): void {
    this.triedAt = this.wire.now()
    if (this.notYet === because) return
    this.notYet = because
    this.deps.say(
      `${hub} does not own the conversation yet: ${because}. This machine's own orchestrator answers until it does, and it is tried again by itself.`,
    )
  }

  private stand(hub: string): void {
    this.standsFor = hub
    this.deps.standIn?.in()
  }

  /** On the beat: the switch was turned, and nothing is being said. */
  private turned(working: boolean): void {
    const restart = this.wire.opts.restartThinker
    const hub = hubOwns(this.wire.opts.config)
    if (!restart || working || this.leaving || this.starting) return
    if (hub === null) {
      if (this.ownership.hub === null) return
    } else {
      if (this.owned() !== null) return
      if (this.wire.now() - this.triedAt < TURN_AGAIN_MS) return
      if (!this.one?.level) return
      // What is said from here on waits for the hub, or comes back to this machine's own.
      this.triedAt = this.wire.now()
      this.leaving = true
      this.stand(hub)
    }
    this.starting = true
    void restart().catch((err: unknown) => {
      this.leaving = false
      this.starting = false
      this.deps.say(`Who owns the conversation could not be changed: ${why(err)}`)
    })
  }

  /** How the window reaches its remotes. Never set under `tade serve`, which dials nobody. */
  withReach(reach: ConversationReach): void {
    this.reach = reach
  }

  /** What the orchestrator's start is handed (`orchestrating.ts`). */
  place(): ConversationPlace {
    return {
      home: this.wire.opts.home,
      me: () => ({ id: this.wire.opts.client.machine.id, name: machineLabel() }),
      hub: () => this.hub(),
      say: (text) => this.deps.say(text),
      warn: (text) => this.warn(text),
      took: (settled) => this.deps.later(saidOnIn(settled)),
      clock: (at) => clockOf(at),
      now: () => this.wire.now(),
      records: this.records,
      owner: () => this.settleOwner(),
      ownUp: () => {
        this.standsFor = null
        if (!this.returning) return
        this.returning = false
        void this.deps.standIn
          ?.back()
          .catch((err: unknown) =>
            this.deps.say(`What waited here for the hub could not be said here: ${why(err)}`),
          )
      },
      use: (one) => {
        if (one === 'starting') this.last = this.one ?? this.last
        else if (one !== null) this.last = one
        this.starting = one === 'starting'
        this.one = one === 'starting' ? null : one
        if (one === 'starting') this.thinker = { state: 'starting', said: null }
      },
    }
  }

  /** The hub over its link, where another machine is the hub; null where this one keeps the lease. */
  hub(): HubLink | null {
    const { hub } = hubOf(this.wire.opts.config)
    if (!hub || !this.reach) return null
    const name = hub.name
    const up = this.reach(name)?.live === true
    if (up) this.downAt.delete(name)
    else if (!this.downAt.has(name)) this.downAt.set(name, this.wire.now())
    return {
      name,
      up,
      downSince: this.downAt.get(name) ?? null,
      send: async (ask: ConversationAsk) => {
        const held = this.reach?.(name)
        // The link down as it was asked, or nothing answering there — its
        // window restarting: given at the next exchange, not trouble (`HubAway`).
        if (!held?.live) throw new HubAway(`${name} is not linked`)
        let answer: Answer
        try {
          answer = await held.link.request(name, DOOR, ask)
        } catch (err) {
          if (err instanceof LinkError) throw new HubAway(err.message)
          throw err
        }
        // Unread: the exchange checks every answer before it takes anything (`ConversationReply`).
        if (answer.status === 200) return answer.body
        // Its orchestrator not up yet: waited for, and not trouble.
        if (
          answer.status === 503 &&
          (answer.body as { error?: unknown } | null)?.error === STARTING
        )
          throw new HubStarting(name)
        // An older Tade there has no such door: said in words, and carried on apart.
        if (answer.status === 404) {
          throw new HubOlder(
            `${name} runs a Tade with no one conversation across machines: upgrade Tade there`,
          )
        }
        // Or a door older than fresh conversations, whose schema refuses the
        // one this machine went on in (TADE-12): asked rather than guessed.
        if (
          answer.status === 400 &&
          ask.session !== undefined &&
          (await refusesSession(held.link, name, ask))
        ) {
          throw new HubOlder(
            `${name} runs a Tade that keeps only the orchestrator's first conversation, and this one is ${ask.session}: upgrade Tade there, or start it again if it was`,
          )
        }
        const said = (answer.body as { said?: unknown } | null)?.said
        throw new Error(
          `${name} would not exchange the conversation (${answer.status})${typeof said === 'string' ? `: ${printable(said)}` : ''}`,
        )
      },
    }
  }

  /**
   * The hub this window's own conversation is one with, so a turn running
   * there is escape's to stop from here (`remote-talk.ts`); null where none is
   * named, or the last exchange with it was refused or failed.
   */
  oneWith(): string | null {
    const owned = this.owned()
    if (owned !== null) return owned
    const joined = this.one?.joined ?? null
    return joined !== null && hubOf(this.wire.opts.config).hub?.name === joined ? joined : null
  }

  /**
   * The hub whose turns are turns of this machine's conversation, by its
   * name here, whether or not its link is up this minute: named as the hub,
   * with the orchestrator here on a harness that keeps one conversation
   * everywhere (or still coming up), and the hub not having said it keeps
   * its own. Its tab folds into the one strip (`remote-talk.ts`), and its
   * lines are drawn there as they run (`fleet-talk.ts`).
   */
  sharesWith(): string | null {
    const owned = this.owned()
    if (owned !== null) return owned
    const hub = hubOf(this.wire.opts.config).hub?.name ?? null
    if (hub === null || this.one?.refused === true) return null
    return this.one !== null || this.starting ? hub : null
  }

  /** Whether a machine that links here exchanges this conversation, by its copy's name (`ProjectionsHeld`). */
  joinedBy(name: string): boolean {
    return this.joiners.has(seenName(name).toLowerCase())
  }

  /** The orchestrator came up (`Heart.attachThinker`). */
  started(): void {
    this.thinker = { state: 'up', said: null }
  }

  /** The orchestrator did not start, and why (`Heart.thinkerFailed`). */
  failed(reason: string): void {
    this.thinker = { state: 'failed', said: reason }
  }

  /**
   * How the orchestrator here stands, as another machine of the person's is
   * told it (`/api/machine`): whether it came up, whether its conversation is
   * one across the machines, and with which hub — what a reload of every
   * machine is checked against (`fleet-reload.ts`).
   */
  standing(): OrchestratorStanding {
    return {
      state: this.thinker.state,
      said: this.thinker.said === null ? null : printable(this.thinker.said).slice(0, 600),
      shares: this.one !== null || this.owned() !== null,
      joined: this.owned() ?? this.one?.joined ?? null,
      model: this.wire.opts.config.orchestrator.model || null,
    }
  }

  /** The far half: one request of a machine that links here. */
  web(): WebConversation {
    return async (body) => {
      const one = this.one
      if (!one) {
        if (this.starting) return STARTING
        throw new Error(
          'the orchestrator here is not running on a harness that keeps one conversation on every machine',
        )
      }
      const answer = await one.answer(body)
      const name = seenName(body.from.name).toLowerCase()
      if (answer.refused === undefined) this.joiners.add(name)
      else this.joiners.delete(name)
      return answer
    }
  }

  /** A machine that hands its words here (`hub-words.ts`) has no turns of its own to fold in. */
  notJoined(name: string): void {
    this.joiners.delete(seenName(name).toLowerCase())
  }

  /** The beat: exchange and take in, between turns, one at a time. Never throws. */
  beat(working: boolean): void {
    this.turned(working)
    const one = this.one
    if (!one || this.busy) return
    const now = this.wire.now()
    if (now - this.lastAt < (one.othersTurn ? FAST_MS : AGAIN_MS)) return
    this.lastAt = now
    this.busy = true
    void one
      .idle(working)
      .catch((err: unknown) =>
        this.deps.say(`The conversation could not be exchanged: ${why(err)}`),
      )
      .finally(() => {
        this.busy = false
      })
  }
}
