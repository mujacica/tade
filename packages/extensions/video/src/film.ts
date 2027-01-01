import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// A film as its agent writes it: `film.json`, which is what is said, scene by
// scene, and `index.html` beside it, which is what is seen. Everything else in
// the folder is made from those two.

/** What a film can be, each with its pattern in the skill. */
export const KINDS = ['product-demo', 'walkthrough', 'explainer', 'presentation'] as const
export type FilmKind = (typeof KINDS)[number]

export interface Scene {
  id: string
  /** What is said, as the captions show it. */
  say: string
  /** Seconds of quiet before its first word. */
  gap: number
}

export interface Film {
  title: string
  kind: FilmKind
  scenes: Scene[]
  /** Seconds after the last word. */
  tail: number
  voice: string
  speed: number
  /** How a name is said where its letters mislead: what is written, then what is spoken. */
  said: [string, string][]
  /** Whether the words are drawn in the picture, or only in the file beside it. */
  captions: 'picture' | 'beside'
  /** The second its poster is taken at; the first scene's last word where null. */
  poster: number | null
}

/** One scene is one clip, and the voice reads about this much in one breath of its model. */
export const SAY_MOST = 400
export const VOICE = 'af_heart'
export const SPEED = 0.92

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const within = (value: unknown, unset: number, least: number, most: number, what: string) => {
  if (value === undefined) return unset
  if (typeof value !== 'number' || !(value >= least && value <= most))
    throw new Error(`film.json: ${what} is a number from ${least} to ${most}`)
  return value
}

/** A film out of `film.json`'s words, or a throw that says what to put right. */
export function filmFrom(written: string, unset: { voice?: string; speed?: number } = {}): Film {
  let read: unknown
  try {
    read = JSON.parse(written)
  } catch (err) {
    throw new Error(`film.json is not JSON: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (typeof read !== 'object' || read === null || Array.isArray(read))
    throw new Error('film.json holds one object: title, kind and scenes')
  const film = read as Record<string, unknown>
  const title = text(film.title)
  if (title === '') throw new Error('film.json: a film has a title')
  const kind = KINDS.find((one) => one === film.kind)
  if (!kind) throw new Error(`film.json: kind is one of ${KINDS.join(', ')}`)
  if (!Array.isArray(film.scenes) || film.scenes.length === 0)
    throw new Error('film.json: scenes is a list, each with an id and what it says')
  const ids = new Set<string>()
  const scenes = film.scenes.map((one: Record<string, unknown> | null, n): Scene => {
    const id = text(one?.id)
    if (!/^[a-z][a-z0-9-]*$/.test(id))
      throw new Error(`film.json: scene ${n + 1} needs an id of small letters, like "cost"`)
    if (ids.has(id)) throw new Error(`film.json: two scenes are called ${id}`)
    ids.add(id)
    const say = text(one?.say).replace(/\s+/g, ' ')
    if (!/[a-z0-9]/i.test(say)) throw new Error(`film.json: scene ${id} says nothing`)
    if (say.length > SAY_MOST)
      throw new Error(
        `film.json: scene ${id} says ${say.length} letters, and one scene says ${SAY_MOST} at most: make it two`,
      )
    return { id, say, gap: within(one?.gap, n === 0 ? 0.6 : 0.9, 0.5, 10, `scene ${id}'s gap`) }
  })
  const said = Object.entries((film.said ?? {}) as Record<string, unknown>).map(
    ([from, to]): [string, string] => {
      if (from.trim() === '' || text(to) === '')
        throw new Error('film.json: said is what is written, and what is spoken for it')
      return [from, text(to)]
    },
  )
  const voice = text(film.voice) || unset.voice || VOICE
  // Kokoro's own names: the language, then who. Only English is spoken here.
  if (!/^[ab][fm]_[a-z]+$/.test(voice))
    throw new Error(`film.json: ${voice} is not an English voice of Kokoro's, like ${VOICE}`)
  return {
    title,
    kind,
    scenes,
    voice,
    said,
    tail: within(film.tail, 2, 0.5, 20, 'tail'),
    speed: within(film.speed, unset.speed ?? SPEED, 0.7, 1.3, 'speed'),
    captions: film.captions === 'beside' ? 'beside' : 'picture',
    poster: film.poster === undefined ? null : within(film.poster, 0, 0, 36_000, 'poster'),
  }
}

/** What the sound of a film is made from: the same answer is the same sound. */
export function voiceKey(film: Film): string {
  const { scenes, tail, voice, speed, said, captions } = film
  return createHash('sha256')
    .update(JSON.stringify({ scenes, tail, voice, speed, said, captions }))
    .digest('hex')
}

/** Where everything of a film is, from its folder: `<film>.scenes`. */
export function filmPaths(folder: string) {
  return {
    folder,
    /** The film without its ending: `.mp4`, `.jpg` and `.vtt` go on it. */
    stem: folder.replace(/\.scenes$/, ''),
    script: join(folder, 'film.json'),
    page: join(folder, 'index.html'),
    words: join(folder, 'words.js'),
    voice: join(folder, 'voice.json'),
    looked: join(folder, 'looked.json'),
  }
}

async function field(path: string, name: string): Promise<unknown> {
  if (!existsSync(path)) return null
  return (JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>)[name] ?? null
}

/** What the picture is made from, so stills taken of an older one are known for it. */
export async function pageKey(folder: string): Promise<string> {
  const at = filmPaths(folder)
  const hash = createHash('sha256')
  for (const path of [at.page, at.words]) hash.update(await readFile(path))
  return hash.digest('hex')
}

/** What is still to be done before the picture can be drawn, in words, or null. */
export async function notSpoken(film: Film, folder: string): Promise<string | null> {
  const at = filmPaths(folder)
  if (!existsSync(at.page)) return `there is no index.html in ${folder}: write the scenes first`
  const spoken = await field(at.voice, 'key')
  if (spoken === null) return 'its voice is not made yet: run video_voice first'
  return spoken === voiceKey(film)
    ? null
    : 'film.json changed since its voice was made: run video_voice again'
}

/** Why it may not be rendered yet: nobody looked at it as it now is. Null where somebody did. */
export async function notLooked(folder: string): Promise<string | null> {
  return (await field(filmPaths(folder).looked, 'key')) === (await pageKey(folder))
    ? null
    : 'its stills were not looked at since it last changed: run video_look, and look at every one'
}
