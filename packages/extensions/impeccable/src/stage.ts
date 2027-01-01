import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import type { HouseStyle } from '@tade/core'
import { parse, stringify } from 'yaml'

// What the engine is given to read: copies, in a folder of Tade's own.
//
// The engine follows a page's `<link rel=stylesheet>` wherever it points, out
// of the folder and up to the root of the disk, `--no-config` or not (tried on
// 0.1.55). So it never reads the files where they are. Each is copied, and a
// link is left standing only where it plainly stays inside or plainly is the
// web's, which the engine does not fetch: `<link` becomes `<lin_`, the same
// length, so no line moves.
//
// **The project's own look wins, and nothing else in its config is heard.**
// `--no-config` left out what a project had decided: the rules, files and
// values it ignores, its `impeccable-disable` comments, and the colours its
// DESIGN.md declares. Those are written into the copy, with the house style's
// colours. What a config says beside them (hooks, which files to read) is not.

/** What is read at all; a Swift file or a picture is named as not read. */
const READS = /\.(html?|css|scss|sass|less|[cm]?[jt]sx?|vue|svelte|astro)$/i

/** The project's own look: its colours as `#rrggbb`, and its fonts, in lower case. */
export interface Look {
  colours: ReadonlySet<string>
  fonts: readonly string[]
}

export interface Staged {
  /** What the engine is to read, from the stage. */
  files: string[]
  /** What was not read, and why. */
  left: { file: string; why: string }[]
  look: Look
}

/** A file's words, or why it is not to be read: outside the folder, links followed, or no file. */
async function wordsIn(root: string, file: string): Promise<{ words: string } | { why: string }> {
  try {
    const real = await realpath(join(root, file))
    if (!real.startsWith(root.endsWith(sep) ? root : root + sep))
      return { why: 'it is outside the folder' }
    if (!(await stat(real)).isFile()) return { why: 'it is not a file' }
    const words = await readFile(real, 'utf8')
    return words.includes('\0') ? { why: 'it is not text' } : { words }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { why: 'it is not there' }
    return { why: `it could not be read: ${String(err)}` }
  }
}

/** Where a stylesheet link plainly points: a path from the root, the web, or null where neither is plain. */
function linked(tag: string, file: string): { path: string } | 'web' | null {
  if ((tag.match(/href/gi) ?? []).length !== 1) return null
  const found = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+))/i.exec(tag)
  const said = (found?.[1] ?? found?.[2] ?? found?.[3] ?? '').trim()
  if (/^https?:\/\/[\w.-]+/i.test(said)) {
    const odd = /\.\.|%2e|\\/i.test(said) || /&(?!amp;|[\w-]+=)/i.test(said)
    return odd ? null : 'web'
  }
  const plain = /^([\w@+ ./-]+)(?:\?[\w.=-]*)?$/.exec(said)?.[1]
  if (!plain || plain.startsWith('//')) return null
  const path = plain.startsWith('/') ? join(plain.slice(1)) : join(dirname(file), plain)
  return path === '..' || path.startsWith('../') ? null : { path }
}

/** A page with only the links that may be followed, and the stylesheets those are. */
export function defused(words: string, file: string): { words: string; sheets: string[] } {
  const sheets: string[] = []
  const made = words.replace(/<link(?:\b[^>]*>)?/gi, (tag) => {
    const to = linked(tag, file)
    if (to === null) return `${tag.slice(0, 4)}_${tag.slice(5)}`
    if (to !== 'web' && /\.(css|scss|sass|less)$/i.test(to.path)) sheets.push(to.path)
    return tag
  })
  return { words: made, sheets }
}

const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The ignores a project's own Impeccable config has, and nothing else in it; null where it has none. */
function ignoresIn(words: string): Record<string, unknown> | null {
  const read: unknown = JSON.parse(words)
  const detector = isMap(read) && isMap(read.detector) ? read.detector : {}
  const kept = Object.fromEntries(
    ['ignoreRules', 'ignoreFiles', 'ignoreValues']
      .filter((key) => Array.isArray(detector[key]))
      .map((key) => [key, detector[key]]),
  )
  return Object.keys(kept).length > 0 ? kept : null
}

/** The front matter of a DESIGN.md: what the engine reads a project's look from. */
function frontOf(words: string): Record<string, unknown> {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(words)?.[1]
  const read: unknown = front === undefined ? null : parse(front)
  return isMap(read) ? read : {}
}

/** Every string under a value, with the key it is under. */
function strings(value: unknown, key = ''): [string, string][] {
  if (typeof value === 'string') return [[key, value]]
  if (Array.isArray(value)) return value.flatMap((one) => strings(one, key))
  return isMap(value) ? Object.entries(value).flatMap(([at, one]) => strings(one, at)) : []
}

const hex = (said: string): string => {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(said.trim())
  const long = short
    ? `#${short
        .slice(1)
        .map((one) => one + one)
        .join('')}`
    : said.trim()
  return long.slice(0, 7).toLowerCase()
}

/** Put copies of the files in `stage`, with the project's own look beside them. */
export async function stageFiles(
  stage: string,
  from: string,
  files: readonly string[],
  house: HouseStyle | null,
): Promise<Staged> {
  const root = await realpath(from)
  const out: Staged = { files: [], left: [], look: { colours: new Set(), fonts: [] } }
  const put = async (file: string, words: string) => {
    await mkdir(dirname(join(stage, file)), { recursive: true })
    await writeFile(join(stage, file), words)
  }
  // The engine looks for a config and a stylesheet upwards until it meets one of these.
  await mkdir(join(stage, '.git'), { recursive: true })

  const sheets = new Set<string>()
  for (const said of new Set(files)) {
    const file = join(said)
    if (file.startsWith('..') || file.startsWith('/')) {
      out.left.push({ file: said, why: 'it is outside the folder' })
      continue
    }
    if (!READS.test(file)) {
      out.left.push({ file: said, why: 'Impeccable does not read that kind of file' })
      continue
    }
    const read = await wordsIn(root, file)
    if ('why' in read) {
      out.left.push({ file: said, why: read.why })
      continue
    }
    const page = defused(read.words, file)
    await put(file, page.words)
    out.files.push(file)
    for (const sheet of page.sheets) sheets.add(sheet)
  }
  for (const sheet of sheets) {
    if (out.files.includes(sheet)) continue
    const read = await wordsIn(root, sheet)
    if ('words' in read) await put(sheet, read.words)
  }

  for (const name of ['config.json', 'config.local.json']) {
    const file = join('.impeccable', name)
    const read = await wordsIn(root, file)
    if ('why' in read) continue
    try {
      const detector = ignoresIn(read.words)
      if (detector) await put(file, JSON.stringify({ detector }))
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err
      out.left.push({ file, why: 'it is not JSON, so nothing it ignores was ignored' })
    }
  }

  let front: Record<string, unknown> = {}
  const design = await wordsIn(root, 'DESIGN.md')
  if ('words' in design) {
    try {
      front = frontOf(design.words)
    } catch (err) {
      out.left.push({ file: 'DESIGN.md', why: `its front matter does not read: ${String(err)}` })
    }
  }
  const { light, dark } = house?.colours ?? {}
  const own = [...Object.values(light ?? {}), ...Object.values(dark ?? {})]
  const colors = {
    ...(isMap(front.colors) ? front.colors : {}),
    ...Object.fromEntries(own.map((one, at) => [`house-${at}`, one])),
  }
  if (Object.keys(colors).length > 0)
    await put('DESIGN.md', `---\n${stringify({ name: 'Project', colors })}---\n`)
  out.look = {
    colours: new Set(strings(colors).map(([, one]) => hex(one))),
    fonts: [
      ...Object.values(house?.type ?? {}).filter((one) => typeof one === 'string'),
      ...strings(front.typography)
        .filter(([key]) => /^font-?family$/i.test(key))
        .flatMap(([, one]) => one.split(',')),
    ]
      .map((one) => one.replace(/["']/g, '').trim().toLowerCase())
      .filter((one) => one !== ''),
  }
  return out
}
