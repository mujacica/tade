import { shellQuote } from './prepare.ts'

/** One program and its arguments in an install line. */
export interface InstallStep {
  command: string
  args?: readonly string[]
}

/** A word as one shell gives it back. */
export type InstallWord = (word: string) => string

/** One PowerShell word: single quotes are literal, and a quote inside is doubled. */
function powerShellWord(word: string): string {
  return `'${word.replaceAll("'", "''")}'`
}

/** One program invocation in PowerShell, including the call operator a quoted path needs. */
function powerShellStep(step: InstallStep): string {
  return [`& ${powerShellWord(step.command)}`, ...(step.args ?? []).map(powerShellWord)].join(' ')
}

/**
 * Build one install line for the shell a person's terminal runs.
 *
 * Unix shells stop at the first failure with `&&`. Windows PowerShell 5.1 has
 * no `&&`, so each later step is nested under a check of `$LASTEXITCODE`; the
 * final `Write-Error` keeps a watched terminal's `$?` false without exiting
 * the person's shell. Both PowerShell 5.1 and pwsh read the same line.
 *
 * `unixWord` keeps a caller's established Unix spelling. Windows always uses
 * PowerShell's own quoting, with `&` before every program and `''` for a quote
 * inside a folder or argument.
 */
export function installLine(
  steps: readonly InstallStep[],
  platform: NodeJS.Platform = process.platform,
  unixWord: InstallWord = shellQuote,
): string {
  if (steps.length === 0) return ''
  if (platform !== 'win32') {
    return steps
      .map((step) => [step.command, ...(step.args ?? [])].map(unixWord).join(' '))
      .join(' && ')
  }

  const run = steps.map(powerShellStep)
  let line = run.at(-1) ?? ''
  for (let at = run.length - 2; at >= 0; at -= 1) {
    line = `${run[at]}; if ($LASTEXITCODE -eq 0) { ${line} }`
  }
  return `${line}; if ($LASTEXITCODE -ne 0) { Write-Error -ErrorAction Continue 'install step failed' }`
}
