import { type Askable, askableFirst } from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import { type AppState, channelTypedInto, threadTypedInto } from '../model.ts'
import { talkingTo } from '../talk-tab.ts'
import { mentionTyped } from '../view/mentions.ts'
import type { Subject, Wiring } from './context.ts'

// Who the `@` picker offers, and what the line's label is worked out from: who can be asked in
// the thread or the channel the line goes to (`Heart.askableAt`), read when an `@` is typed and
// never on a beat. Nothing drawn waits on the read: the last list for that place stands meanwhile.

/** Where a line goes, as who can be asked there is asked. */
export interface AskedAt {
  thread: string | null
  channel: string | null
}

const keyOf = (at: AskedAt) => at.thread ?? at.channel ?? ''

export class Mentions implements Subject {
  private readonly wire: Wiring
  private readonly ask: (at: AskedAt) => Promise<readonly Askable[]>
  /** The last list read for each place, by its key: those lately typed in. */
  private readonly kept = new Map<string, readonly Askable[]>()
  private readonly asking = new Set<string>()
  /** The place whose list was read for the `@` now on the line; null while there is none. */
  private openOn: string | null = null
  /** The names that fit what is typed, kept while neither moved: a frame's facts stand by identity. */
  private fits: { of: readonly Askable[]; q: string; who: readonly Askable[] } | null = null

  constructor(wire: Wiring, ask: (at: AskedAt) => Promise<readonly Askable[]>) {
    this.wire = wire
    this.ask = ask
  }

  facts(): Partial<Frame> {
    const state = this.wire.state
    const at = state.dictation?.includes('@') ? placeOf(state) : null
    const key = at === null ? null : keyOf(at)
    if (at !== null && key !== this.openOn) this.look(at)
    this.openOn = key
    if (key === null) return {}
    const known = this.kept.get(key)
    const typed = mentionTyped(state)
    return {
      ...(known === undefined ? {} : { askable: known }),
      ...(typed === null
        ? {}
        : {
            mention: { q: typed.q, who: known === undefined ? null : this.fitting(known, typed.q) },
          }),
    }
  }

  /** Who fits the name being typed now, for a key that chooses among them; none where none is typed. */
  shown(): readonly Askable[] {
    const typed = mentionTyped(this.wire.state)
    const at = placeOf(this.wire.state)
    const known = typed === null || at === null ? undefined : this.kept.get(keyOf(at))
    return known === undefined || typed === null ? [] : this.fitting(known, typed.q)
  }

  private fitting(of: readonly Askable[], q: string): readonly Askable[] {
    if (this.fits?.of !== of || this.fits.q !== q) this.fits = { of, q, who: askableFirst(of, q) }
    return this.fits.who
  }

  private look(at: AskedAt): void {
    const key = keyOf(at)
    if (this.asking.has(key)) return
    this.asking.add(key)
    void this.ask(at)
      .then(
        (who) => {
          if (this.kept.size > 16) this.kept.clear()
          this.kept.set(key, who)
          this.wire.draw()
        },
        // Failed: the last list stays offered, and the next `@` asks again.
        (err: unknown) => this.wire.note(err),
      )
      .finally(() => this.asking.delete(key))
  }
}

/** The thread or the channel the line goes to, or null where it goes to neither. */
function placeOf(state: AppState): AskedAt | null {
  if (talkingTo(state) !== null) return null
  const thread = threadTypedInto(state)
  const channel = channelTypedInto(state)
  return thread === null && channel === null ? null : { thread, channel }
}
