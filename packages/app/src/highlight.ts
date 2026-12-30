import { printable } from '@tade/core/pure'
import { COLOUR, QUIET, type Skin } from './skin.ts'

/**
 * The part of highlight.js used here. Loaded without its own type definitions:
 * they bring the browser's DOM types into the whole program, which quietly
 * changes what `ReadableStream` means in packages that never draw anything.
 */
export interface Highlighter {
  getLanguage(name: string): object | undefined
  registerLanguage(name: string, language: unknown): void
  highlight(code: string, options: { language: string; ignoreIllegals: boolean }): { value: string }
}

/**
 * Where highlight.js comes from: asked for the first time a file is coloured,
 * and asked once. **The machine's is a lazy `require`** (`wire/highlighter.ts`,
 * registered by the heart before anything is drawn), so this file is pure.
 *
 * Nobody registered is plain, which is what a language highlight.js does not
 * know has always been: colour is decoration, never a reason to fail.
 */
let source: () => Highlighter | null = () => null
let loaded: Highlighter | null | undefined

/** Colour code with this highlight.js from now on, asked for the first time it is needed. */
export function colourWith(load: () => Highlighter | null): void {
  source = load
  loaded = undefined
}

function hljs(): Highlighter | null {
  if (loaded === undefined) loaded = source()
  return loaded
}

/**
 * Every language a file is ever coloured as — what a highlighter has to have
 * registered for a file to be coloured as it is here. highlight.js's whole
 * library registers all 193 it ships as it loads, so a highlighter registers
 * these and only these (`wire/highlighter.ts` says what that saves).
 */
export function languagesNamed(): string[] {
  return [...new Set([...Object.values(EXTENSIONS), ...Object.values(NAMES)])]
}

// Colouring source code for the file viewer, in the window's colours: its own
// palette in the designed 256, said through the skin (`Skin.tint`), so on the
// terminal's own colours a comment is a step off its ground and a keyword keeps
// its violet, darkened where a light theme would wash it out.
//
// highlight.js is already what pi colours code with, so it is a dependency we
// have rather than one we add. It answers in HTML — spans with a class per
// kind of token — and this turns that into terminal colour one line at a time,
// closing and reopening a span that runs across a line break, because the
// viewer draws lines and a colour left open would bleed into the gutter.

/** The language to colour a file as, from its name, or null to leave it plain. */
export function languageOf(path: string): string | null {
  const name = path.split('/').at(-1)?.toLowerCase() ?? ''
  const exact = NAMES[name]
  if (exact) return exact
  const dot = name.lastIndexOf('.')
  if (dot < 0) return null
  const language = EXTENSIONS[name.slice(dot + 1)]
  return language && hljs()?.getLanguage(language) ? language : null
}

const NAMES: Record<string, string> = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  '.gitignore': 'bash',
  '.env': 'bash',
  '.zshrc': 'bash',
  '.bashrc': 'bash',
}

const EXTENSIONS: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  jsonl: 'json',
  md: 'markdown',
  markdown: 'markdown',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  fish: 'bash',
  sql: 'sql',
  html: 'xml',
  htm: 'xml',
  xml: 'xml',
  svg: 'xml',
  vue: 'xml',
  css: 'css',
  scss: 'scss',
  less: 'less',
  lua: 'lua',
  dart: 'dart',
  scala: 'scala',
  ex: 'elixir',
  exs: 'elixir',
  erl: 'erlang',
  hs: 'haskell',
  clj: 'clojure',
  diff: 'diff',
  patch: 'diff',
  graphql: 'graphql',
  gql: 'graphql',
  proto: 'protobuf',
  tf: 'ini',
  zig: 'zig',
  nix: 'nix',
}

/**
 * What each kind of token looks like: one of the designed 256 as its
 * foreground, said through the skin, and bold, italic or underlined.
 */
type TokenLook = readonly [tone: number | null, style?: string]

const TOKENS: Record<string, TokenLook> = {
  keyword: [176],
  built_in: [173],
  type: [216],
  literal: [173],
  number: [179],
  string: [114],
  regexp: [180],
  subst: [252],
  symbol: [179],
  class: [216],
  function: [252],
  title: [80],
  params: [252],
  comment: [QUIET, '3'],
  doctag: [QUIET, '1'],
  // No `meta-keyword` or `meta-string` beside this: highlight.js 11 nests them
  // inside `meta` instead, and the stack above already ends on the inner kind,
  // so the colour is the same one this map used to name twice.
  meta: [110],
  section: [80, '1'],
  tag: [81],
  name: [81],
  attr: [110],
  attribute: [110],
  variable: [252],
  'template-variable': [216],
  'template-tag': [176],
  bullet: [179],
  code: [114],
  emphasis: [null, '3'],
  strong: [null, '1'],
  link: [75, '4'],
  quote: [QUIET, '3'],
  selector: [81],
  'selector-tag': [176],
  'selector-id': [216],
  'selector-class': [216],
  'selector-attr': [110],
  'selector-pseudo': [110],
  property: [110],
  addition: [114],
  deletion: [203],
}

const RESET = '\x1b[0m'

/** What a skin has to say for code to be coloured in it. */
export type Tints = Pick<Skin, 'colour' | 'tint'>

/** Every kind of token a look is kept for, in order: what `tade/1`'s `SPAN_KINDS` says by index. */
export const tokenKinds = (): string[] => Object.keys(TOKENS)

/** Each kind of token's SGR parameters in a skin: what `ansiLines` opens a span with. */
export function tokenCodes(skin: Tints): Record<string, string> {
  const codes: Record<string, string> = {}
  for (const [kind, [tone, style]] of Object.entries(TOKENS)) {
    codes[kind] = [tone === null ? '' : skin.tint(tone), style ?? ''].filter(Boolean).join(';')
  }
  return codes
}

/**
 * Which colours code is coloured in, as one string: what a part that keeps
 * coloured lines compares to know they were coloured in another theme
 * (`wire/viewed.ts`).
 */
export function tintsOf(skin: Tints): string {
  return skin.colour ? Object.values(tokenCodes(skin)).join(' ') : ''
}

/**
 * A line of a file, as text: a file holds whatever whoever wrote it put there,
 * an agent among them, so it is made text (`printable`) — and its tabs kept,
 * because how wide one is drawn is the viewer's own rule (`TAB`).
 */
export function fileText(line: string): string {
  return line.includes('\t')
    ? line
        .split('\t')
        .map((part) => printable(part))
        .join('\t')
    : printable(line)
}

/**
 * A file's lines, coloured in a skin. The plain skin returns them uncoloured,
 * as it draws everything; so does a language highlight.js does not know, or a
 * file it cannot make sense of — colour is decoration, never a reason to fail.
 * Made text first (`fileText`), so the only escapes in what comes out are the
 * colours put there.
 */
export function highlight(code: string, language: string | null, skin: Tints = COLOUR): string[] {
  const lines = code.replace(/\r\n/g, '\n').split('\n').map(fileText)
  const colours = !skin.colour || !language ? null : hljs()
  if (!colours || !language || !colours.getLanguage(language)) return lines
  const html = htmlOf(colours, lines.join('\n'), language)
  return html === null ? lines : ansiLines(html, tokenCodes(skin))
}

/**
 * highlight.js's HTML for a text, or null where it could not make sense of it — what both the
 * terminal's colours and a device's spans are made from. Colour is decoration, never a reason to
 * fail, so a text it throws on is drawn plain, which is what the person sees and all they need.
 */
function htmlOf(colours: Highlighter, code: string, language: string): string | null {
  try {
    return colours.highlight(code, { language, ignoreIllegals: true }).value
  } catch {
    return null
  }
}

/**
 * highlight.js HTML as terminal lines. Pure and exported, because the part
 * worth testing is that a span across a line break is closed at the end of one
 * line and opened again at the start of the next.
 */
export function ansiLines(html: string, codes = tokenCodes(COLOUR)): string[] {
  const out: string[] = []
  const open: string[] = []
  let line = ''
  const style = () => {
    const codes = open.filter(Boolean)
    return codes.length > 0 ? `\x1b[${codes.join(';')}m` : ''
  }
  let at = 0
  while (at < html.length) {
    if (html.startsWith('<span', at)) {
      const end = html.indexOf('>', at)
      const tag = html.slice(at, end)
      const kind = /class="hljs-([\w-]+)/.exec(tag)?.[1] ?? ''
      // Nested spans inherit what they do not set, so the stack is the style: a
      // kind with no look of its own keeps its parent's rather than resetting it.
      open.push(codes[kind] ?? '')
      line += style()
      at = end + 1
    } else if (html.startsWith('</span>', at)) {
      open.pop()
      line += RESET + style()
      at += '</span>'.length
    } else if (html[at] === '\n') {
      out.push(style() ? line + RESET : line)
      line = style()
      at++
    } else if (html[at] === '&') {
      const end = html.indexOf(';', at)
      const entity = html.slice(at, end + 1)
      line += ENTITIES[entity] ?? entity
      at = end + 1
    } else {
      const next = nextSpecial(html, at)
      line += html.slice(at, next)
      at = next
    }
  }
  out.push(style() ? line + RESET : line)
  return out
}

/** One run of a line coloured as one kind of token: where it starts and ends in the line, and its kind. */
export type SpanRun = readonly [from: number, to: number, kind: string]

/**
 * A text's lines, each as the runs of it highlight.js coloured — the same tokens `highlight`
 * paints, said as places in the line rather than as escapes, for what draws code somewhere other
 * than a terminal (`tade/1`'s `spans`, the away view). Places count UTF-16 code units of the line
 * as given, so they are only true of exactly this text: nothing is made printable first, which
 * would move them. A run is the innermost kind that has a look of its own (`TOKENS`), as the
 * terminal's colour is; runs are in order and never overlap. Null where the language is one
 * nobody here colours, or highlight.js could not make sense of it.
 */
export function spanRuns(code: string, language: string | null): SpanRun[][] | null {
  const colours = language ? hljs() : null
  if (!colours || !language || !colours.getLanguage(language)) return null
  const html = htmlOf(colours, code, language)
  if (html === null) return null
  const out: SpanRun[][] = []
  let line: SpanRun[] = []
  const open: string[] = []
  let at = 0
  let column = 0
  /** The kind the words here are drawn as: the innermost open one with a look. */
  const kind = () => {
    for (let n = open.length - 1; n >= 0; n--) {
      const one = open[n] ?? ''
      if (TOKENS[one]) return one
    }
    return ''
  }
  const put = (length: number) => {
    const now = kind()
    if (length > 0 && now !== '') {
      const last = line.at(-1)
      if (last && last[1] === column && last[2] === now)
        line[line.length - 1] = [last[0], column + length, now]
      else line.push([column, column + length, now])
    }
    column += length
  }
  while (at < html.length) {
    if (html.startsWith('<span', at)) {
      const end = html.indexOf('>', at)
      open.push(/class="hljs-([\w-]+)/.exec(html.slice(at, end))?.[1] ?? '')
      at = end + 1
    } else if (html.startsWith('</span>', at)) {
      open.pop()
      at += '</span>'.length
    } else if (html[at] === '\n') {
      out.push(line)
      line = []
      column = 0
      at++
    } else if (html[at] === '&') {
      const end = html.indexOf(';', at)
      const entity = html.slice(at, end + 1)
      put((ENTITIES[entity] ?? entity).length)
      at = end + 1
    } else {
      const next = nextSpecial(html, at)
      put(next - at)
      at = next
    }
  }
  out.push(line)
  return out
}

const ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
}

function nextSpecial(html: string, from: number): number {
  for (let i = from; i < html.length; i++) {
    const char = html[i]
    if (char === '<' || char === '&' || char === '\n') return i
  }
  return html.length
}
