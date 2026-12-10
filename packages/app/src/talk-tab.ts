import { type Machine, type Machines, machineMark, type RemoteTalk } from './machines.ts'
import { type AppState, markGlyph, openLine } from './model.ts'
import { type Entry, emptyTranscript, type Transcript } from './transcript.ts'

// Another machine's orchestrator, in this window's lower pane:
// a tab per machine beside this one's own, its conversation as that
// machine's away view carries it, and the line you type on sending there.
//
// **A tab, not a second pane** (`change-the-window`'s lower pane): the
// orchestrator, the terminals, the chats and now each machine's orchestrator
// share one row, and everything the strip does — the line, scrolling back,
// selecting — works on whichever is in front. Its id is `talk:<machine>`,
// which no lane id can be (a lane is `<task>/<name>`, and a task has a
// project half).
//
// **What you type on its tab goes to that machine's orchestrator and nowhere
// else**, over the owner channel this machine holds there (`wire/remote-talk.ts`):
// never to this machine's own, even when that machine is down or refuses —
// a sentence meant for one orchestrator answered by another is the one
// mistake this tab may not make. Each orchestrator keeps its own one
// conversation (`ORCHESTRATOR_SESSION` is per home).
//
// Pure: the machines and the state in, rows of words out.

const TALK = 'talk:'

/** The tab of a machine's orchestrator. */
export function talkTab(machine: string): string {
  return `${TALK}${machine}`
}

export function isTalkTab(tab: string): boolean {
  return tab.startsWith(TALK)
}

/** The machine whose orchestrator's tab is in front, or null where it is this one's or a terminal. */
export function talkingTo(state: Pick<AppState, 'bottom'>): string | null {
  return isTalkTab(state.bottom) ? state.bottom.slice(TALK.length) : null
}

/** A machine's orchestrator's tab in front, with the line open to type on, as this one's is. */
export function showTalk(state: AppState, tab: string): AppState {
  return {
    ...openLine(state),
    bottom: tab,
    keyboard: 'pane',
    bottomMode: state.bottomMode === 'min' ? 'open' : state.bottomMode,
    transcriptScroll: 0,
  }
}

/** A machine's orchestrator's tab, in front: what the strip draws in place of this one's. */
export interface TalkShown {
  machine: string
  /** Its conversation, with what this window said about it (`talkTranscript`). */
  transcript: Transcript
  /** Where a message typed here stands (`talkSays`). */
  says: { said: string; tone: 'hint' | 'waiting' }
}

/** One machine's tab, as the row of tabs draws it. */
export interface TalkTab {
  tab: string
  /** Its name, with what it is doing: `vps ⠙` on a turn, `vps •` with something unread, `○ vps` down. */
  label: string
}

/** Every machine's tab, in the config's order, wearing what each is doing. */
export function talkTabsOf(
  machines: Machines | undefined,
  unread: readonly string[],
  now: number,
): TalkTab[] {
  return (machines?.remotes ?? []).map((machine) => {
    const link = machineMark(machine)
    const mark =
      machine.link === 'live' && machine.talk?.busy
        ? markGlyph('working', now)
        : unread.includes(machine.name)
          ? '•'
          : ''
    return {
      tab: talkTab(machine.name),
      label: [link, machine.name, mark].filter((one) => one !== '').join(' '),
    }
  })
}

/**
 * A server's conversation as this window draws one, with what this window
 * itself said about it beside its lines in time order — a message refused, a
 * server that could not be reached.
 */
export function talkTranscript(talk: RemoteTalk | null, notes: readonly Entry[]): Transcript {
  const lines = talk?.lines ?? []
  const entries = [...lines.map((line) => entryOf(line)), ...notes].sort(
    (one, other) => one.at - other.at,
  )
  const asked = lines.findLast((line) => line.kind === 'asked')
  return {
    ...emptyTranscript(),
    entries,
    thinking: talk?.busy ? (asked?.at ?? 0) : null,
  }
}

function entryOf(line: RemoteTalk['lines'][number]): Entry {
  const at = line.at ?? 0
  switch (line.kind) {
    case 'asked':
      return { kind: 'you', text: line.text, images: [], at, from: 'you' }
    case 'reply':
      return { kind: 'said', text: line.text, streaming: false, by: 'orchestrator', at }
    default:
      return { kind: 'tade', text: line.text, at }
  }
}

/** Where a message typed on a server's tab stands, in a sentence, and how loudly to say it. */
export function talkSays(
  machine: Machine,
  sending: boolean,
): { said: string; tone: 'hint' | 'waiting' } {
  const name = machine.name
  if (machine.link !== 'live') {
    return {
      said: `${name} is not linked, so nothing typed here reaches its orchestrator until it is`,
      tone: 'waiting',
    }
  }
  if (machine.talk === null) {
    return {
      said: machine.heard
        ? `${name} has not said whose conversation is yours yet`
        : `nothing heard from ${name} yet`,
      tone: 'waiting',
    }
  }
  if (sending) return { said: `sending to ${name}…`, tone: 'hint' }
  if (machine.talk.busy) {
    return { said: `${name}'s orchestrator is answering you · esc stops it`, tone: 'hint' }
  }
  return { said: `what you type here goes to the orchestrator on ${name}`, tone: 'hint' }
}
