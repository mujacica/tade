import { getKeybindings, TUI_KEYBINDINGS } from '@earendil-works/pi-tui/dist/keybindings.js'
import { isKeyRelease, type KeyId, matchesKey, parseKey } from '@earendil-works/pi-tui/dist/keys.js'

// Which keystrokes the shell claims, and what it calls them.
//
// Everything the shell does not claim is typed into the focused agent, so the
// set is deliberately small: an agent's own keybindings have to keep working.

export interface KeyContext {
  /** The window's keys, by what they do: `surfaces.window.keys`. */
  bindings?: Readonly<Record<string, string>>
}

/** What each binding is called once pressed, for the model to give meaning to. */
const PRESSED: Record<string, string> = {
  search: 'search',
  next_agent: 'tab',
  previous_agent: 'shift+tab',
  orchestrator: 'orchestrator',
  next_waiting: 'next-waiting',
  new_agent: 'new-agent',
  new_terminal: 'new-terminal',
  new_thread: 'new-thread',
  threads_tab: 'threads-tab',
  previous_unread_thread: 'previous-unread',
  next_unread_thread: 'next-unread',
  open_project: 'open-project',
  extensions: 'extensions',
  settings: 'settings',
  fill_bottom: 'bottom-max',
  keys_sheet: 'keys',
  plans: 'plans',
  reload: 'reload',
  approve: 'a',
  deny: 'd',
  leader: 'leader',
}

/** The defaults, for a caller that has no config: what `surfaces.window.keys` starts as. */
export const DEFAULT_BINDINGS: Readonly<Record<string, string>> = {
  search: 'ctrl+k',
  next_agent: 'tab',
  previous_agent: 'shift+tab',
  orchestrator: 'ctrl+/',
  next_waiting: 'ctrl+q',
  new_agent: 'ctrl+n',
  new_terminal: 'ctrl+t',
  new_thread: 'ctrl+shift+t',
  threads_tab: 'ctrl+j',
  previous_unread_thread: 'alt+up',
  next_unread_thread: 'alt+down',
  open_project: 'ctrl+o',
  extensions: 'ctrl+shift+e',
  settings: 'ctrl+,',
  fill_bottom: 'ctrl+shift+f',
  keys_sheet: 'f1',
  plans: 'ctrl+shift+p',
  reload: 'ctrl+shift+r',
  approve: 'a',
  deny: 'd',
  leader: 'ctrl+]',
  agent_by_number: 'ctrl',
  project_by_number: 'ctrl+shift',
}

const MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'super']

/**
 * A key name with its modifiers in one order, so `ctrl+shift+1`, as you would
 * write it, and `shift+ctrl+1`, as the terminal reports it, are the same key.
 */
export function normalKey(name: string): string {
  const parts = name.trim().toLowerCase().split('+')
  // A key that is itself a plus: `ctrl++`.
  const key = name.endsWith('++') ? '+' : (parts.pop() ?? '')
  const mods = parts
    .filter((part) => part !== '')
    .sort((a, b) => MODIFIER_ORDER.indexOf(a) - MODIFIER_ORDER.indexOf(b))
  return [...new Set(mods), key].join('+')
}

/** After the leader: a time on every line of the conversation, or only each stretch's. */
export const LEADER_TIMES = 't'
/** After the leader: every to-do on this machine. */
export const LEADER_TODOS = 'o'

/**
 * What a keystroke is called when it comes after the leader, where it means
 * nothing on its own: `0` is the machine rail's (`rail`), `t` every line's
 * time in the conversation (`times`), `o` every to-do (`every-todo`), and a digit the machine in that place
 * down it (`machine-2`). Null for anything else.
 */
export function afterLeader(data: string): string | null {
  const key = parseKey(data)
  if (key === '0') return 'rail'
  if (key === LEADER_TIMES) return 'times'
  if (key === LEADER_TODOS) return 'every-todo'
  return key !== undefined && /^[1-9]$/.test(key) ? `machine-${key}` : null
}

/**
 * Name a keystroke the way the model does, or null to let the focused agent
 * have it.
 */
export function appKey(data: string, ctx: KeyContext): string | null {
  const key = parseKey(data)
  if (!key) return null
  // Releases are protocol noise: the shell acts on presses.
  if (isKeyRelease(data)) return null

  if (key === 'ctrl+c') return key
  // Escape is named, never claimed here: what it means depends on where you
  // are (`escapeMeans`), and everywhere but Tade's own line it is handed
  // straight on — pi interrupts its agent with it, and a shell's editor wants
  // it too.
  if (key === 'escape') return key
  // Search. Cmd+K arrives as super+k only where the terminal reports the Cmd
  // key at all; Terminal.app and most others keep Cmd for themselves.
  if (key === 'super+k') return 'search'
  // Cmd and a digit: the machine in that place down the rail, this one first —
  // as Slack goes between workspaces. The same as the leader then the digit
  // (`afterLeader`), without the leader, and only where Cmd reaches us at all.
  const machine = /^super\+([1-9])$/.exec(key)
  if (machine) return `stand-${machine[1]}`
  // A terminal without the kitty protocol sends ctrl+/ and ctrl+- as the same byte, 0x1f, which
  // pi-tui names `ctrl+-`: read as the slash, or the line's own key (`ctrl+/`) never opens it there.
  const pressed = data === '\x1f' ? 'ctrl+/' : normalKey(key)
  const bound = boundBy(ctx.bindings)
  // A number held with its modifiers: that agent, or that project.
  const number = /^(.*)\+([1-9])$/.exec(pressed)
  if (number) {
    if (number[1] === bound.agent) return `agent-${number[2]}`
    if (number[1] === bound.project) return `project-${number[2]}`
  } else if (pressed.includes('+')) {
    const agent = shiftedNumber(data, bound.agent)
    if (agent) return `agent-${agent}`
    const project = shiftedNumber(data, bound.project)
    if (project) return `project-${project}`
  }
  // Letters are only ever claimed while they mean something, which the model knows.
  return bound.pressed.get(pressed) ?? null
}

/**
 * The number a keystroke held with shift was, where `parseKey` named the symbol
 * it makes instead: a terminal that reports the shifted key too (Kitty, and
 * pi-tui asks every one that speaks it) sends ctrl+shift+2 as `ctrl+@`.
 * `matchesKey` still knows the key underneath, so the number is asked for by
 * name — only for a shifted keystroke `parseKey` gave no number for.
 */
function shiftedNumber(data: string, held: string | null): string | null {
  if (!held?.includes('shift')) return null
  for (let n = 1; n <= 9; n++) if (matchesKey(data, `${held}+${n}` as KeyId)) return String(n)
  return null
}

/**
 * The key that sends an answer box's words to read now, as it does in a durable agent's lane
 * (`sendsNow` in `harnesses/durable/src/terminal.ts`): ctrl+enter where the terminal tells it
 * from Enter, and ctrl+s in every terminal.
 */
export function sendsNow(data: string): boolean {
  return matchesKey(data, 'ctrl+enter') || matchesKey(data, 'ctrl+s')
}

/** The window's keys as `appKey` looks a keystroke up in them. */
interface Bound {
  /** What each binding means, by the key it is pressed with: the first binding a key has wins. */
  pressed: ReadonlyMap<string, string>
  /** The modifiers a number is held with to mean an agent, or a project; null where that is off. */
  agent: string | null
  project: string | null
}

/** Worked out once per set of bindings, which is once per config (`boundBy`). */
const BOUND = new WeakMap<object, Bound>()

/**
 * The bindings, laid out for looking a key up in — once per set of them
 * rather than once per keystroke.
 *
 * Asked every key, it was a copy of every binding and a `normalKey` of each,
 * about twenty splits, sorts and joins to decide that `x` is not one of the
 * window's keys — 4.4µs a keystroke, which is two thirds of what a 2 KB paste
 * cost the window to hand to a lane. Keyed by the bindings object itself, so a
 * config read again is laid out again and nothing is kept past it.
 */
function boundBy(bindings: Readonly<Record<string, string>> | undefined): Bound {
  const owner = bindings ?? DEFAULT_BINDINGS
  const kept = BOUND.get(owner)
  if (kept) return kept
  const all = { ...DEFAULT_BINDINGS, ...bindings }
  const pressed = new Map<string, string>()
  for (const [what, key] of Object.entries(all)) {
    const meaning = PRESSED[what]
    if (!meaning) continue
    const name = normalKey(key)
    if (!pressed.has(name)) pressed.set(name, meaning)
  }
  const held = (to: string | undefined) => (to === 'off' ? null : normalKey(`${to}+x`).slice(0, -2))
  const made = { pressed, agent: held(all.agent_by_number), project: held(all.project_by_number) }
  BOUND.set(owner, made)
  return made
}

/**
 * The Inbox card's keys, while it is in key mode (`inboxKeysIn`): one letter
 * each, by what it does. Named here beside the window's other keys, and drawn
 * on the card's foot from this one table, so the foot and the keys agree.
 * `1`–`9` pick the answer of that number, and any other letter starts an
 * answer in your own words (box mode); escape takes the keyboard back out.
 */
export const INBOX_KEYS = {
  /** Take Tade's recommendation (★). Never enter: a decision is never the key pressed without thinking. */
  recommended: 'y',
  /** The next item, and the one before. */
  next: 'j',
  previous: 'k',
  /** Leave it for later: the choices come up, picked by their number. */
  later: 'l',
  /** Hand it to Tade: the line to the orchestrator, with it attached. */
  hand: 't',
  /** Open the document it is about, else its agent. */
  open: 'o',
  /** What was written with it, unfolded or folded again. */
  more: 'm',
  /** Tick it, to answer or hand several together. */
  tick: 'x',
  /** Answer in your own words: the box takes the keyboard. */
  words: 'a',
  /**
   * Take every recommendation the card's thread lists — this item's and its
   * agent's other questions' — never an approval, which has none.
   */
  thread: 'Y',
  /** Take back the answer still being sent; once it has gone, hand it to Tade to undo. */
  undo: 'u',
  /** Copy its link: its address, at the linked Server's where there is one. */
  link: 'c',
} as const
export type InboxKey = keyof typeof INBOX_KEYS

/**
 * The Threads place's keys (THREADS.md §8 row 1.5), while it is in front and
 * the window has the keyboard: one key each, by what it does. Any other letter
 * is typed in the box in front: the open thread's, or the channel's.
 */
export const THREADS_KEYS = {
  /**
   * The next thread down the side, and the one before, across the channel
   * groups in the order each is sorted: opened in the pane.
   */
  next: 'j',
  previous: 'k',
  /** The next and the one before with something unread (design §10). */
  nextUnread: 'J',
  previousUnread: 'K',
  /** The open thread's own box; the first thread, where none is open. */
  open: 'enter',
  /** The channel before and after the open one down the side, as Slack's alt+up and down. */
  previousChannel: '[',
  nextChannel: ']',
  /** Close the open thread, back to its channel. */
  back: 'b',
  /** The open channel's own box, whose every message begins a thread; or that of one you name. */
  new: 'n',
  newIn: 'N',
  /** Talk about this: the line to Tade, opened. */
  talk: 'T',
  /** Pin or unpin, mute or unmute, follow or not, rename, archive or restore what is open. */
  pin: 'p',
  mute: 'm',
  follow: 'f',
  rename: 'r',
  archive: 'backspace',
  /** What the open thread's agent runs on: the model chip's menu. */
  model: 'M',
  /** The open channel's order: recent, unread first, newest begun, by name. */
  sort: 's',
  /** Search the threads, titles and words, archived ones too: Find, narrowed to threads. */
  search: '/',
  /** The open place's or thread's Automations (row 2.1), and back to its threads. */
  automations: 'a',
  /** Who is in the open thread: whose it is, and the agents called from it with how each stands. */
  info: 'i',
  /** The open thread across the whole pane, and back beside its channel. */
  wide: 'w',
  /** The agent of the work started in the open thread, as pressing its live message opens it. */
  agents: 'o',
  /** The newest message of the open thread, else of the channel, once scrolled off it. */
  newest: 'G',
  /** Every channel's threads as one list, what is new first; and catching up on them one by one. */
  all: 'U',
  catchUp: 'C',
  /** There: everything marked as read, and the last answer, or that, taken back. */
  readAll: 'R',
  undo: 'u',
} as const
export type ThreadsKey = keyof typeof THREADS_KEYS

/**
 * What of the place's keys is for an open channel or thread, so does nothing over the list of every
 * channel's threads or a card: the channel behind them is not in front, and must not be archived.
 */
export const NOT_OVER_THE_LIST: ReadonlySet<ThreadsKey> = new Set([
  'archive',
  'rename',
  'model',
  'sort',
  'automations',
  'info',
  'wide',
  'agents',
  'newest',
])

/** What a key pressed in the Threads place does, or null where it is not one of its keys. */
export function threadsKeyOf(key: string): ThreadsKey | null {
  // Not the arrows: with nothing on the line, up is what you said before.
  // `T` arrives as `shift+t` from a terminal speaking the kitty protocol, and so does every capital.
  const shifted = /^shift\+([a-z])$/.exec(key)
  const said = shifted ? (shifted[1] as string).toUpperCase() : key
  for (const [what, pressed] of Object.entries(THREADS_KEYS))
    if (pressed === said) return what as ThreadsKey
  return null
}

/** What a key pressed at the card in key mode does, or null where it is not one of the card's. */
export function inboxKeyOf(key: string): InboxKey | 'pick' | null {
  if (/^[1-9]$/.test(key)) return 'pick'
  if (key === 'down') return 'next'
  if (key === 'up') return 'previous'
  for (const [what, letter] of Object.entries(INBOX_KEYS))
    if (letter === key) return what as InboxKey
  return null
}

/** Keys that belong to something you would lose by giving them to Tade. */
const TAKEN: Record<string, string> = {
  'ctrl+c': 'ctrl+c discards what you typed, then closes Tade',
  'ctrl+d': 'pi and shells exit on ctrl+d',
  'ctrl+o': 'pi shows more with ctrl+o',
  escape: 'escape stops what is thinking: Tade’s orchestrator, or the agent you are at',
  enter: 'enter sends what you typed',
  tab: 'Tade moves between agents with tab',
  'shift+tab': 'Tade moves between agents with shift+tab',
  'ctrl+r': 'pi and most shells search history with ctrl+r',
  'ctrl+a': 'shells jump to the start of the line with ctrl+a',
  'ctrl+e': 'shells jump to the end of the line with ctrl+e',
  'ctrl+k': 'Tade opens Search with ctrl+k',
  'ctrl+u': 'shells delete to the start of the line with ctrl+u',
  'ctrl+w': 'shells delete the word before the cursor with ctrl+w',
  'ctrl+l': 'shells clear the screen with ctrl+l',
  'ctrl+z': 'shells suspend what is running with ctrl+z',
}

/** Keys worth suggesting: nothing an agent or a shell already wants. */
export const KEY_SUGGESTIONS = ['ctrl+space', 'f5', 'ctrl+t'] as const

export type KeyCheck =
  { ok: true; warning: null } | { ok: true; warning: string } | { ok: false; reason: string }

/**
 * Whether a key can be one of the window's. A key that types a character is
 * refused outright — you would never type it into your agent again — unless it
 * is claimed only while it means something (`printable`). A key something else
 * uses is allowed with a warning that names what you would lose.
 */
export function checkKey(name: string, printable = false): KeyCheck {
  const key = name.trim().toLowerCase()
  if (key === '') return { ok: false, reason: 'Press a key.' }
  if (!printable && (key === 'space' || [...key].length === 1 || /^shift\+.$/.test(key))) {
    return {
      ok: false,
      reason: 'That types a character, and you have to be able to type it into your agent.',
    }
  }
  const taken = TAKEN[key]
  if (taken) {
    if (key === 'ctrl+c' || key === 'enter') return { ok: false, reason: `${capital(taken)}.` }
    return {
      ok: true,
      warning: `${capital(taken)}. While Tade holds it, your agents never see it.`,
    }
  }
  return { ok: true, warning: null }
}

/** `ctrl+space` as the key caps it is drawn with. */
export function keyCaps(name: string): string[] {
  // Function keys are written as they are printed on the key: F5, not f5.
  return name.split('+').map((part) => (/^f\d{1,2}$/.test(part) ? part.toUpperCase() : part))
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * The alternate screen claims page up and down, home and end, ctrl+up and
 * down and ctrl+shift+f to scroll and search a viewport of its own — before any
 * listener sees them. Tade draws exactly one screen and never scrolls one, so
 * those keys belong to the panel that is open or the agent you are typing at.
 */
export function freeViewportKeys(): void {
  const bindings = getKeybindings()
  const freed: Record<string, never[]> = {}
  for (const id of Object.keys(TUI_KEYBINDINGS)) {
    if (id.startsWith('tui.altScreen.')) freed[id] = []
  }
  bindings.setUserBindings({ ...bindings.getUserBindings(), ...freed })
}

/** Kitty's modifier bits, once its one is taken off. */
const SHIFT = 1
const ALT = 2
const CTRL = 4
/** Super, hyper and meta: nothing a legacy terminal has a byte for. */
const BEYOND = 8 | 16 | 32
/** Caps lock and num lock, which say how a key was pressed and change no byte of it. */
const LOCKS = 64 | 128

/** What follows `ESC [` in a key kitty sends as `CSI u`: the key, its alternates, the modifiers and event, the text. */
const CSI_U = /^(\d+)(?::(\d*))?(?::\d+)?(?:;(\d*)(?::([123]))?)?(?:;[\d:]*)?u$/
/** What follows `ESC [` in a key kitty sends in its legacy form with an event on it: `1;1:3A`, `3;5:2~`. */
const LEGACY_EVENT = /^(\d+);(\d+):([123])([~A-DHFPQS])$/
/**
 * What follows `ESC [` under xterm's modifyOtherKeys, which pi-tui asks for
 * where a terminal speaks no kitty: `27 ; modifiers ; key ~`, so ctrl+v is
 * `27;5;118~`. The same key kitty would spell `118;5u`, with the two swapped.
 */
const OTHER_KEYS = /^27;(\d+);(\d+)~$/
/** What follows `ESC [` in a key as `CSI u` or modifyOtherKeys spells one, which is all `pasteKey` need read. */
const SPELT = /^[\d;:]+[u~]$/

/**
 * Whether a key asks for the clipboard, captured from Ghostty 1.3.1 and
 * Terminal 2.15 on 2026-10-16 (`test/keys.test.ts` holds the bytes):
 * ctrl+v however it is spelt — `0x16` from Terminal, `ESC [ 118 ; 5 u` from
 * Ghostty under kitty — and Cmd+V reaching the window as a key, which is what
 * Ghostty sends (`ESC [ 118 ; 9 u`) when the clipboard holds no text, where
 * Terminal sends nothing at all. A release asks for nothing.
 */
export function pasteKey(data: string): 'ctrl+v' | 'cmd+v' | null {
  if (data === '\x16') return 'ctrl+v'
  if (!data.startsWith('\x1b[') || !SPELT.test(data.slice(2)) || isKeyRelease(data)) return null
  const key = parseKey(data)
  const named = key === undefined ? null : normalKey(key)
  return named === 'ctrl+v' ? 'ctrl+v' : named === 'super+v' ? 'cmd+v' : null
}

/**
 * The keys xterm sends a control byte for with ctrl held, past the letters:
 * `ctrl+@` and `ctrl+space` are NUL, `ctrl+[` is escape, and so on, and the
 * digits two to eight stand in for the punctuation above them.
 */
const CONTROLS: Readonly<Record<string, number>> = {
  ' ': 0,
  '@': 0,
  '2': 0,
  '[': 27,
  '3': 27,
  '\\': 28,
  '4': 28,
  ']': 29,
  '5': 29,
  '^': 30,
  '6': 30,
  _: 31,
  '7': 31,
  '/': 31,
  '?': 127,
  '8': 127,
}

/**
 * A key as the window read it, in the bytes a program in a lane reads it as:
 * what a terminal that has never heard of the kitty keyboard protocol sends,
 * or nothing for what such a terminal never sends at all.
 *
 * The window asks its own terminal for the protocol, so a held key can be let
 * go of (`kitty`, above), and Ghostty does what it is asked: every key comes
 * with a release (`ESC [ 103 ; 1 : 3 u` after a `g`), and ctrl, alt and escape
 * come as `ESC [ … u` too (`ctrl+c` is `ESC [ 99 ; 5 u`). A lane's emulator
 * never offers that protocol to the program in it, so a shell there printed
 * every release as text after every letter and took ctrl+c for more of it —
 * where Terminal, which offers none, sent `g` and `\x03`. So a release is
 * dropped, a repeat is a press, and a press goes back to its legacy bytes.
 *
 * A key legacy has no bytes for — shift+enter, ctrl+enter, anything with super
 * — goes on as kitty spelt it: there is nothing truer to send, and it is the
 * one way an agent in the lane can still tell shift+enter from enter.
 */
export function forLane(data: string): string {
  if (!data.startsWith('\x1b[')) return data
  const rest = data.slice(2)
  const other = OTHER_KEYS.exec(rest)
  if (other) return forLane(`\x1b[${other[2]};${other[1]}u`)
  const legacy = LEGACY_EVENT.exec(rest)
  if (legacy) {
    const [, number, mods, event, final] = legacy
    if (event === '3') return ''
    if (mods !== '1') return `\x1b[${number};${mods}${final}`
    if (final === '~') return `\x1b[${number}~`
    // F1 to F4 unmodified are `ESC O P` and its neighbours; the rest `ESC [ A`.
    return 'PQS'.includes(final ?? '') ? `\x1bO${final}` : `\x1b[${final}`
  }
  const key = CSI_U.exec(rest)
  if (!key) return data
  const [, code, shifted, mods, event] = key
  if (event === '3') return ''
  const asPressed = `\x1b[${code}${mods && mods !== '1' ? `;${mods}` : ''}u`
  const held = (Number(mods || '1') - 1) & ~LOCKS
  if (held & BEYOND) return asPressed
  const point = Number(code)
  const alt = held & ALT ? '\x1b' : ''
  const ctrl = (held & CTRL) !== 0
  const shift = (held & SHIFT) !== 0
  switch (point) {
    case 13:
      return held === 0 ? '\r' : held === ALT ? '\x1b\r' : asPressed
    case 9:
      return held === 0 ? '\t' : held === SHIFT ? '\x1b[Z' : held === ALT ? '\x1b\t' : asPressed
    case 127:
      return ctrl ? (held === CTRL ? '\b' : asPressed) : `${alt}\x7f`
    case 27:
      return held === 0 ? '\x1b' : held === ALT ? '\x1b\x1b' : asPressed
  }
  // Kitty's own codes for keys Unicode has no character for — the keypad,
  // media keys — and anything not a character at all: as kitty spelt them.
  if (point < 32 || point >= 0xe000) return asPressed
  const typed = shift && shifted ? Number(shifted) : point
  let char = String.fromCodePoint(typed)
  if (shift && !shifted) char = char.toUpperCase()
  if (!ctrl) return `${alt}${char}`
  const lower = char.toLowerCase()
  if (lower >= 'a' && lower <= 'z')
    return `${alt}${String.fromCharCode(lower.charCodeAt(0) & 0x1f)}`
  const control = CONTROLS[char] ?? CONTROLS[String.fromCodePoint(point)]
  return control === undefined ? asPressed : `${alt}${String.fromCharCode(control)}`
}
