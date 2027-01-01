// How the window is coloured, and what its controls look like.
//
// The window draws with xterm's 256 colours rather than true colour, because
// Terminal.app shows those and not the other: the values here are the ones the
// design was drawn in, on a near-black ground. Where the terminal says what its
// own ground and text are and that it takes true colour, the greys are sent as
// steps from that ground instead (`skinFor`), so what you get is what was
// designed, relative to your ground — light ones included.
//
// Every control has a fixed width that does not depend on colour. A button is
// `  label  ` on its own ground painted and `[ label ]` plain, both label + 4
// columns, so the layout and the map of what is clickable are identical with or
// without it — the plain skin is not a degraded layout, only an unpainted one.
// A chip is the same block with a column of ground instead of two, `[label]`
// plain: label + 2 either way, so a row of small controls beside a button reads
// as the same set without taking a button's width.
//
// A control is a plain block: no half-block end caps. They were decoration, and
// decoration on every button in the window reads as noise rather than as shape.
// The columns they took are kept and filled with the control's own ground, so
// removing them squared the ends off without moving anything.
//
// Separate from the setup screen's palette on purpose: that one names the roles
// a form has, this one the roles a window has.

import { fading, flattened } from './fade.ts'

/** How a list item is lit: the one you are on, or the one under the pointer. */
export type Band = 'selected' | 'hovered'

/**
 * A small glyph button's state: at rest, at rest and worth acting on, under
 * the pointer, under it and destructive, held down.
 */
export type IconState = 'rest' | 'signal' | 'hover' | 'danger' | 'pressed'

/** A switch's state under the pointer: the same three every block control has. */
export type SwitchState = 'rest' | 'hover' | 'pressed'

/** A button's look. Hover and pressed are the pointer's; the rest are meaning. */
export type Look =
  | 'rest'
  | 'hover'
  | 'pressed'
  | 'primary'
  | 'attention'
  | 'danger'
  /**
   * The other half of `danger`: the press that turns back on what a red one
   * turns off. The two are a pair and are drawn as one — the same weight, the
   * same dark letters, a stop and a go — so a control that is one of them in
   * one state and the other in the next says which by its colour alone.
   */
  | 'go'
  | 'off'
  /** Makes another of something: a `+` that has to be found at a glance. */
  | 'add'
  /**
   * Destructive, and not what the surface is for: as quiet as `rest` until
   * the pointer is on it, then the red of `danger`. A sign-out on every row
   * of a list drawn red would be the loudest thing on it.
   */
  | 'harm'

export interface Skin {
  readonly colour: boolean
  /** Rules and borders the window is built from. */
  chrome(text: string): string
  /** A panel's own border, a step brighter than the chrome it floats over. */
  edge(text: string): string
  /** The Tade mark. */
  brand(text: string): string
  /**
   * The wordmark as a block, for the corner it lives in: the project tab you
   * are on, spelt out. Exactly label + 4 columns, painted or not, so nothing
   * shifts when colour goes away.
   */
  mark(label: string): string
  /** Something you can act on that is not a button: `+`, a link. */
  signal(text: string): string
  /** A tab or row you are not on. */
  tab(text: string): string
  /** A section heading: AGENTS, CHANGES. */
  label(text: string): string
  waiting(text: string): string
  busy(text: string): string
  bad(text: string): string
  done(text: string): string
  /** What you are typing right now, and the names that matter. */
  you(text: string): string
  /** Where something is: a project's name beside what came from it. The cyan, the one complement. */
  where(text: string): string
  /** Anything said quietly: hints, paths, prices. */
  hint(text: string): string
  /** The window behind a panel: there, but not asking for attention. */
  faded(text: string): string
  /**
   * A whole row of the window behind a modal panel, as it was drawn: every
   * colour in it kept and taken most of the way to the terminal's ground where
   * the skin knows that ground and the terminal takes 24-bit colour (`fading`);
   * stripped and painted `faded` where it does not, which is the 256 and the
   * pictures. Plain, the row's words. The row's columns either way, and nothing
   * left in it that could be pressed.
   */
  fade(row: string): string
  /** A link under the pointer. */
  link(text: string): string
  /**
   * Text that is a link to `url` in the terminal's own sense too (OSC 8), so a
   * terminal that knows them offers its own open and copy on it; the text and
   * nothing else where there is no colour. No columns either way.
   */
  hyperlink(url: string, text: string): string
  /**
   * The block where what you type lands: one cell, the character under it kept
   * so the cursor never hides what it sits on. Exactly one cell wide either
   * way — a cursor that changes a row's width tears the screen it is on.
   */
  cursor(text: string): string
  /**
   * A lane's own cursor, drawn as its program asked: a block laid under the
   * cell, or the cell underlined, or — a bar, which no cell can draw at its
   * left edge — the cell's letter in the cursor's colour with a thin line
   * under it. Blinking is the terminal's own (SGR 5), so it costs no frames.
   * Where the window does not have the keys, a hollow cursor: the letter kept
   * and only an outline's worth of colour, steady. One cell either way.
   */
  laneCursor(
    text: string,
    shape: 'block' | 'underline' | 'bar',
    blinks: boolean,
    focused: boolean,
  ): string
  /**
   * A span of text a find turned up: the one you are on, and the rest. Exactly
   * the columns it was given either way — a match is laid over the line it is
   * in, and a line that changes width tears the file it is in.
   */
  found(text: string, on: boolean): string

  /**
   * A block with the label centred: `  label  `, exactly label + 4 columns.
   *
   * `lit` is the pointer on it. A look that carries meaning keeps its colour
   * and takes a lighter shade of it, because a button that says what it does
   * must not stop saying it to say it is being pointed at.
   */
  button(label: string, look: Look, lit?: boolean): string
  /**
   * The same block a column narrower each side: ` label `, exactly label + 2.
   * For the small controls that sit beside a button without being one its size.
   */
  chip(label: string, look: Look, lit?: boolean): string
  /** A tab: filled when on, `  label  ` when not. Label + 4 either way. */
  tabbed(label: string, on: boolean, hover: boolean): string
  /** One key as a key cap: a block, label + 2. Pass the spaces you want inside. */
  keycap(label: string, hover?: boolean): string
  /**
   * The mark under a message of a thread (`REACTION_WORDS`): a small quiet block, its glyph and
   * word in the tone of what they say. Exactly text + 2 columns; a bracket each side, plain.
   */
  reaction(text: string, tone: 'busy' | 'hint' | 'waiting' | 'bad' | 'done'): string
  /** A count: ` 3 `. */
  badge(text: string): string
  /**
   * A machine's box down the rail: its letter, a column of ground either side,
   * on the machine's own tone (`MACHINE_TONES`) — or on a grey, its letter
   * quiet, where its link is not up (`tone` null). Plain, `[M]`: the letter is
   * what tells machines apart, and the colour only ever helps.
   */
  machine(letter: string, tone: number | null): string
  /**
   * The name row of a tile down the rail (`view/rail.ts`): `text`, exactly its
   * own columns, on the tile's tone — the machine's, or the Inbox's violet — or
   * on a grey with the text quiet where it is down (`tone` null). Plain, the
   * text as it is: the rail brackets the letter itself.
   */
  tile(text: string, tone: number | null): string
  /**
   * The top and bottom caps of that box, drawn with half blocks in the tile's
   * tone so the box extends equally above and below the letter. Plain, blank
   * columns: the brackets already say which machine it is.
   */
  tileHalf(text: string, tone: number | null): string
  /**
   * The edge down a tile's left: one cell, a bar in the mark's own tone — the
   * most severe of what is on that machine (`MARK_TONES`) — and `dim` the same
   * hue a step down, which is how working breathes. `glyph` is `▌` on a whole
   * row, `▖` on the top cap and `▘` on the bottom cap.
   */
  railEdge(tone: 'waiting' | 'bad' | 'busy' | 'done', dim?: boolean, glyph?: string): string
  /** A field's body, already padded to its width by the caller. */
  field(text: string, hint: boolean, hover?: boolean): string
  /**
   * A switch: a knob in an eight-cell track, at the end it is thrown to, then
   * the word for it. Exactly 12 columns, painted or not, so a column of them
   * lines up whatever the skin — and the word is there because a colour is
   * not an answer to "is this on?".
   *
   * It was eight columns, which is four cells of track and a four-cell knob at
   * one end of it: a target the width of a word, on one row, that people said
   * three reworks running was hard to hit. Twelve is a target you can throw
   * with the side of a thumb, and the knob keeps the same share of the track
   * so what it draws is the same picture, bigger.
   */
  toggle(on: boolean, state: SwitchState): string
  /** The microphone is open. */
  transmit(text: string): string
  /** An acknowledgement, for a moment (`flash.ts`): ink only, never a ground. */
  flash(text: string): string

  /**
   * A list item as a tab: its row on a ground with a blank column either side,
   * when lit, and the same columns blank when not — so nothing moves as it
   * lights. The one you are on is marked down its left. Exactly the row's
   * width + 2.
   */
  item(row: string, band: Band | null): string

  /**
   * The bar that marks the row you are on — a selected item, the focused line
   * of a form, the choice a menu is at. Exactly one column, and the whole of
   * it: the cell is filled edge to edge rather than given a glyph to draw, so
   * a marked row is one clean line down its left and never a stack of little
   * boxes with a hairline between them. The same reasoning as the scrollbar's,
   * and for the same reason — see `scrollThumb`.
   */
  marker(): string

  /** A glyph as a button that takes no room of a block: ` × `, exactly label + 2 columns. */
  icon(label: string, state: IconState): string

  /**
   * One cell of a scrollbar's track, and one of its thumb — `lit` while the
   * thumb is held or pointed at. Exactly one column each.
   *
   * A bar is one object down the side of a pane, so its cells have to tile:
   * a glyph on the window's own ground is at the mercy of the font, and the
   * fonts that draw `█` or `▕` short of the cell leave a hairline between
   * every row — which reads as a stack of little boxes rather than as a
   * thumb. So the cell itself is painted, with the block laid on its own
   * colour: filled where colour exists, still a block where it does not.
   */
  scrollTrack(): string
  scrollThumb(lit: boolean): string

  /**
   * A cell of the same bar that marks a change in the stretch of the file it
   * stands for — new lines, gone lines, or a line changed — on the thumb's
   * ground where the thumb is, so the mark never takes the thumb away. In the
   * tones the file's own marks are drawn in. Exactly one column.
   */
  scrollMark(kind: 'add' | 'remove' | 'change', thumb: boolean, lit: boolean): string

  /**
   * One cell of the same column beside something that scrolls *itself*: the
   * track's own ground, with a dashed rule on it rather than a thumb.
   *
   * A thumb is a claim about where you are, and here there is nobody to ask —
   * so the column says the one thing that is true, which is that this is not
   * a bar the window is driving. Dashed rather than solid, and never lit,
   * because nothing here can be taken hold of. Exactly one column, like the
   * two above it: the gutter is the same gutter whoever is scrolling.
   */
  scrollElsewhere(): string

  /** A whole row laid on the selection colour, resets and all. */
  selected(row: string): string
  /** A whole row under the pointer: a shade lighter than the ground, and less than selected. */
  hovered(row: string): string
  /** A whole row laid on a panel's surface. */
  surface(row: string): string

  /**
   * One of the 256 as a foreground for words on the terminal's ground, as SGR
   * parameters (`38;5;176`, `38;2;…`), for what keeps a palette of its own in
   * the designed numbers — code highlighting. Designed, it is that number; on
   * the terminal's own colours a grey keeps the contrast it had on the designed
   * ground and an accent keeps its hue, darkened where it would not read
   * (`derived`). Plain is nothing.
   */
  tint(tone: number): string
}

const ESC = '\x1b['
const RESET = `${ESC}0m`
/**
 * A colour the window paints with: one of xterm's 256, or red, green and blue
 * where the terminal takes them (`derived`).
 */
type Shade = number | Rgb
const sgr = (shade: Shade) =>
  typeof shade === 'number' ? `5;${shade}` : `2;${shade[0]};${shade[1]};${shade[2]}`
const fg = (shade: Shade) => `${ESC}38;${sgr(shade)}m`
const bg = (shade: Shade) => `${ESC}48;${sgr(shade)}m`
const BOLD = `${ESC}1m`

/**
 * The palette, as xterm-256 numbers.
 *
 * Tade's colour is amber, and what the others keep is its *mood*: full
 * saturation at half lightness — a dark yellow, not a bright one — so every
 * accent is the same colour at another hue and the window reads as one
 * design. The violet that marks something waiting on you is that amber turned
 * round the wheel: xterm 176, `#d787d7`, light enough to read on the window's
 * own ground, which is the only place it is ever used.
 *
 * Every value here is one of the 256, for the reason at the top of this file,
 * so a colour picked anywhere else arrives as the nearest one to it.
 *
 * A tone plays two parts, and which part it plays decides what else has to be
 * true of it.
 *
 * As *text* on the window's near-black ground it has to be light enough to
 * read, so the text tones sit near the amber's own value — in relative
 * luminance, the WCAG one from 0 to 1: amber .52, green .55, cyan .56, the
 * violet that marks something waiting on you (176) .41 — none of them under
 * 7:1 against the window's ground or 4:1 against the row you are on. A ground
 * shade would be a smudge there, which is why the two tones that are also
 * grounds are written down separately.
 *
 * As the *ground* of a button it is the colour itself, and the ink is
 * whatever can be read on it: dark ink on the amber, on the red and on the
 * green, light ink on the greys. A coloured button is a light block with dark
 * letters and a grey one is a dark block with light letters, and which of the
 * two something is says what it is for before any of it is read. Which of the
 * two inks a ground takes is not written down beside each one — it is
 * `inkOn`'s to answer, for the reason written there.
 *
 * The green plays both parts. As *text* it means finished; as the *ground* of
 * the button that turns something back on it is the same 114 (`#87d787`),
 * light enough to read on the window's near-black and bright enough to take
 * the dark ink, which is what lets it stand beside the red at the same weight
 * — a stop and a go are one pair or they are nothing. The muted green (65,
 * `#5f875f`) is a third part again: the ground of the press the window would
 * merely *like* you to make, dark enough to sit quietly beside the amber and
 * the red without competing with them.
 *
 * Red is the one exception, and deliberately: something that has gone wrong is
 * allowed to be darker and louder than the rest, because it is not decoration.
 */
const TONE = {
  /** Tade itself, and anything Tade is doing: the brand, work in progress, links. */
  amber: 214,
  /** The same amber under the pointer: a primary button lit, a switch thrown. */
  amberLight: 222,
  /** The same amber with the light taken out of it: a switch held down. */
  amberDark: 94,
  /** Waiting on you, as text: light enough to be read on the window's ground. */
  violetText: 176,
  /** Done, as text; and the ground of the press that turns something back on. */
  green: 114,
  /** The same green under the pointer: the same hue with the light turned up. */
  greenLit: 157,
  /** The press the window would like next: a muted green, as a ground. */
  greenMuted: 65,
  /** The same under the pointer. */
  greenMutedLight: 71,
  /** Where you are. The one complement in the palette, at the amber's own value. */
  cyan: 80,
  /** Gone wrong, or about to: the exception to the rule above. */
  red: 203,
  /** The same, under the pointer. */
  redLight: 210,
  /** Ink for anything laid on a light ground. */
  ink: 233,
  /** Ink for anything laid on a mid ground. */
  inkLight: 231,
} as const

/** Where something is, as words: the cyan, read through each palette's own ink (`Palette.ink`). */
const CYAN = TONE.cyan

/** Greys, darkest first: the window is built from these and lit by the tones. */
const GREY = {
  /** A panel's own surface. */
  surface: 235,
  /** A ground a step up from the window: a field, a control at rest. */
  raised: 236,
  /** The row you are on. */
  chosen: 237,
  /** A button at rest. */
  control: 238,
  /** Behind a panel: there, but not asking for anything. */
  faded: 239,
  /** Rules and borders. */
  chrome: 240,
  /** A control under the pointer. */
  hovered: 241,
  /** A panel's edge, a step brighter than the chrome it floats over. */
  edge: 245,
  /**
   * Said quietly: hints, paths, prices. The darkest grey still 4.5:1 on the
   * grounds it is drawn on, which are the terminal's: Ghostty's `#282c34`
   * (4.6), Terminal's Basic in the dark, `#1e1e1e` (5.5), and the pictures'
   * `#1c1c1c` (5.6). 244 was 3.5 on Ghostty. The same grey as `tab`, and as
   * the away view's `--quiet`, which chose it for the same reason.
   */
  quiet: 246,
  /** A tab you are not on. */
  tab: 246,
  /** A section heading. */
  heading: 248,
  /** A control held down, and the key caps. */
  pressed: 250,
  /** What you are typing, and the names that matter. */
  bright: 255,
} as const

/** The quiet grey, for the tables that paint in codes: Markdown, the highlighter. */
export const QUIET = GREY.quiet

/**
 * The tones a machine's box is painted in down the rail (`view/rail.ts`):
 * blue, rose, teal, olive, mauve, sky, clay and sage — eight hues no mark
 * uses, since amber, violet, green, red and cyan already mean something.
 * Grounds, never words, so each takes whichever ink reads on it (`inkOn`).
 */
export const MACHINE_TONES: readonly number[] = [68, 168, 73, 143, 139, 110, 173, 108]

/** The two speakers whose mark is not one of those: Tade's own amber, and the person's cyan. */
export const TADE_TONE: number = TONE.amber
export const YOU_TONE: number = TONE.cyan

/**
 * The amber the big wordmark is shaded with, light at the crown: the corner
 * mark and the setup screen's wordmark are the same brand, so they are the
 * same five steps.
 */
export const WORDMARK_SHADES = [223, 221, TONE.amber, 208, 166]

/** The wordmark, in half blocks: curves in five rows rather than a wall of them. */
const WORDMARK_LETTERS: Record<string, string[]> = {
  T: [
    '\u2588'.repeat(8),
    '   \u2588\u2588   ',
    '   \u2588\u2588   ',
    '   \u2588\u2588   ',
    '   \u2588\u2588   ',
  ],
  A: [
    ' \u2584\u2588\u2588\u2588\u2588\u2584 ',
    '\u2588\u2588\u2580  \u2580\u2588\u2588',
    '\u2588'.repeat(8),
    '\u2588\u2588    \u2588\u2588',
    '\u2588\u2588    \u2588\u2588',
  ],
  D: [
    '\u2588\u2588\u2588\u2588\u2588\u2588\u2584 ',
    '\u2588\u2588   \u2580\u2588\u2588',
    '\u2588\u2588    \u2588\u2588',
    '\u2588\u2588   \u2584\u2588\u2588',
    '\u2588\u2588\u2588\u2588\u2588\u2588\u2580 ',
  ],
  E: [
    '\u2588'.repeat(8),
    '\u2588\u2588      ',
    '\u2588\u2588\u2588\u2588\u2588\u2588  ',
    '\u2588\u2588      ',
    '\u2588'.repeat(8),
  ],
}

/**
 * The wordmark drawn large, one string per row.
 *
 * One drawing of it, here beside the shades it is painted in and beside
 * `markLabel`, which is the same four letters spelt out small: a second set of
 * block letters somewhere else is a second brand, and it is the one that
 * stops being changed when this one is. The setup screen draws it, where the
 * name is the point; a pane with nothing in it draws the mark instead
 * (`view/empty.ts`).
 */
export const WORDMARK: readonly string[] = [0, 1, 2, 3, 4].map((i) =>
  [...'TADE'].map((letter) => WORDMARK_LETTERS[letter]?.[i] ?? '').join('  '),
)

/**
 * The six levels of the xterm colour cube, and what a number in it is worth.
 *
 * The window paints in numbers, so nothing here can tell by looking whether a
 * label can be read on the ground under it. The 256 are a fixed table, which
 * is what makes that a question with an answer: 16–231 are a 6×6×6 cube of
 * these levels and 232–255 a grey ramp. The first sixteen are not in it, and
 * are not in the palette either, for the same reason — they are whatever the
 * terminal's theme says they are, so their colour is not ours to compute.
 */
const CUBE = [0, 95, 135, 175, 215, 255]

function rgbOf(tone: number): [number, number, number] {
  if (tone >= 232) {
    const step = 8 + 10 * (tone - 232)
    return [step, step, step]
  }
  const at = tone - 16
  const level = (n: number) => CUBE[n] ?? 0
  return [level(Math.floor(at / 36)), level(Math.floor(at / 6) % 6), level(at % 6)]
}

/** A colour as red, green and blue: a ground the terminal's theme chose. */
export type Rgb = readonly [number, number, number]

/** Relative luminance, the WCAG one: 0 for black, 1 for white. */
function luminance(colour: Shade): number {
  const channel = (value: number) => {
    const part = value / 255
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = typeof colour === 'number' ? rgbOf(colour) : colour
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** How far apart two colours are, as the WCAG ratio: 1 for the same, 21 at most. */
export function contrast(a: Shade, b: Shade): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}

/**
 * The ink a label takes on a ground: whichever of the palette's two inks can
 * be read on it — the dark one on a bright ground, the light one on a dark.
 *
 * It is computed rather than written down beside each control, because a
 * choice made once per button is a choice that gets made wrong. It was: the
 * one green ground in the palette wore the white label at 4.1:1, under the
 * 4.5 that counts as readable, three paragraphs below a comment saying dark
 * ink goes on the green — and nothing anywhere could have noticed, because
 * nothing anywhere was comparing the two. Now the ground decides, and the
 * only way to get it wrong is to say so out loud (`ink` on a `Paint`, which
 * two looks do and both say why).
 */
export function inkOn(ground: Shade): number {
  return contrast(ground, TONE.ink) >= contrast(ground, TONE.inkLight) ? TONE.ink : TONE.inkLight
}

const paint =
  (code: string) =>
  (text: string): string =>
    text === '' ? '' : `${code}${text}${RESET}`

/**
 * Lay a background under a whole row. Every reset inside it would otherwise
 * end the background part-way along, so each one puts it back.
 */
const under =
  (n: Shade) =>
  (row: string): string =>
    `${bg(n)}${row.replaceAll(RESET, `${RESET}${bg(n)}`)}${RESET}`

/**
 * One cell filled: a glyph laid on its own colour, so the cell is that colour
 * edge to edge whatever the font does with the glyph. The glyph still matters
 * — it is what the screen says when the colour is stripped off it, which is
 * how the golden screens read a bar — but nothing of it is seen.
 */
const solid = (tone: Shade, glyph: string) => `${bg(tone)}${fg(tone)}${glyph}${RESET}`

/** The same, said in the signs the file's own lines wear, for a skin with no colour. */
const SIGN_OF = { add: '+', remove: '−', change: '±' } as const

/**
 * How a block is painted: the ground, and whether its label is bold.
 *
 * The ink is not in here unless it has to be, because the ground already
 * answers it — see `inkOn`. A look that names one is a look whose label is
 * not ordinary text on a ground, and says which it is.
 */
interface Paint {
  ground: Shade
  bold?: boolean
  /** Ink the ground does not decide. Only ever for a reason written beside it. */
  ink?: Shade
}

/** A block in the control's own colour, label centred on its ground. */
function block(label: string, paint: Paint, pad = '  '): string {
  const ink = paint.ink ?? inkOn(paint.ground)
  return `${bg(paint.ground)}${fg(ink)}${paint.bold === true ? BOLD : ''}${pad}${label}${pad}${RESET}`
}

const identity = (text: string) => text

/**
 * How the wordmark is spelt: letters apart, so the corner reads as a mark and
 * not as one more tab. Shared, because the layout measures what the skins draw.
 */
export const markLabel = (label: string) => [...label].join(' ')

/**
 * The Tade mark in one row: the away view's favicon and tade-web's, two squares
 * on a diagonal (`▞`), each a half block — a cell is twice as tall as it is
 * wide, so half of one is square. The splash `tade` shows while the window
 * opens and the empty pane are the same drawing larger (`@tade/core/tade-mark`,
 * held to this).
 */
export const MARK = '▄▀'

/**
 * What a painted skin is painted with: every grey, every tone as a ground, and
 * the tones that are also said as words on the terminal's ground, apart —
 * because on a light ground the words have to darken and a button's ground
 * does not (`derived`).
 */
interface Palette {
  readonly grey: { readonly [K in keyof typeof GREY]: Shade }
  readonly tone: { readonly [K in keyof typeof TONE]: Shade }
  /** The accents as words on the terminal's own ground. */
  readonly said: {
    readonly amber: Shade
    readonly violet: Shade
    readonly green: Shade
    readonly red: Shade
  }
  /** `add`'s label: the amber as words on a button at rest. */
  readonly addInk: Shade
  /** Any of the 256 as words on the terminal's ground (`Skin.tint`). */
  readonly ink: (tone: number) => Shade
  /**
   * The ground and text the terminal said it has, where the palette was
   * derived from them: what the window behind a panel fades toward (`fading`).
   * None for the designed palette, which fades by stripping (`Skin.fade`).
   */
  readonly terminal?: { readonly ground: Rgb; readonly text: Rgb }
}

/** The palette as it was designed, on `#1c1c1c`: every value one of the 256. */
const DESIGNED: Palette = {
  grey: GREY,
  tone: TONE,
  said: { amber: TONE.amber, violet: TONE.violetText, green: TONE.green, red: TONE.red },
  addInk: TONE.amber,
  ink: (tone) => tone,
}

/** Every look of a painted skin, out of the palette it is painted with. */
function painted(p: Palette): Skin {
  // Named as the module's own so every look below reads as it did when it
  // painted the designed numbers directly: here they are whichever were given.
  const { grey: GREY, tone: TONE, said } = p

  /**
   * A change marked down a scrollbar, in the tones the rest of the window
   * already says it in: new is `done`'s green, gone is `bad`'s red, both is the
   * violet FILES marks a modified file with (`markTone`).
   */
  const MARK_TONE = { add: said.green, remove: said.red, change: said.violet } as const

  /**
   * The one cell a marked row is marked with: the dark amber, filled edge to
   * edge. Amber because that is Tade's own colour and what the rest of the
   * chrome is lit with, and the dark step of it because a bar beside every
   * selected row is always on screen — the bright one would shout over the row
   * it is pointing at.
   */
  const MARKER = solid(TONE.amberDark, '▌')

  /**
   * The edge down a rail tile, in the tones the marks are said in, each with
   * the step of its own hue that working breathes down to (`railEdge`).
   */
  const EDGE_TONES: Record<'waiting' | 'bad' | 'busy' | 'done', readonly [Shade, Shade]> = {
    waiting: [said.violet, p.ink(133)],
    bad: [said.red, p.ink(167)],
    busy: [said.amber, p.ink(136)],
    done: [said.green, p.ink(71)],
  }

  const LOOKS: Record<Look, Paint> = {
    rest: { ground: GREY.control },
    hover: { ground: GREY.hovered },
    pressed: { ground: GREY.pressed },
    primary: { ground: TONE.amber, bold: true },
    attention: { ground: TONE.greenMuted, bold: true },
    go: { ground: TONE.green, bold: true },
    danger: { ground: TONE.red, bold: true },
    // The one control meant to be hard to read: it cannot be pressed, and a
    // label the ground can carry would say it could.
    off: { ground: GREY.raised, ink: GREY.chrome },
    // The label *is* the signal here, so it is the brand's amber rather than
    // ink at all: a `+` that has to be found at a glance on a grey block.
    add: { ground: GREY.control, ink: p.addInk, bold: true },
    harm: { ground: GREY.control },
  }

  /**
   * The same looks under the pointer, for the ones whose colour is their
   * meaning: a shade lighter, the way every other control lights. A look not in
   * here lights by becoming `hover`, and `off` never lights at all.
   */
  const LIT: Partial<Record<Look, Paint>> = {
    primary: { ground: TONE.amberLight, bold: true },
    attention: { ground: TONE.greenMutedLight, bold: true },
    go: { ground: TONE.greenLit, bold: true },
    danger: { ground: TONE.redLight, bold: true },
    harm: { ground: TONE.redLight, bold: true },
  }

  /**
   * A tab, painted: filled in the brand's amber when it is the one you are on,
   * lit under the pointer, quiet otherwise.
   *
   * Its own function because the corner mark is drawn with it — the mark *is*
   * this block, spelt out — and two hand-styled amber blocks in one row are two
   * things that drift apart the first time the palette moves.
   */
  function tabBlock(label: string, on: boolean, hover: boolean): string {
    // The one you are on lights too, a shade lighter, the way a primary button
    // does: it keeps the colour that says it is the one, and still says it is
    // under the hand. Not lighting it at all left the tab you were about to
    // press as the only control in the window that gave no sign of it.
    if (on) return block(label, { ground: hover ? TONE.amberLight : TONE.amber, bold: true })
    if (hover) return block(label, { ground: GREY.control })
    return paint(fg(GREY.tab))(`  ${label}  `)
  }

  /** The grounds of a lit tab down the side: pointed at, and the one you are on. */
  const TAB_GROUNDS: Record<Band, Shade> = { selected: GREY.control, hovered: GREY.raised }

  const ICONS: Record<IconState, [ground: Shade | null, ink: Shade, bold: boolean]> = {
    // The two with no ground are glyphs on the window's own near-black, so
    // their ink is a text tone; the three with one take what the ground gives.
    rest: [null, GREY.tab, false],
    signal: [null, said.amber, true],
    hover: [GREY.hovered, inkOn(GREY.hovered), false],
    danger: [TONE.red, inkOn(TONE.red), true],
    pressed: [GREY.pressed, inkOn(GREY.pressed), false],
  }

  return {
    colour: true,
    tint: (tone) => `38;${sgr(p.ink(tone))}`,
    chrome: paint(fg(GREY.chrome)),
    edge: paint(fg(GREY.edge)),
    brand: paint(`${fg(said.amber)}${BOLD}`),
    // The tab of the project you are on, spelt out: the same block, the same
    // bright amber, the same ink, the same two columns of ground either side —
    // drawn by the very function the tabs are, so the corner and the project
    // beside it can never come to disagree about what the brand looks like. The
    // spelling is the whole difference, and is what keeps the mark from reading
    // as one more tab you could press.
    mark: (label) => tabBlock(markLabel(label), true, false),
    signal: paint(`${fg(said.amber)}${BOLD}`),
    tab: paint(fg(GREY.tab)),
    label: paint(`${fg(GREY.heading)}${BOLD}`),
    waiting: paint(fg(said.violet)),
    busy: paint(fg(said.amber)),
    bad: paint(fg(said.red)),
    done: paint(fg(said.green)),
    you: paint(`${fg(GREY.bright)}${BOLD}`),
    where: paint(fg(p.ink(CYAN))),
    hint: paint(fg(GREY.quiet)),
    faded: paint(fg(GREY.faded)),
    // Hue kept where the terminal's ground is known; otherwise the one grey,
    // which is all the 256 can say without the window behind becoming a second
    // screen of colour competing with the panel.
    fade: p.terminal
      ? fading(p.terminal.ground, p.terminal.text, rgbOf)
      : flattened(paint(fg(GREY.faded))),
    link: paint(`${fg(said.amber)}${ESC}4m`),
    // Opened and closed on the one row, so nothing after it is part of the link;
    // pi-tui closes one at every line's end as well. A URL with a control
    // character in it would end the sequence early, so it is no link at all.
    hyperlink: (url, text) =>
      [...url].some((ch) => ch < ' ' || ch === '\x7f')
        ? text
        : `\x1b]8;;${url}\x07${text}\x1b]8;;\x07`,
    cursor: paint(`${bg(GREY.bright)}${fg(inkOn(GREY.bright))}`),
    laneCursor: (text, shape, blinks, focused) => {
      // Not where the keys go: the cell on the grey of the rules, steady — the
      // nearest a cell comes to a terminal's hollow box — so it says where
      // typing would land and no more.
      if (!focused) return paint(bg(GREY.chrome))(text)
      const blink = blinks ? `${ESC}5m` : ''
      if (shape === 'block')
        return paint(`${bg(GREY.bright)}${fg(inkOn(GREY.bright))}${blink}`)(text)
      // A bar or an underline on a cell with nothing in it is drawn as one,
      // since there is no letter to keep.
      if (text.trim() === '')
        return paint(`${fg(GREY.bright)}${blink}`)(shape === 'bar' ? '▏' : '▁')
      return paint(`${fg(GREY.bright)}${ESC}4m${blink}`)(text)
    },
    found: (text, on) =>
      paint(
        on
          ? `${bg(TONE.amber)}${fg(inkOn(TONE.amber))}`
          : `${bg(GREY.control)}${fg(inkOn(GREY.control))}`,
      )(text),
    // The track is the ground a step up from the window, quiet enough to sit
    // beside a divider without competing with it; the thumb is the grey the
    // window's rules are drawn in, and while you hold it the grey of anything
    // said out loud — a handle you have taken hold of should say so.
    scrollTrack: () => solid(GREY.raised, '▕'),
    scrollThumb: (lit) => solid(lit ? GREY.quiet : GREY.chrome, '█'),
    // Half the cell in the change's own tone and half the ground it is on: the
    // tones the file's lines and FILES' marks are drawn in, and on the thumb the
    // thumb's own grey, so a change in view still leaves the thumb a thumb.
    scrollMark: (kind, thumb, lit) =>
      `${bg(thumb ? (lit ? GREY.quiet : GREY.chrome) : GREY.raised)}${fg(MARK_TONE[kind])}▐${RESET}`,
    // The track's own ground with a dashed rule over it: the same column,
    // visibly not a handle. The ink is the grey things are said quietly in
    // rather than the thumb's, because a thumb is a filled cell and this is a
    // few strokes of one — at the thumb's tone the dashes all but disappear,
    // and a mark too faint to notice is a bar that looks broken, which is the
    // thing this is here to stop being.
    scrollElsewhere: () => `${bg(GREY.raised)}${fg(GREY.quiet)}┆${RESET}`,
    button: (label, look, lit) =>
      block(label, (lit === true ? LIT[look] : undefined) ?? LOOKS[look]),
    chip: (label, look, lit) =>
      block(label, (lit === true ? LIT[look] : undefined) ?? LOOKS[look], ' '),
    // A machine that is down keeps its letter, said quietly: the grey takes it
    // out of the colours that tell live machines apart, and the ink the ground
    // would choose would say it is as much there as the rest.
    machine: (letter, tone) =>
      tone === null
        ? block(letter, { ground: GREY.control, ink: GREY.quiet }, ' ')
        : block(letter, { ground: tone, bold: true }, ' '),
    tile: (text, tone) =>
      tone === null
        ? block(text, { ground: GREY.control, ink: GREY.quiet }, '')
        : block(text, { ground: tone, bold: true }, ''),
    // No ground under a half block: its foreground is the box, and the other
    // half stays the row's own ground, selected or not.
    tileHalf: (text, tone) => `${fg(tone ?? GREY.control)}${text}${RESET}`,
    // Each tone's bright step, and the one below it that working breathes to:
    // the same hue, so the edge is never read as a second state.
    railEdge: (tone, dim, glyph = '▌') => paint(fg(EDGE_TONES[tone][dim === true ? 1 : 0]))(glyph),
    tabbed: tabBlock,
    keycap: (label, hover) => {
      const ground = hover === true ? GREY.bright : GREY.pressed
      return `${bg(ground)}${fg(inkOn(ground))}${BOLD} ${label} ${RESET}`
    },
    // A count, not a label: it keeps a quiet grey of its own rather than the
    // ink the ground would give it, so a number beside a heading or a button
    // reads as a remark about it and not as a second control.
    badge: paint(`${bg(GREY.control)}${fg(GREY.pressed)}`),
    reaction: (text, tone) => {
      const ink = {
        busy: said.amber,
        hint: GREY.quiet,
        waiting: said.violet,
        bad: said.red,
        done: said.green,
      }
      return paint(`${bg(GREY.raised)}${fg(ink[tone])}`)(` ${text} `)
    },
    field: (text, hint, hover) =>
      paint(
        `${bg(hover === true ? GREY.hovered : GREY.raised)}${fg(hint ? GREY.quiet : GREY.bright)}`,
      )(text),
    // A knob in a track: four cells of solid knob at the end the switch is
    // thrown to, and the four it is not at are the track, with a rule along them.
    //
    // The knob is what says the state, and it says it twice — by which end it is
    // at, and by its colour: Tade's amber for on, the grey of a key cap for off,
    // both of them about five to one against the track, so off is as easy to
    // read as on and the word beside it confirms the control rather than
    // carrying it.
    //
    // The track keeps its own colour whichever way the switch is thrown, which
    // is what makes a column of them scan: the same housing every time, with the
    // knob at one end or the other. Colouring the track instead — which this did
    // — made on a block of amber with a dot in it and off a dark block with a
    // dot in it, two controls of quite different weight and neither of them
    // reading as a switch.
    //
    // The track is one step off the ground of the row you are on, so on that one
    // row the paint alone all but disappears and would leave a knob with no ends
    // to be at. Hence the rule: the track is painted *and* drawn, so where the
    // paint cannot be told from the row under it the line still says how far the
    // switch reaches. Both parts are otherwise cells painted in their own
    // colour, for the reason written beside `solid`.
    //
    // Held down, the knob is drawn mid-track: while you are pressing it, it is
    // on its way from one end to the other.
    toggle: (on, state) => {
      const rest = state === 'rest'
      const track = rest ? GREY.control : GREY.hovered
      const rule = rest ? GREY.quiet : GREY.heading
      const knob = on ? (rest ? TONE.amber : TONE.amberLight) : rest ? GREY.pressed : GREY.bright
      const groove = (cells: number) => `${bg(track)}${fg(rule)}${'─'.repeat(cells)}${RESET}`
      const held = `${bg(knob)}${fg(knob)}████${RESET}`
      const shown =
        state === 'pressed'
          ? `${groove(2)}${held}${groove(2)}`
          : on
            ? `${groove(4)}${held}`
            : `${held}${groove(4)}`
      const word = on
        ? `${fg(GREY.bright)}${BOLD}on ${RESET}`
        : `${fg(rest ? GREY.tab : GREY.bright)}off${RESET}`
      return `${shown} ${word}`
    },
    // The microphone open, said on the red: dark letters, because that is what
    // the red carries. White on it is 3:1 and was the worst-read thing drawn.
    transmit: paint(`${bg(TONE.red)}${fg(inkOn(TONE.red))}${BOLD}`),
    // Done, said in the green `done` is said in, and on no ground: it is drawn in
    // the rule straight over the foot's buttons, and a block there sat on them.
    flash: paint(`${fg(said.green)}${BOLD}`),
    item: (row, band) => {
      if (!band) return ` ${row} `
      const ground = TAB_GROUNDS[band]
      // No end pieces: the ground is what says how far the row reaches, and the
      // columns the half-blocks took are kept and filled with it, so squaring
      // the ends off moved nothing. The one you are on is marked down its left
      // by the same bar every other marked row in the window gets.
      const left = band === 'selected' ? MARKER : solid(ground, ' ')
      return `${left}${under(ground)(row)}${solid(ground, ' ')}`
    },
    marker: () => MARKER,
    icon: (label, state) => {
      const [ground, ink, bold] = ICONS[state]
      return `${ground === null ? '' : bg(ground)}${fg(ink)}${bold ? BOLD : ''} ${label} ${RESET}`
    },
    selected: under(GREY.chosen),
    hovered: under(GREY.raised),
    surface: under(GREY.surface),
  }
}

export const PLAIN: Skin = {
  colour: false,
  chrome: identity,
  edge: identity,
  brand: identity,
  // The same columns the painted mark uses, unpainted: stripped of colour, the
  // two renders are identical, which is what the setup screen's test asserts.
  // Not `[ T A D E ]` the way a tab you are on is written here, because the
  // brackets are this skin's word for something you can press, and the mark
  // is the one thing in the top row that is not.
  mark: (label) => `  ${markLabel(label)}  `,
  signal: identity,
  tab: identity,
  label: identity,
  waiting: identity,
  busy: identity,
  bad: identity,
  done: identity,
  you: identity,
  where: identity,
  hint: identity,
  faded: identity,
  fade: flattened(identity),
  link: identity,
  // A pipe or a log gets the words, never an escape code it would print.
  hyperlink: (_url, text) => text,
  // Without colour nothing can be laid under a letter, so only an empty cell
  // can show the cursor — which is where it is nine times in ten.
  cursor: (text) => (text.trim() === '' ? '█' : text),
  // The same: only an empty cell can show one, in the shape asked for, and a
  // cursor where the keys are not is an outline of one.
  laneCursor: (text, shape, _blinks, focused) =>
    text.trim() !== ''
      ? text
      : !focused
        ? '▯'
        : shape === 'bar'
          ? '▏'
          : shape === 'underline'
            ? '_'
            : '█',
  // A match is left as it was, for the same reason: the bar says how many
  // there are and which one you are on, and the line it is on is marked.
  found: (text) => text,
  // Nothing can be filled without colour, so the bar is the two glyphs that
  // come closest: the thinnest rule there is for the track, the fullest block
  // for the thumb.
  scrollTrack: () => '▕',
  scrollThumb: () => '█',
  // The sign the line itself wears, where there is no colour to say which:
  // `±` for a stretch with both in it. The thumb wins its cells, since what
  // is under it is on screen with its own sign in front of it.
  scrollMark: (kind, thumb) => (thumb ? '█' : SIGN_OF[kind]),
  // The same rule, dashed: what a bar looks like where there is no thumb to
  // draw and never will be.
  scrollElsewhere: () => '┆',
  tint: () => '',
  button: (label) => `[ ${label} ]`,
  // A chip that is on has to say so in its shape here, because the colour that
  // says it elsewhere is gone: `<H>` switched on against `[H]` at rest, the
  // same label + 2 either way. `primary` is the one look whose whole meaning
  // is being on — everything else keeps the square brackets every control has.
  chip: (label, look) => (look === 'primary' ? `<${label}>` : `[${label}]`),
  tabbed: (label, on) => (on ? `[ ${label} ]` : `  ${label}  `),
  keycap: (label) => `[${label}]`,
  badge: (text) => `(${text.trim()})`.padEnd(text.length),
  reaction: (text) => `(${text})`,
  machine: (letter) => `[${letter}]`,
  tile: (text) => text,
  tileHalf: (text) => ' '.repeat(text.length),
  railEdge: (_tone, _dim, glyph = '▌') => glyph,
  field: (text) => text,
  // The same 12 columns and the same shape the painted switch has: a knob in a
  // track, at the right for on and at the left for off, with the word saying
  // which without reading the picture. Six cells inside the brackets against
  // the painted eight, because the brackets are this skin's word for a control
  // and they take the two columns the paint does not need.
  toggle: (on) => (on ? '[   ███] on ' : '[███   ] off'),
  transmit: identity,
  flash: identity,
  // Without colour the one you are on is marked the way focus is marked everywhere else.
  item: (row, band) => (band === 'selected' ? `▌${row} ` : ` ${row} `),
  marker: () => '▌',
  icon: (label) => ` ${label} `,
  selected: identity,
  hovered: identity,
  surface: identity,
}

/** The window as it was designed: the 256 numbers above, exactly. */
export const COLOUR: Skin = painted(DESIGNED)

/** A channel's worth of each of red, green and blue, as a terminal reports them. */
export interface Channels {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** What the terminal said its ground (OSC 11) and its text (OSC 10) are: `wire/colours.ts` asks. */
export interface TerminalColours {
  readonly ground: Channels
  readonly text: Channels
}

/** The ground the palette was designed on: the README's pictures are drawn on it too. */
export const DESIGNED_GROUND: Rgb = [0x1c, 0x1c, 0x1c]

/** WCAG's ratio for ordinary text: what anything said in words has to reach on its ground. */
export const READABLE = 4.5

/** The greys that are words rather than grounds and rules, so they never go under `READABLE`. */
const WORDS: ReadonlySet<keyof typeof GREY> = new Set(['quiet', 'tab', 'heading', 'bright'])

/** How finely a step is looked for: a channel moves at most one in this many of its range. */
const STEPS = 256

const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]

/** `at` of the way from one colour to another, a whole number a channel. */
function mix(from: Rgb, to: Rgb, at: number): Rgb {
  const channel = (i: 0 | 1 | 2) => Math.round(from[i] + (to[i] - from[i]) * at)
  return [channel(0), channel(1), channel(2)]
}

/**
 * The first colour on the way from the ground to the text that stands `ratio`
 * off the ground — and past the text toward white or black, where the text the
 * terminal has is too close to its ground to reach it. Whichever way the ramp
 * runs, dark ground or light, a step is always on the text's side of it.
 */
function stepOff(ground: Rgb, text: Rgb, ratio: number): Rgb {
  const far = luminance(text) >= luminance(ground) ? WHITE : BLACK
  for (let i = 1; i <= 2 * STEPS; i++) {
    const shade = i <= STEPS ? mix(ground, text, i / STEPS) : mix(text, far, i / STEPS - 1)
    if (contrast(shade, ground) >= ratio) return shade
  }
  return far
}

/**
 * An accent as words on a ground: the tone itself where it already reads there,
 * and otherwise the same tone taken toward black or white, whichever is away
 * from the ground, until it does. Mixing with black or white keeps the hue, so
 * the amber is still the amber, darker, on a light theme.
 */
function readable(tone: number, on: Shade): Shade {
  if (contrast(tone, on) >= READABLE) return tone
  const colour = rgbOf(tone)
  const far = luminance(colour) < luminance(on) ? BLACK : WHITE
  for (let i = 1; i <= STEPS; i++) {
    const shade = mix(colour, far, i / STEPS)
    if (contrast(shade, on) >= READABLE) return shade
  }
  return far
}

/**
 * The palette for the terminal's own colours: what was designed, relative to
 * the ground somebody actually has.
 *
 * Every grey keeps the contrast it has against the designed ground, found as a
 * step from the terminal's ground toward its text, so a panel's surface stands
 * as far off a blue-grey or a white ground as it does off near-black, on the
 * right side of it — where the 256 numbers on Ghostty's `#282c34` put the
 * surface *under* the ground and a field at 1.06:1, and on white every grey
 * was a dark slab. The greys that are words never go under `READABLE`.
 *
 * The accents keep their hue. As grounds they are what was designed, because
 * the ink on them is `inkOn`'s and reads either way; as words on the terminal's
 * ground they are darkened (or lightened) only where they would not read, which
 * on a dark ground is nowhere, so there they are the very same 256 numbers.
 */
function derived(colours: TerminalColours): Palette {
  const rgb = ({ r, g, b }: Channels): Rgb => [r, g, b]
  const ground = rgb(colours.ground)
  const text = rgb(colours.text)
  const grey = {} as Record<keyof typeof GREY, Rgb>
  for (const role of Object.keys(GREY) as (keyof typeof GREY)[]) {
    const designed = contrast(GREY[role], DESIGNED_GROUND)
    grey[role] = stepOff(ground, text, WORDS.has(role) ? Math.max(designed, READABLE) : designed)
  }
  return {
    grey,
    tone: TONE,
    said: {
      amber: readable(TONE.amber, ground),
      violet: readable(TONE.violetText, ground),
      green: readable(TONE.green, ground),
      red: readable(TONE.red, ground),
    },
    // On a button at rest rather than on the terminal's ground: the block it
    // is drawn on is a step off the ground, and the `+` has to read on that.
    addInk: readable(TONE.amber, grey.control),
    ink: inksOn(ground, text),
    terminal: { ground, text },
  }
}

/**
 * Any of the 256 as words on a ground, the way the palette's own are: a grey
 * (red, green and blue all one) is the step off the ground that stands as far
 * off it as the designed grey stood off the designed ground, and anything else
 * is that tone, kept where it reads and darkened or lightened in its own hue
 * where it does not (`readable`). Worked out once a tone: a file is coloured
 * token by token.
 */
function inksOn(ground: Rgb, text: Rgb): (tone: number) => Shade {
  const known = new Map<number, Shade>()
  return (tone) => {
    // The first sixteen are the terminal's theme's own, already its to say.
    if (tone < 16) return tone
    let ink = known.get(tone)
    if (ink === undefined) {
      const [r, g, b] = rgbOf(tone)
      ink =
        r === g && g === b
          ? stepOff(ground, text, contrast(tone, DESIGNED_GROUND))
          : readable(tone, ground)
      known.set(tone, ink)
    }
    return ink
  }
}

/** Whether the terminal says it takes 24-bit colour: declared in `COLORTERM`, never guessed. */
function truecolour(env: NodeJS.ProcessEnv): boolean {
  return env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit'
}

/**
 * Colour, where the terminal is one that shows it. `NO_COLOR` is honoured, and
 * a dumb terminal or a pipe gets none: escape codes in a log are worse than
 * plain text.
 *
 * Where the terminal has said its ground and text (`colours`) *and* that it
 * takes 24-bit colour, the greys are steps from its ground (`derived`), sent as
 * red, green and blue. Anything else — no answer yet, no answer ever, or a
 * terminal that shows only the 256, which is Terminal.app — gets the palette
 * as it was designed, exactly.
 */
export function skinFor(
  env: NodeJS.ProcessEnv = process.env,
  tty = true,
  colours: TerminalColours | null = null,
): Skin {
  if (!tty) return PLAIN
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return PLAIN
  if (env.TERM === 'dumb' || !env.TERM) return PLAIN
  if (colours === null || !truecolour(env)) return COLOUR
  return painted(derived(colours))
}

/**
 * A skin that is always whichever `now` answers, for what is handed one skin
 * once and keeps it: the terminal's colours arrive after the window has
 * started, and a part still painting with the skin it was given then would
 * lay the designed near-black under a selection on a white ground.
 */
export function following(now: () => Skin): Skin {
  const skin = {
    get colour() {
      return now().colour
    },
  }
  for (const key of Object.keys(PLAIN) as (keyof Skin)[]) {
    if (key === 'colour') continue
    const call = (...args: unknown[]) => (now()[key] as (...given: unknown[]) => string)(...args)
    Object.defineProperty(skin, key, { value: call, enumerable: true })
  }
  return skin as Skin
}

/**
 * Whether the terminal lets a program choose the mouse pointer (`OSC 22`).
 *
 * Only terminals known to support it are asked: kitty, foot and xterm document
 * it, and WezTerm and Ghostty take the same sequence. Anywhere else hover still
 * lights up, which is what the design promises; a hand is a bonus, not a
 * dependency. Unknown sequences are ignored by conforming terminals, but a
 * terminal that is not conforming prints them, so this does not guess.
 */
export function pointerShapes(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.KITTY_WINDOW_ID || env.TERM === 'xterm-kitty') return true
  if (env.TERM?.startsWith('foot')) return true
  if (env.XTERM_VERSION) return true
  return env.TERM_PROGRAM === 'WezTerm' || env.TERM_PROGRAM === 'ghostty'
}

/** Ask for a pointer shape, by its CSS name. */
export function pointerSequence(
  shape: 'pointer' | 'default' | 'text' | 'ew-resize' | 'ns-resize',
): string {
  return `\x1b]22;${shape}\x1b\\`
}
