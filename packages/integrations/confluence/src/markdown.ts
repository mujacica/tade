// Confluence's storage format and Markdown, both ways, by hand (design §5.5).
//
// **Storage is XHTML with Atlassian's own elements in it** (`ac:` and `ri:`):
// a code block is `<ac:structured-macro ac:name="code">` with its words in a
// CDATA `<ac:plain-text-body>`, an image is `<ac:image><ri:attachment/>`, a
// link to another page is `<ac:link><ri:page/>`. The knowledge layer keeps
// Markdown, so a page is read into it here and a save is written out of it.
//
// **Small and tolerant, never a throw**: this is somebody else's document,
// written by an editor that changes, and one odd tag must cost that tag — not
// the page, and never the look that fetched it. The tokenizer takes whatever
// it is given; an unclosed tag is closed at the end, a stray closing tag is
// ignored, and an element nobody named is read for its words.
//
// **What it cannot render is counted, never dropped silently**: a macro other
// than code, a panel or a task list, and an image or an attachment, are each
// left out of the Markdown and said as `partial` ("2 macros and 1 image
// Confluence keeps that Tade cannot render"), so whoever reads the copy knows
// it is not the whole page. No npm dependency: a parser of all of XHTML is a
// lot of code to answer what these few hundred lines answer.

interface Element {
  tag: string
  attrs: Record<string, string>
  children: Node[]
}
type Node = string | Element

/** What a page held that the Markdown leaves out. */
export interface Dropped {
  macros: number
  images: number
}

/** Elements that never have a closing tag in what Confluence writes. */
const VOID = new Set(['br', 'hr', 'img', 'col', 'meta', 'link', 'input'])

/** Macros whose body is the page's own words, rendered as a quote rather than dropped. */
const PANELS = new Set(['info', 'note', 'tip', 'warning', 'panel', 'expand', 'excerpt', 'details'])

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  rarr: '→',
  larr: '←',
  times: '×',
}

/** Entities as characters; one it does not know is left as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code =
        name[1] === 'x' || name[1] === 'X'
          ? Number.parseInt(name.slice(2), 16)
          : Number.parseInt(name.slice(1), 10)
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole
    }
    return NAMED[name.toLowerCase()] ?? whole
  })
}

/** Text as XHTML may hold it: in an element, or in a quoted attribute. */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const TOKEN =
  /<!\[CDATA\[([\s\S]*?)(?:\]\]>|$)|<!--[\s\S]*?(?:-->|$)|<\/\s*([^\s>]+)\s*>|<([A-Za-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+|<)/g
const ATTR = /([^\s=/]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g

/** Storage XHTML as a tree. Never throws: what it cannot read is text. */
function parse(xhtml: string): Element {
  const root: Element = { tag: '#root', attrs: {}, children: [] }
  const open: Element[] = [root]
  const top = (): Element => open[open.length - 1] as Element
  for (const match of xhtml.matchAll(TOKEN)) {
    const [, cdata, closing, tag, rawAttrs, selfClosing, text] = match
    if (cdata !== undefined) top().children.push(cdata)
    else if (text !== undefined) top().children.push(decodeEntities(text))
    else if (closing !== undefined) {
      const name = closing.toLowerCase()
      // A closing tag closes the nearest open one of its name, and whatever was
      // left open inside it; one with nothing to close is ignored.
      const at = open.findLastIndex((one) => one.tag === name)
      if (at > 0) open.length = at
    } else if (tag !== undefined) {
      const attrs: Record<string, string> = {}
      for (const attr of (rawAttrs ?? '').matchAll(ATTR)) {
        const name = attr[1]?.toLowerCase()
        if (name) attrs[name] = decodeEntities(attr[2] ?? attr[3] ?? attr[4] ?? '')
      }
      const element: Element = { tag: tag.toLowerCase(), attrs, children: [] }
      top().children.push(element)
      if (selfClosing !== '/' && !VOID.has(element.tag)) open.push(element)
    }
    // A comment is nobody's words.
  }
  return root
}

function childrenNamed(element: Element, tag: string): Element[] {
  return element.children.filter(
    (one): one is Element => typeof one !== 'string' && one.tag === tag,
  )
}

function textOf(node: Node): string {
  return typeof node === 'string' ? node : node.children.map(textOf).join('')
}

/** A macro's parameter, by name. */
function parameter(macro: Element, name: string): string {
  const found = childrenNamed(macro, 'ac:parameter').find((one) => one.attrs['ac:name'] === name)
  return found ? textOf(found).trim() : ''
}

function fence(code: string, language: string): string {
  // A fence longer than any run of backticks in the code, so the code cannot end it.
  const longest = Math.max(2, ...[...code.matchAll(/`+/g)].map((run) => run[0].length))
  const marks = '`'.repeat(longest + 1)
  return `${marks}${language}\n${code.replace(/^\n+|\n+$/g, '')}\n${marks}`
}

class ToMarkdown {
  readonly dropped: Dropped = { macros: 0, images: 0 }

  /** Block-level: a list of blocks, each a paragraph's worth of Markdown. */
  blocks(nodes: readonly Node[]): string[] {
    const out: string[] = []
    let inline: Node[] = []
    const flush = () => {
      const text = this.inline(inline).trim()
      if (text !== '') out.push(text)
      inline = []
    }
    for (const node of nodes) {
      const block = typeof node === 'string' ? null : this.block(node)
      if (block === null) {
        inline.push(node)
        continue
      }
      flush()
      out.push(...block)
    }
    flush()
    return out
  }

  /** One element as blocks, or null for one that is inline. */
  private block(el: Element): string[] | null {
    const heading = /^h([1-6])$/.exec(el.tag)
    if (heading) {
      const text = this.inline(el.children).trim()
      return text === '' ? [] : [`${'#'.repeat(Number(heading[1]))} ${text}`]
    }
    switch (el.tag) {
      case 'p':
        return [this.inline(el.children).trim()].filter((one) => one !== '')
      case 'div':
      case 'section':
      case 'ac:layout':
      case 'ac:layout-section':
      case 'ac:layout-cell':
      case 'ac:rich-text-body':
        return this.blocks(el.children)
      case 'hr':
        return ['---']
      case 'blockquote':
        return [quote(this.blocks(el.children))]
      case 'pre':
        return [fence(textOf(el), '')]
      case 'ul':
      case 'ol':
        return [this.list(el)]
      case 'ac:task-list':
        return [this.tasks(el)]
      case 'table':
        return [this.table(el)]
      case 'ac:structured-macro':
      case 'ac:macro':
        return this.macro(el)
      case 'ac:image':
        this.dropped.images++
        return []
      case 'ac:placeholder':
        // The editor's hint to whoever writes there: nobody's words.
        return []
      default:
        return null
    }
  }

  private macro(el: Element): string[] {
    const name = el.attrs['ac:name'] ?? ''
    if (name === 'code' || name === 'noformat') {
      const body = childrenNamed(el, 'ac:plain-text-body')[0]
      return [fence(body ? textOf(body) : '', parameter(el, 'language'))]
    }
    const rich = childrenNamed(el, 'ac:rich-text-body')[0]
    if (PANELS.has(name) && rich) {
      const title = parameter(el, 'title')
      const body = this.blocks(rich.children)
      return [quote(title === '' ? body : [`**${title}**`, ...body])]
    }
    this.dropped.macros++
    return []
  }

  private list(el: Element, depth = 0): string {
    const ordered = el.tag === 'ol'
    const lines: string[] = []
    let n = 0
    for (const item of childrenNamed(el, 'li')) {
      n++
      const marker = ordered ? `${n}. ` : '- '
      const pad = ' '.repeat(depth * (ordered ? 3 : 2))
      const nested = item.children.filter(
        (one): one is Element => typeof one !== 'string' && (one.tag === 'ul' || one.tag === 'ol'),
      )
      const own = this.blocks(item.children.filter((one) => !nested.includes(one as Element)))
      lines.push(`${pad}${marker}${own.join(' ').replace(/\n+/g, ' ')}`.trimEnd())
      for (const inner of nested) lines.push(this.list(inner, depth + 1))
    }
    return lines.join('\n')
  }

  private tasks(el: Element): string {
    return childrenNamed(el, 'ac:task')
      .map((task) => {
        const done = textOf(childrenNamed(task, 'ac:task-status')[0] ?? '').trim() === 'complete'
        const body = childrenNamed(task, 'ac:task-body')[0]
        return `- [${done ? 'x' : ' '}] ${body ? this.inline(body.children).trim() : ''}`
      })
      .join('\n')
  }

  private table(el: Element): string {
    const rows: Element[] = []
    const gather = (parent: Element) => {
      for (const child of parent.children) {
        if (typeof child === 'string') continue
        if (child.tag === 'tr') rows.push(child)
        else if (['thead', 'tbody', 'tfoot'].includes(child.tag)) gather(child)
      }
    }
    gather(el)
    const cells = rows.map((row) =>
      row.children
        .filter((one): one is Element => typeof one !== 'string' && /^t[hd]$/.test(one.tag))
        .map((cell) =>
          this.blocks(cell.children).join(' ').replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim(),
        ),
    )
    const width = Math.max(1, ...cells.map((row) => row.length))
    const line = (row: string[]) =>
      `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`
    const [head = [], ...body] = cells
    return [line(head), line(Array(width).fill('---')), ...body.map(line)].join('\n')
  }

  /** Inline: one line of Markdown, line breaks kept. */
  inline(nodes: readonly Node[]): string {
    return nodes
      .map((node) =>
        typeof node === 'string' ? node.replace(/\s+/g, ' ') : this.inlineElement(node),
      )
      .join('')
      .replace(/ {2,}/g, ' ')
      .replace(/ *\n */g, '\n')
  }

  private inlineElement(el: Element): string {
    const inner = () => this.inline(el.children)
    switch (el.tag) {
      case 'strong':
      case 'b':
        return wrap(inner(), '**')
      case 'em':
      case 'i':
        return wrap(inner(), '_')
      case 's':
      case 'del':
      case 'strike':
        return wrap(inner(), '~~')
      case 'code': {
        const code = textOf(el)
        return code.includes('`') ? `\`\` ${code} \`\`` : `\`${code}\``
      }
      case 'br':
        return '\n'
      case 'a': {
        const text = inner().trim()
        const href = el.attrs.href ?? ''
        if (href === '') return text
        return `[${text || href}](${href.replace(/[()\s]/g, encodeURIComponent)})`
      }
      case 'ac:link': {
        // A link to another page or space: its words, which are what a reader needs.
        const body =
          childrenNamed(el, 'ac:plain-text-link-body')[0] ?? childrenNamed(el, 'ac:link-body')[0]
        if (body) return this.inline(body.children)
        const target = el.children.find((one): one is Element => typeof one !== 'string')
        return (
          target?.attrs['ri:content-title'] ??
          target?.attrs['ri:filename'] ??
          target?.attrs['ri:space-key'] ??
          ''
        )
      }
      case 'ac:emoticon':
        return el.attrs['ac:emoji-fallback'] ?? ''
      case 'time':
        return el.attrs.datetime ?? inner()
      case 'img':
      case 'ac:image':
        this.dropped.images++
        return ''
      case 'ri:attachment':
        this.dropped.images++
        return ''
      case 'ac:structured-macro':
      case 'ac:macro': {
        // A macro inside a line (status, jira, mention) is not words Tade can draw.
        const blocks = this.macro(el)
        return blocks.join(' ')
      }
      case 'ac:placeholder':
        return ''
      default: {
        // An element nobody named here is read for its words, and anything
        // block-shaped inside a line is flattened into it.
        const block = this.block(el)
        return block === null ? inner() : block.join(' ')
      }
    }
  }
}

function wrap(text: string, mark: string): string {
  const trimmed = text.trim()
  if (trimmed === '') return text
  const lead = text.slice(0, text.indexOf(trimmed[0] as string))
  const tail = text.slice(lead.length + trimmed.length)
  return `${lead}${mark}${trimmed}${mark}${tail}`
}

function quote(blocks: readonly string[]): string {
  return blocks
    .join('\n\n')
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n')
}

/** A page's storage XHTML as Markdown, and what it left out. Never throws. */
export function storageToMarkdown(xhtml: string): { markdown: string; dropped: Dropped } {
  const into = new ToMarkdown()
  const markdown = into
    .blocks(parse(typeof xhtml === 'string' ? xhtml : '').children)
    .join('\n\n')
    .replace(/[ \t]+\n/g, '\n')
  return { markdown, dropped: into.dropped }
}

/** What was left out, as a document's `partial` says it; null for nothing. */
export function partialOf(dropped: Dropped): string | null {
  const parts = [
    dropped.macros > 0 ? `${dropped.macros} macro${dropped.macros === 1 ? '' : 's'}` : '',
    dropped.images > 0
      ? `${dropped.images} image${dropped.images === 1 ? '' : 's'} or attachment${dropped.images === 1 ? '' : 's'}`
      : '',
  ].filter((one) => one !== '')
  return parts.length === 0
    ? null
    : `${parts.join(' and ')} Confluence keeps that Tade cannot render`
}

// —— Markdown to storage ——
//
// What a person asked to be saved, written in the few shapes a model writes:
// headings, paragraphs, lists (nested by indent), quotes, rules, fenced code,
// pipe tables, and bold, italic, strikethrough, code and links inside a line.
// Everything else is a paragraph of its words, escaped, so nothing a body says
// is ever markup Confluence would act on.

/** A code block, as Confluence's code macro: CDATA, with any `]]>` in it split so it cannot end it. */
function codeMacro(code: string, language: string): string {
  const lang =
    language === '' ? '' : `<ac:parameter ac:name="language">${escapeXml(language)}</ac:parameter>`
  const safe = code.replace(/\]\]>/g, ']]]]><![CDATA[>')
  return `<ac:structured-macro ac:name="code">${lang}<ac:plain-text-body><![CDATA[${safe}]]></ac:plain-text-body></ac:structured-macro>`
}

/** One line's inline Markdown as storage, its text escaped. */
export function inlineToStorage(text: string): string {
  // Code spans first, so nothing inside one is read as anything else.
  return text
    .split(/(`+)([\s\S]*?)\1/)
    .map((piece, i) => {
      if (i % 3 === 1) return ''
      if (i % 3 === 2) return `<code>${escapeXml(piece.trim())}</code>`
      return escapeXml(piece)
        .replace(
          /\[([^\]]+)\]\(([^)\s]+)\)/g,
          (_, words: string, href: string) => `<a href="${href}">${words}</a>`,
        )
        .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
        .replace(/__(?=\S)([\s\S]*?\S)__/g, '<strong>$1</strong>')
        .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
        .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\w)/g, '$1<em>$2</em>')
        .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1<em>$2</em>')
    })
    .join('')
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/

function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'))
}

function listToStorage(lines: readonly string[]): string {
  // Each item is opened at its indent; a deeper one opens a list inside the
  // item above it, a shallower one closes back to its own.
  let out = ''
  const open: { indent: number; tag: 'ul' | 'ol' }[] = []
  for (const line of lines) {
    const match = LIST_ITEM.exec(line)
    if (!match) {
      out = out.replace(/<\/li>$/, '')
      out += ` ${inlineToStorage(line.trim())}</li>`
      continue
    }
    const indent = (match[1] ?? '').length
    const tag = /\d/.test(match[2] ?? '') ? 'ol' : 'ul'
    while (open.length > 0 && indent < (open[open.length - 1]?.indent ?? 0)) {
      out += `</${open.pop()?.tag}></li>`
    }
    const last = open[open.length - 1]
    if (last === undefined || indent > last.indent) {
      if (last !== undefined) out = out.replace(/<\/li>$/, '')
      open.push({ indent, tag })
      out += `<${tag}>`
    }
    out += `<li>${inlineToStorage(match[3] ?? '')}</li>`
  }
  while (open.length > 0) {
    const closing = open.pop()
    out += `</${closing?.tag}>${open.length > 0 ? '</li>' : ''}`
  }
  return out
}

/** Markdown as Confluence's storage format. Never throws. */
export function markdownToStorage(markdown: string): string {
  const lines = (typeof markdown === 'string' ? markdown : '').replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  const at = (n: number): string => lines[n] ?? ''
  while (i < lines.length) {
    const line = at(i)
    if (line.trim() === '') {
      i++
      continue
    }
    const opening = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(line)
    if (opening) {
      const marks = opening[1] as string
      const code: string[] = []
      i++
      while (i < lines.length && !at(i).trim().startsWith(marks)) code.push(at(i++))
      i++
      out.push(codeMacro(code.join('\n'), opening[2] ?? ''))
      continue
    }
    const heading = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      const n = (heading[1] as string).length
      out.push(`<h${n}>${inlineToStorage(heading[2] ?? '')}</h${n}>`)
      i++
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr/>')
      i++
      continue
    }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = []
      while (i < lines.length && /^\s*>/.test(at(i))) quoted.push(at(i++).replace(/^\s*>\s?/, ''))
      out.push(`<blockquote>${markdownToStorage(quoted.join('\n'))}</blockquote>`)
      continue
    }
    if (line.includes('|') && TABLE_RULE.test(at(i + 1))) {
      const head = cellsOf(line)
      const rows: string[][] = []
      i += 2
      while (i < lines.length && at(i).includes('|') && at(i).trim() !== '')
        rows.push(cellsOf(at(i++)))
      const tr = (cells: string[], tag: 'th' | 'td') =>
        `<tr>${cells.map((cell) => `<${tag}>${inlineToStorage(cell)}</${tag}>`).join('')}</tr>`
      out.push(
        `<table><tbody>${tr(head, 'th')}${rows.map((row) => tr(row, 'td')).join('')}</tbody></table>`,
      )
      continue
    }
    if (LIST_ITEM.test(line)) {
      const items: string[] = []
      while (
        i < lines.length &&
        at(i).trim() !== '' &&
        (LIST_ITEM.test(at(i)) || /^\s+\S/.test(at(i)))
      )
        items.push(at(i++))
      out.push(listToStorage(items))
      continue
    }
    // A paragraph takes its first line whatever it is, so no line is ever left unread.
    const paragraph: string[] = [at(i++).trim()]
    while (
      i < lines.length &&
      at(i).trim() !== '' &&
      !LIST_ITEM.test(at(i)) &&
      !/^\s*(#{1,6}\s|>|`{3,}|~{3,})/.test(at(i))
    )
      paragraph.push(at(i++).trim())
    out.push(`<p>${paragraph.map(inlineToStorage).join(' ')}</p>`)
  }
  return out.join('')
}
