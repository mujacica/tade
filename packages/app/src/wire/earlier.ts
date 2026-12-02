import { oldestHubLine, withHubEarlier } from '../hub-transcript.ts'
import { pageIn } from '../machines.ts'
import { askingEarlier, READ_FROM_END, withEarlier, withLater } from '../transcript.ts'
import { type Actions, notify, type Subject, type Wiring, why } from './context.ts'

// What was said to the orchestrator before this window opened.
//
// The conversation itself was never lost: the orchestrator's session id never
// changes, so its harness takes it up where it stopped. What was lost was the
// *drawing* — the window started every conversation empty, in front of a
// model that remembered everything — so the person could not see what they
// were continuing. This reads it back out of the harness's own record (never
// the journal, which is not a transcript), a page at a time from the newest
// end: the last page when the window opens, and the one before it whenever
// somebody scrolls up to the top of what is shown.

/** How much one read brings back: a few exchanges, about a screen and a half of them. */
export const EARLIER_PAGE = 60

/**
 * How many pages one look back may read past what is newer than what is
 * shown, before it stops for now with its place kept: a record read from its
 * end after lines fell off the top passes over everything still shown first.
 */
export const LOOKS = 40

/** How many of the person's own sentences are looked through to tell theirs from Tade's. */
const SAID_LOOKED_AT = 2_000

/** The machine that owns the conversation, and how a page of what was said there is asked for. */
export interface HubEarlier {
  machine: string
  /** This machine's device there. */
  own: string | null
  skew: number
  ask(path: string): Promise<{ status: number; body: unknown }>
}

export class Earlier implements Subject {
  private readonly wire: Wiring
  /**
   * What the person is recorded as having said (`said` lines), so a message
   * that went under no heading can be told apart from one Tade composed.
   */
  private theirs: Set<string> | null = null
  /** The look back in flight, which everybody asking meanwhile is answered by. */
  private reading: Promise<boolean> | null = null
  /**
   * Which machine said each entry taken in that is not drawn yet, by when it
   * was written: kept across looks, so two that overlap mark what either was told.
   */
  private readonly saidOn = new Map<number, string>()

  private readonly hub: () => HubEarlier | null

  /** `hub` is the machine that owns the conversation, whose record is read there and never here. */
  constructor(wire: Wiring, hub: () => HubEarlier | null = () => null) {
    this.wire = wire
    this.hub = hub
  }

  actions(): Actions {
    return { 'transcript-earlier': () => void this.more() }
  }

  /**
   * The newest page, when the window opens. Put above whatever the window has
   * already said — nothing the person has typed can be in it yet, since the
   * orchestrator takes seconds to start and this takes milliseconds.
   */
  async load(): Promise<void> {
    if (this.hub() !== null) return
    await this.read(null)
  }

  /**
   * The page before what is shown — asked by somebody scrolling up here, or
   * by a page on a phone scrolled up past what it holds (`web.ts`). One at a
   * time: an ask while one is being read is answered by that one. False is a
   * record that could not be read, which has been said where it happened.
   */
  more(): Promise<boolean> {
    const hub = this.hub()
    // A hub's older lines are read off it, and are not in this machine's record.
    if (hub === null && this.wire.opts.earlierHeld === 'newest') return Promise.resolve(true)
    if (this.reading !== null) return this.reading
    const earlier = this.wire.state.transcript.earlier
    if (!earlier) return Promise.resolve(true)
    this.put(askingEarlier(this.wire.state.transcript))
    this.reading = (hub ? this.readThere(hub) : this.read(earlier.cursor)).finally(() => {
      this.reading = null
    })
    return this.reading
  }

  /**
   * What was said after what is shown: another machine's turn, taken into
   * this one's record between turns (`one-conversation.ts`), drawn below the
   * conversation as it is written there, each line marked with the machine
   * `said` names for it. False is a record that could not be read, said where
   * it happened.
   */
  async later(said: ReadonlyMap<number, string> = new Map()): Promise<boolean> {
    for (const [at, on] of said) this.saidOn.set(at, on)
    const history = this.wire.opts.history
    if (!history || this.hub() !== null) return true
    try {
      const theirs = await this.said()
      const page = await history({ limit: EARLIER_PAGE })
      const now = this.wire.state.transcript
      const next = withLater(now, page.items, (text) => theirs.has(text), this.saidOn)
      if (next !== now) this.put(next)
      // What is drawn now is marked or never will be: nothing older is drawn below it.
      const newest = next.entries.reduce((most, entry) => Math.max(most, entry.at), 0)
      for (const at of this.saidOn.keys()) if (at <= newest) this.saidOn.delete(at)
      return true
    } catch (err) {
      notify(this.wire, `could not read what another machine said: ${why(err)}`)
      this.wire.draw()
      return false
    }
  }

  /** The page before what is drawn, read off the hub that owns the conversation. */
  private async readThere(hub: HubEarlier): Promise<boolean> {
    const settle = (said: string) => {
      const now = this.wire.state.transcript
      this.put({ ...now, earlier: now.earlier ? { ...now.earlier, asking: false } : null })
      notify(this.wire, said)
      this.wire.draw()
      return false
    }
    try {
      const before = oldestHubLine(this.wire.state.transcript, hub.machine) ?? ''
      const answer = await hub.ask(`/api/chat?before=${encodeURIComponent(before)}`)
      const page = answer.status === 200 ? pageIn(answer.body, hub.skew) : null
      if (page === null || page.unread)
        return settle(`${hub.machine} could not read what was said before`)
      this.put(
        withHubEarlier(
          this.wire.state.transcript,
          hub.machine,
          page.lines,
          hub.own,
          page.earlier && page.lines.length > 0,
        ),
      )
      return true
    } catch (err) {
      return settle(`what was said before could not be read on ${hub.machine}: ${why(err)}`)
    }
  }

  private async read(before: string | null): Promise<boolean> {
    const history = this.wire.opts.history
    if (!history) {
      // Nothing to read it from: nothing is offered.
      const now = this.wire.state.transcript
      if (now.earlier) this.put({ ...now, earlier: null })
      return true
    }
    try {
      const theirs = await this.said()
      // `''` is the record read from its end (`READ_FROM_END`): lines fell off
      // the top of what is shown, so no cursor joins up with it, and what is
      // newer than the first line shown is passed over on the way back.
      let expected = before
      let at = before === READ_FROM_END ? null : before
      for (let looked = 0; looked < LOOKS; looked += 1) {
        const page = await history({ limit: EARLIER_PAGE, before: at })
        const now = this.wire.state.transcript
        // Something fell off the top while this was being read: what came back
        // no longer joins up with what is shown.
        if (expected !== null && now.earlier?.cursor !== expected) return true
        // Only what was said before the first line shown: on the way back
        // from the record's end, the rest is already here.
        const first = now.entries[0]?.at ?? Number.POSITIVE_INFINITY
        const items = page.items.filter((item) => item.at < first)
        const next = withEarlier(now, items, page.earlier, (text) => theirs.has(text))
        if (items.length > 0 || page.earlier === null) {
          this.put(next)
          return true
        }
        // Nothing older on this page yet: carry on from where it ends.
        this.put(askingEarlier(next))
        expected = page.earlier
        at = page.earlier
      }
      const now = this.wire.state.transcript
      this.put({ ...now, earlier: now.earlier ? { ...now.earlier, asking: false } : null })
      return true
    } catch (err) {
      const now = this.wire.state.transcript
      this.put({ ...now, earlier: now.earlier ? { ...now.earlier, asking: false } : null })
      notify(this.wire, `could not read what was said before: ${why(err)}`)
      this.wire.draw()
      return false
    }
  }

  /**
   * Put without moving anything: what is added is above what is in view, and
   * the conversation keeps its place counted from its newest line.
   */
  private put(transcript: Wiring['state']['transcript']): void {
    this.wire.put({ ...this.wire.state, transcript })
    this.wire.draw()
  }

  /** What the person is recorded as having said, read once. */
  async said(): Promise<Set<string>> {
    if (this.theirs) return this.theirs
    // Unread, nothing under no heading is drawn as theirs: the safe way to
    // be wrong, since a sentence of Tade's shown as somebody's is the one
    // mistake this may never make.
    const events = await this.wire.opts.client
      .events({ types: ['said'], limit: SAID_LOOKED_AT })
      .catch(() => [])
    this.theirs = new Set(
      events.flatMap((event) => (typeof event.detail.text === 'string' ? [event.detail.text] : [])),
    )
    return this.theirs
  }
}
