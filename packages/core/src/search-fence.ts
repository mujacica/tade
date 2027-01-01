// The search fence: what an agent's `bash` will not read the whole of.
//
// On 27 Dec an agent's `rg` was handed `$(dirname $(which blood))`, which came
// out as `/..`, and it searched the whole disk for 2 h 18 min — pulling Google
// Drive's files down on the way, while `disk_low` fired four times. A lesson
// saying "never search from root" was written that evening and nothing read it.
// So the rule is in the tool rather than in a prompt.
//
// **What is refused**: a recursive read — `rg`, `grep -r`, `find`, `fd`, `ag`,
// `ack`, `du`, `tree`, `ls -R` — whose root, once the shell has expanded it,
// is `/`, the home folder, `~/Library/CloudStorage`, `~/Library/Mobile
// Documents` or another project's folder, or a folder above any of those
// (`/Users` holds the home folder). A folder *beneath* one is fine: the agent
// can still name the path it means outright.
//
// **Declared, never sniffed**: the folders come from Tade, which knows the
// projects (`searchFenceFor`), in the agent's environment (`WORKER_ENV.fence`), and
// the harness's `bash` puts `fencePrelude` in front of the command. The prelude
// is shell functions, so the check runs *after* expansion — on what `$(…)`,
// `$HOME` and `..` actually came to, which no reading of the command line can
// know — and refuses with a sentence on standard error and status 2.
//
// It fences the agent's own command line only: a script it runs, `xargs` or
// `command rg` are not functions here. That is a fence against a slip, not a
// sandbox — Tade sandboxes nothing (`SERVER_RUNS_AS_YOU`).
//
// Pure: no I/O, no clock reads, no async. Paths arrive absolute.

import { isFullPath, isInside, PATHS_HERE, type PathStyle } from './paths.ts'

/** One folder no recursive read may start at or above, and what it is, as a phrase. */
export interface FenceEntry {
  path: string
  /** What it is, finishing "it is …": "your home folder, …". */
  is: string
}

/** The programs fenced, and whether the first word after the options is a pattern rather than a root. */
export const FENCED_PROGRAMS: Readonly<
  Record<string, { pattern: boolean; recursiveOnly?: string }>
> = {
  rg: { pattern: true },
  grep: { pattern: true, recursiveOnly: 'rR' },
  ag: { pattern: true },
  ack: { pattern: true },
  fd: { pattern: true },
  find: { pattern: false },
  du: { pattern: false },
  tree: { pattern: false },
  ls: { pattern: false, recursiveOnly: 'R' },
}

const WHOLE_DISK = 'the whole disk'
const HOME_IS =
  'your home folder, with every project in it and the cloud files a search pulls down one by one'
const CLOUD_IS =
  'where cloud drives (Google Drive, Dropbox, OneDrive) keep their files, which a search downloads one by one'
const ICLOUD_IS = 'iCloud Drive, whose files a search downloads one by one'

const trimmed = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, '') : path)

/** Whether `path` is `root` or inside it. */
export function within(path: string, root: string): boolean {
  return isInside(path, root)
}

/**
 * The fence for one agent: the whole disk, the home folder, the cloud folders
 * and every project's folder but its own. A project inside the agent's own
 * folder is left out too, or searching its own project would be refused for
 * holding another; the home folder and the cloud folders never are.
 */
export function searchFenceFor(input: {
  /** The person's home folder. */
  home: string
  /** Every project's folder, by name, absolute. */
  projects: Readonly<Record<string, string>>
  /** The agent's own project, whose folder is not fenced from it. */
  project: string | null
  /** The folders that are the agent's own: where it works. */
  own: readonly string[]
}): FenceEntry[] {
  const home = trimmed(input.home)
  const entries: FenceEntry[] = [
    { path: '/', is: WHOLE_DISK },
    { path: home, is: HOME_IS },
    { path: `${home}/Library/CloudStorage`, is: CLOUD_IS },
    { path: `${home}/Library/Mobile Documents`, is: ICLOUD_IS },
  ]
  for (const [name, root] of Object.entries(input.projects).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (name === input.project) continue
    entries.push({ path: trimmed(root), is: `the folder of the project ${name}, not this task's` })
  }
  const own = [
    ...input.own,
    ...(input.project && input.projects[input.project]
      ? [input.projects[input.project] ?? '']
      : []),
  ].filter((one) => one !== '')
  const seen = new Set<string>()
  return entries.filter((entry, at) => {
    if (seen.has(entry.path)) return false
    seen.add(entry.path)
    // Only a project's folder is ever somebody's own: the first four never are.
    return at < 4 || !own.some((mine) => within(entry.path, mine))
  })
}

/** The fence as the environment carries it (`WORKER_ENV.fence`). */
export function fenceSaid(entries: readonly FenceEntry[]): string {
  return JSON.stringify(entries.map((one) => [one.path, one.is]))
}

/**
 * The fence back out of the environment: none where none was handed. Tade
 * writes it, so one that does not read is thrown with why, never taken for no
 * fence — that would be the fence gone without a word.
 */
export function fenceIn(text: string | undefined): FenceEntry[] {
  if (!text) return []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    throw new Error(`the search fence Tade handed this agent does not read: ${String(err)}`)
  }
  if (!Array.isArray(raw)) throw new Error('the search fence Tade handed this agent is not a list')
  return raw.flatMap((one) =>
    Array.isArray(one) &&
    typeof one[0] === 'string' &&
    (one[0] === '/' || isFullPath(one[0])) &&
    typeof one[1] === 'string'
      ? [{ path: one[0], is: one[1] }]
      : [],
  )
}

/** A word as bash reads it back unchanged: single quotes, each one inside closed and reopened. */
export function shellQuoted(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`
}

/**
 * The shell functions that hold the fence, for bash, to go in front of a
 * command: one line, so an error in the command is said one line lower than
 * the agent wrote it and no more. Empty for no fence. Every root is compared by `pwd -P`, so
 * entries should be real paths (`realpath`) — the whole disk always is.
 *
 * For each fenced program: the options are skipped (after `--`, nothing is an
 * option); for a program that takes a pattern first, the first other word is
 * the pattern unless `-e`, `-f` or `--files` said where it was; every other
 * word that names an existing folder is a root; none is the current folder.
 * `grep` and `ls` are fenced only when recursive.
 */
export function fencePrelude(
  entries: readonly FenceEntry[],
  style: PathStyle = PATHS_HERE,
): string {
  if (entries.length === 0) return ''
  // On Windows a folder is compared as Git Bash's `pwd -W` says it, `C:/work`,
  // and without case. Its `/` is Git's own folder; a drive is a whole disk.
  const windows = style === 'windows'
  const at = (path: string) =>
    windows ? trimmed(path.replaceAll('\\', '/')).toLowerCase() : trimmed(path)
  const list = entries.flatMap((one) => [shellQuoted(at(one.path)), shellQuoted(one.is)])
  const fns = Object.entries(FENCED_PROGRAMS).map(
    ([name, how]) =>
      `${name}(){ __tade_fence ${name} ${how.pattern ? 1 : 0} ${shellQuoted(how.recursiveOnly ?? '')} "$@" && command ${name} "$@"; }`,
  )
  return `${[
    `__tade_fenced=(${list.join(' ')})`,
    [
      '__tade_fence(){',
      'local t=$1 s=$2 only=$3 a d e i ends=0 deep=1 roots=(); shift 3;',
      '[ -n "$only" ] && deep=0;',
      'for a in "$@"; do',
      'if [ $ends = 0 ]; then case $a in',
      '--) ends=1; continue;;',
      '-e|-f|--regexp|--regexp=*|--file|--file=*|--files) s=0;;',
      '--recursive|--dereference-recursive) deep=1;;',
      '--*) ;;',
      '-*) [ -n "$only" ] && case ${a#-} in *[$only]*) deep=1;; esac;;',
      'esac; case $a in -?*) continue;; esac; fi;',
      'if [ $s = 1 ]; then s=0; continue; fi;',
      '[ -d "$a" ] && roots+=("$a");',
      'done;',
      '[ $deep = 1 ] || return 0;',
      '[ ${#roots[@]} -gt 0 ] || roots=(.);',
      'for a in "${roots[@]}"; do',
      // `$(dirname /x)/..` is `//..`, which bash's `pwd -P` says as `//`: 27 Dec's own command.
      ...(windows
        ? [
            'd=$(cd -P -- "$a" 2>/dev/null && { [ "$(pwd -P)" = / ] && echo / || pwd -W; }) || continue;',
            // A short name (`RUNNER~1`) is the same folder by another name.
            '[[ $d == *~* ]] && d=$(cygpath -ml -- "$d"); d=${d,,}; d=${d%/}; [[ -z $d || $d == ?: ]] && d=/;',
          ]
        : [
            'd=$(cd -- "$a" 2>/dev/null && pwd -P) || continue; while [[ $d == //* ]]; do d=${d#/}; done;',
          ]),
      'for ((i=0; i<${#__tade_fenced[@]}; i+=2)); do e=${__tade_fenced[i]};',
      `if [ "$e" = "$d" ]; then printf 'Tade refused a recursive %s from %s: it is %s. Name the folder you mean beneath it.\\n' "$t" "$d" "\${__tade_fenced[i+1]}" >&2; return 2;`,
      `elif [ "$d" != / ] && [[ $e == "$d"/* ]]; then printf 'Tade refused a recursive %s from %s: it holds %s, %s. Name the folder you mean beneath it.\\n' "$t" "$d" "$e" "\${__tade_fenced[i+1]}" >&2; return 2; fi;`,
      'done; done; return 0; }',
    ].join(' '),
    ...fns,
  ].join('; ')}\n`
}
