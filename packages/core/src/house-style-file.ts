import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parse, stringify, YAMLParseError } from 'yaml'
import { projectDir } from './home.ts'
import { type HouseStyle, HouseStyleSchema, TADE_STYLE } from './house-style.ts'
import { rename } from './rename.ts'

// Where a project's house style is kept: `<home>/projects/<name>/house-style.yaml`,
// and one waiting for the person beside it. Two files rather than a mark in one,
// so a draft is never drawn with by something that forgot to look at the mark,
// and the style in use stays in use while another is being thought about.

export const houseStylePath = (home: string, project: string): string =>
  join(projectDir(home, project), 'house-style.yaml')
export const houseDraftPath = (home: string, project: string): string =>
  join(projectDir(home, project), 'house-style.draft.yaml')

/** A style out of a file's words, or what is wrong with it in words somebody can fix. */
export function parseHouseStyle(text: string): { style: HouseStyle } | { problem: string } {
  let read: unknown
  try {
    read = parse(text)
  } catch (err) {
    if (err instanceof YAMLParseError) return { problem: err.message.split('\n')[0] ?? 'not YAML' }
    throw err
  }
  const made = HouseStyleSchema.safeParse(read)
  if (made.success) return { style: made.data }
  return {
    problem: made.error.issues
      .map((one) => `${one.path.length === 0 ? 'the style' : one.path.join('.')}: ${one.message}`)
      .join('; '),
  }
}

async function textAt(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

export interface HouseStyleHeld {
  style: HouseStyle
  /** The project's own rather than Tade's. */
  own: boolean
  /** Why its own could not be used, where there is one that could not. */
  problem: string | null
}

/** The style a project's work is drawn in: its own, or Tade's where it has none that reads. */
export async function houseStyleOf(home: string, project: string): Promise<HouseStyleHeld> {
  const text = await textAt(houseStylePath(home, project))
  if (text === null) return { style: TADE_STYLE, own: false, problem: null }
  const read = parseHouseStyle(text)
  if ('style' in read) return { style: read.style, own: true, problem: null }
  return { style: TADE_STYLE, own: false, problem: read.problem }
}

export interface HouseDraft {
  style: HouseStyle
  /** Which draft it is: what the person was asked about, and nothing written after it. */
  mark: string
}

const markOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12)

async function written(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const beside = `${path}.${process.pid}.new`
  await writeFile(beside, text)
  await rename(beside, path)
}

export async function writeHouseDraft(
  home: string,
  project: string,
  style: HouseStyle,
): Promise<HouseDraft> {
  const text = stringify(style)
  await written(houseDraftPath(home, project), text)
  return { style, mark: markOf(text) }
}

/** The draft waiting on the person, or null where there is none that reads. */
export async function houseDraftOf(home: string, project: string): Promise<HouseDraft | null> {
  const text = await textAt(houseDraftPath(home, project))
  if (text === null) return null
  const read = parseHouseStyle(text)
  return 'style' in read ? { style: read.style, mark: markOf(text) } : null
}

/**
 * Put a draft in use. Only the one named: the words are read, checked and
 * written from here, so a draft changed since the person saw it is refused
 * rather than put in use under their yes.
 */
export async function approveHouseDraft(
  home: string,
  project: string,
  mark: string,
): Promise<HouseStyle> {
  const text = await textAt(houseDraftPath(home, project))
  if (text === null || markOf(text) !== mark) {
    throw new Error(`that draft of ${project}'s house style is not the one there now: ask again`)
  }
  const read = parseHouseStyle(text)
  if ('problem' in read) throw new Error(`the draft does not read: ${read.problem}`)
  await written(houseStylePath(home, project), text)
  await rm(houseDraftPath(home, project), { force: true })
  return read.style
}

/** Drop a draft the person did not want. */
export async function dropHouseDraft(home: string, project: string): Promise<void> {
  await rm(houseDraftPath(home, project), { force: true })
}
