import { accessSync, constants, realpathSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { namesFile } from './which.ts'

// Which Node to write into anything that outlives this moment.
//
// `process.execPath` is the file this process started from, resolved through
// every link: Homebrew's `/opt/homebrew/bin/node` leads to
// `Cellar/node/26.14.0_2/bin/node`, and `brew upgrade node` deletes that
// folder. Everything Tade wrote it into broke at once — every running Claude
// Code agent's hooks (`PreToolUse:Bash hook failed … No such file or
// directory`), its tool server, a stored lane's relaunch line — and a reload
// of Tade was the only way out, twice in one afternoon.
//
// So a hook, an MCP server, a lane's launch line, the reaper, a key helper:
// anything that is run again later names a path that survives a keg upgrade,
// pointing at the Node running now. First the link Homebrew keeps for the
// formula whatever its version (`/opt/homebrew/opt/node/bin/node`), then a
// `node` on PATH that is a link to this very file. Only where nothing
// stabler exists is it `process.execPath`, which is what it always was.
//
// A path the process runs on its own *now* — a child spawned and waited for —
// may keep `process.execPath`: it cannot go stale between asking and using.

/**
 * The link Homebrew keeps for a file inside a keg: `<prefix>/Cellar/<formula>/
 * <version>/<rest>` is `<prefix>/opt/<formula>/<rest>`, which every upgrade
 * moves to the new version. Null for a path in no keg.
 */
export function kegLink(path: string): string | null {
  const keg = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/(.+)$/.exec(path)
  return keg ? `${keg[1]}/opt/${keg[2]}/${keg[3]}` : null
}

/**
 * The Node to write into what is run again later: the first path that leads
 * to this one and survives its version folder being removed, or `execPath`
 * where nothing does. Where `execPath` is already gone — Node was upgraded
 * under this process — the keg's link, or the `node` on PATH, is the Node
 * there is now, and better than a file that is not there.
 */
export function lastingNode(
  execPath: string = process.execPath,
  env: { PATH?: string } = process.env,
): string {
  const key = `${execPath}\0${env.PATH ?? ''}`
  const known = remembered.get(key)
  if (known !== undefined) return known
  const found = look(execPath, env)
  // A gone execPath is not remembered: what is installed may still settle.
  if (found !== execPath || runnable(execPath)) remembered.set(key, found)
  return found
}

const remembered = new Map<string, string>()

function look(execPath: string, env: { PATH?: string }): string {
  const real = realOf(execPath)
  const link = kegLink(real ?? execPath)
  const onPath = (env.PATH ?? '')
    .split(delimiter)
    .filter((dir) => dir !== '')
    .map((dir) => join(dir, 'node'))
  const candidates = [...(link ? [link] : []), ...onPath]
  for (const candidate of candidates) {
    if (!runnable(candidate)) continue
    // Gone: whatever runs now is the Node there is.
    if (real === null) return candidate
    // A link that leads here, and is not the versioned file itself.
    if (candidate !== real && realOf(candidate) === real) return candidate
  }
  return execPath
}

/**
 * Whether the Node this process started from is still on disk. False after a
 * package manager replaced it: this process runs on, and anything that names
 * the old file does not.
 */
export function nodeStillThere(execPath: string = process.execPath): boolean {
  return runnable(execPath)
}

/**
 * A command written down earlier, made runnable again where it was a file in
 * a keg that has since been upgraded away: the keg's link in its place. Every
 * other command is handed back as it was.
 */
export function revivedCommand(command: string): string {
  if (!namesFile(command) || runnable(command)) return command
  const link = kegLink(command)
  return link && runnable(link) ? link : command
}

/** What the file system answers for a path that leads to no Node to run: none there, or not ours. */
const NOT_A_NODE = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'])

/** Where a path leads, or null where it leads nowhere; any other failure throws. */
function realOf(path: string): string | null {
  try {
    return realpathSync(path)
  } catch (err) {
    if (NOT_A_NODE.has((err as NodeJS.ErrnoException).code ?? '')) return null
    throw err
  }
}

/** Whether a file is there to run; any failure but its not being one throws. */
function runnable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch (err) {
    if (NOT_A_NODE.has((err as NodeJS.ErrnoException).code ?? '')) return false
    throw err
  }
}
