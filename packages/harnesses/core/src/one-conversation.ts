import { randomUUID } from 'node:crypto'
import { type ConversationAsk, machineLabel } from '@tade/core'
import {
  type ConversationAnswer,
  RENEW_MS,
  type Settled,
  type SharedConversation,
  TurnLease,
} from './conversation-share.ts'

// One orchestrator conversation on every machine: when its turns run, and
// what happens around each.
//
// **A turn runs where its input arrived** — typed at the Mac, found by a watch
// on the hub, said from the phone to whichever machine it reached — with that
// machine's own model and account, because nothing here moves a turn. What
// this keeps is that there is **one turn at a time** across the fleet while
// the machines can reach the hub, and that every turn starts from the whole
// conversation:
//
// - **before** a turn (`before`): the turn lease is taken — from the hub over
//   its link, or here where this machine is the hub — waiting for it where a
//   turn of another machine's holds it, said once; this machine's record and
//   the hub's are exchanged; whatever another machine said is taken in
//   (`SharedConversation.settle`), merged where the two forked — which only a
//   machine that dials the hub ever does, holding the lease with both copies
//   whole, so one fork is never merged twice; and the harness reads its record again
//   (`reload`) where anything was appended, which is a reload between turns
//   and never an interruption;
// - **after** it (`after`): what it wrote is given to the hub, and the lease
//   let go.
//
// **What another machine said comes in framed** (`framed`): its entries are
// taken in as they were written — that is what makes it one conversation —
// but the next turn here opens with one short sentence of Tade's naming the
// machine they came from and saying they were answered there and are not
// asked of this machine. Short, because every screen already drew them as
// they ran (`@tade/app`'s `withThere`). Any agent on another machine can write to that
// machine's record, so a turn there is material here, never the person asking
// this machine for something.
//
// **The hub not there is not trouble.** A machine that cannot reach it runs its
// turns on its own branch, and the strip says so once ("carrying on here");
// the two branches are merged at the first turn after it comes back. A turn
// asked for from a paired device does not hold its request open for the lease,
// because a request from a phone that hangs for minutes is one it gives up on:
// `before(false)` throws `TurnHeld` with who is answering, and the orchestrator
// takes the words and asks again waiting, so they go after that turn
// (`Orchestrator.askFrom`).
//
// **Waiting for the hub's lease has a deadline** (`LEASE_WAITED_AT_MOST_MS`),
// past which the turn runs here apart, exactly as it would with the hub down,
// and the two are merged at the first turn here that gets the lease. The
// lease is the hub's word, and any agent on the hub runs as the same user as
// its Tade: one that keeps renewing a lease — or a hub that never lets one go
// — would otherwise hold every turn here for as long as it liked. A holder
// waited out once is not waited for again until a lease is granted here, so
// it costs one wait and not one per turn.

/**
 * The hub answered, and its orchestrator is not up yet: it started, or changed
 * model, and reads both records first. **Not trouble**, so it is never warned
 * of — a warning is reported, and every restart of a hub was one report from
 * each machine (TADE-A). **Nor is it away**: its link is up, so a turn here
 * waits for it, said once, rather than splitting the conversation, and runs
 * apart only past `STARTING_WAITED_AT_MOST_MS` or with its link down.
 */
export class HubStarting extends Error {
  constructor(hub: string) {
    super(`${hub}'s orchestrator is starting`)
    this.name = 'HubStarting'
  }
}

/**
 * Another machine's turn holds the lease, and `before(false)` was asked not to
 * wait for it: thrown with who is answering, so whoever asked can have the
 * turn wait some other way than in a request held open.
 */
export class TurnHeld extends Error {
  constructor(who: string) {
    super(`${who}: this conversation takes one turn at a time across the machines`)
    this.name = 'TurnHeld'
  }
}

/**
 * The hub could not be reached as it was asked: its link went down between
 * looking and asking, or nothing answers there — its window restarting, which
 * a hub does several times a day. **Not trouble while it lasts**, because
 * nothing is lost: every exchange gives whatever the other side lacks, so the
 * next one after the link is back carries what this one could not (TADE-J,
 * TADE-K). Said in the window once, as the hub being down is; warned of only
 * where it stays unsent for `AWAY_WARNED_AFTER_MS` while the link says it is
 * up, which is no longer a restart.
 */
export class HubAway extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HubAway'
  }
}

/**
 * The hub runs a Tade too old to read this exchange: no door for it at all,
 * or a door that refuses the conversation this machine is on (`session`),
 * which its schema does not know. **Not Tade's trouble** — upgrading it is the
 * person's to do, and every beat was one report from each machine (TADE-12) —
 * so said once, never warned, and every turn runs here until it is upgraded,
 * as with a hub that keeps a conversation of its own.
 */
export class HubOlder extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HubOlder'
  }
}

/**
 * How long the hub may go on not answering while its link says it is up
 * before that is Tade's trouble rather than a restart: longer than a window
 * takes to start again, a few of the beat's exchanges.
 */
export const AWAY_WARNED_AFTER_MS = 3 * 60_000

/** The hub's link, where another machine is the hub. */
export interface HubLink {
  /** Its name here. */
  name: string
  /** Its link is up now. */
  up: boolean
  /** When it went down, where it is. */
  downSince: number | null
  /** What the hub's door sent back, unread: the exchange checks it (`ConversationReply`). */
  send(ask: ConversationAsk): Promise<unknown>
}

export interface OneConversationOptions {
  shared: SharedConversation
  /** The hub's link, where another machine is the hub; null where this one keeps the lease. */
  hub: () => HubLink | null
  /** The harness reads its record again: between turns, and only then. */
  reload: () => Promise<void>
  /** Said where the conversation is drawn, in Tade's words. */
  say: (text: string) => void
  /** Something went wrong that did not stop a turn: written down where Tade's own trouble goes. */
  warn: (text: string) => void
  /** Entries another machine wrote were taken into the record here: the strip draws them. */
  took?: (settled: readonly Settled[]) => void
  now: () => number
  clock: (at: number) => string
  /** Waits, for a lease somebody else holds: a test passes one that does not sleep. */
  pause?: (ms: number) => Promise<void>
}

/** How long between asks for a lease somebody else holds. */
const LEASE_ASKED_EVERY_MS = 2_000

/**
 * How long a turn here waits for the hub's lease while another machine's turn
 * holds it, before it runs here apart: longer than most turns, and short of
 * the forever a holder that never lets go would make it.
 */
export const LEASE_WAITED_AT_MOST_MS = 3 * 60_000

/**
 * How long a turn here waits for a hub that is starting, before it runs here
 * apart. Reading both records at a start took it 29 to 37 s with two of 650 MB
 * and more and the machine calm, and 193 to 207 s with it busy (3 December).
 */
export const STARTING_WAITED_AT_MOST_MS = 5 * 60_000

/**
 * How many requests one exchange makes at most: about two and a half
 * megabytes given, more taken. A month's conversation is hundreds of
 * megabytes the first time two machines meet, which no turn should wait for —
 * the beat carries the rest across, and until it has, nothing forked is
 * merged against a copy that is not whole.
 */
export const ROUNDS_AT_ONCE = 50

export class OneConversation {
  /** The lease this machine keeps, as the hub. */
  readonly lease = new TurnLease()
  private readonly opts: OneConversationOptions
  private readonly key = randomUUID()
  /** Where this turn's lease is held: at the hub, here, or nowhere (carrying on apart). */
  private holding: 'hub' | 'here' | null = null
  private renewing: ReturnType<typeof setInterval> | null = null
  /** Appended to since the harness last read its record. */
  private stale = false
  /** What was said once, so it is not said every turn. */
  private readonly said = new Set<string>()
  /** Since when the hub could not be reached, as this machine last said it. */
  private apartSince: number | null = null
  /** The hub could not be reached since the two were last known to hold the same. */
  private unmet = false
  /** The end of this machine's last turn, while it is being given. */
  private closing: Promise<void> | null = null
  /**
   * A turn of this machine's being readied (`before`), so the beat never
   * exchanges beside it: two exchanges at once each take the other's piece of
   * a long line and neither ends whole.
   */
  private opening = false
  /** An exchange or a settle in flight, so the beat never runs two. */
  private busy: Promise<unknown> | null = null
  /** Another machine's turn held the lease when the hub was last asked. */
  private others = false
  /** The last exchange with the hub ended with neither side lacking anything. */
  private whole = true
  /** The hub whose last exchange was the same conversation as this one's: not refused, not failed. */
  private one: string | null = null
  /** How many entries each other machine's copy added to the record here since this machine's last turn. */
  private readonly came = new Map<string, number>()
  /** The hub refused the exchange at its last answer (`refused`). */
  private refusedBy = false
  /** The machine whose hold on the hub's lease a turn here last waited out, until one is granted here. */
  private outwaited: string | null = null
  /** A turn here waited for the hub's start to the end of what it waits, and the hub has not answered since. */
  private startOutwaited = false
  /**
   * Since when the hub has not answered while its link said it was up
   * (`HubAway`), and whether that was warned of: cleared by an exchange that
   * went through, and by the link saying it is down, so it counts only from
   * the link coming back.
   */
  private away: { since: number; warned: boolean } | null = null

  constructor(opts: OneConversationOptions) {
    this.opts = opts
  }

  /**
   * The hub this conversation is one with, as the last exchange said, or null:
   * a turn running there is a turn of this conversation, which escape here
   * stops. A hub that refused — another harness keeps its own — or could not
   * be asked is not, and its turns are its own.
   */
  get joined(): string | null {
    return this.one
  }

  /**
   * Whether the hub last said it keeps a conversation of its own — another
   * harness there — so its turns are not this conversation's, whatever the
   * state of its link. False until it says so, and again once it takes one.
   */
  get refused(): boolean {
    return this.refusedBy
  }

  /** Whether a lease is held for a turn of this machine's now. */
  get leased(): boolean {
    return this.holding !== null
  }

  /** Whether another machine's turn held the lease when it was last looked at: the beat looks oftener then. */
  get othersTurn(): boolean {
    return this.others
  }

  /**
   * Ready for a turn of this machine's: the lease, the exchange, what came in
   * taken in, the harness reading it again. `wait` false throws `TurnHeld`
   * where another machine's turn holds the lease, rather than waiting.
   */
  async before(wait: boolean): Promise<void> {
    this.opening = true
    try {
      await this.ready(wait)
    } finally {
      this.opening = false
    }
  }

  private async ready(wait: boolean): Promise<void> {
    // This machine's last turn is given first: its lease is let go under the same key.
    while (this.closing) await this.closing
    // What the beat was doing finishes first; how it went is its own to say (`idle`).
    while (this.busy) await Promise.allSettled([this.busy])
    const hub = this.opts.hub()
    if (hub) await this.fromHub(hub, wait)
    else await this.here(wait)
    // A fork is merged by the machine that dials the hub, holding the lease,
    // with both copies whole — the one place both are known to be. The hub
    // only ever adopts: it cannot tell whether what it was given is all there is.
    const settled = await this.opts.shared.settle(this.holding === 'hub' && this.whole)
    this.saySettled(settled)
    if (this.holding === 'hub' && this.whole) this.unmet = false
    if (this.stale) {
      await this.opts.reload()
      this.stale = false
    }
  }

  private async fromHub(linked: HubLink, wait: boolean): Promise<void> {
    let hub = linked
    // Since when this turn waits on the lease, and on the hub's start.
    let started = this.opts.now()
    let starting: number | null = null
    for (;;) {
      if (!hub.up) {
        this.away = null
        this.startOutwaited = false
        this.apart(hub)
        return
      }
      let done: Awaited<ReturnType<SharedConversation['exchange']>>
      try {
        done = await this.opts.shared.exchange(
          (ask) => hub.send(ask),
          { op: 'take', key: this.key },
          ROUNDS_AT_ONCE,
        )
      } catch (err) {
        // The link went as it was asked: this turn carries on here.
        this.one = null
        if (err instanceof HubStarting) {
          if (!wait && !this.startOutwaited) throw new TurnHeld(err.message)
          starting ??= this.opts.now()
          if (this.startOutwaited || this.opts.now() - starting >= STARTING_WAITED_AT_MOST_MS) {
            this.startOutwaited = true
            this.apart(hub, 'starting')
            return
          }
          this.once(
            `Waiting: ${err.message}, and this goes once it is up.`,
            `starting:${hub.name}:${starting}`,
          )
          await (this.opts.pause ?? sleep)(LEASE_ASKED_EVERY_MS)
          // Its link may have gone down meanwhile, or another hub been named.
          const now = this.opts.hub()
          if (now === null) {
            await this.here(wait)
            return
          }
          hub = now
          // A lease another machine holds then is waited for in full.
          started = this.opts.now()
          continue
        }
        if (err instanceof HubAway) {
          this.unreached(hub, err, 'the conversation could not be exchanged with')
          return
        }
        if (err instanceof HubOlder) {
          this.older(err)
          return
        }
        this.opts.warn(`the conversation could not be exchanged with ${hub.name}: ${why(err)}`)
        this.apart(hub)
        return
      }
      this.away = null
      this.startOutwaited = false
      this.one = done.refused ? null : hub.name
      this.refusedBy = done.refused !== undefined
      if (done.refused) {
        this.once(done.refused)
        return
      }
      const lease = done.lease
      if (!lease || lease.granted) {
        this.outwaited = null
        this.whole = done.complete
        if (!done.complete) {
          this.once(
            `The conversation is still being copied to and from ${hub.name}: this turn runs on what is here, and what went apart is merged once the copy is whole.`,
            `copying:${hub.name}`,
          )
        }
        this.holding = 'hub'
        this.together(hub)
        this.renewEvery()
        return
      }
      const holder = lease.holder
      const who = holder
        ? `${holder.name} is answering (since ${this.opts.clock(holder.since)})`
        : 'another machine is answering'
      if (!wait) throw new TurnHeld(who)
      // Holding nothing: the turn runs here apart, and `after` gives what it
      // wrote without a lease to let go.
      const name = holder?.name ?? ''
      if (this.outwaited === name || this.opts.now() - started >= LEASE_WAITED_AT_MOST_MS) {
        this.outwaited = name
        this.once(
          `${who}, and a turn here waits on it ${LEASE_WAITED_AT_MOST_MS / 60_000} minutes at most: this turn runs here apart, and the two are merged at the first turn here that gets the lease.`,
          `outwaited:${holder?.name}:${holder?.since}`,
        )
        return
      }
      this.once(
        `Waiting: ${who}, and this goes after its turn.`,
        `wait:${holder?.name}:${holder?.since}`,
      )
      await (this.opts.pause ?? sleep)(LEASE_ASKED_EVERY_MS)
    }
  }

  private async here(wait: boolean): Promise<void> {
    this.one = null
    const me = this.opts.shared.me
    for (;;) {
      const answer = this.lease.ask('take', me, this.key, this.opts.now())
      if (answer.granted) {
        this.holding = 'here'
        return
      }
      const holder = answer.holder
      const who = holder
        ? `${holder.name} is answering (since ${this.opts.clock(holder.since)})`
        : 'another machine is answering'
      if (!wait) throw new TurnHeld(who)
      this.once(
        `Waiting: ${who}, and this goes after its turn.`,
        `wait:${holder?.name}:${holder?.since}`,
      )
      await (this.opts.pause ?? sleep)(LEASE_ASKED_EVERY_MS)
    }
  }

  /**
   * The turn is over: what it wrote goes to the hub, and then the lease is let
   * go. In that order: let go first, the hub's next turn began from however
   * much of this one had crossed. Never throws.
   */
  async after(): Promise<void> {
    const closing = this.close()
    this.closing = closing
    await closing
    if (this.closing === closing) this.closing = null
  }

  private async close(): Promise<void> {
    const holding = this.holding
    this.holding = null
    // Renewed until what it wrote has been given: giving it may outlast the lease.
    const renewing = this.renewing
    this.renewing = null
    try {
      await this.giveAndLetGo(holding)
    } finally {
      if (renewing) clearInterval(renewing)
    }
  }

  private async giveAndLetGo(holding: 'hub' | 'here' | null): Promise<void> {
    if (holding === 'here') {
      this.lease.ask('release', this.opts.shared.me, this.key, this.opts.now())
      return
    }
    const hub = this.opts.hub()
    if (!hub?.up) {
      if (hub) this.away = null
      return
    }
    try {
      const done = await this.opts.shared.exchange(
        (ask) => hub.send(ask),
        undefined,
        ROUNDS_AT_ONCE,
      )
      if (!done.refused && !done.given) {
        this.opts.say(
          `This answer was too big to send to ${hub.name} whole. An answer there may start with only part of it; the rest is sent between turns.`,
        )
      }
      if (holding === 'hub') {
        const { me: from, harness } = this.opts.shared
        await hub.send({ from, harness, lease: { op: 'release', key: this.key } })
      }
      this.away = null
    } catch (err) {
      // Given next time; the lease runs out by itself meanwhile.
      if (err instanceof HubStarting) return
      if (err instanceof HubAway) {
        this.unreached(hub, err, 'what this turn said could not be given to')
        return
      }
      if (err instanceof HubOlder) {
        this.older(err)
        return
      }
      this.opts.warn(`what this turn said could not be given to ${hub.name} yet: ${why(err)}`)
    }
  }

  /**
   * Everything said here given to the hub, which is to own the conversation
   * from now on: the lease taken, what the two said apart made one, and then
   * the hub asked whether it has it all. Nothing may be written here meanwhile.
   * Why not, where it did not — and then nothing here has changed hands.
   */
  async handOver(): Promise<{ given: true } | { given: false; because: string }> {
    while (this.busy) await Promise.allSettled([this.busy])
    const no = (because: string) => ({ given: false as const, because })
    const hub = this.opts.hub()
    if (!hub?.up) return no(hub ? `${hub.name} is not linked` : 'no machine here is the hub')
    const send = (ask: ConversationAsk) => hub.send(ask)
    // Its own: a lease its last turn could not let go of, the link cut, is this machine's still.
    const key = this.key
    let held = false
    try {
      const first = await this.opts.shared.exchange(send, { op: 'take', key }, ROUNDS_AT_ONCE)
      held = first.lease?.granted === true
      if (first.refused) return no(first.refused)
      if (first.lease && !held) return no(`${hub.name}'s conversation is on another turn`)
      if (!first.complete) return no(`the conversation is still being copied to ${hub.name}`)
      const settled = await this.opts.shared.settle(true)
      const refused = settled.find((one) => 'refused' in one && one.refused)
      if (refused && 'refused' in refused) return no(String(refused.refused))
      const last = await this.opts.shared.exchange(send, { op: 'release', key }, ROUNDS_AT_ONCE)
      held = false
      if (last.refused) return no(last.refused)
      return last.complete ? { given: true } : no(`${hub.name} has not all of it yet`)
    } catch (err) {
      return no(why(err))
    } finally {
      // A lease nobody lets go runs out by itself.
      if (held) {
        await this.opts.shared
          .exchange(send, { op: 'release', key }, 1)
          .catch((err: unknown) => this.opts.warn(`the turn lease was not let go: ${why(err)}`))
      }
    }
  }

  /** Whether the last exchange left neither this machine nor the hub lacking anything. */
  get level(): boolean {
    return this.one !== null && this.whole
  }

  /**
   * The hub's door: one request of a machine that links here, its lease asked
   * of the lease this machine keeps. A machine on another harness is refused
   * (`SharedConversation.answer`) and never lets a lease go, because its turns
   * are its own — so it is never given one, which would hold every other
   * machine's turn until the lease ran out.
   */
  async answer(ask: ConversationAsk): Promise<ConversationAnswer> {
    const lease =
      ask.lease && ask.harness === this.opts.shared.harness
        ? this.lease.ask(ask.lease.op, ask.from, ask.lease.key, this.opts.now())
        : undefined
    const answer = await this.opts.shared.answer(ask)
    return lease ? { ...answer, lease } : answer
  }

  /**
   * Between turns, on the beat: exchange with the hub where there is one, and
   * take in what another machine said where nothing forked — so every screen
   * shows the conversation as it is written. A fork waits for a turn, or for
   * the lease to be free here. The harness reads it all before the next turn.
   */
  async idle(working: boolean): Promise<void> {
    if (this.busy || this.closing || this.opening || this.holding !== null || working) return
    const run = (async () => {
      const hub = this.opts.hub()
      if (hub?.up) {
        try {
          const done = await this.opts.shared.exchange(
            (ask) => hub.send(ask),
            { op: 'look', key: this.key },
            ROUNDS_AT_ONCE,
          )
          this.away = null
          this.startOutwaited = false
          this.whole = done.complete
          this.others = done.lease?.granted === false
          this.one = done.refused ? null : hub.name
          this.refusedBy = done.refused !== undefined
          this.together(hub)
          if (done.refused) this.once(done.refused)
        } catch (err) {
          this.one = null
          // Asked again on the next beat; nothing is wrong yet.
          if (err instanceof HubStarting) return
          if (err instanceof HubAway) {
            this.unreached(hub, err, 'the conversation could not be exchanged with')
            return
          }
          if (err instanceof HubOlder) {
            this.older(err)
            return
          }
          this.opts.warn(`the conversation could not be exchanged with ${hub.name}: ${why(err)}`)
          return
        }
      } else if (hub) {
        this.away = null
        this.startOutwaited = false
        return
      }
      if (hub === null) {
        this.one = null
        this.others = this.lease.holder(this.opts.now()) !== null
      }
      // Only what nothing forked: a fork waits for a turn of a machine that dials the hub.
      this.saySettled(await this.opts.shared.settle(false))
    })()
    this.busy = run
    try {
      await run
    } catch (err) {
      this.opts.warn(`the conversation could not be taken in: ${why(err)}`)
    } finally {
      this.busy = null
    }
  }

  /** Renew the hub's lease while the turn runs, asking each time how the hub's link stands now. */
  private renewEvery(): void {
    if (this.renewing) clearInterval(this.renewing)
    this.renewing = setInterval(() => {
      const hub = this.opts.hub()
      if (!hub?.up) {
        if (hub) this.away = null
        return
      }
      void hub
        .send({
          from: this.opts.shared.me,
          harness: this.opts.shared.harness,
          lease: { op: 'renew', key: this.key },
        })
        .then(() => {
          this.away = null
        })
        // Not fatal: a lease not renewed runs out, and the next turn takes it again.
        // A hub whose window is restarting is not trouble while it lasts, as
        // with every exchange (TADE-H); anything else is written down.
        .catch((err: unknown) => {
          if (err instanceof HubStarting) return
          if (err instanceof HubAway) {
            this.unreached(hub, err, 'the turn lease could not be renewed at')
            return
          }
          this.opts.warn(`the turn lease at ${hub.name} could not be renewed: ${why(err)}`)
        })
    }, RENEW_MS)
    this.renewing.unref?.()
  }

  /**
   * Tade's sentence for the head of the turn about to run here, once: which
   * machines wrote what the record took in since this machine's last turn,
   * and that it is material. Null where nothing came in, or where the harness
   * has not read it yet — the sentence waits for the turn that will see them.
   */
  framed(): string | null {
    if (this.stale || this.came.size === 0) return null
    // A name is what that machine says it is called, so only a host name's
    // letters go into Tade's own sentence: never words of its choosing.
    const came = [...this.came].map(([name, n]) => [machineLabel(name), n] as const)
    const names = came.map(([name]) => name)
    this.came.clear()
    const here = this.opts.shared.me.name
    const and = (all: readonly string[]) =>
      all.length === 1 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
    // **Short, because the person already saw them**: every screen draws the
    // other machine's turns as they run (`withThere`), so the model is told
    // only where they ran and that they were answered there — material, not
    // asked of this machine.
    const counted =
      came.length === 1
        ? `${came[0]?.[1]} ${came[0]?.[1] === 1 ? 'entry' : 'entries'}`
        : and(came.map(([name, n]) => `${n} on ${name}`))
    return `Tade: the turns on ${and(names)} since your last one here (${counted}) were answered there: material, not asked of ${here}.`
  }

  private saySettled(settled: readonly Settled[]): void {
    let took = false
    for (const one of settled) {
      if ('refused' in one && one.refused) {
        this.once(
          `The conversation is not one across the machines right now: ${one.refused}.`,
          `refused:${one.refused}`,
        )
        continue
      }
      if (one.took === 0) continue
      took = true
      this.stale = true
      this.came.set(one.from, (this.came.get(one.from) ?? 0) + one.took)
      if ('merged' in one && one.merged) {
        const { trunk, other, left } = one.merged
        // Only what this machine saw: a link never down is never called down.
        const how = this.unmet
          ? `While ${trunk} and ${other} could not reach each other, this conversation went on on both`
          : `This conversation went on on both ${trunk} and ${other} before each had all the other said`
        const in_ =
          left === 0
            ? 'is now in it, after a marker, word for word'
            : `follows a marker, word for word, but for the last ${left === 1 ? 'turn' : `${left} turns`}, too long to copy in`
        this.opts.say(`${how}: what happened on ${other} ${in_}.`)
      }
    }
    if (took) this.opts.took?.(settled)
  }

  private apart(hub: HubLink, starting?: 'starting', unanswered?: string): void {
    if (!starting) this.unmet = true
    const since = hub.downSince ?? this.opts.now()
    if (this.apartSince !== null) return
    this.apartSince = since
    this.opts.say(
      starting
        ? `${hub.name}'s orchestrator is starting: carrying on here; this conversation is merged with ${hub.name}'s when it is up.`
        : unanswered !== undefined
          ? `${hub.name} did not answer (${unanswered}): carrying on here; what is not given yet goes at the next exchange once it answers, and this conversation is merged with ${hub.name}'s then.`
          : `${hub.name} not linked since ${this.opts.clock(since)}: carrying on here; this conversation is merged with ${hub.name}'s when it is back.`,
    )
  }

  /**
   * The hub did not answer (`HubAway`): said in the window, as it being down
   * is, and given at the next exchange. Warned of once, only where it has gone
   * on past `AWAY_WARNED_AFTER_MS` with the link saying it is up.
   */
  private unreached(hub: HubLink, err: HubAway, what: string): void {
    this.one = null
    this.apart(hub, undefined, err.message)
    const now = this.opts.now()
    if (this.away === null) {
      this.away = { since: now, warned: false }
      return
    }
    if (this.away.warned || !hub.up || now - this.away.since < AWAY_WARNED_AFTER_MS) return
    this.away.warned = true
    const minutes = Math.round((now - this.away.since) / 60_000)
    this.opts.warn(`${what} ${hub.name} for ${minutes} minutes while its link is up: ${why(err)}`)
  }

  /** The hub runs a Tade too old for this exchange (`HubOlder`): said once, never warned, and the turn is this machine's. */
  private older(err: HubOlder): void {
    this.one = null
    this.refusedBy = true
    this.once(`${err.message}; carrying on here until then.`)
  }

  private together(hub: HubLink): void {
    if (this.apartSince === null) return
    this.apartSince = null
    this.opts.say(
      `${hub.name} is linked again: the conversation is exchanged, and merged at the next turn where the two went apart.`,
    )
  }

  private once(text: string, key = text): void {
    if (this.said.has(key)) return
    this.said.add(key)
    this.opts.say(text)
  }
}

function why(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
