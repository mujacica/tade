import { type Dirent, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { Config, OtherFolders } from './config.ts'
import { allowedTo } from './given.ts'
import { documentsDir, expandHome, runtimeDir, taskDir } from './home.ts'
import { accountSaid, hasLinks, type Linking } from './links.ts'
import { accountDir } from './own-sign-in.ts'

// Which folders an agent of a linked project (`links.ts`) has no business in.
//
// An agent runs as the person, so by itself it can read all they can: another
// company's project, every key in Tade's `config.yaml`, another account's
// folder, and the shell files a variable kept from it (`given.ts`) is set in.
// `projects.<name>.other_folders` says what becomes of that: `report`, the
// default, stops nothing and writes down what was reached for; `block`, which
// only the person turns on, refuses it; `off` does neither.
//
// **By where a file really is**, links followed, so a link in the project's
// own folder is no way round.
//
// **The deeper path wins**, whoever names it: its own worktree is open inside
// Tade's home, and another project's folder is kept inside its own.
//
// This says which. How it is held is the machine's: `folder-block.ts` in the
// durable harness, on macOS alone. On Linux nothing is blocked and nothing
// reported, and that is said (`foldersSaid`).

/** What a kept place is, for the person who reads that it was reached for. */
export const PLACE_KINDS = ['project', 'home', 'account', 'startup', 'web'] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]

export interface KeptPlace {
  kind: PlaceKind
  /** Whose, or which: a project, an account, a shell's file. */
  name: string
  path: string
}

export interface OpenPlace {
  path: string
  write: boolean
}

export interface Folders {
  kept: KeptPlace[]
  /** What of those is its own all the same, or allowed by the person. */
  open: OpenPlace[]
  /** Tade's own web page on this machine, which asks nobody here to log in. */
  ports: number[]
  /** Other projects this one's folder, or the person's home, is inside of: they cannot be kept from it. */
  around: string[]
}

/** What a shell reads as it starts and ends, where a variable is commonly set, and the file Tade moves keys into. */
export const STARTUP_FILES = [
  '.zshenv',
  '.zprofile',
  '.zshrc',
  '.zlogin',
  '.zlogout',
  '.bashrc',
  '.bash_profile',
  '.bash_login',
  '.bash_logout',
  '.profile',
  '.config/fish',
  '.config/tade/env',
] as const

/** What becomes of an agent reaching outside its project. A project with no links is left as it was. */
export function otherFolders(config: Linking, project: string): OtherFolders {
  return hasLinks(config, project) ? (config.projects[project]?.other_folders ?? 'report') : 'off'
}

/** Whether a path is a folder or in it. */
export const isWithin = (path: string, root: string): boolean =>
  path === root || path.startsWith(root === '/' ? root : `${root}/`)

/** Where a path really is, links followed; of one that is not there, as far as it is. */
export function realPath(path: string): string {
  const at = resolve(expandHome(path))
  try {
    // The native one says a name's real case where the disk ignores case.
    return realpathSync.native(at)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === undefined) throw err
    const up = dirname(at)
    return up === at ? at : join(realPath(up), basename(at))
  }
}

/** A file's words, or null where it cannot be read as one. */
function wordsAt(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === undefined) throw err
    return null
  }
}

/** Where else a repository is checked out: git's own list, wherever each was made. */
export function worktreesOf(root: string): string[] {
  const list = join(root, '.git', 'worktrees')
  let names: string[]
  try {
    names = readdirSync(list)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === undefined) throw err
    return []
  }
  return names.flatMap((name) => {
    const at = wordsAt(join(list, name, 'gitdir'))?.trim()
    return at ? [dirname(resolve(list, name, at))] : []
  })
}

/** How far into a startup folder links are looked for: fish reads `conf.d` and `functions`, no deeper. */
const LINKS_DEEP = 3

/**
 * The links in a folder. A dotfiles manager often links each file by itself, so where the folder
 * really is does not say where they are.
 */
function linksIn(dir: string, deep = LINKS_DEEP): string[] {
  let entries: Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (err) {
    // Not there, or a file.
    if ((err as NodeJS.ErrnoException).code === undefined) throw err
    return []
  }
  return entries.flatMap((entry) => {
    const at = join(dir, entry.name)
    const link = entry.isSymbolicLink()
    const more = (link || entry.isDirectory()) && deep > 1 ? linksIn(at, deep - 1) : []
    return link ? [at, ...more] : more
  })
}

export interface FoldersOf {
  /** Tade's home. */
  home: string
  /** The person's. */
  person: string
  project: string
  task?: string
  cwd: string
  /** The account it runs as, null for the own sign-in. */
  account: string | null
  /** More of Tade's own that is kept from it: its sockets. */
  kept?: readonly string[]
  /** More that is its own: its account's folder. */
  own?: readonly string[]
  /** What it may read and not write: its skills, the program its tools run in. */
  open?: readonly string[]
}

/** As it is named and as it really is: a rule for the second alone leaves the link to be replaced. */
const both = (path: string): string[] => [...new Set([resolve(expandHome(path)), realPath(path)])]

/** What of this machine an agent is kept from, and what in there is its own. Read as things are now. */
export function foldersOf(config: Config, of: FoldersOf): Folders {
  const { home, person, project } = of
  const root = config.projects[project]?.root ?? of.cwd
  const inside = [person, root, of.cwd].map(realPath)
  const around = new Set<string>()
  const kept: KeptPlace[] = []
  const keep = (kind: PlaceKind, name: string, ...paths: string[]) => {
    for (const path of paths.flatMap(both)) kept.push({ kind, name, path })
  }

  for (const [name, other] of Object.entries(config.projects)) {
    if (name === project) continue
    for (const at of [other.root, ...worktreesOf(other.root)]) {
      const real = realPath(at)
      if (!inside.some((one) => isWithin(one, real))) keep('project', name, at)
      // A worktree of theirs that is this one's own folder is this one's.
      else if (at === other.root) around.add(name)
    }
  }
  // The config by itself too: it may be a link to somewhere else.
  const tades = [home, join(home, 'config.yaml'), runtimeDir(home), ...(of.kept ?? [])]
  keep('home', "Tade's own files", ...tades)
  for (const [name, account] of Object.entries(config.accounts))
    if (name !== of.account && account.kind === 'subscription')
      keep('account', name, accountDir(home, name, account))
  if (of.account !== null)
    keep(
      'account',
      accountSaid(config, null),
      join(person, '.claude'),
      join(person, '.claude.json'),
    )
  keep('account', 'pi', join(person, '.pi', 'agent', 'auth.json'))
  const allowed = allowedTo(config, project, 'folders')
  const through = allowed.flatMap(both)
  for (const file of STARTUP_FILES) {
    const at = join(person, file)
    keep('startup', `~/${file}`, at)
    for (const link of linksIn(at)) {
      const real = realPath(link)
      const named = [link, join(realPath(dirname(link)), basename(link))]
      // Let through with its folder: then it is only not kept, never opened, since an agent that may
      // write in the folder could put a link there to anything.
      if (named.some((one) => through.some((open) => isWithin(one, open)))) continue
      // A link to what the project itself is in would keep it from its own.
      if (!inside.some((one) => isWithin(one, real))) keep('startup', `~/${file}`, real)
    }
  }

  // Never read out of a file of its own, as a worktree's `.git` is: it could name anything there.
  const own = [root, of.cwd, documentsDir(home, project), ...(of.own ?? [])]
  if (of.task) own.push(taskDir(home, of.task))
  const open = [
    ...[...own, ...allowed].map((path) => ({ path, write: true })),
    ...(of.open ?? []).map((path) => ({ path, write: false })),
  ].flatMap(({ path, write }) => both(path).map((at) => ({ path: at, write })))

  const { port } = config.surfaces.web
  // The home network's door is the port after (`web/src/surface.ts`).
  return { kept, open, ports: port < 65_535 ? [port, port + 1] : [port], around: [...around] }
}

/** Which kept place a path is in: the deepest. */
export function placeOf(folders: Folders, path: string): KeptPlace | null {
  return folders.kept
    .filter((one) => isWithin(path, one.path))
    .reduce<KeptPlace | null>(
      (best, one) => (best && best.path.length >= one.path.length ? best : one),
      null,
    )
}

/** Whether this machine can hold an agent to its folders, or report on it. */
export const foldersHeldOn = (platform: NodeJS.Platform): boolean => platform === 'darwin'

/** What becomes of a project's agents reaching elsewhere, in words that promise no more than is done. */
export function foldersSaid(config: Linking, project: string, platform: NodeJS.Platform): string {
  const what =
    "other projects' folders, Tade's own files with the keys in them, other accounts' folders and your shell's startup files"
  const mode = otherFolders(config, project)
  if (!foldersHeldOn(platform))
    return `${project}'s agents can read ${what}: nothing is blocked or reported on this machine, since only macOS can so far.`
  if (mode === 'off') return `${project}'s agents can read ${what}, and it is not reported.`
  return mode === 'block'
    ? `${project}'s agents are blocked from ${what}.`
    : `${project}'s agents can still read ${what}: it is only reported, and nothing is stopped until you turn blocking on with \`tade links folders ${project} block\`.`
}
