import type { TadeEvent } from './events.ts'

// Which of the journal's warnings still stand: what a machine says is wrong
// with it, here and to another machine of the person's (`web-machine.ts`).
//
// A warning is a moment, written once, and nothing writes that it was put
// right. Listing the newest twenty kept ipax saying "the orchestrator:
// claude-code cannot run "unknown/unknown"" for a day after opus was chosen,
// through three windows that each started the orchestrator again on opus.
// Two kinds of line stop being true without a word, and only those go:
//
// - **What a window said about its own orchestrator or away view**
//   (`WINDOW_SAID`): what starting the orchestrator found, a request the
//   listener could not answer. Both die with that window, and the next one
//   starts its orchestrator and its listener again and says again whatever
//   still holds — so a later `tade_opened` supersedes it. What a start said
//   of its orchestrator is superseded sooner, by the next start of it
//   (`orchestrator_started`), inside the window too: a model chosen or an
//   account moved starts it again, and that start says again what holds.
// - **What opening the journal said about the journal** (`OPEN_SAID`): that
//   it is over its ceiling with nothing left to drop, or that compacting it
//   failed. Every open looks again and says again whatever still holds — and
//   says nothing once it is under its ceiling — so a later window supersedes
//   it. It is written while the journal opens, before that window's own
//   `tade_opened`, so it is the second `tade_opened` after it that does: ipax
//   listed "events.jsonl is 2243.9 MB" among its problems for nine days after
//   the journal was back to 14 MB, because each size is other words.
// - **The same words said again**: the newest line says it, once.
//
// Everything else stands: a warning nothing here can tell has been put right
// is listed, and never dropped for being old. With no `tade_opened` read, every
// line is from the window that is open, and nothing is superseded; with no
// `orchestrator_started`, the orchestrator's lines go with the window's.

/** How every warning about what the orchestrator's start or restart found begins. */
export const ORCHESTRATOR_SAID = 'the orchestrator: '

/** How every warning about one request the away view could not answer begins. */
export const AWAY_REQUEST_SAID = 'the away view could not answer a request: '

/** The warnings about a window's own run, which the next window says again where they still hold. */
const WINDOW_SAID = [ORCHESTRATOR_SAID, AWAY_REQUEST_SAID] as const

/** How the warning that the journal is over its ceiling with nothing left to drop begins (`compact.ts`). */
export const JOURNAL_OVER_SAID = 'events.jsonl is '

/** How the warning that compacting the journal failed begins (`events.ts`). */
export const JOURNAL_UNCOMPACTED_SAID = 'could not compact '

/** The warnings opening the journal writes, which every open looks at again and says again where they hold. */
const OPEN_SAID = [JOURNAL_OVER_SAID, JOURNAL_UNCOMPACTED_SAID] as const

/** What `standingWarnings` folds: the warnings, and the lines that supersede some of them. */
export const STANDING_READS = ['warning', 'tade_opened', 'orchestrator_started'] as const

/** The journal's warnings that still stand, newest first: `events` holds them and the `STANDING_READS` lines. */
export function standingWarnings(events: readonly TadeEvent[]): TadeEvent[] {
  let opened = Number.NEGATIVE_INFINITY
  // The window opened before the newest: an open's own warnings come before its `tade_opened`.
  let openedBefore = Number.NEGATIVE_INFINITY
  let started = Number.NEGATIVE_INFINITY
  for (const event of events) {
    if (event.type === 'tade_opened' && event.seq > opened) {
      openedBefore = opened
      opened = event.seq
    } else if (event.type === 'tade_opened' && event.seq > openedBefore) {
      openedBefore = event.seq
    }
    if (event.type === 'orchestrator_started' && event.seq > started) started = event.seq
  }
  const said = new Set<string>()
  const standing: TadeEvent[] = []
  for (const event of [...events].sort((a, b) => b.seq - a.seq)) {
    if (event.type !== 'warning') continue
    const message = event.detail.message
    if (typeof message !== 'string' || message === '') continue
    if (event.seq < opened && WINDOW_SAID.some((start) => message.startsWith(start))) continue
    if (event.seq < started && message.startsWith(ORCHESTRATOR_SAID)) continue
    if (event.seq < openedBefore && OPEN_SAID.some((start) => message.startsWith(start))) continue
    if (said.has(message)) continue
    said.add(message)
    standing.push(event)
  }
  return standing
}
