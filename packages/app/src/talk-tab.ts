import { type Machine, type Machines, machineMark, type RemoteTalk } from './machines.ts'
import { type AppState, markGlyph, ORCHESTRATOR_TAB, openLine } from './model.ts'
import { type Entry, emptyTranscript, type Transcript } from './transcript.ts'

// A linked Tade Server's orchestrator, in this window's lower pane: the one tab
// while you stand on that server (`orchestratorTabOf`), its conversation as
// the server carries it, and the line you type on sending there.
//
// **A tab, not a second pane** (`change-the-window`'s lower pane): the
// orchestrator, the terminals, the chats and each server's orchestrator share
// one row, and everything the strip does — the line, scrolling back,
// selecting — works on whichever is in front. Its id is `talk:<server>`,
// which no lane id can be (a lane is `<task>/<name>`, and a task has a
// project half).
//
// **What you type on its tab goes to that server's orchestrator and nowhere
// else**, over `tade/1` (`wire/server-talk.ts`): never to this machine's own,
// even when that server is down or refuses — a sentence meant for one
// orchestrator answered by another is the one mistake this tab may not make.
//
// Pure: the servers and the state in, rows of words out.

const TALK = 'talk:'

/** The tab of a machine's orchestrator. */
export function talkTab(machine: string): string {
  return `${TALK}${machine}`
}

export function isTalkTab(tab: string): boolean {
  return tab.startsWith(TALK)
}

/**
 * A machine's orchestrator's tab, this one's (`null`) among them: this
 * machine's orchestrator is one of N, and only its id is older than the rest.
 */
export function orchestratorTabOf(machine: string | null): string {
  return machine === null ? ORCHESTRATOR_TAB : talkTab(machine)
}

/** The tab is some machine's orchestrator, this one's or a server's — not a terminal or a chat. */
export function isOrchestratorTab(tab: string): boolean {
  return tab === ORCHESTRATOR_TAB || isTalkTab(tab)
}

/** The machine whose orchestrator's tab is in front, or null where it is this one's or a terminal. */
export function talkingTo(state: Pick<AppState, 'bottom'>): string | null {
  return isTalkTab(state.bottom) ? state.bottom.slice(TALK.length) : null
}

/**
 * This machine's orchestrator in front, for what is said in its conversation
 * that nobody typed at this keyboard — the brief, a paired device's words —
 * where you stand here. Standing on a server, the lower pane is that server's
 * orchestrator and what you type goes there: these lines stay in this
 * machine's conversation, and its box down the rail says something is unread
 * in it (`hereView`), rather than pulling a conversation you are not talking
 * to in front of the one you are.
 */
export function ownTalkInFront(state: AppState): AppState {
  if (state.machine !== null || state.bottom === ORCHESTRATOR_TAB) return state
  return { ...state, bottom: ORCHESTRATOR_TAB }
}

/**
 * What a picture pasted on the line says, attached for the orchestrator of the
 * machine you stand on (`machine`, null here): only words cross to a server
 * (`ServerTalks.say`), so on one it says now, at the paste, that the picture
 * stays for this machine's orchestrator — not after the words went without it.
 */
export function attachedSays(machine: string | null, pasted: number, unreadable: number): string {
  if (unreadable > 0) {
    return `${unreadable} could not be attached: over 20 MB, or not a file that can be read`
  }
  if (machine !== null) {
    const stays = pasted === 1 ? 'the picture stays' : 'the pictures stay'
    return `only words go to ${machine}: ${stays} attached here, for this machine's orchestrator`
  }
  return pasted === 1 ? 'say or type what to do with it' : 'say or type what to do with them'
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
  /**
   * What it is called on the machine you stand on, with what it is doing:
   * `orchestrator ⠙` on a turn, `orchestrator •` with something unread,
   * `○ orchestrator` down. The lower pane draws one machine's orchestrator,
   * and there it is simply the orchestrator.
   */
  label: string
  /**
   * The same, named by its machine — `vps ⠙`, `○ vps` — for where it is in
   * front while you stand on another machine, and has to say whose it is.
   */
  named: string
  /**
   * What it is doing, as the one glyph its label ends in: the spinner on a
   * turn, `•` with something unread, or nothing — for what draws a machine
   * without its orchestrator's name (the rail).
   */
  mark: string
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
    const said = (name: string) => [link, name, mark].filter((one) => one !== '').join(' ')
    return {
      tab: talkTab(machine.name),
      label: said('orchestrator'),
      named: said(machine.name),
      mark,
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
