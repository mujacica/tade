import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import { forgetOldPictures, runProgram } from '@tade/core'

// Pictures at an agent's own box, in a lane Tade draws itself: a screenshot dropped on it (a
// terminal types the file's path, as a paste) or on the clipboard when ctrl+v is pressed. Since
// agents run on Pi Durable the lane's box is Tade's own (`input.ts`), and nothing in it read a
// picture: a dropped path went to the model as words about a file, and ctrl+v did nothing at all.
//
// So a picture is **attached**, as on the orchestrator's line: named over the box (`▣ shot.png`),
// taken off again with ctrl+c's clear, and sent with the next words — copied into this run's own
// folder (`attachments`, beside its launch file and the pictures Tade sends it, kept a week) and
// named on a line of its own under them, `[picture: <path>]`, exactly as `promptWithImages`
// names one: the agent's read tool opens it, and its record shows it as a picture
// (`withoutPictures`), so the window, away and the app draw it as a thumbnail.

/** The kinds the agent's read tool opens as a picture, by extension. */
const PICTURES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])

/** A picture past this is not attached: no model takes one so large. */
export const LANE_PICTURE_MOST = 20 * 1024 * 1024

/** How long the clipboard is waited for: somebody pressed ctrl+v and is watching. */
const CLIPBOARD_MS = 3_000

/** Whether a path names a picture the agent can open, by its extension. */
export function isPicturePath(path: string): boolean {
  return PICTURES.has(extname(path).toLowerCase())
}

/**
 * The pictures a paste is made of, where that is all it is: one path or several, as a terminal
 * types the files dropped on it — quoted, or with `\ ` before a space — each an existing picture.
 * Null for anything else, which is words and pasted as words.
 */
export function picturesPasted(
  text: string,
  exists: (path: string) => boolean = (path) => existsSync(path),
): string[] | null {
  const words = shellWords(text.trim())
  if (words.length === 0) return null
  const paths = words.map((word) => (word.startsWith('file://') ? decodeURI(word.slice(7)) : word))
  return paths.every((path) => isAbsolute(path) && isPicturePath(path) && exists(path))
    ? paths
    : null
}

/** The words of a line as a shell reads them: `\ ` and quotes keep a space inside a word. */
export function shellWords(text: string): string[] {
  const words: string[] = []
  let word = ''
  let quote: '"' | "'" | null = null
  let started = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i] ?? ''
    if (quote) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"' && i + 1 < text.length) word += text[++i]
      else word += char
    } else if (char === '"' || char === "'") {
      quote = char
      started = true
    } else if (char === '\\' && i + 1 < text.length) {
      word += text[++i]
      started = true
    } else if (/\s/.test(char)) {
      if (started || word) words.push(word)
      word = ''
      started = false
    } else {
      word += char
    }
  }
  if (started || word) words.push(word)
  return words
}

/**
 * The words to send with what was attached: each copied into `folder` under a name of its own
 * (never a path somebody else can change under it, and a week's keeping as Tade's own pictures
 * have), named under the words as `promptWithImages` names one. One gone since it was attached is
 * said rather than dropped.
 */
export function withAttached(words: string, attached: readonly string[], folder: string): string {
  if (attached.length === 0) return words
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  forgetOldPictures(folder, Date.now())
  const named: string[] = []
  const gone: string[] = []
  for (const path of attached) {
    const ext = extname(path).toLowerCase().replace('.jpeg', '.jpg')
    const kept = join(folder, `${randomUUID()}${ext}`)
    try {
      copyFileSync(path, kept)
      named.push(kept)
    } catch {
      gone.push(basename(path))
    }
  }
  const lost =
    gone.length === 0 ? '' : `\n\n(Also attached, but gone before it went: ${gone.join(', ')}.)`
  return `${words}${lost}${named.length === 0 ? '' : `\n\n${named.map((path) => `[picture: ${path}]`).join('\n')}`}`
}

/**
 * Whether a picture may be attached: one that is there, a picture, and not past
 * `LANE_PICTURE_MOST`. The reason in words where it may not, null where it may.
 */
export function attachRefused(path: string): string | null {
  if (!isPicturePath(path)) return `${basename(path)} is not a picture`
  try {
    const size = statSync(path).size
    if (size === 0) return `${basename(path)} is empty`
    if (size > LANE_PICTURE_MOST) return `${basename(path)} is over 20 MB`
  } catch {
    return `${basename(path)} is not there`
  }
  return null
}

/**
 * The picture on the clipboard, saved into `folder` as a PNG; null where there is none. A picture
 * file copied in Finder is that file. macOS needs nothing installed (AppleScript writes the
 * clipboard's PNG out); Linux asks wl-paste, then xclip. Never throws: a clipboard that could not
 * be read has no picture on it.
 */
export async function clipboardPicture(
  folder: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  if (platform !== 'darwin' && platform !== 'linux') return null
  const run = async (command: string, args: string[]) =>
    (await runProgram(command, args, { timeoutMs: CLIPBOARD_MS }).catch(() => null)) ?? {
      code: 1,
      stdout: '',
    }
  if (platform === 'darwin') {
    const copied = await run('osascript', ['-e', 'POSIX path of (the clipboard as «class furl»)'])
    const file = copied.stdout.trim()
    if (copied.code === 0 && isAbsolute(file) && attachRefused(file) === null) return file
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const path = join(folder, `clipboard-${randomUUID()}.png`)
  const said = JSON.stringify(path)
  const saved =
    platform === 'darwin'
      ? (
          await run('osascript', [
            '-e',
            `set f to open for access (POSIX file ${said}) with write permission`,
            '-e',
            'try',
            '-e',
            'write (the clipboard as «class PNGf») to f',
            '-e',
            'on error',
            '-e',
            'close access f',
            '-e',
            'error number -1',
            '-e',
            'end try',
            '-e',
            'close access f',
          ])
        ).code === 0
      : (await run('sh', ['-c', `wl-paste --type image/png > '${path}'`])).code === 0 ||
        (await run('sh', ['-c', `xclip -selection clipboard -t image/png -o > '${path}'`])).code ===
          0
  try {
    if (saved && statSync(path).size > 0) return path
  } catch {
    // Nothing was written.
  }
  rmSync(path, { force: true })
  return null
}

/** The clipboard's text, for ctrl+v with no picture on it; '' where there is none or it could not be read. */
export async function clipboardWords(
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  const ask =
    platform === 'darwin'
      ? (['pbpaste', []] as const)
      : platform === 'linux'
        ? ([
            'sh',
            ['-c', 'wl-paste --no-newline 2>/dev/null || xclip -selection clipboard -o'],
          ] as const)
        : null
  if (ask === null) return ''
  const env = { ...process.env, LC_ALL: 'en_US.UTF-8' }
  const ran = await runProgram(ask[0], [...ask[1]], { timeoutMs: CLIPBOARD_MS, env }).catch(
    () => null,
  )
  return ran?.code === 0 ? ran.stdout : ''
}

/**
 * Where a lane keeps what is attached at its box: its run's own folder, the one Tade writes the
 * pictures it sends into (`DurableAdapter.filesDir`, `<hash>` beside `<hash>.launch.json`), so
 * `keptPicture` reads them back for a thumbnail and `forgetRuns` takes them with the run.
 */
export function picturesFolder(launchPath: string): string | undefined {
  if (!launchPath.endsWith('.launch.json')) return undefined
  return join(launchPath.slice(0, -'.launch.json'.length), 'attachments')
}
