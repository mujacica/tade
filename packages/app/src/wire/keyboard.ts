import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CURSOR_MARKER,
  Editor,
  isKeyRelease,
  isKeyRepeat,
  parseKey,
  renderFakeCursor,
  type TUI,
  type TuiAltScreen,
  type TuiInputListenerResult,
} from '@earendil-works/pi-tui'
import type { AsTyped, LaneId } from '@tade/core'
import type { Askable } from '@tade/core/pure'
import { ORCH_NAMES, quotedAfter, remembered, SAID_MOST } from '@tade/core/pure'
import {
  asPaste,
  caretOf,
  clickedSpan,
  clipboardKey,
  LineSelection,
  printable,
  putCaret,
  rowStarts,
  withSelection,
} from '@tade/input'
import { cardInFront } from '../catch-up.ts'
import { type Action, isAction, matchActions } from '../commands.ts'
import type { Frame } from '../frame.ts'
import type { ScrollArea } from '../hits.ts'
import { filePaths, imagePaths, pasted } from '../images.ts'
import { keyOutcome } from '../keymap.ts'
import {
  afterLeader,
  appKey,
  forLane,
  INBOX_KEYS,
  inboxKeyOf,
  NOT_OVER_THE_LIST,
  normalKey,
  pasteKey,
  sendsNow,
  type ThreadsKey,
  threadsKeyOf,
} from '../keys.ts'
import { resolveLayout } from '../layout.ts'
import {
  type AppState,
  activeTerminal,
  type BoxDraft,
  boxBy,
  boxDraft,
  inboxBoxIn,
  inboxInFront,
  inboxKeysIn,
  keyAction,
  laneThere,
  laneWithKeyboard,
  leaveLine,
  menuPicked,
  notSeen,
  openBox,
  openFront,
  orchestratorWords,
  panelMoved,
  scrollBy,
  searchKey,
  setDictation,
  somethingTyped,
  startHistorySearch,
  withAttached,
} from '../model.ts'
import type { PanelOutcome } from '../panels/outcome.ts'
import { type PanelInputs, panelKey } from '../panels.ts'
import { pasteGoes } from '../pasting.ts'
import type { Offered } from '../pending.ts'
import { hovered, type Reach, scrollable } from '../scroll.ts'
import type { Skin } from '../skin.ts'
import { terminalSplitShown } from '../split.ts'
import { AUTOMATIONS_ACTIONS } from '../view/automations.ts'
import { boxWidth, cardWidth, DECISIONS_ACTIONS } from '../view/decisions.ts'
import { mentionTyped, withMention } from '../view/mentions.ts'
import { besideFirst } from '../view/split.ts'
import { boxInner } from '../view/thread-box.ts'
import { besideIn, channelStep, paneOf, THREADS_ACTIONS, threadsStep } from '../view/threads.ts'
import { type Subject, saidDetail, type Wiring } from './context.ts'
import { doIntent, type IntentTargets, type SearchOr } from './intents.ts'

// Where a keystroke goes, and what it does when it gets there.
//
// `onInput` is the whole of the first half of that, and its order *is* the
// behaviour: a panel takes the keyboard before anything else, a paste is read
// before it is typed, a shortcut is spent before a terminal sees it, and only
// what nothing above claimed reaches the agent you are watching. Moving a
// branch past another one here changes what a key does without changing a
// line of what it does — so read it top to bottom before touching it.
//
// The second half is the line itself: pi's editor holds the text and the
// caret, and what is *selected* on it is Tade's own, because the editor has no
// idea there is a selection. Every change to the line is still made by pressing
// the keys a person would press, never by reaching into the editor's state.

/** How much of what you said up and ctrl+r reach back through. */
const HISTORY_MAX = SAID_MOST

/**
 * The column of ground pi's editor leaves either side of the line's text.
 * What is selected is laid on the rows it drew, so where its text starts in
 * them has to be the same number it was given.
 */
const INPUT_PAD = 1

/** How much of it an editor is given for its own up. */
const HISTORY_BEFORE = 100

/** How many boxes' editors are kept before the empty ones are let go. */
const BOXES_KEPT = 32

/** One box you type in. */
interface Line {
  /** pi's own editor. */
  readonly editor: Editor
  /**
   * What is selected in it (`@tade/input`'s `LineSelection`, the durable lane's box's too): where
   * the selection was started, and the rows it was last drawn as. The editor holds the text and
   * the caret — this is the one thing it has no idea about, so the head is read back out of it.
   */
  readonly selection: LineSelection
  /** Where the pasted `@`s are in the words last in it. */
  quoted: { of: string; at: readonly number[] }
}

/** What this subject needs from the rest of the window. */
export interface KeyboardDeps {
  /** The window's own TUI: pi's editor is a component of it. */
  tui: TuiAltScreen
  /** How big the terminal is, for the click the editor is handed. */
  size(): { columns: number; rows: number }
  /** What the window looks like, for the line's own border and its selection. */
  skin: Skin
  /** The window is closing, or has closed: nothing typed matters any more. */
  stopped(): boolean
  /** ctrl+c pressed again at an open question: close anyway. */
  stop(): void
  /** What an open panel answers a key against. */
  panelInputs(): PanelInputs
  /** What that answer changes. */
  applyPanel(outcome: PanelOutcome): void
  /** ctrl+v on Tade's own lines: a picture taken, or the text handed to `type` as a paste. */
  fromClipboard(picture: boolean, type: (data: string) => void): void
  /** Paths dropped on the window. */
  askWhereImagesGo(paths: string[]): void
  /**
   * Answering the agent in front, allowed or not — or opening the away panel on
   * a device asking. `unseen` is why the agent may not be allowed (`notSeen`).
   */
  decide(allow: boolean, unseen: string | null): void
  /** The request whose card the last frame drew with an Allow button. */
  offered(): Offered | null
  /** ctrl+k: the box that finds anything. */
  openSearch(): void
  /** A named action, as a button would run it. */
  run(action: string): void
  /** Escape with a turn in flight: stop it, and nothing else. */
  interrupt(): void
  /** Escape in a thread's own box: stop who is at work in that thread, and whether anybody was. */
  stopIn?(thread: string): boolean
  /** ctrl+c with nothing left to clear. */
  quit(): void
  /** Look at the lanes sooner than the next beat: a terminal typed into was scrolled back. */
  soonTick(): void
  /** The notches turned before this key, answered first: the key comes after them. */
  settle(): void
  /** How far a region the last frame drew goes, read off the bar beside it. */
  reach(area: ScrollArea): Reach
  /** Everything the window did not keep goes to the agent you are watching: typed, or pasted. */
  toLane(data: string, pasted: boolean): void
  /** What is lit in the window — a drag, a word, a line — for the key that copies it. */
  litText(): string | null
  /** A selection, put on the clipboard and said in the strip, as letting go of a drag does. */
  copy(text: string): void
  /** A slash command, carried out. */
  act(said: string, typed?: AsTyped): void
  /** Anything else: a sentence for Tade, handed to the surface. `typed` where some of it was pasted. */
  say(said: string, typed?: AsTyped): void
  /** What the Threads place shows now, for its `j`, `k` and enter (`threadsStep`); undefined while it is read. */
  threads(): Frame['threads']
  /** The skills the `/` menu lists after the commands, which tab completes too (`slash-skills.ts`). */
  skills?(): readonly Action[]
  /** Who fits the name being typed after an `@` (`wire/mentions.ts`): what the arrows, enter and tab choose among. */
  mentioned?(): readonly Askable[]
}

export class Keyboard implements Subject {
  private readonly wire: Wiring
  private readonly deps: KeyboardDeps
  /**
   * The orchestrator's line (`''`), and each channel's and thread's own box by its key: an editor
   * each, so the caret, a long paste folded to its marker, undo and what is selected stay in the
   * box they are in while the cursor is in another.
   */
  private readonly lines = new Map<string, Line>()
  /** Those of words sent, or left on another line, for when they are put back (`quotedNow`). */
  private readonly quotedIn = new Map<string, readonly number[]>()
  /** What you said to Tade, oldest first. */
  private history: string[] = []
  /**
   * The Inbox card's answer box: pi's editor again, so it edits, pastes and
   * wraps as the orchestrator's line does. What is in it is the state's
   * (`inboxWords`, by item), and `boxFor` is the item it holds now.
   */
  private readonly box: Editor
  private boxFor: string | null = null
  /** The most rows the box shows before it scrolls: a third of the pane, as last laid out. */
  private boxMost = 5

  constructor(wire: Wiring, deps: KeyboardDeps) {
    this.wire = wire
    this.deps = deps
    const plain = (text: string) => text
    // The box grows to a third of the pane and then scrolls. The editor caps
    // itself at three tenths of the terminal's rows, so it is handed rows
    // that come to the cap wanted (`boxMost`).
    const sized = {
      terminal: {
        get rows() {
          return Math.ceil(rowsFor())
        },
      },
      requestRender: () => deps.tui.requestRender(),
    }
    const rowsFor = () => this.boxMost / 0.3
    this.box = new Editor(
      sized as unknown as TUI,
      {
        borderColor: plain,
        selectList: {
          selectedPrefix: plain,
          selectedText: plain,
          description: plain,
          scrollInfo: plain,
          noMatch: plain,
        },
      },
      { paddingX: INPUT_PAD },
    )
  }

  /** The line being typed on: the orchestrator's, or the box with the cursor. */
  private get at(): Line {
    const key = this.wire.state.typingIn ?? ''
    const known = this.lines.get(key)
    if (known) return known
    // Boxes with nothing in them are as good new: only so many are kept.
    if (this.lines.size > BOXES_KEPT)
      for (const [one, { editor }] of this.lines)
        if (one !== '' && editor.getText() === '') this.lines.delete(one)
    const plain = (text: string) => text
    const editor = new Editor(
      this.deps.tui,
      {
        borderColor: plain,
        selectList: {
          selectedPrefix: plain,
          selectedText: plain,
          description: plain,
          scrollInfo: plain,
          noMatch: plain,
        },
      },
      { paddingX: INPUT_PAD },
    )
    for (const said of this.history.slice(-HISTORY_BEFORE)) editor.addToHistory(said)
    const made = { editor, selection: new LineSelection(editor), quoted: { of: '', at: [] } }
    this.lines.set(key, made)
    return made
  }

  private get editor(): Editor {
    return this.at.editor
  }

  private get selection(): LineSelection {
    return this.at.selection
  }

  private get quoted(): Line['quoted'] {
    return this.at.quoted
  }

  private set quoted(quoted: Line['quoted']) {
    this.at.quoted = quoted
  }

  /**
   * Every keystroke lands here first. The shell claims the few it needs and
   * everything else is typed into the agent you are watching, so an agent's
   * own keybindings keep working.
   */
  onInput(data: string): TuiInputListenerResult {
    if (this.deps.stopped()) return undefined
    this.deps.settle()
    // Any key or click is somebody here (`lastKeyAt`), whatever it goes to,
    // and a press (`presses`) unless the pointer only moved.
    this.wire.put({
      ...this.wire.state,
      lastKeyAt: this.wire.now(),
      presses: this.wire.state.presses + (hovered(data) ? 0 : 1),
    })
    // ctrl+v, and Cmd+V with no text to paste: on Tade's own lines the window
    // reads the clipboard, and a lane is sent what a terminal sends (`pasteGoes`).
    const paste = pasted(data)
    const asked = paste === '' ? 'nothing' : paste === null ? pasteKey(data) : null
    const goes = pasteGoes(this.wire.state, asked)
    if (goes?.to === 'tade') this.deps.fromClipboard(goes.picture, (text) => this.onInput(text))
    else if (goes?.to === 'lane') this.wire.outbox.write(goes.lane as LaneId, '\x16')
    if (goes) return { consume: true }
    // A panel has the keyboard while it is open: nothing typed into a form
    // should reach an agent. ctrl+c still closes Tade, as it does everywhere.
    if (this.wire.state.panel) {
      const key = parseKey(data)
      if (key === 'ctrl+c') {
        // Pressed again at the question, it is the answer: close anyway.
        this.deps.stop()
        return { consume: true }
      }
      // Releases are protocol noise to a form — except while choosing a key,
      // where the key is all that matters and a release is not a key.
      if (isKeyRelease(data)) return { consume: true }
      // Where the body was drawn from goes in too: a panel may answer a key
      // only for what was on the screen when it was pressed.
      const reach = this.deps.reach('panel')
      const inputs = { ...this.deps.panelInputs(), drawnFrom: reach.at }
      const answer = panelKey(this.wire.state.panel, key, data, inputs)
      // A page key or an arrow reading down it is the wheel's own move, made
      // the wheel's way: against the rows the body drew, from where it drew them.
      this.deps.applyPanel(panelMoved(this.wire.state, answer, reach))
      return { consume: true }
    }
    // Cmd+C, or ctrl+shift+c where Cmd does not reach: what is lit is copied.
    // The one copy besides letting go of a drag — a click, a second press and
    // a third only ever light what they take. With nothing lit the key goes
    // on to wherever it would have gone.
    if (this.copied(data)) return { consume: true }
    // A paste into a lane with the keyboard is that lane's, path or words,
    // exactly as a terminal would hand it over: wrapped only while its program
    // has bracketed paste on (the driver's `paste`), never with markers a
    // program that did not ask reads as keys — nano printed `~text~`.
    const lane = laneWithKeyboard(this.wire.state)
    if (paste !== null && lane !== null) {
      if (this.wire.state.leading) this.wire.put({ ...this.wire.state, leading: false })
      return this.intoLane(lane, paste, true)
    }
    // Words pasted at the Inbox card's answer box go in it, path or not; at
    // its keys, a paste is somebody answering in words, so the box takes it.
    const keysAt = inboxKeysIn(this.wire.state)
    if (paste !== null && keysAt !== null && !keysAt.startsWith('there:')) {
      this.wire.put({ ...this.wire.state, inboxMode: 'box' })
    }
    const box = inboxBoxIn(this.wire.state)
    if (paste !== null && box !== null) {
      this.typeBox(box, asPaste(paste))
      return { consume: true }
    }
    // A picture dropped on the window arrives as its path, pasted. Where it
    // landed is not something a terminal says, so ask who it is for.
    if (paste !== null) {
      const paths = imagePaths(paste)
      const files = filePaths(paste)
      if (paths.length > 0 || files.length > 0) {
        this.deps.askWhereImagesGo(paths.length > 0 ? paths : files)
        return { consume: true }
      }
      // Words pasted at the orchestrator's line are typed into it, on one line; in the Threads
      // place, at the box with the cursor or in front.
      if (
        this.wire.state.dictation !== null ||
        ((this.wire.state.focused === null || this.wire.state.side === 'threads') &&
          !activeTerminal(this.wire.state))
      ) {
        this.wire.put(openFront(this.wire.state))
        this.sync()
        // Pasted over a selection, as typing over one: it replaces it.
        this.removeSelection()
        // As pi takes a paste: a long one becomes a marker, sent in full.
        this.quotedNow()
        this.editor.handleInput(asPaste(paste))
        this.quotedNow(true)
        this.wire.put(setDictation(this.wire.state, this.editor.getText()))
        this.wire.draw()
        return { consume: true }
      }
    }
    const key =
      appKey(data, { bindings: this.wire.opts.config.surfaces.window.keys }) ??
      (this.wire.state.leading && !isKeyRelease(data) ? afterLeader(data) : null)
    // ctrl+c at the answer box with words in it throws them away, as it does
    // on the orchestrator's line; with none it does what it does anywhere.
    if (box !== null && key === 'ctrl+c' && this.boxText(box) !== '') {
      this.typeBox(box, null)
      return { consume: true }
    }
    // In a thread's own box, what escape stops is who is at work in that thread.
    if (key === 'escape' && this.stopsInThread()) return { consume: true }
    const action = key ? keyAction(key, this.wire.state) : { kind: 'none' as const }
    // After the leader, the next press is the window's whatever it is, and
    // one that means nothing to the window is not typed into the lane either.
    const led = this.wire.state.leading && !isKeyRelease(data)
    if (led) this.wire.put({ ...this.wire.state, leading: false })

    // A name being typed after an `@`: tab picks it, as enter does, rather than moving on.
    if (this.wire.state.dictation !== null && key === 'tab' && this.pickName(false))
      return { consume: true }
    // In the Threads place, tab goes round its boxes and the orchestrator's: which are drawn is
    // the window's width, which the keymap is not told.
    if (
      this.wire.state.side === 'threads' &&
      (action.kind === 'focus-next' || action.kind === 'focus-previous')
    ) {
      const by = action.kind === 'focus-next' ? 1 : -1
      this.wire.put(boxBy(this.wire.state, by, this.beside()))
      this.wire.draw()
      return { consume: true }
    }
    // What the key does is the keymap's (`keymap.ts`), which a phone drawing
    // its own copy of the window runs too; what it asks done is carried out by
    // the one path a phone's act reaches as well (`wire/intents.ts`).
    const outcome = keyOutcome(action, this.wire.state, this.wire.now())
    if (outcome) {
      if (outcome.state) this.wire.put(outcome.state)
      if (outcome.draw) this.wire.draw()
      if (outcome.does) doIntent(outcome.does, this.targets())
      return { consume: true }
    }
    switch (action.kind) {
      case 'lead-through':
        this.wire.draw()
        return this.intoLane(laneWithKeyboard(this.wire.state), forLane(data), false)
      case 'search-or-lane':
        // Through the intent a phone's ctrl+k sends too, with the bytes the
        // lane would get if the key turns out to be its program's.
        if (led) this.wire.draw()
        doIntent({ kind: 'search', or: { when: action.when, keys: forLane(data) } }, this.targets())
        return { consume: true }
      case 'complete': {
        // Tab on a command being typed finishes it, as a shell would.
        const typed = this.wire.state.dictation ?? ''
        const found = matchActions(this.wire.state, typed, this.deps.skills?.() ?? [])
        // The row the arrows picked, or the best where none was.
        const best = found[Math.min(this.wire.state.menuPick, found.length - 1)]
        if (best) {
          this.selection.letGo()
          this.editor.setText(`${best.name} `)
          this.wire.put(setDictation(this.wire.state, `${best.name} `))
          this.wire.draw()
        }
        return { consume: true }
      }
      case 'leave-line':
        // The line with nothing on it, or a box that keeps what is in it: nothing is lost.
        this.selection.letGo()
        this.wire.put(leaveLine(this.wire.state))
        this.wire.draw()
        return { consume: true }
      case 'discard':
        this.discard()
        return { consume: true }
      default:
        break
    }

    if (led) {
      this.wire.draw()
      return { consume: true }
    }
    // The Inbox card in front, in key mode: its one-letter keys (`INBOX_KEYS`)
    // act on the card, and any other letter starts an answer in the box.
    const card = inboxKeysIn(this.wire.state)
    if (card !== null) {
      if (isKeyRelease(data)) return { consume: true }
      this.cardKey(card, data)
      return { consume: true }
    }
    // In box mode: what the window did not keep is typed in its answer box.
    if (box !== null) {
      if (isKeyRelease(data)) return { consume: true }
      if (parseKey(data) === 'enter') this.sendBox(box)
      else if (sendsNow(data)) this.sendBox(box, true)
      else this.typeBox(box, data)
      return { consume: true }
    }
    // A lane with the keyboard gets every key the window did not keep, as
    // legacy bytes (`forLane`): `keyAction` kept only the leader and Search.
    const lanes = forLane(data)
    if (lanes === '') return { consume: true }
    if (lane !== null) return this.intoLane(lane, lanes, false)
    // Enter on an agent on another machine, with nothing on the line: a terminal that is it.
    if (parseKey(data) === 'enter' && opensRemote(this.wire.state)) {
      this.deps.run('remote-attach')
      return { consume: true }
    }
    // Dictating: the line is being typed, not the agent.
    if (this.wire.state.dictation !== null) {
      this.type(data)
      return { consume: true }
    }
    // A page where an agent's screen would be — queued work, the plan, a
    // schedule — or a card's command longer than its card has no lane to hand page up and down to, so they move the
    // page, as they move a panel: only while one is drawn with somewhere to
    // go, so they are never taken from anything that wanted them.
    const paging = parseKey(data)
    if ((paging === 'pageUp' || paging === 'pageDown') && this.page(paging === 'pageUp' ? -1 : 1))
      return { consume: true }
    // Nothing focused means the orchestrator is, and it is a thing you type
    // at: a window with no agents used to swallow every keystroke.
    // The Threads place in front: its keys (`THREADS_KEYS`) move down its list
    // and act on what is open; any other letter is typed in the box in front, below.
    if (this.wire.state.side === 'threads' && this.threadsKey(data)) return { consume: true }
    // `u` with the Inbox in front and no card: the last answer, taken back or handed to Tade.
    if (
      this.wire.state.side === 'decisions' &&
      this.wire.state.decision === null &&
      parseKey(data) === INBOX_KEYS.undo
    ) {
      this.deps.run(DECISIONS_ACTIONS.undo)
      return { consume: true }
    }
    // The Inbox in front is the same: the agent behind it is nobody's to type at.
    if (
      (this.wire.state.focused === null || inboxInFront(this.wire.state)) &&
      (printable(data) || ['up', 'ctrl+r'].includes(parseKey(data) ?? ''))
    ) {
      this.wire.put(openFront(this.wire.state))
      this.sync()
      this.type(data)
      return { consume: true }
    }
    this.deps.toLane(lanes, false)
    return undefined
  }

  /**
   * Keys into the lane with the keyboard, as this face sees it: what a phone's
   * act carries (`Intent` `type`), into the lane that phone has in front of it.
   */
  typeInto(data: string, pasted: boolean): void {
    this.intoLane(laneWithKeyboard(this.wire.state), data, pasted)
  }

  /**
   * A key at the Inbox card in key mode. With the Later choices up, a digit is
   * one of them. Otherwise the card's keys (`inboxKeyOf`) are the Inbox's
   * actions; `a` and a printable key that is not one of them put the
   * keyboard in the box — the letter typed in it, never lost.
   */
  private cardKey(card: string, data: string): void {
    const pressed = parseKey(data) ?? ''
    const run = (action: string) => this.deps.run(action)
    if (this.wire.state.inboxMode === 'later') {
      if (/^[1-9]$/.test(pressed)) run(`${DECISIONS_ACTIONS.laterFor}${pressed} ${card}`)
      return
    }
    // A card longer than its pane reads on with page up and down, and with
    // the arrows a row at a time; j and k still step through the Inbox, and
    // the arrows do too where the card fits and there is nothing to read on.
    if (pressed === 'pageUp' || pressed === 'pageDown') {
      this.page(pressed === 'pageUp' ? -1 : 1)
      return
    }
    if ((pressed === 'up' || pressed === 'down') && this.page(pressed === 'up' ? -1 : 1, 1)) return
    const what = inboxKeyOf(pressed)
    const action: Record<string, string> = {
      pick: `${DECISIONS_ACTIONS.digit}${pressed} ${card}`,
      recommended: `${DECISIONS_ACTIONS.recommended}${card}`,
      next: `${DECISIONS_ACTIONS.step}1`,
      previous: `${DECISIONS_ACTIONS.step}-1`,
      later: DECISIONS_ACTIONS.later,
      hand: DECISIONS_ACTIONS.hand,
      open: `${DECISIONS_ACTIONS.open}${card}`,
      more: `${DECISIONS_ACTIONS.more}${card}`,
      tick: `${DECISIONS_ACTIONS.tick}${card}`,
      thread: `${DECISIONS_ACTIONS.thread}${card}`,
      undo: DECISIONS_ACTIONS.undo,
      link: `${DECISIONS_ACTIONS.link}${card}`,
    }
    const does = what === null ? undefined : action[what]
    if (does !== undefined) {
      run(does)
      return
    }
    if (what === 'words') {
      if (!card.startsWith('there:')) this.wire.put({ ...this.wire.state, inboxMode: 'box' })
      this.wire.draw()
      return
    }
    // Anybody starting to type words: the box takes them, this letter first.
    if (printable(data) && !card.startsWith('there:')) {
      this.wire.put({ ...this.wire.state, inboxMode: 'box' })
      this.typeBox(card, data)
    } else if (pressed === 'enter') {
      this.wire.put({ ...this.wire.state, inboxMode: 'box' })
      this.wire.draw()
    }
  }

  /**
   * A key in the Threads place, with the window holding the keyboard: whether
   * it was one of the place's (`threadsKeyOf`). Each runs what its row or
   * button runs, so a key and a click are the one act; enter on the open thread
   * puts the cursor in its box, and `T` in the line to Tade, as `ctrl+/` does.
   * One with nothing to do here is still spent, never typed as a letter on the
   * line.
   */
  private threadsKey(data: string): boolean {
    if (isKeyRelease(data)) return false
    const key = parseKey(data) ?? ''
    const state = this.wire.state
    const what = threadsKeyOf(key)
    if (cardInFront(state.threads) !== null) {
      // The two answers, as a swipe is. Held down, a key answers one card and not every one.
      const answer =
        key === 'right' ? THREADS_ACTIONS.read : key === 'left' ? THREADS_ACTIONS.keep : null
      if (answer !== null) {
        if (!isKeyRepeat(data)) this.deps.run(answer)
        return true
      }
      const by =
        what === 'next' || key === 'down' ? 1 : what === 'previous' || key === 'up' ? -1 : 0
      if (by !== 0) {
        this.page(by, 1)
        return true
      }
    }
    if (what === null) return false
    const over = state.threads.all !== undefined && state.threads.thread === null
    if (over && NOT_OVER_THE_LIST.has(what)) return true
    if (isKeyRepeat(data) && what === 'undo') return true
    const step = (by: -1 | 0 | 1, unread = false) => {
      const action = threadsStep(state, this.deps.threads(), by, unread)
      if (action !== null) this.deps.run(action)
    }
    const pressed: Partial<Record<ThreadsKey, string>> = {
      new: THREADS_ACTIONS.newThread,
      newIn: 'threads-new-named',
      pin: THREADS_ACTIONS.pin,
      mute: THREADS_ACTIONS.mute,
      follow: THREADS_ACTIONS.follow,
      rename: THREADS_ACTIONS.rename,
      archive: THREADS_ACTIONS.archive,
      model: THREADS_ACTIONS.model,
      sort: THREADS_ACTIONS.sort,
      search: THREADS_ACTIONS.search,
      automations: AUTOMATIONS_ACTIONS.toggle,
      info: THREADS_ACTIONS.info,
      wide: THREADS_ACTIONS.wide,
      agents: THREADS_ACTIONS.agents,
      newest: THREADS_ACTIONS.newest,
      back: THREADS_ACTIONS.back,
      all: THREADS_ACTIONS.all,
      catchUp: THREADS_ACTIONS.catchUp,
      readAll: THREADS_ACTIONS.readAll,
      undo: THREADS_ACTIONS.undo,
    }
    const channel = (by: -1 | 1) => {
      const action = channelStep(state, this.deps.threads(), by)
      if (action !== null) this.deps.run(action)
    }
    const action = pressed[what]
    if (what === 'next') step(1)
    else if (what === 'previous') step(-1)
    else if (what === 'nextUnread') step(1, true)
    else if (what === 'previousUnread') step(-1, true)
    else if (what === 'open') this.enter(() => step(0))
    else if (what === 'nextChannel') channel(1)
    else if (what === 'previousChannel') channel(-1)
    else if (action !== undefined) this.deps.run(action)
    else {
      const outcome = keyOutcome({ kind: 'orchestrator' }, state, this.wire.now())
      if (outcome?.state) this.wire.put(outcome.state)
      this.sync()
      this.wire.draw()
    }
    return true
  }

  /**
   * Enter in the Threads place: the cursor in the open thread's box where that thread is drawn,
   * and otherwise what the list or the channel opens (`threadsStep`).
   */
  private enter(open: () => void): void {
    const { thread, all, line } = this.wire.state.threads
    const drawn = thread !== null && all === undefined && (line !== 'channel' || this.beside())
    const was = this.wire.state
    if (!drawn) open()
    if (thread === null || (!drawn && this.wire.state !== was)) return
    this.wire.put(openBox(this.wire.state, thread))
    this.wire.draw()
  }

  /** Whether the open thread is drawn beside its channel. */
  private beside(): boolean {
    return besideIn(this.deps.size().columns, this.wire.state.threads)
  }

  /** What is in the answer box for `key`, as the state keeps it. */
  private boxText(key: string): string {
    return this.wire.state.inboxWords[key] ?? ''
  }

  /** The box holds what the state says it holds for `key`, caret at its end where that moved. */
  private syncBox(key: string): void {
    const wanted = this.boxText(key)
    if (this.boxFor === key && this.box.getExpandedText() === wanted) return
    this.boxFor = key
    this.box.setText(wanted)
  }

  /**
   * Keys into the answer box for `key` — pi's editor takes them as the line's
   * does: the caret, words, a paste, shift+enter and alt+enter a new line —
   * or null to empty it. What it holds goes back into the state.
   */
  private typeBox(key: string, data: string | null): void {
    this.syncBox(key)
    if (data === null) this.box.setText('')
    else this.box.handleInput(data)
    const text = this.box.getExpandedText()
    const { [key]: _, ...rest } = this.wire.state.inboxWords
    this.wire.put({ ...this.wire.state, inboxWords: text === '' ? rest : { ...rest, [key]: text } })
    this.wire.draw()
  }

  /**
   * Enter at the answer box: its words go through the Inbox's own door, which
   * answers a question or a document with them and empties the box. Anything
   * else is handed to Tade by DECISIONS, as the person's own line, without
   * touching the orchestrator composer. `now` (ctrl+enter, or ctrl+s, as in a
   * durable agent's lane): an agent told the answer reads it now.
   */
  private sendBox(key: string, now = false): void {
    this.syncBox(key)
    const words = this.box.getExpandedText().trim()
    if (words === '') return
    this.deps.run(`${now ? DECISIONS_ACTIONS.sayNow : DECISIONS_ACTIONS.say}${key}\n${words}`)
  }

  /**
   * The Inbox card's answer box, drawn by its editor at the width the card
   * gives it, for the item in front: what `view/decisions.ts` lays into the
   * card. The caret only where it has the keyboard.
   */
  private inboxBox(terminal: number): Pick<Frame, 'inboxBox' | 'inboxMode' | 'inboxMore'> {
    const state = this.wire.state
    const key = state.side === 'decisions' && state.ticked.length <= 1 ? state.decision : null
    if (key === null) return {}
    if (key.startsWith('there:')) return { inboxMore: state.inboxMore }
    const layout = resolveLayout(this.wire.layout(), {
      width: terminal,
      height: this.deps.size().rows,
    })
    this.boxMost = Math.max(1, Math.floor(layout.bodyHeight / 3))
    this.syncBox(key)
    const focused = inboxBoxIn(state) === key && this.wire.face.fronts
    this.box.focused = focused
    const drawn = this.box.render(boxWidth(cardWidth(layout.mainWidth, layout.nextWidth)))
    const top = drawn[0] ?? ''
    const body = drawn.slice(1, -1)
    const bottom = drawn.at(-1) ?? ''
    const empty = this.box.getText() === ''
    // A caret is drawn only where the keys go: the editor draws one either way.
    const lines = focused ? body : body.map(withoutCaret)
    return {
      inboxMode: state.inboxMode,
      inboxMore: state.inboxMore,
      inboxBox: {
        key,
        lines: empty ? [] : lines,
        rules: [top, bottom],
        caret: focused ? `${CURSOR_MARKER}${renderFakeCursor(' ')}` : '',
        focused,
      },
    }
  }

  /** The doors a key's intent reaches (`doIntent`): this keyboard's own. */
  private targets(): IntentTargets {
    const deps = this.deps
    return {
      run: (name) => deps.run(name),
      decide: (allow) =>
        deps.decide(allow, allow ? notSeen(this.wire.state, deps.offered()) : null),
      interrupt: () => deps.interrupt(),
      openSearch: (or) => (or === undefined ? deps.openSearch() : this.searchOr(or)),
      quit: () => deps.quit(),
      typeInto: (data, pasted) => this.typeInto(data, pasted),
      act: (said) => deps.act(said),
      say: (said) => deps.say(said),
      applyPanel: (outcome) => deps.applyPanel(outcome),
    }
  }

  /**
   * ctrl+k in a shell's lane: Search while its program is `or.when`, and the
   * key into the lane otherwise. Asked of the driver in the key's place in the
   * line (`Outbox.ask`), so what is typed after it still arrives after it.
   */
  private searchOr(or: SearchOr): void {
    const lane = laneWithKeyboard(this.wire.state)
    if (lane === null) {
      this.deps.openSearch()
      return
    }
    this.wire.outbox.ask(lane as LaneId, (fullScreen) => {
      if (fullScreen === (or.when === 'full-screen')) this.deps.openSearch()
      else this.intoLane(lane, or.keys, false)
    })
  }

  /**
   * Into the lane with the keyboard: a terminal below, or the agent you are
   * watching (`Lanes.toLane`, which holds the focus while you type). Typed or
   * pasted, and a paste goes as the lane's program asked for one.
   */
  private intoLane(lane: string | null, data: string, pasted: boolean): TuiInputListenerResult {
    if (lane === null || data === '') return { consume: true }
    if (!this.wire.state.terminals.some((one) => one.id === lane)) {
      this.deps.toLane(data, pasted)
      return pasted ? { consume: true } : undefined
    }
    // A terminal in the pane — an agent on another machine — is the pane's to
    // scroll, as the agent here it stands in for is.
    const scroll = lane === laneThere(this.wire.state) ? 'paneScroll' : 'terminalScroll'
    const scrolled = this.wire.state[scroll] !== 0
    this.wire.put({ ...this.wire.state, [scroll]: 0 })
    const into = lane as LaneId
    if (pasted) this.wire.outbox.paste(into, data)
    else this.wire.outbox.write(into, data)
    // No look of its own: the echo is the lane printing, which looks at once
    // (`Looks.printed`); one asked for here found nothing and held the echo a
    // floor behind it. Only a terminal scrolled back is owed one, to its end.
    if (scrolled) this.deps.soonTick()
    return { consume: true }
  }

  /**
   * Type on the orchestrator's line. pi's own editor takes the keys — the
   * cursor, words, undo, a paste, lines that wrap, ↑ for what was said —
   * so the line behaves as pi's does. Enter sends it; escape stops whatever is
   * thinking and never touches it, and ctrl+c is what throws it away.
   *
   * What is selected is Tade's own, because the editor has no idea there is
   * a selection: the few keys a selection changes the meaning of are
   * answered here — backspace takes the selection rather than a character,
   * ctrl+a takes all of it, shift and an arrow reach further — and
   * everything that puts text in replaces what was selected first.
   */
  private type(data: string): void {
    if (isKeyRelease(data)) return
    const key = parseKey(data)
    // Searching back through what you said: the search has the keys until it ends.
    if (this.wire.state.historySearch) {
      const searched = searchKey(this.wire.state, this.history, key, data)
      this.wire.put(searched.state)
      if (!this.wire.state.historySearch) {
        this.editor.setText(this.wire.state.dictation ?? '')
        this.selection.letGo()
      }
      if (searched.send) this.submit()
      else this.wire.draw()
      return
    }
    if (key === 'ctrl+r') {
      this.selection.letGo()
      this.wire.put(
        startHistorySearch(setDictation(this.wire.state, this.editor.getText()), this.history),
      )
      this.wire.draw()
      return
    }
    // The `/` menu open: the arrows move its pick, and enter on a picked row
    // carries out that one rather than the first the word begins.
    if (isAction(this.wire.state.dictation) && (key === 'up' || key === 'down')) {
      const found = matchActions(
        this.wire.state,
        this.wire.state.dictation ?? '',
        this.deps.skills?.() ?? [],
      )
      const reach = this.deps.reach('menu')
      const shown = scrollable(reach) ? reach.shown : found.length
      this.wire.put(menuPicked(this.wire.state, key === 'up' ? -1 : 1, found.length, shown))
      this.wire.draw()
      return
    }
    if ((key === 'up' || key === 'down') && (this.deps.mentioned?.() ?? []).length > 0) {
      const found = this.deps.mentioned?.() ?? []
      const reach = this.deps.reach('menu')
      const shown = scrollable(reach) ? reach.shown : found.length
      this.wire.put(menuPicked(this.wire.state, key === 'up' ? -1 : 1, found.length, shown))
      this.wire.draw()
      return
    }
    if (key === 'enter' && this.pickName(true)) return
    if (key === 'enter') {
      const typed = this.wire.state.dictation ?? ''
      if (isAction(typed) && this.wire.state.menuPick > 0 && !/\s/.test(typed.trim())) {
        const found = matchActions(this.wire.state, typed, this.deps.skills?.() ?? [])
        const picked = found[Math.min(this.wire.state.menuPick, found.length - 1)]
        // Into the line as well as the editor: `submit` takes the line's text.
        if (picked) {
          this.editor.setText(picked.name)
          this.wire.put(setDictation(this.wire.state, picked.name))
        }
      }
      this.submit()
      return
    }
    if (key === 'escape') {
      // Never the line. Escape is how every harness stops what is thinking —
      // Pi Durable interrupts on it and leaves the editor untouched — and `keyAction` has already spent it on the turn if there
      // was one to stop. Here there was not, so nothing happens: losing a
      // half-written message to the key you press when you want something to
      // stop is the worst version of this. ctrl+c is what throws it away.
      return
    }
    if (!this.selectionKey(key ?? null)) {
      // A letter, or a line break: what is selected is what it replaces.
      // Anything else the editor has its own mind about, and a selection
      // nobody can see the point of any more is let go of.
      this.selection.beforeTyping(data, key ?? null)
      this.editor.handleInput(data)
    }
    this.quotedNow()
    this.wire.put(setDictation(this.wire.state, this.editor.getText()))
    this.wire.draw()
  }

  /** Where the pasted `@`s on the line are now, followed through each edit (`quotedAfter`). */
  private quotedNow(pasted = false): readonly number[] {
    const text = this.editor.getText()
    const { of, at } = this.quoted
    if (text === of) return at
    // Words that come back, refused or gone back to, are as they were typed.
    const back = pasted ? undefined : this.quotedIn.get(text)
    this.quoted = { of: text, at: back ?? quotedAfter(at, of, text, pasted) }
    return this.quoted.at
  }

  /** Words leaving the line, and where the pasted `@`s in them are. */
  private keepQuoted(text: string, at: readonly number[]): void {
    if (at.length === 0) return
    if (this.quotedIn.size > 50) this.quotedIn.clear()
    this.quotedIn.set(text, at)
  }

  /**
   * The name picked after an `@` put on the line, and whether the key was spent on it. With enter
   * (`sends`) a name already typed whole is sent rather than picked again; one that may not be
   * asked there is spent and puts nothing, its row saying why.
   */
  private pickName(sends: boolean): boolean {
    const typed = mentionTyped(this.wire.state)
    const found = this.deps.mentioned?.() ?? []
    const one = found[Math.min(this.wire.state.menuPick, found.length - 1)]
    if (typed === null || one === undefined) return false
    const q = typed.q.toLowerCase()
    const whole =
      q === one.says.toLowerCase() || (one.kind === 'orchestrator' && ORCH_NAMES.includes(q))
    if (sends && whole) return false
    if (one.why !== null) return true
    const said = withMention(this.wire.state.dictation ?? '', typed.from, one)
    this.selection.letGo()
    this.editor.setText(said)
    // Picked, so meant, though the `@` before it was pasted.
    this.quoted = { of: said, at: this.quoted.at.filter((at) => at !== typed.from) }
    this.wire.put(setDictation(this.wire.state, said))
    this.wire.draw()
    return true
  }

  /**
   * The keys a selection changes the meaning of, answered against what is
   * selected (`LineSelection.key`). True when the key was spent here and the
   * editor must not also see it.
   */
  private selectionKey(key: string | null): boolean {
    return this.selection.key(key === null ? null : normalKey(key))
  }

  /** Take out what is selected, if anything is. */
  private removeSelection(): boolean {
    return this.selection.remove()
  }

  /** Where the editor's caret is, as one offset into the text. */
  private caretOffset(): number {
    return caretOf(this.editor)
  }

  /** Put the editor's caret at an offset, by the keys that move it. */
  private moveCaretTo(offset: number): void {
    putCaret(this.editor, offset)
  }

  /**
   * A screenful of the page in front, less a row so the one you were reading
   * is still there: through the one move, so a key and the wheel agree about
   * where the page ends. A command on an approval's card that does not fit is
   * one too. Whether there was a page to move.
   */
  private page(way: 1 | -1, rows?: number): boolean {
    const card = scrollable(this.deps.reach('card'))
    const area = card ? 'card' : 'page'
    const reach = this.deps.reach(area)
    if (!scrollable(reach)) return false
    const by = rows ?? Math.max(1, reach.shown - 1)
    const moved = scrollBy(this.wire.state, area, way * by, reach)
    if (moved === this.wire.state) return true
    this.wire.put(moved)
    this.wire.draw()
    return true
  }

  /**
   * The caret where the pointer is, and the selection with it: a press starts
   * one where it landed, shift held reaches there from where the caret
   * already was, and every drag after the press takes it further.
   */
  selectTo(line: number, cell: number, extend: boolean, drag: boolean): void {
    const was = this.caretOffset()
    this.caretAt(line, cell)
    if (drag) this.selection.anchor = this.selection.anchor ?? was
    else this.selection.anchor = extend ? (this.selection.anchor ?? was) : this.caretOffset()
  }

  /**
   * The caret at a column of one of the line's rows. The editor works the
   * column out itself, from the same rows it drew: it knows where its own
   * padding and wrapping are — so `cell` is from the box's own left edge,
   * which is what a hit counts, and never the window's.
   */
  private caretAt(line: number, cell: number): void {
    const size = this.deps.size()
    this.editor.handleMouse({
      type: 'click',
      button: 'left',
      x: cell,
      // Its own rows: the rule it draws above the text, then the lines.
      y: line + 1,
      screenX: cell,
      screenY: 0,
      width: size.columns,
      height: size.rows,
      shift: false,
      alt: false,
      ctrl: false,
    })
  }

  private stopsInThread(): boolean {
    const { typingIn, dictation, panel, historySearch, leading } = this.wire.state
    if (dictation === null || typingIn === null || typingIn.startsWith('channel:')) return false
    if (panel || historySearch || leading) return false
    return this.deps.stopIn?.(typingIn) === true
  }

  /**
   * What is half written in each box, the orchestrator's by '': a long paste in full, since the
   * marker it folds to means nothing to the next window.
   */
  drafts(): Record<string, BoxDraft> {
    const { state } = this.wire
    const out: Record<string, BoxDraft> = {}
    const keep = (key: string, { text, attached }: BoxDraft) => {
      const editor = this.lines.get(key)?.editor
      const whole = editor?.getText() === text ? editor.getExpandedText() : text
      if (whole !== '' || attached.length > 0) out[key] = { text: whole, attached }
    }
    keep('', { text: orchestratorWords(state), attached: state.attached })
    const keys = [...Object.keys(state.boxes), ...(state.typingIn === null ? [] : [state.typingIn])]
    for (const key of new Set(keys)) keep(key, boxDraft(state, key))
    return out
  }

  /** What was said in a channel or a thread, for up and ctrl+r: that line of the journal is the thread's. */
  recallable(said: string): void {
    if (said === '') return
    this.history = remembered(this.history, said, HISTORY_MAX)
    for (const { editor } of this.lines.values()) editor.addToHistory(said)
  }

  /**
   * Kept, verbatim, for up and ctrl+r: in this window at once, and in the
   * journal so the next window has it too.
   */
  remember(said: string, at?: number, whose: { with?: string } = {}): void {
    this.recallable(said)
    void this.wire.opts.client.log
      .append({ type: 'said', task: null, detail: saidDetail(said, at, whose) })
      .catch(() => {})
  }

  /** What was said in windows before this one, oldest first, for up and ctrl+r. */
  async load(): Promise<void> {
    const events = await this.wire.opts.client
      .events({ types: ['said', 'thread_started'], limit: HISTORY_MAX })
      .catch(() => [])
    const before: string[] = []
    const keep = (text: unknown) => {
      if (typeof text === 'string' && text !== '' && before.at(-1) !== text) before.push(text)
    }
    for (const { type, detail } of events)
      if (type === 'said') keep(detail.text)
      // What began a thread in a channel: the person's own words, never its file's name.
      else if (detail.by === 'you') {
        const files = Array.isArray(detail.files) ? detail.files : []
        if (!files.some((one) => one?.name === detail.said)) keep(detail.said)
      }
    // Before lines were journaled, what you asked the orchestrator is still in
    // its own sessions, where pi keeps the conversation.
    if (before.length === 0)
      for (const text of sessionPrompts(join(this.wire.opts.home, 'orchestrator', 'sessions')))
        keep(text)
    // Anything said while this was loading is newer than all of it.
    this.history = [...before, ...this.history]
    for (const { editor } of this.lines.values())
      for (const line of this.history.slice(-HISTORY_BEFORE)) editor.addToHistory(line)
  }

  /**
   * Throw away what you were about to send: the line, the pictures going with
   * it, and a search you were part-way through. The keyboard stays where it
   * is, so the next thing you type lands on the same line.
   *
   * Pressed again there is nothing left to throw away, and ctrl+c does what
   * it does everywhere else in Tade and closes it — the agent's own editor's
   * "clear input, then quit", without a timer deciding whether your second
   * press counted.
   */
  private discard(): void {
    this.selection.letGo()
    this.editor.setText('')
    // Emptied, never closed: only ever reached with the line open, and the
    // keyboard stays on it.
    const bare = withAttached(this.wire.state, this.wire.state.typingIn, [])
    this.wire.put(setDictation({ ...bare, historySearch: null }, ''))
    // Nothing is said about it: the line says what ctrl+c does next, and
    // clearing your own line is not something the conversation should record.
    this.wire.draw()
  }

  /**
   * Hand what was said to the surface, which works out who you meant.
   *
   * Sending empties the line; it never closes it. The keyboard is on the
   * orchestrator because you put it there, and one message is rarely all you
   * have to say — a line that closed itself dropped the next sentence into
   * whichever agent happened to be in front of you. Escape is what leaves an
   * empty one, and ctrl+c is what empties it.
   */
  submit(): void {
    this.sync()
    const said = this.editor.getExpandedText().trim()
    // An `@` in what was pasted asks nobody, so where any was, the line goes as it was typed too.
    const line = { text: this.editor.getText(), quoted: this.quotedNow() }
    const pasted = line.quoted.length > 0 || line.text.trim() !== said
    const typed: [AsTyped] | [] = pasted ? [line] : []
    const begins = line.text.length - line.text.trimStart().length
    const from = line.quoted.map((at) => at - begins)
    this.keepQuoted(said, quotedAfter(from, line.text.trim(), said, true))
    this.editor.setText('')
    this.selection.letGo()
    // Emptied where it was open, and closed where it never was.
    const open = this.wire.state.dictation !== null
    this.wire.put(setDictation({ ...this.wire.state, historySearch: null }, open ? '' : null))
    this.wire.draw()
    // A command is carried out here; anything else is a sentence for Tade.
    if (said.startsWith('/')) {
      this.remember(said)
      this.deps.act(said, ...typed)
      return
    }
    this.deps.say(said, ...typed)
  }

  /**
   * Carry out a slash command.
   *
   * Work happens in the window. Starting a task used to throw the whole screen
   * away for a form, which is a strange thing for a window whose entire job is
   * to show you what is running: you said what you wanted, so it is done, and
   * what you get back is the agent working on it. Only the two commands that
   * edit configuration — which is neither urgent nor about a task — borrow the
   * terminal, because a YAML editor does not fit in three rows.
   */

  /** Put a half-written command back on the line, ready to be finished. */
  prefill(line: string): void {
    this.wire.put(setDictation(this.wire.state, line))
    this.wire.draw()
  }

  /**
   * The line, as pi's editor draws it at this width, while it is open. What
   * something else put there — a transcript, a command to finish — is taken
   * into the editor first, so there is only ever one line.
   */
  facts(width: number): Partial<Frame> {
    return { ...this.input(this.lineWidth(width)), ...this.inboxBox(width) }
  }

  /**
   * The columns the line is drawn in, out of the same layout the drawing
   * divides the window by (`Layout.stripWidth`): wrapped at any other width,
   * the editor carries on a row the box has already cut, and the last few
   * characters typed are off the right edge.
   */
  private lineWidth(terminal: number): number {
    const { stripWidth, mainWidth } = resolveLayout(this.wire.layout(), {
      width: terminal,
      height: 0,
    })
    const { typingIn, threads } = this.wire.state
    return typingIn === null ? stripWidth : boxInner(paneOf(typingIn, threads, terminal, mainWidth))
  }

  input(width: number): Pick<Frame, 'input'> {
    // A closed line is not drawn and is not emptied: the editor keeps the
    // text, the caret and what is selected on it, so coming back finds the
    // half-written message exactly where it was left. Syncing a closed line
    // would set it to '', which is the window throwing your words away.
    if (this.wire.state.dictation === null) return {}
    this.sync()
    this.editor.focused = true
    this.editor.borderColor = this.deps.skin.signal
    const drawn = this.editor.render(width)
    // The rules it draws above and below the text are not text: the rows
    // between them are what a selection is in, and what a click counts in.
    const body = drawn.slice(1, -1)
    const text = this.editor.getText()
    const caret = Math.max(
      0,
      body.findIndex((row) => row.includes(CURSOR_MARKER)),
    )
    // Where the line's rows are, for a click on it: the machine's own window's,
    // which is the one this keyboard and mouse are. Another face's frame at
    // another width would move them under a click here (`FaceCapabilities.fronts`).
    if (this.wire.face.fronts) this.selection.rows = rowStarts(body, text, INPUT_PAD)
    const selected = this.selection.span()
    const quoted = this.quotedNow()
    if (!selected) return { input: { lines: drawn, quoted, caret } }
    const lit = withSelection(body, text, selected, this.deps.skin, INPUT_PAD, width)
    return {
      input: { lines: [drawn[0] ?? '', ...lit, ...drawn.slice(body.length + 1)], quoted, caret },
    }
  }

  /** The editor holds what an open line says it holds; a closed one is left alone. */
  private sync(): void {
    const wanted = this.wire.state.dictation ?? ''
    if (this.editor.getText() === wanted) return
    // Text put there by something else — a transcript, a command finished for
    // you — is a new line, and nothing of the old one is still selected.
    this.keepQuoted(this.editor.getText(), this.quotedNow())
    this.editor.setText(wanted)
    this.quotedNow()
    this.selection.letGo()
  }

  /**
   * What is selected on the line, as its text. A drag let go of is copied,
   * as a drag anywhere else on the window is.
   */
  selectedText(): string | null {
    return this.selection.text()
  }

  /**
   * The copy key on what is lit: the window's selection first, since any
   * press on the line lets it go, then what is selected on the line while it
   * is open. Whether it copied anything.
   */
  private copied(data: string): boolean {
    if (isKeyRelease(data)) return false
    const key = parseKey(data)
    if (clipboardKey(key) !== 'copy') return false
    const text =
      this.deps.litText() ?? (this.wire.state.dictation !== null ? this.selectedText() : null)
    if (text === null || text.trim() === '') return false
    this.deps.copy(text)
    return true
  }

  /**
   * A click in what you have typed puts the caret there, as it does in any
   * text box; a second press takes the word it is in and a third the whole
   * line, which is what every other text box does too.
   */
  clickedOn(line: number, cell: number, clicks: number): void {
    this.caretAt(line, cell)
    const taken = clickedSpan(this.editor.getText(), this.caretOffset(), clicks)
    this.selection.anchor = taken.to > taken.from ? taken.from : null
    if (taken.to > taken.from) this.moveCaretTo(taken.to)
  }
}

/** What was typed to the orchestrator in its pi sessions, oldest first; nothing when there are none. */
export function sessionPrompts(dir: string, most = 1_000): string[] {
  let files: string[] = []
  try {
    files = readdirSync(dir)
      .filter((name) => name.endsWith('.jsonl'))
      .sort()
  } catch {
    return []
  }
  const out: string[] = []
  for (const file of files) {
    let text = ''
    try {
      text = readFileSync(join(dir, file), 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      if (!line.includes('"role":"user"')) continue
      try {
        const entry = JSON.parse(line) as {
          type?: string
          message?: { role?: string; content?: unknown }
        }
        if (entry.type !== 'message' || entry.message?.role !== 'user') continue
        const content = entry.message.content
        const said =
          typeof content === 'string'
            ? content
            : Array.isArray(content)
              ? content
                  .map((part: { type?: string; text?: string }) =>
                    part?.type === 'text' ? (part.text ?? '') : '',
                  )
                  .join('')
              : ''
        if (said.trim()) out.push(said.trim())
      } catch {
        // A line pi is still writing, or not ours to read.
      }
    }
  }
  return out.slice(-most)
}

/** A row the box's editor drew, without the caret it draws whether or not it has the keys. */
function withoutCaret(line: string): string {
  const [start = '', end = ''] = renderFakeCursor('\0').split('\0')
  return line.replaceAll(CURSOR_MARKER, '').replaceAll(start, '').replaceAll(end, '')
}

/** Whether enter opens a terminal to the agent on another machine in front, rather than sending the line. */
function opensRemote(state: AppState): boolean {
  return state.focused === null && state.elsewhere?.agent !== undefined && !somethingTyped(state)
}
