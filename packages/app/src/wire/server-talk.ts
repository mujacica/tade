import { randomBytes } from 'node:crypto'
import { printable } from '@tade/core'
import { inTime } from '@tade/web'
import type { Frame } from '../frame.ts'
import type { Machine, Machines, RemoteTalk } from '../machines.ts'
import { type AppState, ORCHESTRATOR_TAB } from '../model.ts'
import { type TalkShown, talkingTo, talkSays, talkTabsOf, talkTranscript } from '../talk-tab.ts'
import type { Entry } from '../transcript.ts'
import { type Wiring, why } from './context.ts'

// A linked Tade Server's orchestrator, talked to from this window: what is
// typed on its tab said into the person's own conversation there, and escape
// on its tab its turn stopped there.
//
// **A linked server's tab is the person's own conversation there** (design
// §8.4), so what is typed on it is said into it over `tade/1`
// (`ServerTalkDeps.say`): one key per message, so the client's resending it
// after a dropped link is one message there. What it answers is said on the
// tab as text, and **nothing typed on a server's tab ever reaches this
// machine's orchestrator** — not when it is down, not when it refuses. Nothing
// is passed to it by this machine's orchestrator — a server is told things by
// the person, on its tab, the desk or Slack. Escape on its tab stops its
// orchestrator's turn over `tade/1` too (`ServerTalkDeps.stop`): the turn its
// newest turn line began, which is the talk's `rev`, so a press made on one
// turn never stops the next.

/** What talking to a linked server's orchestrator needs. */
export interface ServerTalkDeps {
  machines(): Machines
  /**
   * How words are said into the person's conversation on a linked Tade Server
   * (`ServerSource.say`), for a machine that is one; null for any other.
   */
  say(machine: string): ((text: string, key: string) => Promise<void>) | null
  /**
   * How the turn of the person's orchestrator on a linked Tade Server is
   * stopped (`ServerSource.interrupt`), by the line that began it; null for
   * any other machine.
   */
  stop(machine: string): ((turn: number) => Promise<void>) | null
}

/** How long passing something on may take, a link coming back included. */
const PASS_MS = 45_000

export class ServerTalks {
  private readonly wire: Wiring
  private readonly deps: ServerTalkDeps
  /** What this window said about each server's conversation: a refusal, a server not reached. */
  private readonly notes = new Map<string, readonly Entry[]>()
  /** The newest line of each conversation that was in front where it could be read. */
  private readonly seen = new Map<string, string>()
  /** Servers with something in their conversation nobody here has looked at yet. */
  private readonly unread = new Set<string>()
  /** A message on its way, by server. */
  private readonly sending = new Set<string>()
  /** The tab in front as last folded, so a frame that moved nothing is handed the same one. */
  private shown: { of: readonly unknown[]; talk: TalkShown } | null = null

  constructor(wire: Wiring, deps: ServerTalkDeps) {
    this.wire = wire
    this.deps = deps
  }

  /** A tab per server, and the conversation of the one in front. */
  facts(): Partial<Frame> {
    const machines = this.deps.machines()
    const front = talkingTo(this.wire.state)
    const machine = machines.remotes.find((one) => one.name === front)
    // A server no longer linked takes its tab with it, and the line goes back
    // to this machine's orchestrator — never words sent nowhere.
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

  /** A linked server's lines moved: whether its orchestrator is on a turn, into the state. */
  turnsMoved(): void {
    const busy = this.deps
      .machines()
      .remotes.filter((one) => one.link === 'live' && one.talk?.busy === true)
      .map((one) => one.name)
    const was = this.wire.state.talkBusy
    if (busy.length === was.length && busy.every((name, at) => name === was[at])) return
    this.wire.put({ ...this.wire.state, talkBusy: busy })
  }

  /**
   * What was typed, sent to the server whose orchestrator's tab is in front.
   * False where none is, which leaves it to this machine's own; true however
   * it went there — what is typed on a server's tab is never answered here.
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

  /** Escape on a server's tab: its turn stopped there. False where none is in front. */
  interrupt(): boolean {
    const name = talkingTo(this.wire.state)
    if (name === null) return false
    void this.stop(name)
    return true
  }

  private talkOf(machine: Machine): TalkShown {
    const name = machine.name
    const notes = this.notes.get(name) ?? NONE
    const sending = this.sending.has(name)
    const said = saidHereSince(this.wire.state)
    const of = [machine, notes, sending, said.length, said.at(-1)]
    const kept = this.shown
    if (kept?.of.every((one, at) => one === of[at])) return kept.talk
    const talk: TalkShown = {
      machine: name,
      transcript: talkTranscript(machine.talk, said.length === 0 ? notes : [...notes, ...said]),
      says: talkSays(machine, sending),
    }
    this.shown = { of, talk }
    return talk
  }

  /** Words said into the person's conversation on a linked server, said on its tab where they did not go. */
  private async send(name: string, said: string): Promise<void> {
    if (said === '') return
    const say = this.deps.say(name)
    if (say === null) return this.note(name, `${name} is not a linked server here any more`)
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
   * A linked server's turn stopped: the one its newest turn line began, as
   * this window drew it. What it refused is said on its tab; that it stopped,
   * by the turn's end arriving on its conversation.
   */
  private async stop(name: string): Promise<void> {
    const machine = this.deps.machines().remotes.find((one) => one.name === name)
    const stop = this.deps.stop(name)
    const talk: RemoteTalk | null = machine?.talk ?? null
    const turn = Number(talk?.rev ?? Number.NaN)
    if (stop === null || talk === null || !talk.busy || !Number.isSafeInteger(turn)) return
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

  /** Something this window says about a server's conversation, on its tab. */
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

/**
 * What Tade said in this machine's conversation since this face went to stand
 * on another (`AppState.standingSince`): its own lines and its problems, which
 * are said in the conversation in front — that machine's — as well, or a
 * refusal while standing there would be said where nobody is looking. Read
 * from the newest back, so it costs the lines said since and no more.
 */
export function saidHereSince(
  state: Pick<AppState, 'standingSince' | 'transcript' | 'bottom' | 'machine'>,
): readonly Entry[] {
  const since = state.standingSince
  if (since === null || talkingTo(state) !== state.machine) return NONE
  const entries = state.transcript.entries
  const said: Entry[] = []
  for (let at = entries.length - 1; at >= 0; at--) {
    const entry = entries[at]
    if (entry === undefined || entry.at <= since) break
    if (entry.kind === 'tade' || entry.kind === 'problem') said.push(entry)
  }
  return said.length === 0 ? NONE : said.reverse()
}
