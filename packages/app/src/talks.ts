import { type AppState, emptyTalk, orchestratorWords, type Talk } from './model.ts'

// Several orchestrators in one window (`core/src/orchestrators.ts`).
//
// The conversation in front is in the fields the state always had, and every other one is
// beside them (`AppState.talks`). So nothing that knows one conversation has to know there
// are more, and putting another in front (`talkingWith`) swaps the two and loses neither:
// what each says, and what is typed on its line, stays its own.
//
// Pure, like `model.ts`.

/** When something was last said to the person in a conversation, or null where nothing was. */
export function lastTold({ transcript }: Pick<Talk, 'transcript'>): number | null {
  return (
    transcript.entries.findLast((entry) => entry.kind === 'said' || entry.kind === 'problem')?.at ??
    null
  )
}

const fields = ({ transcript, attached, question, orchestratorDraft }: Talk) => ({
  transcript,
  attached,
  question,
  orchestratorDraft,
})

/** One orchestrator's conversation, in front or not. */
export function talkOf(state: AppState, id: string): Talk {
  return id === state.talking ? fields(state) : (state.talks[id] ?? emptyTalk())
}

/**
 * The state with that orchestrator's conversation in front. An open line goes with the
 * conversation it was typed in, and the other's is open in its place.
 */
export function talkingWith(state: AppState, id: string): AppState {
  if (id === state.talking) return state
  const { [id]: next = emptyTalk(), ...others } = state.talks
  const left = {
    ...talkOf(state, state.talking),
    orchestratorDraft: orchestratorWords(state),
  }
  return {
    ...state,
    ...fields(next),
    talking: id,
    talks: { ...others, [state.talking]: left },
    // A line being typed in a thread's box is that box's, whoever is in front.
    ...(state.typingIn === null
      ? { dictation: state.dictation === null ? null : next.orchestratorDraft, historySearch: null }
      : {}),
    transcriptScroll: 0,
  }
}

/** The state as one orchestrator's own subject reads it: its conversation where the one in front is. */
export function seenAs(state: AppState, id: string): AppState {
  if (id === state.talking) return state
  return {
    ...state,
    ...fields(talkOf(state, id)),
    talking: id,
    dictation: null,
    historySearch: null,
    transcriptScroll: 0,
  }
}

/**
 * What that subject wrote, as the window takes it. Of one that is not in front, its
 * conversation is taken, and what is in front, open and scrolled stays as it was.
 */
export function putBackAs(state: AppState, written: AppState, id: string): AppState {
  if (id === state.talking || written.talking !== id) return written
  return {
    ...written,
    ...fields(state),
    talking: state.talking,
    talks: { ...state.talks, [id]: fields(written) },
    dictation: state.dictation,
    typingIn: state.typingIn,
    historySearch: state.historySearch,
    transcriptScroll: state.transcriptScroll,
    bottom: state.bottom,
    bottomMode: state.bottomMode,
    keyboard: state.keyboard,
  }
}

/** A conversation begun again empty: what was on its line stays on it. */
export function begunAgain(state: AppState, id: string): AppState {
  const { orchestratorDraft, attached } = talkOf(state, id)
  const begun = { ...emptyTalk(), orchestratorDraft, attached }
  return id === state.talking
    ? { ...state, ...fields(begun), transcriptScroll: 0 }
    : { ...state, talks: { ...state.talks, [id]: begun } }
}

/** One orchestrator, as a tab or a list draws it: there only where there is more than one. */
export interface OrchestratorShown {
  id: string
  name: string
  /** Its conversation is the one in front. */
  on: boolean
  /** It is on a turn. */
  busy: boolean
  /** Something was said in it since it was last in front. */
  fresh: boolean
}
