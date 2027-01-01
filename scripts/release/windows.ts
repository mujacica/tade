import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { type Archive, fetched, TAR } from './archive.ts'
import { ROOT } from './repo.ts'

// What the folder has on Windows besides Node and the package, where a machine
// comes with none of it: Git, with the bash an agent's commands run in;
// ripgrep, which agents are told to search with; and Tade's own program.
//
//   <out>/git/                                    Git for Windows, less `LEFT_OUT`
//   <out>/bin/rg.exe                              ripgrep, beside Node
//   <out>/bin/tade.cmd                            the command
//   <out>/tade/native/windows/bin/tade-windows.exe  where `WINDOWS_HELPER` looks
//
// `appPath` (`packages/cli/src/app-path.ts`) puts `bin` and `git/cmd` last on
// the PATH, and `gitBash` (`packages/core/src/shells.ts`) looks in `git` last,
// so what the person has installed themselves is used first.

/**
 * Git for Windows, in the one form of it plain `tar` opens; the portable one is
 * 7-Zip's. Moving it is this, then `scripts/licences/git-for-windows.txt`, which
 * names the version and source of every package in `etc/package-versions.txt`
 * but `NOT_KEPT`, then `git-source.ts --pin`.
 */
export const GIT_VERSION = '2.56.1.2'
const GIT: Archive = {
  url: `https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/Git-${GIT_VERSION}-64-bit.tar.bz2`,
  sha256: '72af905d9b890c0d3f9d5107dad790cc9a6218d9fd66514556cb790e5ea91875',
}

/** Moving it is this, then `scripts/licences/ripgrep.txt`, with every crate it is built with. */
export const RIPGREP_VERSION = '16.0.0'
const RIPGREP: Archive = {
  url: `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/ripgrep-${RIPGREP_VERSION}-x86_64-pc-windows-msvc.zip`,
  sha256: 'f418ae83e63046a94a7b5f3a44bf3a169f66e689164856ecee02547131c73931',
}

/** Links to `/proc`, which the MSYS runtime answers itself and a copied folder would lose. */
const LINKS = ['dev/fd', 'dev/stdin', 'dev/stdout', 'dev/stderr', 'etc/mtab']

/** What is in Git for Windows and not in the folder. A `*` stands for anything in a name. */
export const LEFT_OUT: readonly string[] = [
  // Microsoft's, under terms that let nobody pass it on. Git's sign-in needs it
  // only for Windows' own account broker, which `SETTINGS` has off.
  'ucrt64/bin/msalruntime.dll',
  // Copies of the ones in `ucrt64/bin`, which Git puts on the PATH; MinGit has none either.
  'ucrt64/libexec/git-core/*.dll',
  // Git's own windows, and what draws them.
  'git-bash.exe',
  'git-cmd.exe',
  'cmd/git-gui.exe',
  'cmd/gitk.exe',
  'ucrt64/bin/gitk*',
  'ucrt64/bin/tcl*',
  'ucrt64/bin/tk*',
  'ucrt64/bin/wish*',
  'ucrt64/lib/tcl*',
  'ucrt64/lib/tk*',
  'ucrt64/lib/reg*',
  'ucrt64/lib/thread*',
  'ucrt64/bin/sqlite3_analyzer.sh',
  'ucrt64/libexec/git-core/git-citool*',
  'ucrt64/libexec/git-core/git-gui*',
  'ucrt64/share/git-gui',
  'usr/bin/mintty.exe',
  'usr/share/mintty',
  'usr/bin/mintheme',
  'usr/share/applications',
  'usr/share/icons',
  'etc/minttyrc',
  // vim, but for its `xxd`; tig and Subversion.
  'usr/bin/vim*',
  'usr/bin/vi',
  'usr/bin/view.exe',
  'usr/bin/rvim.exe',
  'usr/bin/rview.exe',
  'usr/bin/ex.exe',
  'usr/share/vim',
  'etc/vimrc',
  'cmd/tig.exe',
  'usr/bin/tig.exe',
  'etc/tigrc',
  'usr/bin/msys-svn*',
  'usr/bin/msys-serf*',
  'usr/bin/msys-apr*',
  'usr/bin/msys-lz4*',
  'usr/lib/perl5/vendor_perl/SVN',
  'usr/lib/perl5/vendor_perl/auto/SVN',
  // Turning documents into text for a diff; `etc/gitattributes` is what asks for it.
  'etc/gitattributes',
  'usr/bin/astextplain',
  'ucrt64/bin/antiword.exe',
  'ucrt64/share/antiword',
  'ucrt64/bin/docx*',
  'ucrt64/bin/odt2txt.exe',
  'ucrt64/bin/pdftotext.exe',
  // Manuals, and the time zones only Tcl reads.
  'ucrt64/share/doc',
  'usr/share/gtk-doc',
  'ucrt64/share/zoneinfo',
]

/** The packages in `etc/package-versions.txt` that `LEFT_OUT` leaves no program of, or that never had one here. */
export const NOT_KEPT: readonly string[] = [
  'apr',
  'apr-util',
  'libdb',
  'liblz4',
  'mingw-w64-ucrt-x86_64-antiword',
  'mingw-w64-ucrt-x86_64-docx2txt-rs',
  'mingw-w64-ucrt-x86_64-odt2txt',
  'mingw-w64-ucrt-x86_64-tcl',
  'mingw-w64-ucrt-x86_64-tk',
  'mingw-w64-ucrt-x86_64-tzdata',
  'mingw-w64-ucrt-x86_64-xpdf-tools',
  'mintty',
  'subversion',
  'tig',
]

/** What a pattern of `LEFT_OUT` names in `dir`, from `dir`. */
export function named(dir: string, pattern: string): string[] {
  const at = posix.dirname(pattern)
  const name = new RegExp(
    `^${posix
      .basename(pattern)
      .split('*')
      .map((part) => part.replace(/[.+\\]/g, '\\$&'))
      .join('.*')}$`,
  )
  if (!existsSync(join(dir, at))) return []
  return readdirSync(join(dir, at))
    .filter((one) => name.test(one))
    .map((one) => posix.join(at, one))
}

/** For what is left out: vim, which Git opens where nothing says another, and the account broker. */
const SETTINGS = '[core]\n\teditor = nano.exe\n[credential]\n\tmsauthUseBroker = false\n'

/** `tade`, for a command prompt: with the folder's programs after the machine's own. */
export function launcher(args: readonly string[], entry: string): string {
  return [
    '@echo off',
    'rem Tade, with the Node and the Git beside it.',
    'setlocal',
    'set "PATH=%PATH%;%~dp0;%~dp0..\\git\\cmd"',
    `"%~dp0node.exe" ${args.join(' ')} "%~dp0..\\${entry.replaceAll('/', '\\')}" %*`,
    '',
  ].join('\r\n')
}

const HELPER = 'native/windows/bin/tade-windows.exe'

/** Everything here, into a folder that has Node and the package in it. */
export async function windowsParts(out: string, helper = join(ROOT, HELPER)): Promise<void> {
  if (!existsSync(helper))
    throw new Error(
      `there is no ${helper}, and no agent on Windows runs a command without it: take \`tade-windows\` from a run of the windows workflow, or build it in native/windows on Windows`,
    )
  const [git, ripgrep] = [await fetched(GIT), await fetched(RIPGREP)]
  const to = join(out, 'tade', HELPER)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(helper, to)

  const at = join(out, 'git')
  mkdirSync(at)
  // Whole, then less: a file left out on the way may be the one others are hard links to.
  const less = LINKS.flatMap((one) => ['--exclude', one])
  execFileSync(TAR, ['-xjf', git, '-C', at, ...less], { stdio: ['ignore', 'ignore', 'inherit'] })
  for (const pattern of LEFT_OUT) {
    const found = named(at, pattern)
    if (found.length === 0)
      throw new Error(`Git ${GIT_VERSION} has no ${pattern}: LEFT_OUT is for another version`)
    for (const one of found) rmSync(join(at, one), { recursive: true })
  }
  const config = join(at, 'etc/gitconfig')
  writeFileSync(config, `${readFileSync(config, 'utf8').trimEnd()}\n${SETTINGS}`)

  const scratch = mkdtempSync(join(tmpdir(), 'tade-rg-'))
  try {
    const inside = `ripgrep-${RIPGREP_VERSION}-x86_64-pc-windows-msvc/rg.exe`
    execFileSync(TAR, ['-xf', ripgrep, '-C', scratch, inside])
    copyFileSync(join(scratch, inside), join(out, 'bin/rg.exe'))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  for (const one of ['git-for-windows.txt', 'ripgrep.txt', 'windows-terminal.txt'])
    copyFileSync(join(ROOT, 'scripts/licences', one), join(out, 'licenses', one))
}
