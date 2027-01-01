import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type Archive, fetched, TAR } from './archive.ts'
import { ROOT } from './repo.ts'

// What the folder has on Windows besides Node and the package, where a machine
// comes with neither: ripgrep, which agents are told to search with, and Tade's
// own program. Not Git, which the person installs (`gitAmong`).
//
//   <out>/bin/rg.exe                              ripgrep, beside Node
//   <out>/bin/tade.cmd                            the command
//   <out>/tade/native/windows/bin/tade-windows.exe  where `WINDOWS_HELPER` looks
//
// `appPath` (`packages/cli/src/app-path.ts`) puts `bin` last on the PATH, so
// what the person has installed themselves is used first.

/** Moving it is this, then `scripts/licences/ripgrep.txt`, with every crate it is built with. */
export const RIPGREP_VERSION = '16.0.0'
const RIPGREP: Archive = {
  url: `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/ripgrep-${RIPGREP_VERSION}-x86_64-pc-windows-msvc.zip`,
  sha256: 'f418ae83e63046a94a7b5f3a44bf3a169f66e689164856ecee02547131c73931',
}

/**
 * What of these files, by path, is Git for Windows: its programs, and the library every one of its
 * Unix ones needs. Nobody is handed a copy of it by Tade, which would owe them its source: a first
 * run has the person install it (`packages/cli/src/first-run.ts`).
 */
export const gitAmong = (paths: readonly string[]): string[] =>
  paths.filter((path) =>
    /(?:^|[\\/])(?:(?:git|scalar|bash|sh)(?:-[^\\/]*)?\.exe|msys-[^\\/]*\.dll|git-for-windows[^\\/]*)$/i.test(
      path,
    ),
  )

/** `tade`, for a command prompt: with the folder's programs after the machine's own. */
export function launcher(args: readonly string[], entry: string): string {
  return [
    '@echo off',
    'rem Tade, with the Node beside it.',
    'setlocal',
    'set "PATH=%PATH%;%~dp0"',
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
  const ripgrep = await fetched(RIPGREP)
  const to = join(out, 'tade', HELPER)
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(helper, to)

  const scratch = mkdtempSync(join(tmpdir(), 'tade-rg-'))
  try {
    const inside = `ripgrep-${RIPGREP_VERSION}-x86_64-pc-windows-msvc/rg.exe`
    execFileSync(TAR, ['-xf', ripgrep, '-C', scratch, inside])
    copyFileSync(join(scratch, inside), join(out, 'bin/rg.exe'))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  for (const one of ['ripgrep.txt', 'windows-terminal.txt'])
    copyFileSync(join(ROOT, 'scripts/licences', one), join(out, 'licenses', one))
}
