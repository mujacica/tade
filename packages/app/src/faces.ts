import type { AppState } from './model.ts'
import type { Skin } from './skin.ts'
import { talkingWith, talkOf } from './talks.ts'

// A heart takes any number of faces (`heart.ts`), and this is what is whose.
//
// The window's state is one object, `AppState`, and most of it is a fact
// about the work: the agents and their panes, the conversation, the terminals,
// the approvals answered. That is the heart's, and every face draws the same
// one. The rest is where somebody is looking — the project they stand in, the
// agent in front of them, how far each region is scrolled, the panel open, how
// the dividers were dragged — and that is each face's own: a phone that opens
// Settings has not opened it on the Mac, and scrolling the conversation there
// scrolls nothing here.
//
// So the state a face draws is the heart's with the face's own fields laid
// over it (`seenBy`), and what a face writes is taken apart the same way: its
// own fields stay with it, and the rest is the heart's for every face
// (`sharedFrom`). The machine's own window keeps its own fields in the heart's
// state, as it always has, which is what keeps it exactly as it was.
//
// Every field of the state is in exactly one of the two lists, and a test holds
// that (`test/faces.test.ts`): a field added to `AppState` and to neither is a
// field nobody decided about, and that is how a phone would end up scrolling
// the Mac.
//
// Pure, like `model.ts`: no `node:` import, no clock, nothing async.

/** The fields that are where a face is looking: each face's own. */
export const FACE_OWN = [
  'project',
  'elsewhere',
  'machine',
  'standingSince',
  'focused',
  'talking',
  'transcriptScroll',
  // Every line's time in the conversation (the leader then `t`): how this face reads it.
  'everyTime',
  'paneScroll',
  'actionsScroll',
  'railScroll',
  'terminalScroll',
  'menuPick',
  'menuTop',
  'historySearch',
  'chose',
  'hover',
  'pressed',
  'busy',
  'folded',
  'opened',
  'hidingDone',
  'side',
  'decision',
  'threads',
  'listScroll',
  'ticked',
  'inboxWords',
  'inboxMode',
  'inboxMore',
  'there',
  'queueViews',
  'showingPlan',
  'plans',
  'schedule',
  'expanded',
  'scroll',
  'across',
  'planAcross',
  'page',
  'card',
  'panel',
  'viewing',
  'paneTab',
  'openCheck',
  'bottom',
  'bottomMode',
  'keyboard',
  'leading',
  'sizes',
  'resizing',
  'scrolling',
  'spots',
  'reordering',
  'splitFocus',
  'planShown',
] as const satisfies readonly (keyof AppState)[]

/**
 * The fields that are facts about the work, or about the machine's one
 * keyboard and microphone: the heart's, the same on every face.
 *
 * Some of these are worth a word, because they look like a face's:
 * - `orchestratorDraft` is the orchestrator's line, which belongs to the
 *   orchestrator rather than to a focus; a face that types will need a line of
 *   its own, and that is the face's input, which this does not take.
 * - `splits`, `terminalSplit` and `order` are how lanes are arranged and how
 *   the agents were dragged into order, written down and read by the lanes
 *   the machine reads: one arrangement, which every face draws.
 * - `toasts` and `flash` are said where the machine's own window is looking.
 * - `dictation`, `held`, `lastInputAt`, `lastKeyAt` and `presses` are the
 *   machine's keyboard: presence is the person's, wherever they are.
 * - `removing` is how many agents are still being removed behind a list that
 *   already left them out (`Agents.removeAll` hides them from `Live`, which
 *   every face draws): unlike `hidingDone`, not a view, so every face says it.
 */
export const FACE_SHARED = [
  'panes',
  'known',
  'titles',
  'projectOrder',
  'transcript',
  'talks',
  'attached',
  'lastInputAt',
  'lastKeyAt',
  'presses',
  'question',
  'dictation',
  'typingIn',
  'held',
  'notice',
  'flash',
  'answered',
  'hushed',
  'toasts',
  'terminals',
  'splits',
  'terminalSplit',
  'order',
  'orchestratorDraft',
  'boxes',
  'talkBusy',
  'turnThere',
  'removing',
] as const satisfies readonly (keyof AppState)[]

/** Where one face is looking: its own fields of the state. */
export type FaceOwn = Pick<AppState, (typeof FACE_OWN)[number]>

/** A face's own fields, out of a state it was drawn from or wrote. */
export function ownOf(state: AppState): FaceOwn {
  const own: Partial<Record<keyof FaceOwn, unknown>> = {}
  for (const key of FACE_OWN) own[key] = state[key]
  return own as FaceOwn
}

/** The state a face draws: the heart's facts, and where that face is looking. */
export function seenBy(heart: AppState, own: FaceOwn): AppState {
  // Another conversation in front of it than of the machine's window: the line open there
  // is the machine's keyboard's, and none is open here.
  if (own.talking !== heart.talking)
    return { ...talkingWith(heart, own.talking), ...own, dictation: null, typingIn: null }
  return { ...heart, ...own }
}

/**
 * What a face wrote, as the heart takes it: its facts, with where the
 * machine's own window is looking kept as it was. `kept` is the heart's state
 * before the write, whose own fields are the machine's window's.
 */
export function sharedFrom(written: AppState, kept: AppState): AppState {
  if (written.talking !== kept.talking)
    return {
      ...talkingWith({ ...written, dictation: null }, kept.talking),
      ...ownOf(kept),
      dictation: kept.dictation,
      orchestratorDraft: talkOf(written, kept.talking).orchestratorDraft,
    }
  return { ...written, ...ownOf(kept) }
}

/**
 * Where a face that has just come starts looking: where the machine's own
 * window is, as a second window over the same home opens where the last one
 * was — but holding nothing. A pointer over a control, a divider held, a panel
 * open and a key that was leading are a hand on the other screen, never this
 * one's.
 */
export function ownFrom(state: AppState): FaceOwn {
  return {
    ...ownOf(state),
    hover: null,
    pressed: null,
    busy: null,
    resizing: null,
    scrolling: null,
    reordering: null,
    leading: false,
    panel: null,
  }
}

/**
 * What a face can do on the machine it is on, declared by whoever makes the
 * face and never sniffed from it (R3). The window on the machine's own
 * terminal can do all of it; a face drawn somewhere else — a phone — is on
 * another machine, where a link opened here opens on nobody's screen.
 */
export interface FaceCapabilities {
  /** A link it is handed opens in a browser in front of the person looking at it (`openerForLink`). */
  readonly links: boolean
  /** What it copies reaches the clipboard of the person looking at it (`copyText`, OSC 52). */
  readonly clipboard: boolean
  /** `$EDITOR` and the file viewer may take its screen for a while (`editor.ts`, `viewer.ts`). */
  readonly editor: boolean
  /**
   * Its frames are the ones the machine's own reading and keyboard follow:
   * which lane each area of the window reads (`Lanes.owned`), and where the
   * line's rows are for a click on it (`Keyboard.input`). Exactly one face
   * does — the machine's own window, where there is one — or two faces looking
   * at different agents would each turn the lanes the other was reading. Any
   * other face draws a lane's last screen that was read, or nothing, and never
   * another lane's.
   */
  readonly fronts: boolean
  /**
   * Whether a person is looking at this face, so its panel opens belong in
   * the usage trace. Optional for older and scripted faces; production faces
   * declare it. `fronts` then says whether the surface is the TUI or away.
   */
  readonly recordsPanels?: boolean
  /** Why, for each it cannot: the sentence said where somebody asked for it. */
  readonly why: Partial<Record<Exclude<keyof FaceCapabilities, 'why'>, string>>
}

/** The window on the machine's own terminal: everything is in front of the person at it. */
export const ON_THIS_MACHINE: FaceCapabilities = {
  links: true,
  clipboard: true,
  editor: true,
  fronts: true,
  recordsPanels: true,
  why: {},
}

/** A heart with no face at all, or a window opened unseen (`tade serve`): nobody is looking, so nothing is in front of anybody. */
export const NOBODY_LOOKING: FaceCapabilities = {
  links: false,
  clipboard: false,
  editor: false,
  fronts: false,
  recordsPanels: false,
  why: {
    recordsPanels: 'nobody is looking at this face, so it opens no panel for the usage trace',
    links: 'nothing draws here, so there is no browser in front of anybody to open it in',
    clipboard: 'nothing draws here, so there is no clipboard of anybody’s to put it on',
    editor: 'nothing draws here, so there is no screen for an editor to take',
    fronts: 'nothing draws here, so no frame decides which lane is read',
  },
}

/**
 * A face drawn on another machine than the heart's: a phone, a browser. What
 * the machine would open, copy or edit would happen on the machine, in front
 * of nobody, so it does none of it until that face has its own way to.
 */
export const ON_ANOTHER_MACHINE: FaceCapabilities = {
  links: false,
  clipboard: false,
  editor: false,
  fronts: false,
  recordsPanels: true,
  why: {
    links: 'this face is on another machine, and a link opened here would open on nobody’s screen',
    clipboard:
      'this face is on another machine, and the clipboard here is not the one in front of you',
    editor:
      'this face is on another machine, and an editor started here would take nobody’s screen',
    fronts: 'the lanes are read for the machine’s own window; this face draws what was read',
  },
}

/** Null where a face can do it, or the sentence that says why it cannot. */
export function cannot(
  face: FaceCapabilities,
  what: Exclude<keyof FaceCapabilities, 'why'>,
): string | null {
  return face[what] ? null : (face.why[what] ?? `this face cannot do that (${what})`)
}

/**
 * What a face is painted in, asked every frame: the skin whoever made it
 * declared for the terminal it draws on, and otherwise the window's as it is
 * now — the designed palette until the window's terminal says its colours, then
 * the greys stepped from its ground.
 *
 * Asked every frame rather than taken when the face comes, because taking it
 * then made the palette a race with the terminal's answer: a face attached
 * before it kept the designed palette for good. The derived greys are steps off
 * the window's own terminal's ground, so a face on a terminal unlike it — a
 * light one, or one that shows only the 256 — says so with a skin of its own.
 * Whatever a subject paints into the face's frame, the line you type on
 * included, is in this one skin (`FaceScreenDeps.paint`).
 */
export function faceSkin(declared: Skin | undefined, window: Skin): Skin {
  return declared ?? window
}
