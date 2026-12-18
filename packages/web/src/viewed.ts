import type { AgentOut, TurnRow } from './protocol.ts'

// One of this machine's agents, as a Tade Server's desk is shown it when the
// person opens it on this machine's tile (the Away spike's R2, "the Server as
// hub"): `@tade/protocol`'s `PlaceView`, made of **this machine's own away
// view's answer about that agent** (`agentOf`, `AgentOut`) — so its screen was
// cleaned by `cleanScreen` and its conversation by `cleanText` here, before
// anything of it leaves, exactly as a paired phone of this machine's is shown
// it. Nothing here cleans again or reads anything more: it only picks what
// crosses and cuts each word to the wire's caps, saying where it cut.
//
// **Its words are material** wherever they are drawn: whatever an agent
// printed or said, which the desk draws as text and never as markup.
//
// The shape is `PlaceView`'s, said again here because this package does not
// import the protocol: the window hands one to the other, and the compiler
// holds the two to one shape where it does (`@tade/cli`'s `linked-servers.ts`).
// The caps are the protocol's, held equal by `@tade/cli`'s `server-hub.test.ts`. Pure.

/** The most of one turn's words: `@tade/protocol`'s `VIEW_WORDS`. */
export const VIEW_WORDS = 4_000

/** The most turns: `@tade/protocol`'s `VIEW_TURNS`. */
export const VIEW_TURNS = 40

/** One turn of one of this machine's agents, as it crosses. */
export interface HereTurn {
  id: string
  at: string | null
  kind: 'sent' | 'reply' | 'tool'
  text: string | null
  tool: string | null
  brief: string | null
  outcome: 'ok' | 'failed' | 'none' | 'unknown' | null
  more: boolean
}

/** One of this machine's agents, looked at from its Tade Server's desk. */
export interface HereView {
  task: string
  here: boolean
  screen: {
    lines: string[]
    at: string
    above: number
    cut: number
    taken: number
  } | null
  why: AgentOut['why']
  conversation: {
    rev: string
    turns: HereTurn[] | null
    more: number
    earlier: boolean
    taken: number
  } | null
  unread: AgentOut['unread']
}

/** Text cut to `most` characters, and whether it was. */
function cut(text: string, most: number): { text: string; more: boolean } {
  return text.length <= most ? { text, more: false } : { text: text.slice(0, most), more: true }
}

function turnOf(turn: TurnRow): HereTurn {
  const words = turn.text === null ? null : cut(turn.text.words, VIEW_WORDS)
  return {
    id: turn.id.slice(0, 200),
    at: turn.at === null ? null : turn.at.slice(0, 40),
    kind: turn.kind,
    text: words?.text ?? null,
    tool: turn.tool === null ? null : turn.tool.slice(0, 80),
    brief: turn.call?.brief == null ? null : cut(turn.call.brief, 300).text,
    outcome: turn.outcome,
    more: (turn.text?.more ?? false) || (words?.more ?? false),
  }
}

/**
 * This machine's own answer about one agent, as its server's desk is shown
 * it: the screen and the conversation as its away view cleaned them, the
 * newest `VIEW_TURNS` turns, and how many older ones were not sent.
 */
export function hereView(agent: AgentOut): HereView {
  const talk = agent.conversation
  const turns = talk?.turns ?? null
  const kept = turns === null ? null : turns.slice(-VIEW_TURNS)
  return {
    task: agent.task.slice(0, 300),
    here: agent.here,
    screen: agent.screen === null ? null : { ...agent.screen, lines: [...agent.screen.lines] },
    why: agent.why,
    conversation:
      talk === null
        ? null
        : {
            rev: talk.rev.slice(0, 200),
            turns: kept === null ? null : kept.map(turnOf),
            more: turns === null || kept === null ? 0 : turns.length - kept.length,
            earlier: talk.before !== null,
            taken: talk.taken,
          },
    unread: agent.unread,
  }
}
