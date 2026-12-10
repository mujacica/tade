import { randomBytes } from 'node:crypto'
import { printable } from '@tade/core'
import type { Answer, Held, Remote, RemoteLink } from '@tade/remotes-core'
import { inTime } from '@tade/web'
import type { Frame } from '../frame.ts'
import { type Machine, type Machines, type Missed, missedOf, type RemoteTalk } from '../machines.ts'
import { ORCHESTRATOR_TAB } from '../model.ts'
import { type TalkShown, talkingTo, talkSays, talkTabsOf, talkTranscript } from '../talk-tab.ts'
import { type Entry, onATurn } from '../transcript.ts'
import { flash, notify, type Wiring, why } from './context.ts'
import { NotKnown, NotSent, pressThere } from './press-there.ts'

// Another machine's orchestrator, talked to from this window:
// what is typed on its tab, sent to it as this machine's owner;
// escape on its tab, its turn stopped; and when its link comes back, what it
// says happened while the person was away, asked once and drawn on its tab.
//
// **Every message is that machine's own door** (`/api/ask/ask`, `/api/ask/stop`)
// over the link already held (`link.request`), never one of its own: as an
// owner, so the turn there reaches what its keyboard does — the owner channel
// exists to let this machine start work there — and with what this window last
// saw of the conversation (`was`, `rev`), so a message sent while it started
// answering somebody else is that machine's to refuse. What it answers is said
// on the tab as text, and **nothing typed on a machine's tab ever reaches this
// machine's orchestrator** — not when the machine is down, not when it refuses.
//
// **Escape on this machine's own line stops a turn on the hub** where the two
// are one conversation (`oneWith`) and its turn runs there: a turn runs where
// its input arrived, so the one in flight may be the hub's, and the same door
// stops it, said in the strip rather than on a tab nobody is looking at.
//
// **The card is asked for on every link coming back, and only then**
// (`/api/since`): how long ago it came back is the one thing sent, as an age,
// and that machine folds its own journal from the last moment it counted the
// person present (`@tade/core`'s `since.ts`). Read like everything it wrote
// (`missedOf`), kept on its tab until a message is sent there or the link
// comes back again, and said once in the strip.
//
// **A linked Tade Server's tab is the person's own conversation there**
// (design §8.4), so what is typed on it is said into it over `tade/1`
// (`RemoteTalkDeps.server`) rather than asked at an ssh link's door: one key
// per message, so the client's resending it after a dropped link is one
// message there. Nothing is passed to it by this machine's orchestrator — a
// server is told things by the person, on its tab, the desk or Slack. Escape
// on its tab stops its orchestrator's turn over `tade/1` too
// (`RemoteTalkDeps.serverStop`): the turn its newest turn line began, which is
// the talk's `rev`, so a press made on one turn never stops the next.

/** What talking to another machine's orchestrator needs of the links. */
export interface RemoteTalkDeps {
  reach(machine: string): { link: RemoteLink; remote: Remote; live: boolean } | null
  machines(): Machines
  skew(machine: string): number
  /** The hub this machine's own conversation is one with (`FleetConversation.oneWith`), or null. */
  oneWith?(): string | null
  /**
   * The hub whose turns are this machine's conversation's, link up or not
   * (`FleetConversation.sharesWith`): it has no tab, because its turns are
   * drawn in the one strip as they run there (`fleet-talk.ts`).
   */
  sharesWith?(): string | null
  /**
   * How words are said into the person's conversation on a linked Tade Server
   * (`ServerSource.say`), for a machine that is one; null for any other.
   */
  server?(machine: string): ((text: string, key: string) => Promise<void>) | null
  /**
   * How the turn of the person's orchestrator on a linked Tade Server is
   * stopped (`ServerSource.interrupt`), by the line that began it; null for
   * any other machine.
   */
  serverStop?(machine: string): ((turn: number) => Promise<void>) | null
}

/** How long passing something on may take, a link coming back included. */
const PASS_MS = 45_000

/** The longest ago a link may say it came back and still be told what was missed (`SINCE_BACK_MOST_MS`). */
const BACK_MOST_MS = 10 * 60_000

/**
 * How long a link must have heard nothing before its coming back is a return
 * worth a card: a network that dropped for a breath while somebody typed is
 * not one, and a lid closed over lunch is.
 */
export const AWAY_MS = 5 * 60_000

export class RemoteTalks {
  private readonly wire: Wiring
  private readonly deps: RemoteTalkDeps
  /** What this window said about each machine's conversation: a refusal, a machine not reached. */
  private readonly notes = new Map<string, readonly Entry[]>()
  /** The newest line of each conversation that was in front where it could be read. */
  private readonly seen = new Map<string, string>()
  /** Machines with something in their conversation nobody here has looked at yet. */
  private readonly unread = new Set<string>()
  /** A message on its way, by machine. */
  private readonly sending = new Set<string>()
  /** What each machine said happened while the person was away, as its link last came back. */
  private readonly missed = new Map<string, Missed>()
  /** Each link's last live stretch and when it was last heard from, to tell a return from a blip. */
  private readonly links = new Map<string, { live: number | null; heardAt: number | null }>()
  /** The tab in front as last folded, so a frame that moved nothing is handed the same one. */
  private shown: { of: readonly unknown[]; talk: TalkShown } | null = null

  constructor(wire: Wiring, deps: RemoteTalkDeps) {
    this.wire = wire
    this.deps = deps
  }

  /**
   * A tab per machine, and the conversation of the one in front — except the
   * hub this conversation is one with, whose turns are this strip's own.
   */
  facts(): Partial<Frame> {
    const all = this.deps.machines()
    const shared = this.deps.sharesWith?.() ?? null
    const talked = all.remotes.filter((one) => one.name !== shared)
    const machines = talked.length === all.remotes.length ? all : { ...all, remotes: talked }
    const front = talkingTo(this.wire.state)
    const machine = machines.remotes.find((one) => one.name === front)
    // A machine taken out of the config takes its tab with it, and the line
    // goes back to this machine's orchestrator — never words sent nowhere.
    if (front !== null && machine === undefined) {
      this.wire.put({ ...this.wire.state, bottom: ORCHESTRATOR_TAB })
    }
    if (machines.remotes.length === 0) return {}
    const reading = this.wire.state.bottomMode !== 'min'
    for (const one of machines.remotes) {
      const newest = one.talk?.lines.at(-1)?.id ?? ''
      // What was there when its conversation was first heard is not news.
      if (!this.seen.has(one.name)) {
        if (one.talk !== null) this.seen.set(one.name, newest)
      } else if (front === one.name && reading) {
        this.seen.set(one.name, newest)
        this.unread.delete(one.name)
      } else if (newest !== this.seen.get(one.name)) this.unread.add(one.name)
    }
    const tabs = talkTabsOf(machines, [...this.unread], this.wire.now())
    if (machine === undefined) return { talkTabs: tabs }
    return { talkTabs: tabs, talk: this.talkOf(machine) }
  }

  /**
   * What a link holds moved: which machines' orchestrators are on a turn, into
   * the state, where escape and the spinner read it — and a link live again
   * after `AWAY_MS` or more of hearing nothing from it, or for the first time
   * in this window, asks what was missed there.
   *
   * **Not on its journal word**, which is the obvious place and the wrong
   * one: a link a wake redials goes live → dialling → live, and the journal
   * hears nothing (`wordOf`), which is exactly the laptop opening after a
   * night that the card is for.
   */
  moved(name: string, held: Held): void {
    const was = this.links.get(name)
    const live = held.link.kind === 'live' ? held.link.since : null
    if (live !== null && live !== was?.live) {
      // Never live in this window is a first time, whatever was kept from an
      // earlier one: a projection read back off the disk says when it was
      // heard, and is not this window having heard it.
      const quiet =
        was?.live == null || was.heardAt == null ? Number.POSITIVE_INFINITY : live - was.heardAt
      if (quiet >= AWAY_MS) {
        void this.ask(name, Math.min(BACK_MOST_MS, Math.max(0, this.wire.now() - live)))
      }
    }
    this.links.set(name, { live: live ?? was?.live ?? null, heardAt: held.heardAt })
    this.busyNow()
  }

  /** A linked server's lines moved: whether its orchestrator is on a turn, into the state. */
  turnsMoved(): void {
    this.busyNow()
  }

  /** Which machines' orchestrators are on a turn, as the state has it for escape and the spinner. */
  private busyNow(): void {
    const busy = this.deps
      .machines()
      .remotes.filter((one) => one.link === 'live' && one.talk?.busy === true)
      .map((one) => one.name)
    const hub = this.deps.oneWith?.() ?? null
    const there = hub !== null && busy.includes(hub) ? hub : null
    const was = this.wire.state.talkBusy
    if (
      busy.length === was.length &&
      busy.every((name, at) => name === was[at]) &&
      there === this.wire.state.turnThere
    )
      return
    this.wire.put({ ...this.wire.state, talkBusy: busy, turnThere: there })
  }

  /**
   * What was typed, sent to the machine whose orchestrator's tab is in front.
   * False where none is, which leaves it to this machine's own; true however
   * it went there — what is typed on a machine's tab is never answered here.
   */
  say(said: string): boolean {
    const name = talkingTo(this.wire.state)
    if (name === null || !this.deps.machines().remotes.some((one) => one.name === name)) {
      return false
    }
    // Only words cross: a picture on the line stays here, for this machine's orchestrator.
    if (said !== '' && this.wire.state.attached.length > 0) {
      this.note(
        name,
        `only words go to ${name}: what is attached stays here, for the next thing said to this machine's orchestrator`,
      )
    }
    void this.send(name, said)
    return true
  }

  /**
   * Escape on a machine's tab: its turn stopped there. On this machine's own
   * line, with no turn here, the hub's turn of the same conversation. False
   * where neither is, which leaves it to this machine's orchestrator.
   */
  interrupt(): boolean {
    const name = talkingTo(this.wire.state)
    if (name !== null) {
      void this.stop(name)
      return true
    }
    const hub = this.wire.state.turnThere
    if (hub === null || onATurn(this.wire.state.transcript)) return false
    void this.stop(hub, true)
    return true
  }

  /** The hub's turn stopped, where it owns this machine's conversation: from a page, where escape is not pressed. */
  stopOn(name: string): Promise<void> {
    return this.stop(name, true)
  }

  /** A machine no longer configured: nothing kept about it. */
  forget(name: string): void {
    for (const kept of [this.notes, this.seen, this.missed, this.links]) kept.delete(name)
    this.unread.delete(name)
    this.sending.delete(name)
  }

  private talkOf(machine: Machine): TalkShown {
    const name = machine.name
    const own = this.ownOf(name)
    const notes = this.notes.get(name) ?? NONE
    const missed = this.missed.get(name) ?? null
    const sending = this.sending.has(name)
    const of = [machine, notes, missed, sending, own]
    const kept = this.shown
    if (kept?.of.every((one, at) => one === of[at])) return kept.talk
    const talk: TalkShown = {
      machine: name,
      transcript: talkTranscript(machine.talk, own, notes),
      missed,
      says: talkSays(machine, own, sending),
    }
    this.shown = { of, talk }
    return talk
  }

  /** This machine there, as that machine's conversation names who asked. */
  private ownOf(name: string): string | null {
    const device = this.deps.reach(name)?.remote.session.device
    return device === undefined ? null : `device ${device}`
  }

  /** One message to that machine's orchestrator, said on its tab however it went. */
  private async send(name: string, said: string): Promise<void> {
    if (said === '') return
    const server = this.deps.server?.(name) ?? null
    if (server !== null) return this.sayThere(name, server, said)
    try {
      await this.carry(name, said, true)
    } catch (err) {
      this.note(name, `${why(err)}. What was typed: ${said}`)
    }
  }

  /** Words said into the person's conversation on a linked server, said on its tab where they did not go. */
  private async sayThere(
    name: string,
    say: (text: string, key: string) => Promise<void>,
    said: string,
  ): Promise<void> {
    const machine = this.deps.machines().remotes.find((one) => one.name === name)
    if (machine?.link !== 'live') {
      return this.note(
        name,
        `${name} is not linked right now, so nothing was sent. What was typed: ${said}`,
      )
    }
    this.sending.add(name)
    this.wire.draw()
    try {
      const went = await inTime(
        say(said, randomBytes(12).toString('base64url')).then(() => true),
        PASS_MS,
        false,
      )
      if (!went) {
        this.note(
          name,
          `${name} has not said it has the words, so they may or may not have been said there. What was typed: ${said}`,
        )
      }
    } catch (err) {
      this.note(
        name,
        `${name}: ${printable(why(err))}, so nothing was sent. What was typed: ${said}`,
      )
    } finally {
      this.sending.delete(name)
      this.wire.draw()
    }
  }

  /**
   * One message to that machine's orchestrator, as this machine's owner there.
   * Throws what to say where it did not go.
   *
   * `typed` is this machine's word that the person typed it at this keyboard
   * (`AskCall.typed`), which makes it their words there too: only what is
   * typed on a machine's tab, never what this orchestrator passes on.
   */
  private async carry(name: string, said: string, typed = false): Promise<void> {
    const key = randomBytes(12).toString('base64url')
    const machine = this.deps.machines().remotes.find((one) => one.name === name)
    const reach = this.deps.reach(name)
    const talk = machine?.talk ?? null
    if (machine === undefined || reach === null) {
      throw new Error(`${name} is not linked, so nothing was sent`)
    }
    if (talk === null || talk.rev === null || machine.rev === null) {
      throw new Error(`${talkSays(machine, this.ownOf(name), false).said}, so nothing was sent`)
    }
    // On a turn there, or on another machine of the same conversation, the words
    // are taken and wait for it: a turn of their own, never steered into
    // somebody else's (`askFrom`).
    // A message sent clears what was missed: the person is here, and talking.
    this.missed.delete(name)
    this.sending.add(name)
    this.wire.draw()
    const { was, rev } = { was: talk.rev, rev: machine.rev }
    // One key for every try, so words that went and whose answer was lost are
    // not said twice (`receipts.ts`), and the newest picture at each: refused
    // for an old one after a try that was heard, they would be called not sent.
    const ask = (more: { typed?: true }) =>
      pressThere({
        machine: name,
        reach: (one) => this.deps.reach(one),
        path: '/api/ask/ask',
        body: () => {
          const now = this.deps.machines().remotes.find((one) => one.name === name)
          return { was: now?.talk?.rev ?? was, rev: now?.rev ?? rev, said, key, ...more }
        },
        within: PASS_MS,
      })
    let answer: Answer
    try {
      answer = await ask(typed ? { typed: true } : {})
      // An older Tade there reads the body strictly and has no `typed`: its
      // refusal acted on nothing, so the words go again as a device's.
      if (typed && answer.status === 400 && errorOf(answer) === 'malformed') answer = await ask({})
    } catch (err) {
      if (err instanceof NotSent) throw new Error(`${name}: ${err.message}, so nothing was sent`)
      if (err instanceof NotKnown) {
        throw new Unsure(
          `${name} was asked and has not said it has the words, so they may or may not have been said there`,
        )
      }
      throw err
    } finally {
      this.sending.delete(name)
      this.wire.draw()
    }
    if (answer.status !== 200) throw new Error(`${refusedSaid(answer, name)}, so nothing was sent`)
  }

  /** Its turn stopped there, said on its tab — or in the strip, from this machine's own line (`own`). */
  private async stop(name: string, own = false): Promise<void> {
    const machine = this.deps.machines().remotes.find((one) => one.name === name)
    const server = this.deps.serverStop?.(name) ?? null
    if (server !== null) return this.stopThere(name, server, machine?.talk ?? null)
    const reach = this.deps.reach(name)
    const talk = machine?.talk ?? null
    if (reach === null || !reach.live || talk === null || talk.rev === null || !talk.busy) return
    const refused = (text: string) => (own ? notify(this.wire, text) : this.note(name, text))
    try {
      const answer = await reach.link.request(name, '/api/ask/stop', {
        was: talk.rev,
        key: randomBytes(12).toString('base64url'),
        rev: machine?.rev ?? 0,
      })
      if (answer.status !== 200) refused(refusedSaid(answer, name))
      else if (own) flash(this.wire, `stopped the orchestrator's turn on ${name}`)
    } catch (err) {
      refused(`${name}: ${printable(why(err))}`)
    }
    this.wire.draw()
  }

  /**
   * A linked server's turn stopped: the one its newest turn line began, as
   * this window drew it. What it refused is said on its tab; that it stopped,
   * by the turn's end arriving on its conversation.
   */
  private async stopThere(
    name: string,
    stop: (turn: number) => Promise<void>,
    talk: RemoteTalk | null,
  ): Promise<void> {
    const turn = Number(talk?.rev ?? Number.NaN)
    if (talk === null || !talk.busy || !Number.isSafeInteger(turn)) return
    try {
      const went = await inTime(
        stop(turn).then(() => true),
        PASS_MS,
        false,
      )
      if (!went) this.note(name, `${name} has not said whether its orchestrator's turn stopped`)
    } catch (err) {
      this.note(name, `${name}: ${printable(why(err))}`)
    }
    this.wire.draw()
  }

  /** What was missed there, asked once as its link came back, and said once in the strip. */
  private async ask(name: string, back: number): Promise<void> {
    const reach = this.deps.reach(name)
    if (reach === null || !reach.live) return
    let answer: Answer
    try {
      answer = await reach.link.request(name, '/api/since', { back })
    } catch (err) {
      // Said on its tab, and asked again the next time it comes back.
      return this.note(name, `what was missed on ${name} could not be asked: ${why(err)}`)
    }
    // An older Tade there has no card to give, and that is not worth a word;
    // anything else it answered is said on its tab.
    if (answer.status === 404) return
    if (answer.status !== 200) {
      return this.note(
        name,
        `what was missed on ${name} could not be asked: ${refusedSaid(answer, name)}`,
      )
    }
    const missed = missedOf(name, answer.body, this.deps.skew(name))
    if (missed === null) {
      this.missed.delete(name)
      return
    }
    this.missed.set(name, missed)
    if (talkingTo(this.wire.state) !== name) this.unread.add(name)
    const waiting = missed.waiting.rows.length + missed.waiting.more
    const finished = missed.finished.rows.length + missed.finished.more
    const parts = [
      ...(waiting > 0 ? [`${waiting} waiting on you`] : []),
      ...(finished > 0 ? [`${finished} finished`] : []),
    ]
    notify(
      this.wire,
      `${name}, since you were here: ${parts.join(', ') || 'what happened is on its tab'} — its orchestrator’s tab has the rest`,
    )
    this.wire.draw()
  }

  /** Something this window says about a machine's conversation, on its tab. */
  private note(name: string, text: string): void {
    const notes = this.notes.get(name) ?? NONE
    this.notes.set(name, [
      ...notes.slice(-19),
      { kind: 'problem', text: printable(text), at: this.wire.now() },
    ])
    this.wire.draw()
  }
}

const NONE: readonly Entry[] = []

/** Words that may have been said there, and may not: never called either. */
class Unsure extends Error {}

/** Why a message or a stop was not taken there, in that machine's words as text. */
/** The error word an answer's body carries, or null. */
function errorOf(answer: Answer): unknown {
  const body = typeof answer.body === 'object' && answer.body !== null ? answer.body : {}
  return 'error' in body ? body.error : null
}

function refusedSaid(answer: Answer, name: string): string {
  const body = typeof answer.body === 'object' && answer.body !== null ? answer.body : {}
  const error = 'error' in body ? body.error : null
  const said = 'said' in body && typeof body.said === 'string' ? printable(body.said) : ''
  // No route by that name: the routes that talk are built only where talking
  // from another screen is on there.
  if (answer.status === 404 && error === 'no_such') {
    return `${name} takes no message from another screen: talking to Tade from away is off there (surfaces.web.orchestrator) — Settings › Remotes turns it on`
  }
  if (error === 'gone') return `${name}'s orchestrator started on something else first`
  return `${name}: ${said || `it answered ${answer.status}`}`
}
