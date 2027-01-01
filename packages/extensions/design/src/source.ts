import { open } from 'node:fs/promises'
import { extname } from 'node:path'
import { pixelsOf } from '@tade/extension-done-gate'
import { unzipped } from './zip.ts'

// What a house style can be drafted from, read as facts: the colours and fonts
// a .pptx's theme, a logo or a site's own stylesheets say, each with how much it
// is used. Which of them is the accent and which the paper is for the agent
// that drafts, and then for the person: nothing here decides.

export interface Facts {
  /** Colours as `#rrggbb`, the most used first, each with what is known of its use. */
  colours: { colour: string; use: string }[]
  fonts: string[]
  /** Anything else worth knowing, a line each. */
  notes: string[]
}

/** The most of a file or an answer that is read. */
const FILE_MOST = 200 * 1024 * 1024
const ANSWER_MOST = 3 * 1024 * 1024
const COLOURS_MOST = 16

const hex = (rgb: readonly number[]) =>
  `#${rgb
    .slice(0, 3)
    .map((one) => Math.round(one).toString(16).padStart(2, '0'))
    .join('')}`

/** The colours a stylesheet or an SVG writes, and how often. */
export function coloursIn(text: string): { colour: string; use: string }[] {
  const count = new Map<string, number>()
  const add = (colour: string) => count.set(colour, (count.get(colour) ?? 0) + 1)
  for (const [, said = ''] of text.matchAll(
    /#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?(?![\w-])/gi,
  ))
    add(`#${said.length === 3 ? [...said].map((one) => one + one).join('') : said}`.toLowerCase())
  for (const [, r, g, b] of text.matchAll(/rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/gi))
    add(hex([r, g, b].map((one) => Math.min(255, Number(one)))))
  return [...count]
    .sort((a, b) => b[1] - a[1])
    .slice(0, COLOURS_MOST)
    .map(([colour, times]) => ({ colour, use: `written ${times} time${times === 1 ? '' : 's'}` }))
}

const GENERIC =
  /^(?:inherit|initial|unset|serif|sans-serif|monospace|system-ui|ui-.*|-apple-system|var\(.*)$/i

export function fontsIn(css: string): string[] {
  const count = new Map<string, number>()
  for (const [, said = ''] of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    const first = (said.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '')
    if (first !== '' && !GENERIC.test(first)) count.set(first, (count.get(first) ?? 0) + 1)
  }
  return [...count]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([font]) => font)
}

const THEME = {
  dk1: 'text',
  lt1: 'background',
  dk2: 'second dark',
  lt2: 'second light',
  accent1: 'accent 1',
  accent2: 'accent 2',
  accent3: 'accent 3',
  accent4: 'accent 4',
  accent5: 'accent 5',
  accent6: 'accent 6',
  hlink: 'link',
}

/** A .pptx's theme: its colours by what PowerPoint calls them, and its two fonts. */
export function pptxFacts(file: Buffer): Facts {
  const held = unzipped(file)
  const theme = held
    ?.find((one) => /^ppt\/theme\/theme1\.xml$/.test(one.name))
    ?.read()
    ?.toString('utf8')
  if (held === null || theme === undefined)
    throw new Error('it has no PowerPoint theme: is it a .pptx, saved without a password?')
  const colours = Object.entries(THEME).flatMap(([name, use]) => {
    const said = new RegExp(`<a:${name}>([\\s\\S]*?)</a:${name}>`).exec(theme)?.[1] ?? ''
    const colour = /(?:lastClr|srgbClr val)="([0-9a-f]{6})"/i.exec(said)?.[1]
    return colour ? [{ colour: `#${colour.toLowerCase()}`, use }] : []
  })
  const font = (which: string) =>
    new RegExp(`<a:${which}>[\\s\\S]*?<a:latin typeface="([^"]+)"`).exec(theme)?.[1]
  const [headings, body] = [font('majorFont'), font('minorFont')]
  const pictures = held.filter((one) => /^ppt\/media\/.*\.(png|jpe?g|svg)$/i.test(one.name))
  return {
    colours,
    fonts: [...new Set([headings, body].filter((one) => one !== undefined))],
    notes: [
      ...(headings ? [`headings are in ${headings}`] : []),
      ...(body ? [`words are in ${body}`] : []),
      ...(pictures.length > 0
        ? [
            `pictures in it, one of which may be the logo: ${pictures
              .slice(0, 12)
              .map((one) => `${one.name} (${Math.ceil(one.bytes / 1024)} KB)`)
              .join(', ')}`,
          ]
        : []),
    ],
  }
}

/** A PNG's colours by how much of it they fill, near ones counted as one. */
export function pngFacts(file: Buffer): Facts {
  const read = pixelsOf(file)
  if (read === null) throw new Error('this PNG cannot be read here: look at it yourself')
  const { data, channels } = read
  const bins = new Map<number, { n: number; sum: [number, number, number] }>()
  const step = Math.max(1, Math.floor(data.length / channels / 250_000)) * channels
  let solid = 0
  for (let at = 0; at < data.length; at += step) {
    if (channels === 4 && (data[at + 3] ?? 0) < 200) continue
    const [r = 0, g = 0, b = 0] = data.subarray(at, at + 3)
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] }
    bin.n++
    bin.sum = [bin.sum[0] + r, bin.sum[1] + g, bin.sum[2] + b]
    bins.set(key, bin)
    solid++
  }
  return {
    colours: [...bins.values()]
      .sort((a, b) => b.n - a.n)
      .filter((one) => one.n / solid >= 0.01)
      .slice(0, 8)
      .map(({ n, sum }) => ({
        colour: hex(sum.map((one) => one / n)),
        use: `${Math.round((n / solid) * 100)}% of it`,
      })),
    fonts: [],
    notes: channels === 4 ? ['its background is see-through where nothing is drawn'] : [],
  }
}

export async function fileFacts(path: string): Promise<Facts> {
  const handle = await open(path, 'r')
  let file: Buffer
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error(`${path} is not a file`)
    if (stat.size > FILE_MOST) throw new Error(`${path} is too big to read`)
    file = await handle.readFile()
  } finally {
    await handle.close()
  }
  const kind = extname(path).toLowerCase()
  if (kind === '.pptx' || kind === '.potx') return pptxFacts(file)
  if (kind === '.png') return pngFacts(file)
  if (kind === '.svg' || kind === '.css') {
    const text = file.toString('utf8')
    return { colours: coloursIn(text), fonts: fontsIn(text), notes: [] }
  }
  throw new Error(
    `${kind || 'this'} is not read here: give a .pptx, a PNG or SVG logo, or a site's address`,
  )
}

async function answered(ask: typeof fetch, url: URL): Promise<{ text: string; url: URL }> {
  const got = await ask(url, { signal: AbortSignal.timeout(15_000), redirect: 'follow' })
  if (!got.ok) throw new Error(`${url.href} answered ${got.status}`)
  const parts: Uint8Array[] = []
  let bytes = 0
  for await (const part of got.body ?? []) {
    bytes += part.length
    // Its start says enough: a stylesheet longer than this is not read to its end.
    if (bytes > ANSWER_MOST) break
    parts.push(part)
  }
  return { text: Buffer.concat(parts).toString('utf8'), url: new URL(got.url || url.href) }
}

const attribute = (tag: string, name: string) =>
  new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
    .exec(tag)
    ?.slice(1)
    .find((one) => one !== undefined)
    ?.replaceAll('&amp;', '&')

/** What a site says of how it looks, out of its page and the stylesheets that page names. */
export async function siteFacts(ask: typeof fetch, address: string): Promise<Facts> {
  const page = await answered(ask, new URL(address))
  const tags = page.text.match(/<(?:link|meta)\b[^>]*>/gi) ?? []
  const notes: string[] = []
  const sheets: URL[] = []
  for (const tag of tags) {
    const href = attribute(tag, 'href')
    const rel = attribute(tag, 'rel')?.toLowerCase() ?? ''
    const at = href === undefined ? null : URL.parse(href, page.url)
    if (at !== null && /^https?:$/.test(at.protocol)) {
      if (rel.split(/\s+/).includes('stylesheet')) sheets.push(at)
      else if (rel.includes('icon')) notes.push(`an icon: ${at.href}`)
    }
    if (attribute(tag, 'name') === 'theme-color')
      notes.push(`its theme colour: ${attribute(tag, 'content')}`)
  }
  const logos = (page.text.match(/<img\b[^>]*>/gi) ?? [])
    .filter((tag) => /logo/i.test(tag))
    .flatMap((tag) => URL.parse(attribute(tag, 'src') ?? '', page.url)?.href ?? [])
  for (const one of logos.slice(0, 3)) if (one.startsWith('http')) notes.push(`a logo: ${one}`)
  const styles = [...page.text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((one) => one[1])
  for (const sheet of sheets.slice(0, 10)) {
    try {
      styles.push((await answered(ask, sheet)).text)
    } catch (err) {
      notes.push(`a stylesheet was not read: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  const css = styles.join('\n')
  return { colours: coloursIn(css), fonts: fontsIn(css), notes }
}
