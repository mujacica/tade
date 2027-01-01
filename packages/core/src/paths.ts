// Whether a path is in a folder: the one check, for macOS, Linux and Windows.
//
// `path.startsWith(root + '/')` decided this in some forty places, among them
// what an agent may write without asking. On Windows it is wrong both ways: a
// path there has `\`, a drive letter and no case, so a file in the folder is
// refused, and a check that keeps an agent *out* of a folder keeps it out of
// nothing. `biome/no-path-prefix.grit` refuses the old form.
//
// **By the names alone.** Links are not followed and the disk is not asked, so
// whoever decides what may be touched hands over real paths (`realPath`).
// On macOS and Linux names are compared as written, so those callers resolve
// `..` first, as they always have; on Windows `..` is resolved here.
//
// **What cannot be placed on Windows is in no folder**: `C:x` and `\x`, which
// depend on where a process stands, a device (`\\.\x`), and a name with a `:`
// in it, which is another stream of a file.
//
// No import, Node's included: `policy.ts` and the window's drawing both use it.

/** How a machine writes a path. Repository paths, and every path git prints, are `posix` anywhere. */
export type PathStyle = 'posix' | 'windows'

/** How this machine writes one. */
export const PATHS_HERE: PathStyle =
  (globalThis as { process?: { platform?: string } }).process?.platform === 'win32'
    ? 'windows'
    : 'posix'

interface Placed {
  /** The drive, or a share: `c:`, `\\server\share`. */
  disk: string
  names: string[]
}

/** A name as Windows compares it. Both cases, so that `K` (Kelvin) is not `k`, nor `ß` `ss`. */
const folded = (name: string): string => `${name.toLowerCase()}\0${name.toUpperCase()}`

/** A Windows path taken apart, or null where it cannot be placed. */
function placed(path: string): Placed | null {
  let text = path.replaceAll('/', '\\')
  const long = /^\\\\\?\\(?:(UNC)\\)?/i.exec(text)
  if (long) text = (long[1] ? '\\\\' : '') + text.slice(long[0].length)
  const drive = /^([a-z]:)(?:\\|$)/i.exec(text)
  const share = /^\\\\([^\\.?][^\\]*)\\([^\\]+)(?:\\|$)/.exec(text)
  // `C:` alone is wherever the process stands on that drive.
  if ((!drive && !share) || text.length === 2) return null
  const disk = drive ? drive[1] : `\\\\${share?.[1]}\\${share?.[2]}`
  const names: string[] = []
  for (const said of text.slice((drive ?? share)?.[0].length).split('\\')) {
    if (said === '' || said === '.') continue
    if (said === '..') {
      names.pop()
      continue
    }
    // Windows drops these from the end of a name: `.env.` opens `.env`.
    const name = said.replace(/[. ]+$/, '')
    if (name === '' || name.includes(':')) return null
    names.push(name)
  }
  return { disk: folded(disk ?? ''), names }
}

/**
 * What is left of `path` below `root`, with `/` between names: empty for the
 * root itself, null where it is not in it.
 */
export function under(path: string, root: string, style: PathStyle = PATHS_HERE): string | null {
  if (style === 'windows') {
    const [at, from] = [placed(path), placed(root)]
    if (at === null || from === null || at.disk !== from.disk) return null
    if (from.names.some((name, i) => folded(at.names[i] ?? '') !== folded(name))) return null
    return at.names.slice(from.names.length).join('/')
  }
  if (path === root) return ''
  if (root === '') return null
  const folder = root.replace(/\/+$/, '')
  if (path === folder) return ''
  // biome-ignore lint/plugin: the one check every other goes through
  return path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null
}

/** Whether `path` is `root` or anywhere in it. */
export const isInside = (path: string, root: string, style: PathStyle = PATHS_HERE): boolean =>
  under(path, root, style) !== null

/** Whether `path` is in `root` and is not `root` itself. */
export const isBelow = (path: string, root: string, style: PathStyle = PATHS_HERE): boolean =>
  (under(path, root, style) ?? '') !== ''

/**
 * A path with `/` between names, as git, `sh`, the journal and a reader have it
 * on every machine. Only a file being opened is named the system's own way.
 */
export const slashed = (path: string, style: PathStyle = PATHS_HERE): string =>
  style === 'windows' ? path.replaceAll('\\', '/') : path

/** Whether a folder is a whole disk: `/`, `C:\`, a share. */
export const isWholeDisk = (path: string, style: PathStyle = PATHS_HERE): boolean =>
  style === 'windows' ? placed(path)?.names.length === 0 : /^\/+$/.test(path)

/** Whether a path says where it is by itself: from `/`, or from a drive or a share. */
export const isFullPath = (path: string, style: PathStyle = PATHS_HERE): boolean =>
  style === 'windows' ? placed(path) !== null : path.startsWith('/')

/** A path as a person reads it: `~` for their home folder. As it is where the home is a whole disk. */
export function withTilde(path: string, home: string, style: PathStyle = PATHS_HERE): string {
  const rest = home === '' || isWholeDisk(home, style) ? null : under(path, home, style)
  return rest === null ? path : rest === '' ? '~' : `~/${rest}`
}

/** A path as Git Bash writes it, as Windows does: `/c/work` is `C:\work`. Any other is unchanged. */
export const fromGitBash = (path: string): string =>
  path
    .replace(/^\/([a-z])(?=\/|$)/i, (_, drive: string) => `${drive.toUpperCase()}:`)
    .replace(/^([A-Z]:)$/, '$1\\')

/** Whether any name in a path may be another's short form (`PROGRA~1`), which only the disk can tell. */
export const hasShortName = (path: string): boolean =>
  path.split(/[\\/]/).some((name) => /~\d+(?:\.|$)/.test(name))
